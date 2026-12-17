import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import vm from 'node:vm'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')
const admin = read('../src/pages/AdminGuestPage.tsx')
const received = read('../src/components/GuestReceivedInterests.tsx')
const server = read('../supabase/functions/guest-share/index.ts')
const start = admin.indexOf('const choiceStatus =')
const end = admin.indexOf('type AccessRequest', start)
const context = vm.createContext({})
vm.runInContext(ts.transpileModule(admin.slice(start, end) + '\nglobalThis.statusLabel = choiceStatus', {
  compilerOptions: { target: ts.ScriptTarget.ES2022 }
}).outputText, context)

test('response labels are independent of whether the person or admin answered', () => {
  for (const [response, label] of [['pending','응답 대기'],['accepted','수락'],['declined','거절']]) {
    for (const responded_by of [null,'admin','person']) {
      assert.equal(context.statusLabel({ response, responded_by }), label)
    }
  }
})

test('unanswered interest actions have neutral styles, without preselection', () => {
  const buttons = admin.slice(admin.indexOf("{choice.response === 'pending' && ("), admin.indexOf("{choice.response === 'accepted' && (() =>"))
  assert.match(buttons, /respondFor\(req.id, choice.person_id, value\)/)
  assert.doesNotMatch(buttons, /value === 'accepted'\s*\?\s*\{/)
  assert.match(received, /aria-pressed=\{current\}/)
  assert.doesNotMatch(received, /const primary|S\.btnPrimary/)
  assert.match(received, /'✓ 수락' : '거절'/)
})

test('server still records who actually answered; received interests do not expose responder', () => {
  assert.match(server, /p_responded_by: 'admin', p_pass_id: null/)
  assert.match(server, /p_responded_by: 'person', p_pass_id: visitor!\.passId/)
  const block = server.slice(server.indexOf("if (payload.action === 'received-interests')"),server.indexOf("if (payload.action === 'respond-interest')"))
  assert.match(block, /select\('request_id,person_id,response'\)/)
  assert.doesNotMatch(block, /responded_by/)
})
