import { createClient } from 'npm:@supabase/supabase-js@2.98.0'
import { corsHeaders as sdkCorsHeaders } from 'npm:@supabase/supabase-js@2.98.0/cors'
import webpush from 'npm:web-push@3.6.7'

const baseUrl = Deno.env.get('SUPABASE_URL') ?? ''
const vapidPublic = Deno.env.get('VAPID_PUBLIC_KEY') ?? ''
const vapidPrivate = Deno.env.get('VAPID_PRIVATE_KEY') ?? ''
const vapidSubject = Deno.env.get('VAPID_SUBJECT') ?? ''
const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
const appUrl = Deno.env.get('APP_URL') ?? 'https://dating-note.vercel.app'
const configuredOrigin = (() => { try { return new URL(appUrl).origin } catch { return '' } })()
const ownedPreviewHost = /^dating(?:-[a-z0-9]+)*-yj95228s-projects[.]vercel[.]app$/
const allowedOrigin = (req: Request) => {
  const origin = req.headers.get('origin') ?? ''
  if (!origin) return ''
  if (origin === 'https://dating-note.vercel.app' || origin === configuredOrigin
      || origin === 'http://localhost:5173') return origin
  try {
    const url = new URL(origin)
    if (url.protocol === 'https:' && url.origin === origin && !url.port
        && url.hostname.split('.')[0].length <= 63
        && ownedPreviewHost.test(url.hostname)) return origin
  } catch { /* ignored */ }
  return ''
}
const cors = (req: Request) => {
  const h = new Headers(sdkCorsHeaders)
  h.delete('Access-Control-Allow-Origin')
  h.set('Content-Type', 'application/json')
  h.set('Cache-Control', 'no-store')
  h.set('Vary', 'Origin')
  const origin = allowedOrigin(req)
  if (origin) h.set('Access-Control-Allow-Origin', origin)
  return h
}
const output = (h: Headers, status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: h })
const fail = (h: Headers, status: number, error: string) => output(h, status, { error })
const adminClient = () => createClient(baseUrl, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
})
const verifiedAdmin = async (req: Request) => {
  const bearer = /^Bearer\s+(\S+)$/i.exec(req.headers.get('authorization') ?? '')?.[1]
  if (!bearer) return null
  const client = createClient(baseUrl, anonKey, {
    global: { headers: { Authorization: 'Bearer ' + bearer } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  const { data: user, error } = await client.auth.getUser(bearer)
  if (error || !user.user) return null
  const { data: role, error: roleError } = await client.rpc('current_user_role')
  return !roleError && role === 'admin' ? user.user.id : null
}
const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2,'0')).join('')
const sha = async (raw: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw)))
const secret = async (label: string) => {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(serviceKey), 
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(label)))
}
const visitorSecret = (id: string, nonce: string) => secret('guest-visitor-v1:' + id + ':' + nonce)
const inviteSecret = (id: string) => secret('guest-referrer-v1:' + id)
const originUrl = (req: Request) => allowedOrigin(req) || configuredOrigin || 'https://dating-note.vercel.app'
const guestUrl = (req: Request, key: string, type: 'key' | 'invite' = 'key') =>
  originUrl(req) + '/i-need-money#' + type + '=' + encodeURIComponent(key)
const validToken = (v: unknown) => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v)
const validName = (v: unknown, max = 40) => typeof v === 'string' && v.trim().length > 0
  && v.trim().length <= max && !/[\x00-\x1f]/.test(v)
const rateFingerprint = async (req: Request) => {
  const ip = req.headers.get('cf-connecting-ip')
    || req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  return ip ? sha('guest-request-ip-v1:' + ip) : null
}

// Same admin web push as guest-share. Best effort and carries no names.
type Subscription = { endpoint: string; keys: { p256dh: string; auth: string } }
const notifyAdmins = async (db: ReturnType<typeof adminClient>, body: string, url: string) => {
  if (!vapidPublic || !vapidPrivate || !vapidSubject) return
  const { data: subscriptions, error } = await db.from('guest_push_subscriptions')
    .select('endpoint,subscription').limit(100)
  if (error || !subscriptions?.length) return
  try { webpush.setVapidDetails(vapidSubject, vapidPublic, vapidPrivate) } catch { return }
  await Promise.allSettled(subscriptions.map(async sub => {
    try {
      await webpush.sendNotification(sub.subscription as Subscription,
        JSON.stringify({ title: '소개팅 주선 노트', body, url }), { TTL: 60 * 60 })
    } catch (error) {
      const status = (error as { statusCode?: number })?.statusCode
      if (status === 404 || status === 410) {
        await db.from('guest_push_subscriptions').delete().eq('endpoint', sub.endpoint)
      }
    }
  }))
}

// Only active, approved access passes may own usable referral links.
const activePass = async (db: ReturnType<typeof adminClient>, passId: string) => {
  const { data: pass, error } = await db.from('guest_access_passes')
    .select('id,request_id,person_id,consent_nonce,access_token_hash,revoked_at').eq('id', passId).maybeSingle()
  if (error) throw error
  if (!pass || pass.revoked_at) return null
  if (pass.request_id) {
    const { data: r, error: e } = await db.from('guest_access_requests')
      .select('status,visitor_name').eq('id', pass.request_id).eq('access_token_hash', pass.access_token_hash).maybeSingle()
    if (e) throw e
    return r?.status === 'approved' ? { pass, name: String(r.visitor_name) } : null
  }
  if (!pass.person_id) return null
  const { data: consent, error: ce } = await db.from('guest_profile_consents')
    .select('secret_nonce,management_agreed,management_consent_version,deletion_requested_at')
    .eq('person_id', pass.person_id).maybeSingle()
  if (ce) throw ce
  if (!consent || consent.secret_nonce !== pass.consent_nonce || !consent.management_agreed
      || consent.management_consent_version !== 'guest-management-v1' || consent.deletion_requested_at) return null
  const { data: person, error: pe } = await db.from('people').select('name').eq('id', pass.person_id).maybeSingle()
  if (pe) throw pe
  return person ? { pass, name: String(person.name || '기존 등록 후보') } : null
}
const ownedInvite = async (db: ReturnType<typeof adminClient>, passId: string) => {
  const { data, error } = await db.from('guest_referrers')
    .select('id,revoked_at').eq('owner_pass_id', passId).maybeSingle()
  if (error) throw error
  return data
}
const publicInviteToken = async (db: ReturnType<typeof adminClient>, passId: string) => {
  const row = await ownedInvite(db, passId)
  return row && !row.revoked_at ? await inviteSecret(row.id) : null
}

Deno.serve(async req => {
  const h = cors(req)
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: h })
  if (req.method !== 'POST') return fail(h, 405, '지원하지 않는 요청이에요.')
  if (req.headers.get('origin') && !allowedOrigin(req)) return fail(h, 403, '허용되지 않은 사이트예요.')
  if (!baseUrl || !anonKey || !serviceKey) return fail(h, 503, '서버 설정을 확인해 주세요.')
  let body: Record<string, unknown>
  try {
    const raw = await req.text()
    if (raw.length > 8000) return fail(h, 413, '요청이 너무 커요.')
    const value: unknown = JSON.parse(raw)
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('invalid')
    body = value as Record<string, unknown>
  } catch { return fail(h, 400, '요청 형식을 확인해 주세요.') }

  const db = adminClient()
  try {
    if (body.action === 'request') {
      if (!validName(body.name) || !['candidate','introducer'].includes(String(body.kind))) {
        return fail(h, 400, '이름과 이용 목적을 확인해 주세요.')
      }
      const invite = body.inviteToken
      let referrerId: string | null = null
      if (invite) {
        if (!validToken(invite)) return fail(h, 400, '소개 링크를 확인해 주세요.')
        const { data, error } = await db.from('guest_referrers')
          .select('id,owner_pass_id').eq('invite_token_hash', await sha(invite as string)).is('revoked_at', null)
          .maybeSingle()
        if (error || !data) return fail(h, 404, '사용할 수 없는 소개 링크예요.')
        if (data.owner_pass_id && !await activePass(db, data.owner_pass_id)) return fail(h, 404, '사용할 수 없는 소개 링크예요.')
        referrerId = data.id
      }
      const note = typeof body.referrerName === 'string' ? body.referrerName.trim() : ''
      if (!referrerId && (!validName(note, 100))) {
        return fail(h, 400, '소개해 준 사람을 입력해 주세요.')
      }
      const ip = await rateFingerprint(req)
      const from = new Date(Date.now() - 60 * 60 * 1000).toISOString()
      if (ip) {
        const { count, error: countError } = await db.from('guest_access_requests')
          .select('id', { count: 'exact', head: true }).eq('ip_fingerprint', ip).gte('created_at', from)
        if (countError) return fail(h, 503, '신청을 확인하지 못했어요.')
        if ((count ?? 0) >= 6) return fail(h, 429, '신청이 많아요. 잠시 후 다시 시도해 주세요.')
      }
      const id = crypto.randomUUID()
      const nonce = crypto.randomUUID()
      const key = await visitorSecret(id, nonce)
      const { error } = await db.from('guest_access_requests').insert({
        id, token_nonce: nonce, access_token_hash: await sha(key),
        visitor_name: (body.name as string).trim(), applicant_kind: body.kind,
        referrer_id: referrerId, referrer_note: referrerId ? null : note,
        ip_fingerprint: ip,
      })
      if (error) return fail(h, 503, '신청을 저장하지 못했어요.')
      // The request is already saved; a push failure must never fail it.
      try { await notifyAdmins(db, '새 이용 신청이 도착했어요.', '/requests') } catch { /* ignored */ }
      return output(h, 200, { status: 'pending', accessToken: key, url: guestUrl(req, key) })
    }

    if (body.action === 'status') {
      if (!validToken(body.accessToken)) return fail(h, 401, '개인 링크를 확인해 주세요.')
      const tokenHash = await sha(body.accessToken as string)
      const { data: request, error: requestError } = await db.from('guest_access_requests')
        .select('id,status,visitor_name').eq('access_token_hash', tokenHash).maybeSingle()
      if (requestError) return fail(h, 503, '접속 상태를 확인하지 못했어요.')
      if (request) {
        if (request.status !== 'approved') return output(h, 200, { status: request.status })
        const { data: pass } = await db.from('guest_access_passes')
          .select('id,revoked_at').eq('request_id', request.id).eq('access_token_hash', tokenHash).maybeSingle()
        if (!pass || pass.revoked_at) return output(h, 200, { status: 'rejected' })
        return output(h, 200, { status: 'approved', inviteToken: await publicInviteToken(db, pass.id) })
      }
      const { data: pass } = await db.from('guest_access_passes')
        .select('id,person_id,consent_nonce,revoked_at').eq('access_token_hash', tokenHash).maybeSingle()
      if (!pass || pass.revoked_at || !pass.person_id) return fail(h, 401, '개인 링크를 확인해 주세요.')
      const { data: consent } = await db.from('guest_profile_consents')
        .select('secret_nonce,management_agreed,management_consent_version,deletion_requested_at')
        .eq('person_id', pass.person_id).maybeSingle()
      const valid = consent && consent.secret_nonce === pass.consent_nonce
        && consent.management_agreed && consent.management_consent_version === 'guest-management-v1'
        && !consent.deletion_requested_at
      return output(h, 200, { status: valid ? 'approved' : 'rejected',
        inviteToken: valid ? await publicInviteToken(db, pass.id) : null })
    }

    if (body.action === 'share-link') {
      if (!validToken(body.deviceKey)) return fail(h, 401, '기존 인증 브라우저에서 이용해 주세요.')
      const { data: device, error: de } = await db.from('guest_access_devices')
        .select('pass_id,revoked_at').eq('token_hash', await sha(body.deviceKey as string)).maybeSingle()
      if (de) throw de
      const visitor = device && !device.revoked_at ? await activePass(db, device.pass_id) : null
      if (!visitor) return fail(h, 401, '기존 인증 브라우저에서 이용해 주세요.')
      let share = await ownedInvite(db, visitor.pass.id)
      if (!share) {
        const id = crypto.randomUUID()
        const name = visitor.name.trim().slice(0, 60) || '기존 등록 후보'
        const { error: e } = await db.from('guest_referrers').insert({
          id, name, invite_token_hash: await sha(await inviteSecret(id)), owner_pass_id: visitor.pass.id,
        })
        if (e && e.code !== '23505') throw e
        share = await ownedInvite(db, visitor.pass.id)
      }
      if (!share || share.revoked_at) return fail(h, 403, '친구 공유 링크가 중지됐어요. 운영자에게 문의해 주세요.')
      return output(h, 200, { url: guestUrl(req, await inviteSecret(share.id), 'invite') })
    }

    const actor = await verifiedAdmin(req)
    if (!actor) return fail(h, 403, '관리자 권한이 필요해요.')

    if (body.action === 'admin-list') {
      const [requests, referrers] = await Promise.all([
        db.from('guest_access_requests').select(
          'id,visitor_name,applicant_kind,referrer_id,referrer_note,status,created_at,reviewed_at')
          .order('created_at', { ascending: false }).limit(200),
        db.from('guest_referrers').select('id,name,created_at,revoked_at,owner_pass_id')
          .order('created_at', { ascending: false }).limit(200),
      ])
      if (requests.error || referrers.error) return fail(h, 503, '접속 신청을 불러오지 못했어요.')
      // Which existing person each approved visitor is linked to (pass.person_id).
      const requestIds = (requests.data ?? []).map(r => r.id)
      const { data: passes, error: passError } = requestIds.length
        ? await db.from('guest_access_passes').select('id,request_id,person_id,revoked_at').in('request_id', requestIds)
        : { data: [], error: null }
      if (passError) return fail(h, 503, '접속 신청을 불러오지 못했어요.')
      const linked = new Map((passes ?? []).map(p => [p.request_id, p]))
      return output(h, 200, {
        requests: (requests.data ?? []).map(r => ({ ...r,
          person_id: linked.get(r.id)?.person_id ?? null, pass_id: linked.get(r.id)?.id ?? null,
          active: Boolean(linked.get(r.id) && !linked.get(r.id)?.revoked_at && r.status === 'approved'),
        })),
        referrers: await Promise.all((referrers.data ?? []).map(async r => ({
          ...r, url: guestUrl(req, await inviteSecret(r.id), 'invite'),
        }))),
      })
    }
    if (body.action === 'admin-add-introducer') {
      if (!validName(body.name)) return fail(h, 400, '중간 주선자 이름을 확인해 주세요.')
      const id = crypto.randomUUID()
      const nonce = crypto.randomUUID()
      const pass = crypto.randomUUID()
      const share = crypto.randomUUID()
      const token = await visitorSecret(id, nonce)
      const { error } = await db.rpc('issue_guest_introducer', {
        p_request: id, p_nonce: nonce, p_access_hash: await sha(token), p_pass: pass,
        p_share: share, p_share_hash: await sha(await inviteSecret(share)),
        p_name: (body.name as string).trim(), p_actor: actor,
      })
      if (error) return fail(h, 503, '중간 주선자 링크를 발급하지 못했어요.')
      return output(h, 200, { id, url: guestUrl(req, token) })
    }
    // Explicitly confirm ownership of a legacy invite; never infer it from names.
    if (body.action === 'admin-attach-share') {
      if (typeof body.id !== 'string' || typeof body.requestId !== 'string') return fail(h, 400, '연결할 이용자를 확인해 주세요.')
      const { data: r, error: re } = await db.from('guest_access_requests')
        .select('id,applicant_kind,status,referrer_id').eq('id', body.requestId).maybeSingle()
      if (re) throw re
      if (!r || r.status !== 'approved' || r.applicant_kind !== 'introducer' || r.referrer_id !== body.id)
        return fail(h, 409, '이 링크로 신청한 승인된 중간 주선자만 연결할 수 있어요.')
      const { data: pass, error: pe } = await db.from('guest_access_passes')
        .select('id,revoked_at').eq('request_id', r.id).maybeSingle()
      if (pe) throw pe
      if (!pass || pass.revoked_at || !await activePass(db, pass.id)) return fail(h, 409, '이용 중인 중간 주선자를 선택해 주세요.')
      const { data: updated, error } = await db.from('guest_referrers')
        .update({ owner_pass_id: pass.id }).eq('id', body.id).is('owner_pass_id', null).select('id').maybeSingle()
      if (error?.code === '23505' || !updated && !error) return fail(h, 409, '이미 공유 링크가 연결돼 있어요.')
      if (error) throw error
      return output(h, 200, { done: true })
    }
    if (body.action === 'admin-add-referrer') {
      if (!validName(body.name, 60)) return fail(h, 400, '소개자 이름을 확인해 주세요.')
      const id = crypto.randomUUID()
      const invite = await inviteSecret(id)
      const { error } = await db.from('guest_referrers').insert({
        id, name: (body.name as string).trim(), invite_token_hash: await sha(invite),
      })
      if (error) return fail(h, 503, '소개자를 추가하지 못했어요.')
      return output(h, 200, { id, url: guestUrl(req, invite, 'invite') })
    }
    if (body.action === 'admin-revoke-referrer') {
      if (typeof body.id !== 'string') return fail(h, 400, '소개자를 확인해 주세요.')
      const { error } = await db.from('guest_referrers')
        .update({ revoked_at: new Date().toISOString() }).eq('id', body.id)
      if (error) return fail(h, 503, '소개 링크를 중지하지 못했어요.')
      return output(h, 200, { done: true })
    }
    if (body.action === 'admin-review') {
      if (typeof body.id !== 'string' || !['approved','rejected'].includes(String(body.status)))
        return fail(h, 400, '승인 대상을 확인해 주세요.')
      const { data: item, error: lookupError } = await db.from('guest_access_requests')
        .select('id,token_nonce,status').eq('id', body.id).maybeSingle()
      if (lookupError || !item) return fail(h, 404, '승인 요청을 찾지 못했어요.')
      if (item.status !== 'pending') return fail(h, 409, '이미 처리된 신청이에요.')
      const status = body.status as 'approved' | 'rejected'
      const token = await visitorSecret(item.id, item.token_nonce)
      if (status === 'approved') {
        const { error: passError } = await db.from('guest_access_passes').insert({
          request_id: item.id, access_token_hash: await sha(token),
        })
        if (passError) return fail(h, 503, '접근 권한을 발급하지 못했어요.')
      }
      const { data: updated, error } = await db.from('guest_access_requests')
        .update({ status, reviewed_at: new Date().toISOString(), reviewed_by: actor })
        .eq('id', item.id).eq('status', 'pending').select('id').maybeSingle()
      if (error || !updated) {
        if (status === 'approved') await db.from('guest_access_passes').delete().eq('request_id', item.id)
        return fail(h, 409, '요청 상태가 변경됐어요. 새로고침해 주세요.')
      }
      return output(h, 200, { done: true, url: status === 'approved' ? guestUrl(req, token) : null })
    }
    if (body.action === 'admin-revoke') {
      if (typeof body.id !== 'string') return fail(h, 400, '접속 요청을 확인해 주세요.')
      const { error } = await db.from('guest_access_passes')
        .update({ revoked_at: new Date().toISOString() }).eq('request_id', body.id)
      if (error) return fail(h, 503, '접근 권한을 중지하지 못했어요.')
      return output(h, 200, { done: true })
    }
    // Link an approved visitor to the existing person they are (or unlink with null).
    // The visitor then browses as that person: own profile and past matches hidden,
    // interest sent as that person, and interest received by that person shown to them.
    if (body.action === 'admin-link-person') {
      if (typeof body.id !== 'string') return fail(h, 400, '방문자를 확인해 주세요.')
      const personId = body.personId === null ? null
        : Number.isSafeInteger(body.personId) && Number(body.personId) > 0 ? Number(body.personId) : undefined
      if (personId === undefined) return fail(h, 400, '연결할 인물을 확인해 주세요.')
      const { data: pass, error: passError } = await db.from('guest_access_passes')
        .select('id,person_id').eq('request_id', body.id).maybeSingle()
      if (passError) return fail(h, 503, '방문자를 확인하지 못했어요.')
      if (!pass) return fail(h, 409, '승인된 방문자만 연결할 수 있어요.')
      // A visitor who registered their own profile stays tied to it.
      if (pass.person_id) {
        const { data: own } = await db.from('people').select('id')
          .eq('id', pass.person_id).eq('registered_by_pass_id', pass.id).maybeSingle()
        if (own) return fail(h, 409, '본인이 직접 올린 프로필과 연결돼 있어 바꿀 수 없어요.')
      }
      if (personId !== null) {
        const { data: r, error: re } = await db.from('guest_access_requests').select('applicant_kind').eq('id', body.id).maybeSingle()
        if (re) throw re
        if (r?.applicant_kind !== 'candidate') return fail(h, 409, '중간 주선자는 인물과 연결하지 않아요.')
        const { data: person } = await db.from('people').select('id').eq('id', personId).maybeSingle()
        if (!person) return fail(h, 404, '인물을 찾을 수 없어요.')
      }
      const { error } = await db.from('guest_access_passes').update({ person_id: personId }).eq('id', pass.id)
      if (error?.code === '23505') return fail(h, 409, '이미 다른 방문자와 연결된 인물이에요.')
      if (error) return fail(h, 503, '연결하지 못했어요.')
      return output(h, 200, { done: true, personId })
    }
    if (body.action === 'admin-personal-url') {
      if (typeof body.id !== 'string') return fail(h, 400, '방문자를 확인해 주세요.')
      const { data: r } = await db.from('guest_access_requests')
        .select('id,token_nonce,status').eq('id', body.id).maybeSingle()
      if (!r || r.status !== 'approved') return fail(h, 409, '승인된 방문자만 가능해요.')
      const token = await visitorSecret(r.id, r.token_nonce)
      const { data: pass } = await db.from('guest_access_passes').select('revoked_at')
        .eq('request_id', r.id).eq('access_token_hash', await sha(token)).maybeSingle()
      if (!pass || pass.revoked_at) return fail(h, 409, '사용 중지된 링크예요.')
      return output(h, 200, { url: guestUrl(req, token) })
    }
    return fail(h, 400, '알 수 없는 요청이에요.')
  } catch {
    return fail(h, 500, '요청을 처리하지 못했어요.')
  }
})
