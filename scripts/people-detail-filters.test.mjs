import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
const read = file => readFileSync(new URL(file, import.meta.url), 'utf8')
const ctx = vm.createContext({ exports: {} })
vm.runInContext(ts.transpileModule(read('../src/lib/peopleDetailFilters.ts'), { compilerOptions: {
  module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022
} }).outputText, ctx)
const { compilePeopleDetailFilters, emptyPeopleDetailFilters } = ctx.exports
const filters = (patch = {}, admin = true) => compilePeopleDetailFilters({ ...emptyPeopleDetailFilters(), ...patch }, admin, 2026)
const people = [
  { id: 1, year: '1997', height: 170, location: '경기 수원시', job: '삼성전자' },
  { id: 2, year: '1995', height: 180, location: '서울 강남구', job: '병원' },
  { id: 3, year: '2000', height: 169.5, location: '경기수원', job: 'ABC 회사' },
  { id: 4, year: null, height: null, location: null, job: null },
  { id: 5, year: 'invalid', height: 0, location: '수원', job: '삼성' },
]
const ids = (patch, admin) => people.filter(filters(patch, admin).matches).map(p => p.id)
test('age and height ranges use inclusive boundaries and support one-sided bounds', () => {
  assert.deepEqual(ids({ minAge: '30', maxAge: '32', minHeight: '170', maxHeight: '180' }), [1,2])
  assert.deepEqual(ids({ maxAge: '30' }), [1,3])
  assert.deepEqual(ids({ minHeight: '169.5', maxHeight: '169.5' }), [3])
  assert.deepEqual(ids({ minAge: '32' }), [2])
})
test('location and workplace match partial text, spacing and case; conditions combine', () => {
  assert.deepEqual(ids({ location: '경기 수원' }), [1,3])
  assert.deepEqual(ids({ job: 'abc회사' }), [3])
  assert.deepEqual(ids({ location: '수원', job: '삼성', minHeight: '170' }), [1])
  assert.deepEqual(ids({ job: '병원', maxAge: '30' }), [])
})
test('missing data are excluded only for the corresponding active condition', () => {
  assert.deepEqual(ids({}), [1,2,3,4,5])
  assert.deepEqual(ids({ location: '수원' }), [1,3,5])
  assert.deepEqual(ids({ minAge: '1' }), [1,2,3])
  assert.deepEqual(ids({ minHeight: '1' }), [1,2,3])
})
test('reversed and invalid ranges display errors; empty and viewer filters have no effect', () => {
  for (const patch of [{ minAge: '35', maxAge: '25' }, { minHeight: '180', maxHeight: '170' }, { minAge: '30.5' }, { maxHeight: 'abc' }, { minHeight: '0' }]) {
    assert.ok(filters(patch).error)
    assert.deepEqual(ids(patch), [])
  }
  assert.equal(filters({ minAge: '30', maxAge: '32', location: '수원' }).activeCount, 2)
  assert.equal(filters({ location: ' ' }).activeCount, 0)
  assert.equal(filters({ minAge: '0' }, false).error, '')
  assert.equal(filters({ minAge: '0' }, false).activeCount, 0)
  assert.deepEqual(ids({ minAge: '0', location: '없는 지역' }, false), [1,2,3,4,5])
})
test('detail controls are admin-only, compact and apply without changing the existing filters', () => {
  const page = read('../src/pages/PeoplePage.tsx')
  assert.match(page, /compilePeopleDetailFilters\(detailFilters, canManage\)/)
  assert.match(page, /\.filter\(p => matchesIntroducer[^]*?\.filter\(details.matches\)/)
  const section = page.slice(page.indexOf('{/* 상세 조건:'), page.indexOf('aria-pressed={sortMode}'))
  assert.match(section, /\{canManage && \(/)
  assert.match(section, /aria-expanded=\{showDetails\}/)
  assert.match(section, /setDetailFilters\(emptyPeopleDetailFilters\(\)\)/)
  assert.match(section, /style=\{introducerControlStyle\}/)
  assert.doesNotMatch(section, /setSearchParams|setIntroducerQuery|setIntroducerSelected/)
})
