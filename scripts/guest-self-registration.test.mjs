import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  REGISTRATION_LIMITS, MANAGEMENT_FIELDS, parseRegistrationConsent, parseRegistrationProfile,
  registrationKindFor, registrationManagementSummary, registrationStatus,
} from '../supabase/functions/guest-share/registration.ts'

const share = readFileSync(new URL('../supabase/functions/guest-share/index.ts', import.meta.url), 'utf8')
const consentFn = readFileSync(new URL('../supabase/functions/guest-consent/index.ts', import.meta.url), 'utf8')
const migration = readFileSync(new URL('../supabase/migrations/20261201090000_guest_self_registration.sql', import.meta.url), 'utf8')

const valid = {
  name: '  홍길동 ', gender: 'female', year: '1995', height: 165.5,
  location: ' 서울 ', job: '', public_ideal_type: '다정한 사람', public_traits: '',
}
const now = new Date('2026-12-01T00:00:00Z')

test('kind is derived only from the stored request kind of a request pass', () => {
  assert.equal(registrationKindFor({ request_id: 'r' }, 'candidate'), 'self')
  assert.equal(registrationKindFor({ request_id: 'r' }, 'introducer'), 'other')
  assert.equal(registrationKindFor({ request_id: 'r' }, 'admin'), null)
  assert.equal(registrationKindFor({ request_id: 'r' }, undefined), null)
  // Consent-link (person-only) passes never register anyone.
  assert.equal(registrationKindFor({ request_id: null }, 'candidate'), null)
  assert.deepEqual(REGISTRATION_LIMITS, { self: 1, other: 20 })
})

test('registration status reflects limits and an existing self profile', () => {
  assert.deepEqual(registrationStatus('self', 0, null),
    { kind: 'self', registeredCount: 0, limit: 1, hasSelfProfile: false, canRegister: true })
  assert.equal(registrationStatus('self', 1, null).canRegister, false)
  assert.equal(registrationStatus('self', 0, 7).canRegister, false)
  assert.equal(registrationStatus('self', 0, 7).hasSelfProfile, true)
  assert.equal(registrationStatus('other', 19, null).canRegister, true)
  assert.equal(registrationStatus('other', 20, null).canRegister, false)
  assert.deepEqual(registrationStatus(null, 0, 5),
    { kind: null, registeredCount: 0, limit: 0, hasSelfProfile: true, canRegister: false })
})

test('profile input is normalized like editableProfile in guest-consent', () => {
  assert.deepEqual(parseRegistrationProfile(valid, now), {
    name: '홍길동', gender: 'female', year: '1995', height: 165.5,
    location: '서울', job: null, ideal_type: '다정한 사람', note: '',
  })
  assert.equal(parseRegistrationProfile({ ...valid, year: '', height: null }, now).year, null)
  assert.equal(parseRegistrationProfile({ ...valid, year: '', height: null }, now).height, null)
})

test('profile input rejects missing, extra and out-of-range fields', () => {
  const bad = [
    null, [], 'x',
    { ...valid, name: '   ' }, { ...valid, name: 'a'.repeat(41) }, { ...valid, name: 'a\nb' },
    { ...valid, name: 3 }, { ...valid, gender: 'other' }, { ...valid, gender: undefined },
    { ...valid, year: '1899' }, { ...valid, year: '2027' }, { ...valid, year: 1995 },
    { ...valid, height: 79 }, { ...valid, height: 251 }, { ...valid, height: 170.25 },
    { ...valid, height: '170' }, { ...valid, location: 'x'.repeat(101) },
    { ...valid, job: 'x'.repeat(141) }, { ...valid, public_ideal_type: 'x'.repeat(601) },
    { ...valid, public_traits: 'x'.repeat(1601) },
    { ...valid, photos: ['https://example.invalid/a.jpg'] },
    { ...valid, is_direct: true }, { ...valid, status: '활성' },
  ]
  for (const input of bad) assert.equal(parseRegistrationProfile(input, now), null, JSON.stringify(input))
  const { job: _job, ...missing } = valid
  assert.equal(parseRegistrationProfile(missing, now), null)
})

test('self consent requires ownership and management consent; disclosure optional', () => {
  const base = { confirmedOwner: true, useAgreed: true, shareAgreed: true, policyVersion: 'guest-profile-v4' }
  assert.deepEqual(parseRegistrationConsent(base, 'guest-profile-v4'), { decision: 'approved' })
  assert.deepEqual(parseRegistrationConsent({ ...base, shareAgreed: false }, 'guest-profile-v4'), { decision: 'declined' })
  assert.equal(parseRegistrationConsent({ ...base, policyVersion: 'guest-profile-v3' }, 'guest-profile-v4'), 'stale-policy')
  for (const input of [
    undefined, null, { ...base, confirmedOwner: false }, { ...base, useAgreed: false },
    { ...base, useAgreed: 'true' }, { ...base, shareAgreed: undefined },
    { ...base, decision: 'approved' },
  ]) assert.equal(parseRegistrationConsent(input, 'guest-profile-v4'), null)
})

test('management snapshot matches guest-consent managementSummary for a photo-less person', () => {
  assert.deepEqual(registrationManagementSummary('홍길동'),
    { nameStored: true, photoCount: 0, fields: MANAGEMENT_FIELDS })
  const literal = /fields: \[([^\]]*)\]/.exec(consentFn)?.[1]
  assert.ok(literal)
  assert.deepEqual(literal.split(',').map(s => s.trim().replace(/^'|'$/g, '')).filter(Boolean), MANAGEMENT_FIELDS)
  // Same versions as the consent flow and the public filter.
  assert.match(consentFn, /const CONSENT_VERSION = 'guest-profile-v4'/)
  assert.match(consentFn, /const MANAGEMENT_VERSION = 'guest-management-v1'/)
  assert.match(migration, /p_consent_version is distinct from 'guest-profile-v4'/)
  assert.match(migration, /p_management_version is distinct from 'guest-management-v1'/)
})

test('editable public field rules stay in sync with guest-consent', () => {
  for (const rule of [
    "text('year', 4)", "text('location', 100)", "text('job', 140)",
    "text('public_ideal_type', 600)", "text('public_traits', 1600)",
    'h < 80 || h > 250 || Math.round(h * 10) !== h * 10', '/^(19|20)\\d{2}$/',
  ]) assert.ok(consentFn.includes(rule), rule)
})

test('register-profile authenticates like browse and signs with the public-list helpers', () => {
  assert.match(share, /payload\.action === 'register-profile'[^;]*?\n\s*const visitor = visitorAction \? await personalPass\(admin, payload\.accessToken\)/)
  assert.match(share, /registrationKindFor\(\{ request_id: visitor!\.requestId \}, visitor!\.kind\)/)
  assert.match(share, /p_profile: publicProfile\(draft\)/)
  assert.match(share, /await profileSignature\(draft\)/)
  assert.match(share, /admin\.rpc\('register_guest_person'/)
  assert.match(share, /try \{\s*await sendPush\(admin, \{/)
  assert.match(share, /if \(payload\.action === 'admin-registrants'\)/)
  // Admin action stays behind verifiedAdmin.
  assert.ok(share.indexOf("payload.action === 'admin-registrants'") > share.indexOf('const actorId = await verifiedAdmin(request)'))
})

test('request passes are authorized by their approved request even when linked to a person', () => {
  assert.match(share, /if \(pass\.request_id\) \{[\s\S]*?\.eq\('access_token_hash', pass\.access_token_hash\)[\s\S]*?request\?\.status === 'approved'/)
  assert.ok(share.indexOf('if (pass.request_id) {') < share.indexOf('if (pass.person_id) {'))
})

test('the RPC locks the pass, re-checks limits and is service-role only', () => {
  assert.match(migration, /from public\.guest_access_passes\s+where id = p_pass_id for update/)
  assert.match(migration, /v_count >= 20/)
  assert.match(migration, /v_pass\.person_id is not null or v_count >= 1/)
  assert.match(migration, /security invoker/)
  assert.match(migration, /set search_path = ''/)
  assert.match(migration, /revoke all on function public\.register_guest_person\([^)]*\)\s*from public, anon, authenticated/)
  assert.match(migration, /grant execute on function public\.register_guest_person\([^)]*\)\s*to service_role/)
  assert.match(migration, /v_profile is distinct from p_profile/)
  assert.doesNotMatch(migration, /view\s+public\.people_public/i)
  assert.doesNotMatch(migration, /create policy|alter policy|drop policy/i)
})
