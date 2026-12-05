import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  buildReceivedInterests, introducerCanEdit, nextRateWindow, parseInterestResponse,
  parsePersonId, parseUuid, registeredPersonState,
} from '../supabase/functions/guest-share/registered-people.ts'
import {
  blocksIntroducerDevice, isIntroducerRegistration, SELF_CONSENT_BLOCKED, withSharedWith,
} from '../supabase/functions/guest-consent/registered-by.ts'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const share = read('../supabase/functions/guest-share/index.ts')
const consentFn = read('../supabase/functions/guest-consent/index.ts')
const manage = read('../supabase/migrations/20261201100000_guest_registered_people_management.sql')
const responses = read('../supabase/migrations/20261201110000_guest_interest_responses.sql')
const audit = read('../supabase/migrations/20261119053000_separate_management_public_consent.sql')
const publicView = read('../supabase/migrations/20261120011558_viewer_public_consent_v4.sql')

const pending = { decision: 'pending', management_agreed: false, deletion_requested_at: null, first_viewed_at: null }

test('registered person state follows the documented precedence', () => {
  assert.equal(registeredPersonState('활성', pending, false), 'waiting')
  assert.equal(registeredPersonState('활성', null, false), 'waiting')
  assert.equal(registeredPersonState('활성', { ...pending, first_viewed_at: '2026-12-01T00:00:00Z' }, false), 'opened')
  const approved = { ...pending, decision: 'approved', management_agreed: true }
  assert.equal(registeredPersonState('활성', approved, true), 'public')
  assert.equal(registeredPersonState('활성', approved, false), 'needs-review')
  assert.equal(registeredPersonState('활성', { ...approved, decision: 'declined' }, false), 'private')
  assert.equal(registeredPersonState('활성', { ...approved, decision: 'withdrawn' }, false), 'private')
  // admin-hide on a still-pending person: decided, not waiting.
  assert.equal(registeredPersonState('활성', { ...pending, decision: 'withdrawn' }, false), 'private')
  assert.equal(registeredPersonState('비활성', approved, true), 'stopped')
  assert.equal(registeredPersonState('휴식중', pending, false), 'stopped')
  const deletion = { ...pending, decision: 'withdrawn', deletion_requested_at: '2026-12-01T00:00:00Z' }
  assert.equal(registeredPersonState('비활성', deletion, false), 'deleted-requested')
})

test('introducer edits are allowed only before the person decides', () => {
  assert.equal(introducerCanEdit(pending), true)
  assert.equal(introducerCanEdit({ ...pending, first_viewed_at: 'x' }), true)
  assert.equal(introducerCanEdit(null), false)
  assert.equal(introducerCanEdit({ ...pending, management_agreed: true }), false)
  for (const decision of ['approved', 'declined', 'withdrawn']) {
    assert.equal(introducerCanEdit({ ...pending, decision }), false)
  }
  assert.equal(introducerCanEdit({ ...pending, deletion_requested_at: 'x' }), false)
  // The RPC enforces the same three conditions under row locks.
  assert.match(manage, /v_consent\.decision is distinct from 'pending'\s*\n\s*or v_consent\.management_agreed is true\s*\n\s*or v_consent\.deletion_requested_at is not null/)
})

test('input parsers reject anything but the expected shapes', () => {
  assert.equal(parsePersonId(5), 5)
  for (const v of [0, -1, 1.5, '5', null, undefined, 2 ** 60]) assert.equal(parsePersonId(v), null)
  assert.equal(parseUuid('ABCDEF01-0000-4000-8000-000000000000'), 'abcdef01-0000-4000-8000-000000000000')
  for (const v of ['x', 1, null, "1' or 1=1"]) assert.equal(parseUuid(v), null)
  assert.equal(parseInterestResponse('accepted'), 'accepted')
  assert.equal(parseInterestResponse('declined'), 'declined')
  for (const v of ['pending', 'ACCEPTED', true, null]) assert.equal(parseInterestResponse(v), null)
})

test('rate window counts calls and resets after the window', () => {
  const limit = { windowMs: 1000, max: 2 }
  const first = nextRateWindow(null, 0, limit)
  assert.deepEqual(first, { allowed: true, failures: 1, locked_until: new Date(1000).toISOString() })
  const second = nextRateWindow({ failures: 1, locked_until: first.locked_until }, 10, limit)
  assert.equal(second.allowed, true)
  assert.equal(second.failures, 2)
  assert.equal(nextRateWindow({ failures: 2, locked_until: first.locked_until }, 20, limit).allowed, false)
  assert.equal(nextRateWindow({ failures: 2, locked_until: first.locked_until }, 1000, limit).failures, 1)
  assert.equal(nextRateWindow({ failures: 9, locked_until: null }, 5, limit).allowed, true)
})

test('received interests cover only my people and never identify the requester', () => {
  const requests = [
    { id: 'r1', applicant_kind: 'candidate', applicant_person_id: 50, status: 'new', created_at: '2026-12-01T01:00:00Z' },
    { id: 'r2', applicant_kind: 'introducer', applicant_person_id: null, status: 'checking', created_at: '2026-12-01T02:00:00Z' },
    { id: 'r3', applicant_kind: 'candidate', applicant_person_id: 51, status: 'closed', created_at: '2026-12-01T03:00:00Z' },
    { id: 'r4', applicant_kind: 'candidate', applicant_person_id: 52, status: 'connected', created_at: '2026-12-01T04:00:00Z' },
  ]
  const choices = [
    { request_id: 'r1', person_id: 7, response: 'pending' },
    { request_id: 'r2', person_id: 8, response: 'accepted' },
    { request_id: 'r3', person_id: 8, response: 'pending' },
    { request_id: 'r4', person_id: 7, response: null },
    { request_id: 'r1', person_id: 99, response: 'pending' },
  ]
  const items = buildReceivedInterests({
    choices, requests, selfPersonId: 7,
    registeredNames: new Map([[8, '친구']]),
    publicProfiles: new Map([[50, { gender: 'male', year: '1990' }]]),
  })
  assert.deepEqual(items, [
    { requestId: 'r4', personId: 7, response: 'pending', connected: true, createdAt: '2026-12-01T04:00:00Z',
      applicant: { kind: 'candidate', profile: null } },
    { requestId: 'r2', personId: 8, myPersonName: '친구', response: 'accepted', connected: false, createdAt: '2026-12-01T02:00:00Z',
      applicant: { kind: 'introducer', profile: null } },
    { requestId: 'r1', personId: 7, response: 'pending', connected: false, createdAt: '2026-12-01T01:00:00Z',
      applicant: { kind: 'candidate', profile: { gender: 'male', year: '1990' } } },
  ])
  const keys = JSON.stringify(items)
  for (const forbidden of ['nickname', 'name"', 'photo', 'applicant_person_id', 'visitor']) {
    assert.ok(!keys.includes(forbidden), forbidden)
  }
})

test('self-consent guard blocks only the registering introducer pass', () => {
  const introducerPass = { id: 'p1', person_id: null }
  const selfPass = { id: 'p2', person_id: 7 }
  assert.equal(isIntroducerRegistration(7, introducerPass), true)
  assert.equal(isIntroducerRegistration(7, selfPass), false)
  assert.equal(isIntroducerRegistration(7, null), false)
  // A self-registrant's pass that also links another person is still not this person's self pass.
  assert.equal(isIntroducerRegistration(8, selfPass), true)
  assert.equal(blocksIntroducerDevice(7, introducerPass, 'p1'), true)
  assert.equal(blocksIntroducerDevice(7, introducerPass, 'p9'), false)
  assert.equal(blocksIntroducerDevice(7, introducerPass, null), false)
  assert.equal(blocksIntroducerDevice(7, selfPass, 'p2'), false)
  assert.equal(blocksIntroducerDevice(7, null, 'p1'), false)
  assert.equal(SELF_CONSENT_BLOCKED, '이 링크는 소개받는 본인이 직접 열어야 해요. 소개한 분의 기기에서는 동의할 수 없어요.')
})

test('management snapshot records the introducer without changing versions', () => {
  const summary = { nameStored: true, photoCount: 0, fields: ['이름'] }
  assert.deepEqual(withSharedWith(summary, '민수'), { ...summary, sharedWith: '민수' })
  assert.equal(withSharedWith(summary, null), summary)
  assert.match(consentFn, /const CONSENT_VERSION = 'guest-profile-v4'/)
  assert.match(consentFn, /const MANAGEMENT_VERSION = 'guest-management-v1'/)
  assert.match(consentFn, /management_snapshot: withSharedWith\(managementSummary\(person\), sharedWith\)/)
  assert.match(consentFn, /p_management_summary: withSharedWith\(managementSummary\(correctedPerson\), sharedWith\)/)
  // Nothing that decides listing compares the management snapshot content.
  const effective = /const effective = [\s\S]*?\n\S/.exec(consentFn)?.[0] ?? ''
  assert.ok(effective && !effective.includes('management_snapshot'))
  const approved = /const approvedPeople = [\s\S]*?\n\}/.exec(share)?.[0] ?? ''
  assert.ok(approved && !approved.includes('management_snapshot'))
  assert.ok(!publicView.includes('management_snapshot'))
})

test('first_viewed_at is written once and is not audited', () => {
  assert.match(consentFn, /\.update\(\{ first_viewed_at: new Date\(\)\.toISOString\(\) \}\)\s*\n\s*\.eq\('person_id', id\)\.eq\('secret_nonce', consent\.secret_nonce\)\s*\n\s*\.is\('first_viewed_at', null\)/)
  assert.match(manage, /add column if not exists first_viewed_at timestamptz/)
  // The audit trigger's conditions never mention first_viewed_at (falls through to "return new").
  const fn = /create or replace function public\.audit_guest_profile_consent_change\(\)[\s\S]*?\$\$;/.exec(audit)?.[0] ?? ''
  assert.ok(fn.includes('return new;\n  end if;') || fn.includes('return new;\r\n  end if;'))
  assert.ok(!fn.includes('first_viewed_at') && !fn.includes('updated_at'))
  assert.ok(!/create or replace function public\.audit_guest_profile_consent_change/.test(manage))
})

test('new visitor actions authenticate like browse and check ownership', () => {
  for (const action of ['my-people', 'my-person-link', 'update-my-person', 'set-my-person-active',
    'received-interests', 'respond-interest']) {
    const auth = share.indexOf('const visitor = visitorAction ? await personalPass(admin, payload.accessToken)')
    assert.ok(share.indexOf(`payload.action === '${action}'`) < auth, action + ' in visitorAction')
    assert.ok(share.indexOf(`if (payload.action === '${action}')`) > auth, action + ' handled after auth')
  }
  assert.match(share, /\.eq\('registered_by_pass_id', passId\)/)
  assert.match(share, /\.update\(\{ status \}\)\.eq\('id', personId\)\.eq\('registered_by_pass_id', visitor!\.passId\)\s*\n\s*\.in\('status', \['활성', '비활성'\]\)/)
  assert.match(share, /admin\.rpc\('update_guest_registered_person'/)
  // Interest is sent and answered only by the person themself, never by proxy.
  assert.ok(!share.includes('forPersonId'))
  assert.match(share, /const applicantPersonId = visitor!\.personId/)
  assert.match(share, /p_responded_by: 'person', p_pass_id: visitor!\.passId/)
  assert.ok(!responses.includes("'introducer'"))
  assert.match(share, /visiblePeopleForVisitor\(admin, applicantPersonId, approved\)/)
  assert.ok(share.indexOf("payload.action === 'admin-respond-interest'") > share.indexOf('const actorId = await verifiedAdmin(request)'))
})

test('new RPCs are service-role only with fixed search_path', () => {
  for (const [sql, fn] of [[manage, 'update_guest_registered_person'], [responses, 'respond_guest_interest']]) {
    assert.match(sql, /security invoker/)
    assert.match(sql, /set search_path = ''/)
    assert.match(sql, new RegExp(`revoke all on function public\\.${fn}\\([^)]*\\)\\s*from public, anon, authenticated`))
    assert.match(sql, new RegExp(`grant execute on function public\\.${fn}\\([^)]*\\)\\s*to service_role`))
    assert.doesNotMatch(sql, /create policy|alter policy|grant (update|insert|delete)/i)
    assert.doesNotMatch(sql, /view\s+public\.people_public/i)
  }
  assert.match(manage, /where id = p_person_id and registered_by_pass_id = p_pass_id for update/)
  assert.match(responses, /response in \('pending', 'accepted', 'declined'\)/)
  assert.match(responses, /if v_status = 'connected'/)
})
