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
const { compilePeopleDetailFilters, emptyPeopleDetailFilters, getAvailableRegions } = ctx.exports
const filters = (patch = {}, admin = true) => compilePeopleDetailFilters({ ...emptyPeopleDetailFilters(), ...patch }, admin, 2026)
const people = [
  { id: 1, year: '1997', height: 170, location: '경기 수원시', job: '삼성전자' },
  { id: 2, year: '1995', height: 180, location: '마포', job: '대학병원 간호사' },
  { id: 3, year: '2000', height: 169.5, location: '목동 거주', job: '금융권IT' },
  { id: 4, year: null, height: null, location: null, job: null },
  { id: 5, year: 'invalid', height: 0, location: '역삼 (본가 광명)', job: '삼전 앱 개발자' },
  { id: 6, year: '1999', height: null, location: '분당', job: '고등학교 수학선생님' },
  { id: 7, year: '1998', height: 165, location: '서울 거주', job: '공공기관 사무직' },
  { id: 8, year: '1996', height: 172, location: '구미', job: '외국계 기업' },
]
const ids = (patch, admin) => people.filter(filters(patch, admin).matches).map(p => p.id)
test('birth year accepts four and two digits and inclusive one-sided ranges', () => {
  assert.deepEqual(ids({ minYear: '95', maxYear: '1997' }), [1,2,8])
  assert.deepEqual(ids({ minYear: '00' }), [3])
  assert.deepEqual(ids({ maxYear: '95' }), [2])
  assert.deepEqual(ids({ minYear: '95', maxYear: '00', minHeight: '170', maxHeight: '180', includeUnknownHeight: false }), [1,2,8])
})
test('missing height is included by default and can be excluded explicitly', () => {
  assert.deepEqual(ids({ minHeight: '180' }), [2,4,5,6])
  assert.deepEqual(ids({ minHeight: '180', includeUnknownHeight: false }), [2])
  assert.deepEqual(ids({ includeUnknownHeight: false }), [1,2,3,7,8])
  assert.deepEqual(ids({ minHeight: '169.5', maxHeight: '169.5', includeUnknownHeight: false }), [3])
})
test('province selection and typed city search include known districts, not only exact strings', () => {
  assert.deepEqual(ids({ regions: ['서울'] }), [2,3,5,7])
  assert.deepEqual(ids({ location: '서울' }), [2,3,5,7])
  assert.deepEqual(ids({ location: '서울특별시' }), [2,3,5,7])
  assert.deepEqual(ids({ regions: ['경기'] }), [1,5,6])
  assert.deepEqual(ids({ regions: ['서울'], location: '마포' }), [2])
  assert.deepEqual(ids({ regions: ['경북'] }), [8])
  assert.deepEqual(ids({ regions: ['서울', '경기'] }), [1,2,3,5,6,7])
  assert.deepEqual(ids({ regions: ['서울', '경북'], minHeight: '172', includeUnknownHeight: false }), [2,8])
  assert.deepEqual(ids({ regions: ['서울', '경기'], location: '분당' }), [6])
  assert.deepEqual(ids({ regions: [] }), [1,2,3,4,5,6,7,8])
})
test('only regions represented by saved locations appear in the region selector', () => {
  assert.equal(Array.from(getAvailableRegions(people)).join(','), '서울,경기,경북')
  assert.equal(Array.from(getAvailableRegions([{ location: null }, { location: '천안' }])).join(','), '충남')
  assert.equal(Array.from(getAvailableRegions([{ location: '대구' }, { location: '천안' }, { location: '마포' }, { location: '동탄' }])).join(','), '서울,경기,충남,대구')
  assert.equal(getAvailableRegions([]).length, 0)
})
test('invalid ranges display errors and no viewer filter affects results', () => {
  for (const patch of [{ minYear: '00', maxYear: '95' }, { minYear: 'abc' }, { minYear: '2027' }, { minHeight: '180', maxHeight: '170' }, { minHeight: '0' }]) {
    assert.ok(filters(patch).error)
    assert.deepEqual(ids(patch), [])
  }
  assert.equal(filters({ minYear: '95', maxYear: '00', regions: ['서울'] }).activeCount, 2)
  assert.equal(filters({}).activeCount, 0)
  assert.equal(filters({ minYear: '0' }, false).error, '')
  assert.equal(filters({ minYear: '0' }, false).activeCount, 0)
  assert.deepEqual(ids({ minYear: '0', regions: ['서울'], includeUnknownHeight: false }, false), [1,2,3,4,5,6,7,8])
})
test('detail controls remain admin-only and compose with existing filters', () => {
  const page = read('../src/pages/PeoplePage.tsx')
  assert.match(page, /compilePeopleDetailFilters\(detailFilters, canManage && filtersEnabled\)/)
  assert.match(page, /\.filter\(p => matchesIntroducer[^]*?\.filter\(details.matches\)/)
  const section = page.slice(page.indexOf('{/* 상세 조건:'), page.indexOf('aria-pressed={sortMode}'))
  assert.match(section, /\{canManage && filtersEnabled && \(/)
  assert.match(page, /aria-expanded=\{showFilter\}/)
  assert.doesNotMatch(page, /showDetails|setShowDetails/)
  assert.match(page, /setDetailFilters\(emptyPeopleDetailFilters\(\)\)/)
  assert.match(section, /checked=\{detailFilters.includeUnknownHeight\}/)
  assert.match(section, /\.\.\.regionOptions, \.\.\.detailFilters\.regions/)
  assert.match(section, /checked=\{detailFilters.regions.includes\(option\)\}/)
  assert.match(page, /getAvailableRegions\(activePeople\)/)
  assert.match(section, /min === 'minHeight' && \(\s*<label[^]*?checked=\{detailFilters.includeUnknownHeight\}/)
  assert.doesNotMatch(section, /직장|jobGroup|JOB_GROUP/)
  assert.doesNotMatch(section, /setSearchParams|setIntroducerQuery|setIntroducerSelected/)
})

test('applied filters share the horizontal toolbar with the filter button and reset preserves gender', () => {
  const page = read('../src/pages/PeoplePage.tsx')
  const toolbar = page.slice(page.indexOf('{/* 상단 바:'), page.indexOf('{/* 필터 패널 */}'))
  assert.doesNotMatch(toolbar, /overflowX: 'auto'|scrollbarWidth/)
  assert.match(toolbar, /flexWrap: 'wrap'/)
  assert.match(toolbar, /aria-label="적용 조건"[^]*?width: 'max-content'[^]*?activeFilters\.map/)
  assert.match(toolbar, /aria-expanded=\{showFilter\}[^]*?activeFilters\.map\(\(\{ key, label, clear \}\)/)
  assert.doesNotMatch(toolbar, /visibleChipCount|chipSlotRef|activeFilters\.slice|overflow: 'hidden', display: 'flex'/)
  assert.match(toolbar, /onClick=\{clear\}/)
  assert.match(page, /statusFilter !== 'active'\) activeFilters\.push/)
  const reset = page.slice(page.indexOf('const resetFilters ='), page.indexOf('const activeFilters:'))
  assert.match(reset, /\['direct', 'registered', 'status', 'inactive'\]/)
  assert.doesNotMatch(reset, /gender/)
})


test('non-active status browsing bypasses matchmaking filters, but keeps gender selection', () => {
  const page = read('../src/pages/PeoplePage.tsx')
  assert.match(page, /const filtersEnabled = statusFilter === 'active'/)
  assert.match(page, /const activePeople = people.filter\(p => p.status === '활성'\)/)
  assert.match(page, /getIntroducerOptions\(activePeople, registrants\)/)
  assert.match(page, /!filtersEnabled \|\| showDirect === null/)
  assert.match(page, /!filtersEnabled \|\| !canManage \|\| registeredFilter/)
  assert.match(page, /matchesIntroducer\(p, registrants, introducerSelected, introducerQuery, canManage && filtersEnabled\)/)
  assert.match(page, /filterG === 'all' \|\| p.gender === filterG/)
  assert.match(page, /\{filtersEnabled && \([^]*?관계[^]*?\)\}[^]*?상태 필터/)
})
