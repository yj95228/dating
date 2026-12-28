import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import vm from 'node:vm'
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const ctx = vm.createContext({ exports: {}, AbortController, setTimeout, clearTimeout, Promise })
vm.runInContext(ts.transpileModule(read('../src/lib/retryRead.ts'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, ctx)
const { retryRead, ReadFailure, isTransientRead } = ctx.exports
test('retry transient reads and stop on permanent errors', async () => {
  let attempts = 0
  assert.equal(await retryRead(async () => { if (++attempts < 3) throw new ReadFailure('temporary', true); return 42 }, { delays: [0,0] }), 42)
  assert.equal(attempts, 3)
  attempts = 0
  await assert.rejects(retryRead(async () => { attempts++; throw new ReadFailure('forbidden', false) }, { delays: [0,0] }), /forbidden/)
  assert.equal(attempts, 1)
  assert.equal(isTransientRead(403), false)
  assert.equal(isTransientRead(500), true)
})
test('timed out read is aborted and retry count bounded', async () => {
  const signals = []
  await assert.rejects(retryRead(signal => { signals.push(signal); return new Promise(() => {}) }, { timeoutMs: 5, delays: [0] }))
  assert.equal(signals.length, 2)
  assert.ok(signals.every(signal => signal.aborted))
})
test('failed reads are not presented as empty lists', () => {
  const admin = read('../src/pages/AdminGuestPage.tsx')
  const guest = read('../src/components/GuestReceivedInterests.tsx')
  assert.match(admin, /requests.length === 0 && !listLoading && !listError/)
  assert.match(admin, /listError && <div role="alert"/)
  assert.match(guest, /!loading && !loadError && interests\?\.length === 0/)
})
