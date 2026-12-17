import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const compile = (source, globals = {}) => {
  const exports = {}
  const context = vm.createContext({ exports, ...globals })
  vm.runInContext(ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText, context)
  return exports
}
const plain = value => JSON.parse(JSON.stringify(value))
const { loadGuestInterestCounts } = compile(read('../src/lib/guestInterestCounts.ts'))

function countsDb(first, exact = { new: 1, checking: 2, connected: 3, closed: 4 }) {
  let calls = []
  return {
    calls,
    from(table) {
      assert.equal(table, 'guest_interest_requests')
      return { select(columns, options) {
        calls.push({ columns, options })
        return {
          range(start, end) {
            assert.equal(columns, 'status')
            assert.equal(start, 0)
            assert.equal(end, 499)
            return Promise.resolve(first)
          },
          eq(key, status) {
            assert.equal(key, 'status')
            assert.equal(columns, 'id')
            assert.equal(options.head, true)
            return Promise.resolve({ count: exact[status], error: null })
          },
        }
      } }
    },
  }
}

test('a complete small list calculates all four status counts in one request', async () => {
  const db = countsDb({ count: 4, data: [{status:'new'},{status:'new'},{status:'connected'},{status:'closed'}], error: null })
  assert.deepEqual(plain(await loadGuestInterestCounts(db)), {new:2,checking:0,connected:1,closed:1})
  assert.equal(db.calls.length, 1)
})
test('empty list gives exact zeros; an incomplete or capped result falls back to exact counts', async () => {
  const empty = countsDb({ count: 0, data: [], error: null })
  assert.deepEqual(plain(await loadGuestInterestCounts(empty)), {new:0,checking:0,connected:0,closed:0})
  for (const count of [2000, null]) {
    const db = countsDb({ count, data: [{status:'new'}], error: null })
    assert.deepEqual(plain(await loadGuestInterestCounts(db)), {new:1,checking:2,connected:3,closed:4})
    assert.equal(db.calls.length, 5)
  }
})
test('failed count does not display incorrect zero totals', async () => {
  assert.equal(await loadGuestInterestCounts(countsDb({error: true, data: null, count: null})), null)
  const partial = countsDb({error: null, data: [], count: 1000}, {new: null, checking: 2, connected: 3, closed: 4})
  assert.equal(await loadGuestInterestCounts(partial), null)
})
const server = read('../supabase/functions/guest-share/index.ts')
const ownership = server.slice(server.indexOf('const browseOwnership ='), server.indexOf('// Must stay identical to hmac()'))
const registration = compile(read('../supabase/functions/guest-share/registration.ts'))
const { browseOwnership } = compile(ownership + '\nexport { browseOwnership }', registration)
function ownedDb(result) {
  let reads = 0
  return { get reads() { return reads }, from(table) {
    assert.equal(table, 'people')
    return { select(cols, opts) {
      assert.equal(cols, 'id')
      assert.equal(opts.count, 'exact')
      return { eq(key, val) {
        assert.equal(key, 'registered_by_pass_id')
        assert.equal(val, 'verified-pass')
        reads++
        return Promise.resolve(result)
      } }
    } }
  } }
}
const visitor = { passId: 'verified-pass', requestId: 'request', personId: null, kind: 'introducer' }
test('browse ownership combines exact registration count and own IDs in one scoped read', async () => {
  const db = ownedDb({data: [{id: 5}, {id: 8}], count: 20, error: null})
  const result = await browseOwnership(db, visitor)
  assert.equal(db.reads, 1)
  assert.deepEqual([...result.mine], [5,8])
  assert.equal(result.registration.registeredCount, 20)
  assert.equal(result.registration.canRegister, false)
})
test('ownership failure or unknown count does not offer registration; person-only links stay non-registerable', async () => {
  const result = await browseOwnership(ownedDb({data: null, count: null, error: true}), visitor)
  assert.equal(result.registration, null)
  assert.equal(result.mine.size, 0)
  const unknown = await browseOwnership(ownedDb({data: [{id: 3}], count: null, error: null}), visitor)
  assert.equal(unknown.registration, null)
  const personOnly = await browseOwnership(ownedDb({data: [{id: 3}], count: 1, error: null}), {...visitor, requestId: null, personId: 9})
  assert.equal(personOnly.registration.kind, null)
  assert.equal(personOnly.registration.registeredCount, 0)
  assert.equal(personOnly.registration.canRegister, false)
})
test('public list still waits for both consent-approved profiles and match restrictions, and rejects on a failed match lookup', async () => {
  const block = server.slice(server.indexOf('const visiblePeopleForVisitor ='), server.indexOf('// The long-lived personal link'))
  let release
  let matchStarted = false
  const people = new Promise(resolve => { release = resolve })
  const hideMatchedProfiles = (profiles, id, matches) => profiles.filter(p => p.id !== id && !matches.some(m => m.female_id === p.id))
  const { visiblePeopleForVisitor } = compile(block + '\nexport { visiblePeopleForVisitor }', {approvedPeople: () => people, hideMatchedProfiles})
  const db = {from(name) {
    assert.equal(name, 'matches')
    matchStarted = true
    return {select: () => ({or: () => Promise.resolve({data: [{male_id: 1, female_id: 2}], error: null})})}
  }}
  const pending = visiblePeopleForVisitor(db, 1)
  assert.equal(matchStarted, true)
  release([{id: 1},{id: 2},{id: 3}])
  assert.deepEqual(plain(await pending), [{id: 3}])
  const failDb = {from: () => ({select: () => ({or: () => Promise.resolve({data: null, error: new Error('unavailable')})})})}
  await assert.rejects(visiblePeopleForVisitor(failDb, 1, [{id: 1}, {id: 2}]), /unavailable/)
})
