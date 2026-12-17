import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { webcrypto, randomUUID } from 'node:crypto'
import vm from 'node:vm'
import ts from 'typescript'
const source = readFileSync(new URL('../supabase/functions/guest-share/index.ts', import.meta.url), 'utf8')
const schema = readFileSync(new URL('../supabase/migrations/20261120083756_guest_browser_binding.sql', import.meta.url), 'utf8')
test('only browser credentials authorize browsing and submitting', () => {
  assert.match(source, /const personalPass = async[^]*?devicePass\(db, token\)/)
  assert.match(source, /await personalPass\(admin, payload.accessToken\)/)
  assert.match(source, /visiblePeopleForVisitor\(admin, visitor!\.personId\)/)
  assert.doesNotMatch(source, /\? await linkPass\(admin, payload.accessToken\)/)
})
test('first access and pairing are separate from browse authorization', () => {
  for (const action of ['device-check','device-enroll','device-start','device-verify','device-confirm']) {
    assert.ok(source.includes("'"+action+"'"))
  }
  assert.match(source, /\.is\('used_at', null\)/)
  assert.match(source, /\.gt\('expires_at', new Date\(\)\.toISOString\(\)\)/)
})
test('stored device secrets are protected from public data API', () => {
  assert.match(schema, /guest_access_devices enable row level security/)
  assert.match(schema, /guest_device_pairings enable row level security/)
  assert.match(schema, /revoke all on public.guest_access_devices from public, anon, authenticated/)
  assert.match(schema, /unique index[^]*?guest_access_devices_first_idx/)
})

test('new browser offers the existing visitor registration form', () => {
  const client = readFileSync(new URL('../src/pages/GuestBrowsePage.tsx', import.meta.url), 'utf8')
  assert.match(client, /browserState === 'link'/)
  assert.match(client, /내 이용 신청하기/)
  assert.match(client, /onClick={applyAsNewVisitor}/)
  assert.match(client, /setNeedsCode\(true\)/)
  assert.match(client, /body: \{ action: 'request', name: visitorName/)
  assert.match(client, /action: 'device-confirm'/)
  assert.match(client, /action: 'device-verify'/)
  assert.match(client, /action: 'submit', token: 'public', accessToken: deviceKey/)
  assert.match(client, /url\.pathname !== '\/i-need-money'/)
  assert.match(client, /url\.origin !== window\.location\.origin/)
})


test('introducer issue is admin gated and atomic, share requires an active device', () => {
  const portal = readFileSync(new URL('../supabase/functions/guest-portal/index.ts', import.meta.url), 'utf8')
  const migration = readFileSync(new URL('../supabase/migrations/20261204062541_guest_referrer_ownership.sql', import.meta.url), 'utf8')
  assert.ok(portal.indexOf("if (body.action === 'admin-add-introducer')") > portal.indexOf('if (!actor) return'))
  assert.match(portal, /rpc\('issue_guest_introducer'/)
  assert.match(migration, /guest_referrers_owner_pass_uidx/)
  assert.match(migration, /revoke all on function public\.issue_guest_introducer/)
  assert.match(portal, /action === 'share-link'[^]*?guest_access_devices[^]*?activePass\(db, device.pass_id\)/)
  assert.match(portal, /data\.owner_pass_id && !await activePass/)
  assert.match(portal, /r\.referrer_id !== body\.id/)
})
test('public share and personal link are distinct, and existing invite can be attached', () => {
  const client = readFileSync(new URL('../src/pages/GuestBrowsePage.tsx', import.meta.url), 'utf8')
  const admin = readFileSync(new URL('../src/pages/AdminGuestPage.tsx', import.meta.url), 'utf8')
  assert.match(client, /action: 'share-link', deviceKey/)
  assert.match(client, /setInviteToken\(referral\)/)
  assert.match(client, /url\.hash/)
  assert.match(admin, /action: 'admin-add-introducer'/)
  assert.match(admin, /action: 'admin-attach-share'/)
  assert.doesNotMatch(admin, /🔗 초대 링크 관리/)
})


// Exercise the real portal handler with an in-memory stand-in for PostgREST.
// Atomic SQL itself is tested separately against PostgreSQL.
function portalHarness() {
  const tables = Object.fromEntries(['guest_access_requests','guest_access_passes','guest_referrers','guest_access_devices','guest_profile_consents','people'].map(name => [name, []]))
  const rows = name => tables[name]
  const query = name => {
    let op = 'select', value, filters = []
    const defaults = row => ({
      id: randomUUID(), revoked_at: null,
      ...(name === 'guest_access_requests' ? { status: 'pending', referrer_id: null } : {}),
      ...(name === 'guest_access_passes' ? { person_id: null, consent_nonce: null } : {}),
      ...(name === 'guest_referrers' ? { owner_pass_id: null } : {}),
      ...row,
    })
    const run = single => {
      let result
      if (op === 'insert') {
        const row = defaults(value)
        rows(name).push(row)
        result = [row]
      } else {
        result = rows(name).filter(row => filters.every(f => f(row)))
        if (op === 'update') for (const row of result) Object.assign(row, value)
      }
      return { data: single ? result[0] ?? null : result, error: null }
    }
    const q = {
      select: () => q, eq: (key, val) => { filters.push(row => row[key] === val); return q },
      is: (key, val) => { filters.push(row => (row[key] ?? null) === val); return q },
      insert: val => { op = 'insert'; value = val; return q },
      update: val => { op = 'update'; value = val; return q },
      maybeSingle: async () => run(true), then: (resolve, reject) => Promise.resolve(run(false)).then(resolve, reject),
    }
    return q
  }
  const db = {
    from: query,
    rpc: async (name, args) => {
      assert.equal(name, 'issue_guest_introducer')
      const a = args
      await query('guest_access_requests').insert({ id:a.p_request, token_nonce:a.p_nonce, access_token_hash:a.p_access_hash, visitor_name:a.p_name, applicant_kind:'introducer', status:'approved', reviewed_by:a.p_actor })
      await query('guest_access_passes').insert({ id:a.p_pass, request_id:a.p_request, access_token_hash:a.p_access_hash })
      await query('guest_referrers').insert({ id:a.p_share, name:a.p_name, invite_token_hash:a.p_share_hash, owner_pass_id:a.p_pass })
      return { error: null }
    },
  }
  let handler
  const origin = 'https://dating-note.vercel.app'
  const source = readFileSync(new URL('../supabase/functions/guest-portal/index.ts', import.meta.url), 'utf8')
  const compiled = ts.transpileModule(source, {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText
  const context = vm.createContext({
    Deno: {env:{get: key => ({SUPABASE_URL:'https://example.test', SUPABASE_ANON_KEY:'anon', SUPABASE_SERVICE_ROLE_KEY:'service', APP_URL:origin})[key]}, serve: fn => {handler=fn}},
    crypto:webcrypto, TextEncoder, URL, Headers, Request, Response, console, exports:{},
    require: name => name.endsWith('/cors') ? {corsHeaders:{}} : name.includes('web-push') ? {} : {
      createClient: (_url,key) => key === 'service' ? db : {
        auth:{getUser: async token => ({data:{user:token === 'admin-test' ? {id:'admin-id'} : null},error:null})},
        rpc: async () => ({data:'admin',error:null}),
      },
    },
  })
  vm.runInContext(compiled, context)
  const call = async (body, admin=false) => {
    const response = await handler(new Request(origin, {method:'POST',headers:{origin,...(admin?{authorization:'Bearer admin-test'}:{})},body:JSON.stringify(body)}))
    return {status:response.status, body:await response.json()}
  }
  const tokenFrom = (url, kind) => new URLSearchParams(new URL(url).hash.slice(1)).get(kind)
  const bind = async (passId, key) => {
    const bytes = await webcrypto.subtle.digest('SHA-256',new TextEncoder().encode(key))
    rows('guest_access_devices').push({pass_id:passId,token_hash:Buffer.from(bytes).toString('hex'),revoked_at:null})
  }
  return {rows,call,tokenFrom,bind}
}

test('real portal issues an approved introducer and only device-bound sharing creates reusable public links', async () => {
  const h = portalHarness()
  assert.equal((await h.call({action:'admin-add-introducer',name:'Test'})).status,403)
  const issued = await h.call({action:'admin-add-introducer',name:'Test'},true)
  assert.equal(issued.status,200)
  const privateKey = h.tokenFrom(issued.body.url,'key')
  assert.ok(privateKey)
  const pass = h.rows('guest_access_passes')[0]
  assert.equal(h.rows('guest_access_requests')[0].status,'approved')
  assert.equal(pass.person_id,null)
  assert.equal((await h.call({action:'share-link',deviceKey:privateKey})).status,401)
  const deviceKey = 'a'.repeat(64)
  await h.bind(pass.id,deviceKey)
  const shared = await h.call({action:'share-link',deviceKey})
  assert.equal(shared.status,200)
  const inviteToken = h.tokenFrom(shared.body.url,'invite')
  assert.ok(inviteToken)
  assert.notEqual(inviteToken,privateKey)
  assert.equal(h.tokenFrom(shared.body.url,'key'),null)
  assert.equal((await h.call({action:'share-link',deviceKey})).body.url,shared.body.url)
  assert.equal(h.rows('guest_referrers').length,1)
  const forwarded = await h.call({action:'status',accessToken:privateKey})
  assert.equal(forwarded.body.inviteToken,inviteToken)
  for (const name of ['Friend A','Friend B']) {
    const req = await h.call({action:'request',name,kind:'candidate',inviteToken})
    assert.equal(req.status,200)
    assert.equal(req.body.status,'pending')
    assert.notEqual(req.body.accessToken,privateKey)
  }
  assert.equal(h.rows('guest_access_requests').filter(r => r.status==='pending' && r.referrer_id===h.rows('guest_referrers')[0].id).length,2)
  pass.revoked_at = new Date().toISOString()
  assert.equal((await h.call({action:'share-link',deviceKey})).status,401)
  assert.equal((await h.call({action:'request',name:'Friend C',kind:'candidate',inviteToken})).status,404)
})

test('real portal attaches a legacy invite only after explicit admin confirmation and keeps both URLs', async () => {
  const h = portalHarness()
  const legacy = await h.call({action:'admin-add-referrer',name:'Original label'},true)
  assert.equal(legacy.status,200)
  const token = h.tokenFrom(legacy.body.url,'invite')
  const r = await h.call({action:'request',name:'Different visitor name',kind:'introducer',inviteToken:token})
  assert.equal(r.status,200)
  const req = h.rows('guest_access_requests')[0]
  const approved = await h.call({action:'admin-review',id:req.id,status:'approved'},true)
  assert.equal(approved.status,200)
  assert.equal(h.rows('guest_referrers')[0].owner_pass_id,null)
  assert.equal((await h.call({action:'admin-attach-share',id:legacy.body.id,requestId:req.id})).status,403)
  assert.equal((await h.call({action:'admin-attach-share',id:randomUUID(),requestId:req.id},true)).status,409)
  const attached = await h.call({action:'admin-attach-share',id:legacy.body.id,requestId:req.id},true)
  assert.equal(attached.status,200)
  const pass = h.rows('guest_access_passes')[0]
  assert.equal(h.rows('guest_referrers')[0].owner_pass_id,pass.id)
  const deviceKey='b'.repeat(64)
  await h.bind(pass.id,deviceKey)
  assert.equal((await h.call({action:'share-link',deviceKey})).body.url,legacy.body.url)
  assert.equal((await h.call({action:'admin-personal-url',id:req.id},true)).body.url,approved.body.url)
})


test('user management displays standalone shares and processed visitors in one list', () => {
  const admin = readFileSync(new URL('../src/pages/AdminGuestPage.tsx', import.meta.url), 'utf8')
  const management = admin.slice(admin.indexOf('👥 이용자 관리'), admin.indexOf('💌 관심 신청 관리'))
  assert.match(management, /managedVisitors\.map/)
  assert.match(management, /standaloneShares\.map/)
  assert.match(management, /미연결/)
  assert.match(management, /이용 중지/)
  assert.doesNotMatch(management, /기존·기타 공유 링크|거절·이용 중지된 방문자/)
  assert.match(admin, /const managedVisitors = accessRequests\.filter\(item => item\.status !== 'pending'\)/)
  assert.match(admin, /!accessRequests\.some\(item => possibleLegacyShare\(item\)\?\.id === ref\.id\)/)
})
