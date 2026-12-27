import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8')
const src = read('../src/constants.ts')
const context = vm.createContext({ exports: {} })
vm.runInContext(ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, context)
const { getIntroducerName, getIntroducerOptions, matchesIntroducer } = context.exports
const registrants = {
  mid: { applicant_kind: 'introducer', visitor_name: '김친구', referrer_name: '상위 주선자' },
  self: { applicant_kind: 'candidate', visitor_name: '후보 본인', referrer_name: '박친구' },
  note: { applicant_kind: 'candidate', visitor_name: '후보', referrer_note: '미등록 지인' },
  operator: { applicant_kind: 'candidate', visitor_name: '후보', referrer_note: '운영자 직접' },
}
const people = [
  { id: 1, registered_by_pass_id: 'mid' },
  { id: 2, registered_by_pass_id: 'self' },
  { id: 3, registered_by_pass_id: 'note' },
  { id: 4, registered_by_pass_id: null, introducer_name: ' 김 친구 ' },
  { id: 5, registered_by_pass_id: 'operator' },
  { id: 6, registered_by_pass_id: 'mid', introducer_name: '직접 지정' },
  { id: 7, registered_by_pass_id: null },
]
test('introducer derives from actual registration or referral, not the candidate name', () => {
  assert.equal(getIntroducerName(people[0], registrants), '김친구')
  assert.equal(getIntroducerName(people[1], registrants), '박친구')
  assert.equal(getIntroducerName(people[2], registrants), '미등록 지인')
  assert.equal(getIntroducerName(people[4], registrants), null)
  assert.equal(getIntroducerName(people[5], registrants), '직접 지정')
  assert.equal(getIntroducerName(people[6], registrants), null)
  assert.equal(getIntroducerName(people[0], {}), null)
})
test('exact list selection and partial name search share normalization; viewers ignore filter', () => {
  const matches = (selected, query, admin = true) => people.filter(p => matchesIntroducer(p, registrants, selected, query, admin)).map(p => p.id)
  assert.deepEqual(matches('김친구',''), [1,4])
  assert.deepEqual(matches('김친구','박'), [1,4])
  assert.deepEqual(matches('','친구'), [1,2,4])
  assert.deepEqual(matches('','미등록'), [3])
  assert.deepEqual(matches('','직접 지정'), [6])
  assert.deepEqual(matches('','없는 이름'), [])
  assert.deepEqual(matches('','없는 이름',false), [1,2,3,4,5,6,7])
  assert.deepEqual(matches('','  '), [1,2,3,4,5,6,7])
  assert.equal(getIntroducerOptions(people, registrants).length, 4)
  assert.ok(getIntroducerOptions(people, registrants).includes('미등록 지인'))
})
test('admin UI stores the private field independently of profile note and public output', () => {
  const page = read('../src/pages/PeoplePage.tsx')
  const form = read('../src/components/PersonForm.tsx')
  const data = read('../src/hooks/useData.ts')
  const migration = read('../supabase/migrations/20261227144331_people_private_introducer_name.sql')
  assert.match(page, /\{canManage && \([^]*?aria-label="주선자 이름 검색"/)
  assert.match(page, /matchesIntroducer\(p, registrants, introducerSelected, introducerQuery, canManage && filtersEnabled\)/)
  assert.match(form, /set\('introducer_name', e.target.value \|\| null\)/)
  assert.match(data, /introducer_name: canManage \? person.introducer_name \?\? null : null/)
  assert.match(data, /introducer_name: introducer_name\?\.trim\(\) \|\| null/)
  assert.match(migration, /add column if not exists introducer_name text/)
  assert.doesNotMatch(migration, /create or replace view|grant /i)
  const guest = read('../supabase/functions/guest-share/index.ts')
  const consent = read('../supabase/functions/guest-consent/index.ts')
  assert.doesNotMatch(guest, /introducer_name/)
  assert.doesNotMatch(consent, /introducer_name/)
})


test('compact filter panel keeps labels with controls and both introducer inputs in one grid', () => {
  const page = read('../src/pages/PeoplePage.tsx')
  const panel = page.slice(page.indexOf('{/* 필터 패널 */}'), page.indexOf('{/* 상세 조건:'))
  assert.equal((panel.match(/style=\{filterRowStyle\}/g) ?? []).length, 4)
  assert.match(panel, /gridTemplateColumns: 'minmax\(0, 1fr\) minmax\(0, 1fr\) 32px'[^]*?aria-label="주선자 선택"[^]*?aria-label="주선자 이름 검색"[^]*?aria-label="주선자 필터 초기화"/)
  assert.match(page, /flexWrap: 'wrap', minWidth: 0/)
})

test('compact filter controls use a common height, radius and font', () => {
  const page = read('../src/pages/PeoplePage.tsx')
  assert.match(page, /const filterControlStyle: CSSProperties = \{[^]*?height: 32, minHeight: 32, borderRadius: 20,[^]*?fontSize: 12/)
  assert.match(page, /const introducerControlStyle: CSSProperties = \{\s*\.\.\.filterControlStyle/)
  assert.match(page, /\.\.\.filterControlStyle, flex: '0 0 auto'/)
  assert.match(page, /\.\.\.filterControlStyle, padding: 0, width: 32/)
  assert.match(page, /maxWidth: 300, justifySelf: 'start'/)
  assert.match(page, /padding: '0 10px'/)
  assert.match(page, /flex: '0 0 auto', minWidth: 46/)
})
