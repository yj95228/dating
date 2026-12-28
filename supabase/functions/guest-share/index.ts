import { createClient } from 'npm:@supabase/supabase-js@2.98.0'
import { corsHeaders as sdkCorsHeaders } from 'npm:@supabase/supabase-js@2.98.0/cors'
import webpush from 'npm:web-push@3.6.7'
import { hideMatchedProfiles } from './match-visibility.ts'
import {
  parseRegistrationConsent, parseRegistrationProfile, registrationKindFor,
  registrationManagementSummary, registrationStatus, type RegistrationKind,
} from './registration.ts'
import {
  buildReceivedInterests, introducerCanEdit, nextRateWindow, parseInterestResponse,
  parsePersonId, parseUuid, registeredPersonState, type ConsentFacts,
} from './registered-people.ts'

const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? ''
const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? ''
const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
const appUrl = Deno.env.get('APP_URL') ?? ''
const vapidPublic = Deno.env.get('VAPID_PUBLIC_KEY') ?? ''
const vapidPrivate = Deno.env.get('VAPID_PRIVATE_KEY') ?? ''
const vapidSubject = Deno.env.get('VAPID_SUBJECT') ?? ''

// Accept the configured app, production alias, and Vercel deployments belonging
// to this project/team only. Vercel shortens branch aliases above DNS label limits.
const parseOrigin = (value: string) => {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' && !(url.hostname === 'localhost' && url.protocol === 'http:')) return ''
    if (url.username || url.password || url.search || url.hash) return ''
    return url.origin
  } catch { return '' }
}
const productionOrigin = parseOrigin(appUrl)
const previewOrigin = 'https://dating-git-feat-guest-interest-push-yj95228s-projects.vercel.app'
const configuredPreviewOrigin = parseOrigin(Deno.env.get('APP_PREVIEW_URL') ?? '')
const allowedOrigins = new Set([
  productionOrigin, 'https://dating-note.vercel.app', previewOrigin, configuredPreviewOrigin,
].filter(Boolean))
const ownedPreviewHost = /^dating(?:-[a-z0-9]+)*-yj95228s-projects[.]vercel[.]app$/
const isOwnedPreviewOrigin = (value: string): boolean => {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.origin === value && !url.port
      && url.hostname.split('.')[0].length <= 63
      && ownedPreviewHost.test(url.hostname)
  } catch { return false }
}
const requestOrigin = (request: Request) => {
  const origin = request.headers.get('origin')
  return origin && (allowedOrigins.has(origin) || isOwnedPreviewOrigin(origin)) ? origin : ''
}
const cors = (request: Request): Headers => {
  // Use SDK-managed headers to support additional client preflight headers.
  const headers = new Headers(sdkCorsHeaders)
  headers.delete('Access-Control-Allow-Origin')
  headers.set('Content-Type', 'application/json')
  headers.set('Cache-Control', 'no-store')
  headers.set('Access-Control-Allow-Methods', 'POST, OPTIONS')
  headers.set('Vary', 'Origin')
  const origin = requestOrigin(request)
  if (origin) headers.set('Access-Control-Allow-Origin', origin)
  return headers
}
const response = (headers: Headers, code: number, value: unknown) =>
  new Response(JSON.stringify(value), { status: code, headers })
const failure = (headers: Headers, code: number, message: string) =>
  response(headers, code, { error: message })

const digest = async (token: string) => {
  const bytes = new TextEncoder().encode(token)
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return [...new Uint8Array(hash)].map(x => x.toString(16).padStart(2, '0')).join('')
}

const adminClient = () => createClient(supabaseUrl, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
})
const verifiedAdmin = async (request: Request) => {
  const bearer = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1]
  if (!bearer) return null
  const caller = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${bearer}` } },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  const { data: identity, error: userError } = await caller.auth.getUser(bearer)
  if (userError || !identity.user) return null
  const { data: role, error: roleError } = await caller.rpc('current_user_role')
  if (roleError || role !== 'admin') return null
  return identity.user.id
}
// The common link token can be reconstructed only on the trusted server.
// A random UUID is the public link identifier; HMAC uses the server secret and
// prevents deriving a share token from an exposed database row id.
const commonToken = async (id: string): Promise<string> => {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(serviceKey),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signed = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('guest-common-v1:' + id))
  return [...new Uint8Array(signed)].map(byte => byte.toString(16).padStart(2, '0')).join('')
}
// New 16-character links use the first 96 bits of the HMAC. Previously sent
// 22-character (128-bit) aliases and 64-character legacy URLs remain valid.
const shortCommonToken = async (id: string, bits: 96 | 128 = 96): Promise<string> => {
  const fullHex = await commonToken(id)
  const bytes = fullHex.slice(0, bits / 4).match(/.{2}/g) ?? []
  const binary = bytes.map(hex => String.fromCharCode(Number.parseInt(hex, 16))).join('')
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '')
}
// Older frontends still request the old format; preserve them until their update.
const commonUrl = async (id: string, origin: string, format: unknown) =>
  new URL(format === 'public' ? '/i-need-money' :
    format === 'short' ? '/s/' + await shortCommonToken(id) :
      '/share/' + await commonToken(id), origin).href

const isLegacyToken = (token: unknown): token is string =>
  typeof token === 'string' && /^[0-9a-f]{64}$/.test(token)
const isShortToken = (token: unknown): token is string =>
  typeof token === 'string' && /^(?:[A-Za-z0-9_-]{16}|[A-Za-z0-9_-]{22})$/.test(token)

const activeLink = async (admin: ReturnType<typeof adminClient>, token: unknown) => {
  // /share is intentionally public: the current active share record still
  // controls availability, but no secret is required to browse or apply.
  if (token === 'public') {
    const { data, error } = await admin.from('guest_share_links')
      .select('id,recipient_label,expires_at,revoked_at,token_hash')
      .eq('is_common', true).is('revoked_at', null)
      .order('created_at', { ascending: false }).limit(1).maybeSingle()
    if (error || !data || (data.expires_at && Date.parse(data.expires_at) <= Date.now())) return null
    if (await digest(await commonToken(data.id)) !== data.token_hash) return null
    return data
  }
  if (isShortToken(token)) {
    const { data, error } = await admin.from('guest_share_links')
      .select('id,recipient_label,expires_at,revoked_at')
      .eq('is_common', true).is('revoked_at', null)
      .order('created_at', { ascending: false }).limit(1).maybeSingle()
    const bits = token.length === 22 ? 128 : 96
    if (error || !data || await shortCommonToken(data.id, bits) !== token ||
        (data.expires_at && Date.parse(data.expires_at) <= Date.now())) return null
    return data
  }
  if (!isLegacyToken(token)) return null
  const { data } = await admin.from('guest_share_links')
    .select('id,recipient_label,expires_at,revoked_at')
    .eq('token_hash', await digest(token)).maybeSingle()
  if (!data || data.revoked_at || (data.expires_at && Date.parse(data.expires_at) <= Date.now())) return null
  return data
}
// Public guest access uses a shared passcode; the joke URL is never the secret.
// PBKDF2 limits offline guessing if the settings table is exposed. Sessions are
// HMAC-signed, expire in thirty days, and are invalidated by any code change.
type GuestSettings = { code_hash: string; code_salt: string; version: number }
const ACCESS_EXPIRY_SECONDS = 30 * 24 * 60 * 60
const bytesHex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
const hexBytes = (hex: string) => Uint8Array.from(hex.match(/.{2}/g) ?? [], x => Number.parseInt(x, 16))
const safeCompare = (a: string, b: string): boolean => {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}
const passwordHash = async (code: string, salt: string) => {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(code), 'PBKDF2', false, ['deriveBits'])
  const result = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: hexBytes(salt), iterations: 180000, hash: 'SHA-256' }, key, 256)
  return bytesHex(new Uint8Array(result))
}
const accessSignature = async (message: string): Promise<string> => {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(serviceKey),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signed = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode('guest-access-v1:' + message))
  return bytesHex(new Uint8Array(signed))
}
const makeAccessSession = async (version: number) => {
  const message = `1.${version}.${Math.floor(Date.now() / 1000) + ACCESS_EXPIRY_SECONDS}.${bytesHex(crypto.getRandomValues(new Uint8Array(16)))}`
  return message + '.' + await accessSignature(message)
}
const validAccessSession = async (token: unknown, settings: GuestSettings): Promise<boolean> => {
  if (typeof token !== 'string' || token.length > 250) return false
  const match = /^(1\.[0-9]{1,12}\.[0-9]{10,12}\.[0-9a-f]{32})\.([0-9a-f]{64})$/.exec(token)
  if (!match) return false
  const parts = match[1].split('.')
  const expiry = Number(parts[2])
  return Number(parts[1]) === settings.version && Number.isSafeInteger(expiry)
    && expiry > Math.floor(Date.now() / 1000)
    && expiry <= Math.floor(Date.now() / 1000) + ACCESS_EXPIRY_SECONDS
    && safeCompare(await accessSignature(match[1]), match[2])
}
const guestSettings = async (admin: ReturnType<typeof adminClient>) => {
  const { data, error } = await admin.from('guest_access_settings')
    .select('code_hash,code_salt,version').eq('id', true).maybeSingle()
  if (error) throw error
  return data as GuestSettings | null
}
const ipFingerprint = async (request: Request) => {
  // Cloudflare proxy sets the connecting IP; never trust client-supplied XFF.
  const ip = request.headers.get('cf-connecting-ip') ?? 'unidentified'
  return await digest('guest-login-ip:' + ip + ':' + serviceKey)
}
const unlockGuest = async (admin: ReturnType<typeof adminClient>, request: Request,
  headers: Headers, payload: Record<string, unknown>) => {
  const settings = await guestSettings(admin)
  if (!settings) return failure(headers, 503, '관리자가 아직 접속 코드를 설정하지 않았어요.')
  const code = typeof payload.code === 'string' ? payload.code : ''
  if (code.length < 1 || code.length > 64) return failure(headers, 400, '접속 코드를 확인해 주세요.')
  const fingerprint = await ipFingerprint(request)
  const { data: attempts, error: lookupError } = await admin.from('guest_access_attempts')
    .select('failures,locked_until').eq('fingerprint', fingerprint).maybeSingle()
  if (lookupError) return failure(headers, 503, '인증을 처리하지 못했어요.')
  const now = Date.now()
  if (attempts?.locked_until && Date.parse(attempts.locked_until) > now) {
    return failure(headers, 429, '입력 횟수가 많아요. 15분 뒤 다시 시도해 주세요.')
  }
  const candidate = await passwordHash(code, settings.code_salt)
  if (!safeCompare(candidate, settings.code_hash)) {
    const failures = (attempts?.locked_until && Date.parse(attempts.locked_until) <= now)
      ? 1 : (attempts?.failures ?? 0) + 1
    const locked_until = failures >= 5 ? new Date(now + 15 * 60 * 1000).toISOString() : null
    await admin.from('guest_access_attempts').upsert({
      fingerprint, failures, locked_until, updated_at: new Date(now).toISOString(),
    })
    return failure(headers, failures >= 5 ? 429 : 401,
      failures >= 5 ? '입력 횟수가 많아요. 15분 뒤 다시 시도해 주세요.' : '접속 코드가 맞지 않아요.')
  }
  await admin.from('guest_access_attempts').delete().eq('fingerprint', fingerprint)
  return response(headers, 200, { accessToken: await makeAccessSession(settings.version) })
}

// Only active candidates who explicitly approved the exact current public profile
// can be sent through the anonymous guest API. This check runs on every browse
// and on every interest submission (including old secret-link routes).
const CONSENT_VERSION = 'guest-profile-v4'
const MANAGEMENT_VERSION = 'guest-management-v1'
type PublicPerson = {
  id: number; gender: string; year: string | null; height: number | null;
  location: string | null; job: string | null; is_direct: boolean;
  ideal_type: string | null; note: string | null; sort_order: number | null
}
const publicProfile = (p: PublicPerson) => ({
  gender: p.gender, year: p.year, height: p.height,
  location: p.location, job: p.job, is_direct: Boolean(p.is_direct),
  public_ideal_type: p.ideal_type ?? '', public_traits: p.note ?? '',
})
const profileSignature = async (p: PublicPerson) =>
  await digest(CONSENT_VERSION + ':' + JSON.stringify(publicProfile(p)))
const approvedPeople = async (admin: ReturnType<typeof adminClient>): Promise<PublicPerson[]> => {
  const { data, error } = await admin.from('people')
    .select('id,gender,year,height,location,job,is_direct,ideal_type,note,sort_order')
    .eq('status', '활성')
    .order('is_direct', { ascending: false })
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
  if (error) throw error
  const people = (data ?? []) as PublicPerson[]
  if (!people.length) return []
  const { data: consents, error: consentError } = await admin.from('guest_profile_consents')
    .select('person_id,decision,profile_signature,consented_at,management_agreed,management_consented_at,management_consent_version,deletion_requested_at')
    .in('person_id', people.map(p => p.id))
  if (consentError) throw consentError
  const byPerson = new Map((consents ?? []).map(row => [Number(row.person_id), row]))
  const checked = await Promise.all(people.map(async p => {
    const consent = byPerson.get(p.id)
    return consent?.decision === 'approved'
      && consent.management_agreed === true
      && consent.management_consent_version === MANAGEMENT_VERSION
      && typeof consent.management_consented_at === 'string'
      && Number.isFinite(Date.parse(consent.management_consented_at))
      && consent.deletion_requested_at == null
      && typeof consent.consented_at === 'string'
      && Number.isFinite(Date.parse(consent.consented_at))
      && consent.profile_signature === await profileSignature(p) ? p : null
  }))
  return checked.filter((p): p is PublicPerson => p !== null)
}

// A candidate sees neither their own profile nor profiles of people they have
// ever matched with. Only a verified candidate link has a trusted person ID;
// anonymous/referrer visitor passes cannot be mapped to an existing candidate.
const visiblePeopleForVisitor = async (
  admin: ReturnType<typeof adminClient>, personId: number | null,
  approved?: PublicPerson[],
): Promise<PublicPerson[]> => {
  const peoplePromise = approved ? Promise.resolve(approved) : approvedPeople(admin)
  if (personId === null) return peoplePromise
  // Independent reads can overlap; a failure still blocks the entire list.
  const [people, { data: matches, error }] = await Promise.all([
    peoplePromise,
    admin.from('matches').select('male_id,female_id')
      .or(`male_id.eq.${personId},female_id.eq.${personId}`),
  ])
  // Fail closed: a database error must never expose an unfiltered list.
  if (error) throw error
  return hideMatchedProfiles(people, personId, matches ?? [])
}

// The long-lived personal link can START enrollment, but cannot browse once
// browser binding is enabled. Each browser has its own random secret.
type AccessPass = {
  id: string; person_id: number | null; request_id: string | null;
  consent_nonce: string | null; access_token_hash: string; revoked_at: string | null
}
const validSecret = (value: unknown): value is string =>
  typeof value === 'string' && /^[0-9a-f]{64}$/.test(value)

const linkPass = async (db: ReturnType<typeof adminClient>, linkKey: unknown): Promise<AccessPass | null> => {
  if (!validSecret(linkKey)) return null
  const { data, error } = await db.from('guest_access_passes')
    .select('id,person_id,request_id,consent_nonce,access_token_hash,revoked_at')
    .eq('access_token_hash', await digest(linkKey)).maybeSingle()
  if (error) throw error
  return !data?.revoked_at ? data as AccessPass : null
}
const devicePass = async (db: ReturnType<typeof adminClient>, deviceKey: unknown): Promise<AccessPass | null> => {
  if (!validSecret(deviceKey)) return null
  const { data: device, error: deviceError } = await db.from('guest_access_devices')
    .select('pass_id,revoked_at').eq('token_hash', await digest(deviceKey)).maybeSingle()
  if (deviceError) throw deviceError
  if (!device || device.revoked_at) return null
  const { data: pass, error } = await db.from('guest_access_passes')
    .select('id,person_id,request_id,consent_nonce,access_token_hash,revoked_at')
    .eq('id', device.pass_id).maybeSingle()
  if (error) throw error
  return !pass?.revoked_at ? pass as AccessPass : null
}
type Visitor = {
  passId: string; requestId: string | null; personId: number | null; name: string; kind: string
}
const passVisitor = async (db: ReturnType<typeof adminClient>, pass: AccessPass | null): Promise<Visitor | null> => {
  if (!pass) return null
  // A request pass is authorized by its approved request, also after the holder
  // registered themself and the pass got linked to that person (person_id).
  // The linked person only identifies "self" for hiding own/matched profiles.
  if (pass.request_id) {
    const { data: request, error } = await db.from('guest_access_requests')
      .select('status,visitor_name,applicant_kind').eq('id', pass.request_id)
      .eq('access_token_hash', pass.access_token_hash).maybeSingle()
    if (error) throw error
    return request?.status === 'approved'
      ? { passId: pass.id, requestId: pass.request_id,
          personId: pass.person_id ? Number(pass.person_id) : null,
          name: request.visitor_name, kind: request.applicant_kind }
      : null
  }
  if (pass.person_id) {
    const { data: consent, error: consentError } = await db.from('guest_profile_consents')
      .select('secret_nonce,management_agreed,management_consent_version,deletion_requested_at')
      .eq('person_id', pass.person_id).maybeSingle()
    if (consentError) throw consentError
    if (!consent || consent.secret_nonce !== pass.consent_nonce
        || !consent.management_agreed || consent.management_consent_version !== MANAGEMENT_VERSION
        || consent.deletion_requested_at) return null
    const { data: person, error: personError } = await db.from('people')
      .select('name').eq('id', pass.person_id).maybeSingle()
    if (personError) throw personError
    return person
      ? { passId: pass.id, requestId: null, personId: Number(pass.person_id),
          name: person.name || '기존 등록 후보', kind: 'candidate' }
      : null
  }
  return null
}
// What this pass may register. Read-only; kind and count come from the DB only.
const registrationFor = async (db: ReturnType<typeof adminClient>, visitor: Visitor) => {
  const kind = registrationKindFor({ request_id: visitor.requestId }, visitor.kind)
  if (!kind) return registrationStatus(null, 0, visitor.personId)
  const { count, error } = await db.from('people')
    .select('id', { count: 'exact', head: true }).eq('registered_by_pass_id', visitor.passId)
  if (error) throw error
  return registrationStatus(kind, count ?? 0, visitor.personId)
}
// The browse response needs both the owned IDs and an exact registration count.
// Fetch these together; keep the mutation path's registrationFor check separate.
const browseOwnership = async (db: ReturnType<typeof adminClient>, visitor: Visitor) => {
  const kind = registrationKindFor({ request_id: visitor.requestId }, visitor.kind)
  const fallback = { registration: kind ? null : registrationStatus(null, 0, visitor.personId),
    mine: new Set<number>() }
  try {
    const { data, error, count } = await db.from('people')
      .select('id', { count: 'exact' }).eq('registered_by_pass_id', visitor.passId)
    if (error) return fallback
    return {
      registration: kind && count === null ? null : registrationStatus(kind, kind ? count ?? 0 : 0, visitor.personId),
      mine: new Set((data ?? []).map(row => Number(row.id))),
    }
  } catch { return fallback }
}
// Must stay identical to hmac() in supabase/functions/guest-consent/index.ts,
// which is what validates /consent/<personId>-<code> links.
const consentLinkCode = async (personId: number, nonce: string) => {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(serviceKey),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signed = await crypto.subtle.sign('HMAC', key,
    new TextEncoder().encode('guest-consent-v1:' + personId + ':' + nonce))
  return [...new Uint8Array(signed)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 32)
}
const REGISTRATION_BURST ={ windowMs: 10 * 60 * 1000, max: 10 }
const registrationFailures: Record<string, [number, string]> = {
  'forbidden': [401, '개인 링크를 확인해 주세요.'],
  'kind-changed': [409, '이용 정보가 바뀌었어요. 새로고침한 뒤 다시 시도해 주세요.'],
  'already-registered': [409, '이미 내 프로필을 등록했어요.'],
  'limit': [409, '소개할 수 있는 인원(20명)을 모두 등록했어요.'],
  'invalid': [400, '입력한 프로필과 동의 내용을 확인해 주세요.'],
}
const personalPass = async (db: ReturnType<typeof adminClient>, token: unknown) =>
  passVisitor(db, await devicePass(db, token))

// "My people": rows whose registered_by_pass_id is this pass. This filter is
// the only ownership rule; ids sent by the client are always checked against it.
type OwnedPerson = PublicPerson & { name: string | null; status: string; created_at: string }
const ownedPeople = async (db: ReturnType<typeof adminClient>, passId: string, personId?: number) => {
  let query = db.from('people')
    .select('id,name,gender,year,height,location,job,is_direct,ideal_type,note,sort_order,status,created_at')
    .eq('registered_by_pass_id', passId)
  if (personId !== undefined) query = query.eq('id', personId)
  const { data, error } = await query
    .order('created_at', { ascending: false }).order('id', { ascending: false })
  if (error) throw error
  return (data ?? []) as OwnedPerson[]
}
const consentFacts = async (db: ReturnType<typeof adminClient>, ids: number[]) => {
  if (!ids.length) return new Map<number, NonNullable<ConsentFacts>>()
  const { data, error } = await db.from('guest_profile_consents')
    .select('person_id,decision,management_agreed,deletion_requested_at,first_viewed_at,secret_nonce')
    .in('person_id', ids)
  if (error) throw error
  return new Map((data ?? []).map(row => [Number(row.person_id),
    row as NonNullable<ConsentFacts> & { secret_nonce: string }]))
}
// Best-effort fixed window in guest_access_attempts, keyed per pass and purpose.
const PERSON_LINK_LIMIT = { windowMs: 10 * 60 * 1000, max: 30 }
const withinRateLimit = async (db: ReturnType<typeof adminClient>, purpose: string,
  passId: string, limit: { windowMs: number; max: number }) => {
  const fingerprint = await digest('guest-' + purpose + ':' + passId + ':' + serviceKey)
  const { data, error } = await db.from('guest_access_attempts')
    .select('failures,locked_until').eq('fingerprint', fingerprint).maybeSingle()
  if (error) throw error
  const now = Date.now()
  const next = nextRateWindow(data, now, limit)
  if (!next.allowed) return false
  const { error: saveError } = await db.from('guest_access_attempts').upsert({
    fingerprint, failures: next.failures, locked_until: next.locked_until,
    updated_at: new Date(now).toISOString(),
  })
  if (saveError) throw saveError
  return true
}
const myPersonFailures: Record<string, [number, string]> = {
  'not-found': [404, '내가 등록한 사람을 찾을 수 없어요.'],
  'decided': [409, '본인이 이미 동의 여부를 선택해서 이제 프로필은 본인만 수정할 수 있어요.'],
  'forbidden': [401, '개인 링크를 확인해 주세요.'],
  'invalid': [400, '이름·성별과 프로필 입력값을 확인해 주세요.'],
}
const respondFailures: Record<string, [number, string]> = {
  'not-found': [404, '응답할 관심 신청을 찾을 수 없어요.'],
  'locked': [409, '이미 연결이 진행된 신청이라 응답을 바꿀 수 없어요.'],
  'forbidden': [403, '이 관심 신청에는 응답할 수 없어요.'],
  'invalid': [400, '응답을 확인해 주세요.'],
}
// A declined interest is recorded in the admin's match history as '실패', which also
// keeps the two people out of each other's lists (hideMatchedProfiles). Changing the
// answer back to accepted removes only that automatic record. Needs a requester
// profile of the opposite gender; otherwise there is no pair to record.
const AUTO_DECLINE_NOTE = '관심 신청 거절 (자동 기록)'
const syncDeclinedMatch = async (db: ReturnType<typeof adminClient>,
  requestId: string, personId: number, answer: 'accepted' | 'declined') => {
  const { data: request, error: requestError } = await db.from('guest_interest_requests')
    .select('applicant_person_id').eq('id', requestId).maybeSingle()
  if (requestError) throw requestError
  const applicantId = request?.applicant_person_id ? Number(request.applicant_person_id) : null
  if (!applicantId || applicantId === personId) return
  const { data: pair, error: pairError } = await db.from('people')
    .select('id,gender').in('id', [applicantId, personId])
  if (pairError) throw pairError
  const applicant = pair?.find(p => Number(p.id) === applicantId)
  const chosen = pair?.find(p => Number(p.id) === personId)
  if (!applicant || !chosen || applicant.gender === chosen.gender) return
  const male_id = applicant.gender === 'male' ? applicantId : personId
  const female_id = applicant.gender === 'male' ? personId : applicantId
  const { data: existing, error: matchError } = await db.from('matches')
    .select('id,result,note').eq('male_id', male_id).eq('female_id', female_id)
  if (matchError) throw matchError
  if (answer === 'declined') {
    if (existing?.length) return
    const { error } = await db.from('matches').insert({ male_id, female_id, result: '실패', note: AUTO_DECLINE_NOTE })
    if (error) throw error
    return
  }
  const auto = (existing ?? []).filter(m => m.note === AUTO_DECLINE_NOTE && m.result === '실패')
  if (auto.length) {
    const { error } = await db.from('matches').delete().in('id', auto.map(m => m.id))
    if (error) throw error
  }
}
const pairingCode = () => {
  const bytes = crypto.getRandomValues(new Uint32Array(1))
  return String(bytes[0] % 1_000_000_000).padStart(9, '0')
}


type Subscription = { endpoint: string; keys: { p256dh: string; auth: string } }
const validSubscription = (input: unknown): input is Subscription => {
  if (!input || typeof input !== 'object') return false
  const sub = input as Partial<Subscription>
  return typeof sub.endpoint === 'string'
    && sub.endpoint.length <= 2048
    && /^https:\/\//.test(sub.endpoint)
    && typeof sub.keys?.p256dh === 'string' && sub.keys.p256dh.length <= 300
    && typeof sub.keys?.auth === 'string' && sub.keys.auth.length <= 100
}
const sendPush = async (admin: ReturnType<typeof adminClient>,
  message: { body: string; url: string } = { body: '새 관심 신청이 도착했어요.', url: '/requests' }) => {
  if (!vapidPublic || !vapidPrivate || !vapidSubject) return
  const { data: subscriptions, error } = await admin.from('guest_push_subscriptions')
    .select('endpoint,subscription').limit(100)
  if (error || !subscriptions?.length) return
  try { webpush.setVapidDetails(vapidSubject, vapidPublic, vapidPrivate) } catch { return }
  await Promise.allSettled(subscriptions.map(async sub => {
    try {
      await webpush.sendNotification(sub.subscription as Subscription,
        JSON.stringify({ title: '소개팅 주선 노트', body: message.body, url: message.url }),
        { TTL: 60 * 60 })
    } catch (error) {
      const status = (error as { statusCode?: number })?.statusCode
      if (status === 404 || status === 410) {
        await admin.from('guest_push_subscriptions').delete().eq('endpoint', sub.endpoint)
      }
    }
  }))
}

Deno.serve(async request => {
  const headers = cors(request)
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers })
  if (request.method !== 'POST') return failure(headers, 405, '지원하지 않는 요청이에요.')
  const origin = request.headers.get('origin')
  // Require the configured application origin for browser requests, including guest requests.
  if (!allowedOrigins.size || (origin && !requestOrigin(request))) return failure(headers, 403, '이 사이트 주소는 서버에 허용되지 않았어요. Preview 주소 설정을 확인해 주세요.')
  if (!supabaseUrl || !anonKey || !serviceKey) return failure(headers, 503, '서버 설정이 필요해요.')
  let payload: Record<string, unknown>
  try {
    const raw = await request.text()
    if (raw.length > 1060000) return failure(headers, 413, '요청이 너무 커요.')
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error('invalid')
    payload = parsed as Record<string, unknown>
    if (payload.action !== 'upload-introducer-photo' && raw.length > 12000)
      return failure(headers, 413, '요청이 너무 커요.')
  } catch { return failure(headers, 400, '잘못된 요청이에요.') }

  const admin = adminClient()
  try {
    if (payload.action === 'unlock') return failure(headers, 410, '이제 개인 링크로 접속해 주세요.')

    // Browser authorization is kept separate from candidate disclosure consent.
    // First-use enrollment trusts the first holder of the link: the recipient
    // should open the link before forwarding it to anyone else.
    if (payload.action === 'device-check' || payload.action === 'device-enroll'
        || payload.action === 'device-start') {
      const pass = await linkPass(admin, payload.linkKey)
      if (!await passVisitor(admin, pass)) return failure(headers, 401, '유효한 개인 링크를 확인해 주세요.')
      const bound = await devicePass(admin, payload.deviceKey)
      if (payload.action === 'device-check') {
        if (bound?.id === pass!.id) return response(headers, 200, { state: 'ready' })
        const { data, error } = await admin.from('guest_access_devices')
          .select('id').eq('pass_id', pass!.id).is('revoked_at', null).limit(1)
        if (error) throw error
        return response(headers, 200, { state: data?.length ? 'link' : 'first' })
      }
      if (!validSecret(payload.deviceKey)) return failure(headers, 400, '브라우저 인증 정보를 확인해 주세요.')
      if (payload.action === 'device-enroll') {
        const { data, error } = await admin.from('guest_access_devices')
          .select('id').eq('pass_id', pass!.id).is('revoked_at', null).limit(1)
        if (error) throw error
        if (data?.length) return failure(headers, 409, '다른 브라우저가 먼저 등록됐어요. 새 브라우저 연결을 선택해 주세요.')
        const { error: saveError } = await admin.from('guest_access_devices').insert({
          pass_id: pass!.id, token_hash: await digest(payload.deviceKey), is_primary: true,
        })
        if (saveError?.code === '23505') return failure(headers, 409, '이미 등록된 브라우저가 있어요. 연결을 선택해 주세요.')
        if (saveError) throw saveError
        return response(headers, 200, { state: 'ready' })
      }
      if (bound?.id === pass!.id) return response(headers, 200, { state: 'ready' })
      const { data: activeDevices, error: deviceError } = await admin.from('guest_access_devices')
        .select('id').eq('pass_id', pass!.id).is('revoked_at', null).limit(1)
      if (deviceError) throw deviceError
      if (!activeDevices?.length) return failure(headers, 409, '첫 브라우저 등록이 필요해요.')
      const now = new Date().toISOString()
      const { count, error: rateError } = await admin.from('guest_device_pairings')
        .select('id', { count: 'exact', head: true }).eq('pass_id', pass!.id)
        .is('used_at', null).gt('expires_at', now)
      if (rateError) throw rateError
      if ((count ?? 0) >= 3) return failure(headers, 429, '연결 요청이 많아요. 잠시 후 다시 시도해 주세요.')
      const code = pairingCode()
      const { error: pairingError } = await admin.from('guest_device_pairings').insert({
        pass_id: pass!.id, device_token_hash: await digest(payload.deviceKey),
        approval_code_hash: await digest(pass!.id + ':' + code),
        expires_at: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      })
      if (pairingError) throw pairingError
      return response(headers, 200, { state: 'link', code, expiresInSeconds: 600 })
    }

    if (payload.action === 'device-verify') {
      const pass = await devicePass(admin, payload.deviceKey)
      return response(headers, 200, { state: await passVisitor(admin, pass) ? 'ready' : 'pending' })
    }
    if (payload.action === 'device-confirm') {
      const pass = await devicePass(admin, payload.deviceKey)
      if (!await passVisitor(admin, pass)) return failure(headers, 401, '기존 인증 브라우저에서 연결해 주세요.')
      const code = payload.code
      if (typeof code !== 'string' || !/^[0-9]{9}$/.test(code)) {
        return failure(headers, 400, '9자리 연결번호를 입력해 주세요.')
      }
      const { data: pairing, error } = await admin.from('guest_device_pairings')
        .select('id,device_token_hash').eq('pass_id', pass!.id)
        .eq('approval_code_hash', await digest(pass!.id + ':' + code))
        .is('used_at', null).gt('expires_at', new Date().toISOString()).maybeSingle()
      if (error) throw error
      if (!pairing) return failure(headers, 404, '연결번호가 만료됐거나 올바르지 않아요.')
      // Consume atomically; the same pairing must never authorize two devices.
      const { data: consumed, error: useError } = await admin.from('guest_device_pairings')
        .update({ used_at: new Date().toISOString() }).eq('id', pairing.id)
        .is('used_at', null).select('id').maybeSingle()
      if (useError) throw useError
      if (!consumed) return failure(headers, 409, '이미 사용한 연결번호예요.')
      const { error: saveError } = await admin.from('guest_access_devices')
        .insert({ pass_id: pass!.id, token_hash: pairing.device_token_hash, is_primary: false })
      if (saveError) throw saveError
      return response(headers, 200, { linked: true })
    }

    const visitorAction = payload.action === 'browse' || payload.action === 'submit'
      || payload.action === 'register-profile' || payload.action === 'my-profile-link'
      || payload.action === 'my-people' || payload.action === 'my-person-link'
      || payload.action === 'update-my-person' || payload.action === 'set-my-person-active'
      || payload.action === 'upload-introducer-photo'
      || payload.action === 'received-interests' || payload.action === 'respond-interest'
    const visitor = visitorAction ? await personalPass(admin, payload.accessToken) : null
    if (visitorAction && !visitor) {
      return failure(headers, 401, '개인 링크를 확인해 주세요.')
    }

    if (payload.action === 'browse') {
      // Candidate consent, not any access link, authorizes disclosure.
      const [people, { registration, mine }] = await Promise.all([
        visiblePeopleForVisitor(admin, visitor!.personId),
        // The ownership hints may fail without affecting authorized browsing.
        browseOwnership(admin, visitor!),
      ])
      return response(headers, 200, { people: people.map(p => ({
        id: p.id, sort_order: p.sort_order, ...publicProfile(p),
        ...(mine.has(p.id) ? { mine: true } : {}),
      })), registration })
    }

    // An approved, browser-bound request visitor registers people without
    // another admin approval. Kind comes from the stored request only:
    // candidate -> 'self' (themself, once), introducer -> 'other' (up to 20).
    if (payload.action === 'register-profile') {
      const kind: RegistrationKind | null = registrationKindFor({ request_id: visitor!.requestId }, visitor!.kind)
      if (!kind) return failure(headers, 403, '이 링크로는 프로필을 등록할 수 없어요.')
      const profile = parseRegistrationProfile(payload.profile)
      if (!profile) return failure(headers, 400, '이름·성별과 프로필 입력값을 확인해 주세요.')
      let decision: 'approved' | 'declined' | null = null
      if (kind === 'self') {
        const consent = parseRegistrationConsent(payload.consent, CONSENT_VERSION)
        if (consent === 'stale-policy') {
          return failure(headers, 409, '안내 문구가 바뀌었어요. 새로고침한 뒤 다시 확인해 주세요.')
        }
        if (!consent) return failure(headers, 400, '본인 확인과 개인정보 보관·이용 동의(필수)를 확인해 주세요.')
        decision = consent.decision
      } else if (payload.consent !== undefined) {
        return failure(headers, 400, '소개하는 사람의 동의는 본인이 직접 해야 해요.')
      }
      // Friendly early answers; the RPC re-checks every limit under a row lock.
      const status = await registrationFor(admin, visitor!)
      if (!status.canRegister) {
        const [code, message] = registrationFailures[kind === 'self' ? 'already-registered' : 'limit']
        return failure(headers, code, message)
      }
      const { count: recent, error: recentError } = await admin.from('people')
        .select('id', { count: 'exact', head: true }).eq('registered_by_pass_id', visitor!.passId)
        .gte('created_at', new Date(Date.now() - REGISTRATION_BURST.windowMs).toISOString())
      if (recentError) throw recentError
      if ((recent ?? 0) >= REGISTRATION_BURST.max) {
        return failure(headers, 429, '등록이 많아요. 잠시 후 다시 시도해 주세요.')
      }
      // Sign through the exact helpers approvedPeople uses for the public list.
      const draft: PublicPerson = {
        id: 0, gender: profile.gender, year: profile.year, height: profile.height,
        location: profile.location, job: profile.job, is_direct: false,
        ideal_type: profile.ideal_type, note: profile.note, sort_order: null,
      }
      const { data, error: registerError } = await admin.rpc('register_guest_person', {
        p_pass_id: visitor!.passId,
        p_expected_kind: kind,
        p_name: profile.name,
        p_profile: publicProfile(draft),
        p_decision: decision,
        p_profile_signature: decision === 'approved' ? await profileSignature(draft) : null,
        p_consent_version: kind === 'self' ? CONSENT_VERSION : null,
        p_management_version: kind === 'self' ? MANAGEMENT_VERSION : null,
        p_management_summary: kind === 'self' ? registrationManagementSummary(profile.name) : null,
      })
      if (registerError) {
        return failure(headers, 503, '프로필을 저장하지 못했어요. 잠시 후 다시 시도하거나 주선자에게 알려주세요.')
      }
      const result = (data ?? {}) as { person_id?: number; kind?: string; registered_count?: number; error?: string }
      if (result.error || !Number.isSafeInteger(result.person_id)) {
        const [code, message] = registrationFailures[result.error ?? ''] ?? [503, '프로필을 저장하지 못했어요.']
        return failure(headers, code, message)
      }
      // Push is best effort and carries no names; registration already committed.
      try {
        await sendPush(admin, {
          body: kind === 'self' ? '새 참여자가 본인 프로필을 등록했어요.' : '소개자가 새 후보를 등록했어요.',
          url: '/people',
        })
      } catch { /* intentionally ignored */ }
      const personId = Number(result.person_id)
      return response(headers, 200, {
        registered: true, kind, personId,
        public: decision === 'approved',
        registration: registrationStatus(kind, Number(result.registered_count ?? status.registeredCount + 1),
          kind === 'self' ? personId : visitor!.personId),
      })
    }

    // Private JPEG upload: approved introducer, owned active candidate, before consent.
    // Never return the object path or a public/signed URL to a guest.
    if (payload.action === 'upload-introducer-photo') {
      const personId = parsePersonId(payload.personId)
      if (visitor!.kind !== 'introducer' || !visitor!.requestId)
        return failure(headers, 403, '소개자만 사진을 등록할 수 있어요.')
      if (!personId || payload.permissionConfirmed !== true || typeof payload.jpeg !== 'string'
          || payload.jpeg.length > 1048576 || !/^[A-Za-z0-9+/]+={0,2}$/.test(payload.jpeg))
        return failure(headers, 400, '사진과 본인 허락 여부를 확인해 주세요.')
      const [own] = await ownedPeople(admin, visitor!.passId, personId)
      if (!own) return failure(headers, 404, '내가 등록한 사람을 찾을 수 없어요.')
      const consent = (await consentFacts(admin, [personId])).get(personId) ?? null
      if (own.status !== '활성' || !introducerCanEdit(consent))
        return failure(headers, 409, '본인이 이미 확인했거나 소개가 중단된 프로필이에요. 운영자에게 사진 추가를 요청해 주세요.')
      if (!await withinRateLimit(admin, 'introducer-photo', visitor!.passId, { windowMs: 10 * 60 * 1000, max: 12 }))
        return failure(headers, 429, '사진 등록이 많아요. 잠시 후 다시 시도해 주세요.')
      let bytes: Uint8Array
      try { bytes = Uint8Array.from(atob(payload.jpeg), c => c.charCodeAt(0)) }
      catch { return failure(headers, 400, '사진을 확인해 주세요.') }
      if (bytes.length < 5 || bytes.length > 786432 || bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255
          || bytes[bytes.length - 2] !== 255 || bytes[bytes.length - 1] !== 217)
        return failure(headers, 400, 'JPG 사진만 등록할 수 있어요.')
      const path = personId + '/' + crypto.randomUUID() + '.jpg'
      const bucket = admin.storage.from('introducer-photos')
      const { error: uploadError } = await bucket.upload(path, bytes, { contentType: 'image/jpeg', upsert: false, cacheControl: '0' })
      if (uploadError) return failure(headers, 503, '사진을 저장하지 못했어요. 다시 시도해 주세요.')
      const { data, error: appendError } = await admin.rpc('append_guest_introducer_photo', {
        p_pass_id: visitor!.passId, p_person_id: personId, p_path: path,
      })
      const result = (data ?? {}) as { updated?: boolean; error?: string }
      if (appendError || !result.updated) {
        // A transport failure may occur after the DB committed. Delete only when known unlinked.
        if (!appendError && result.error) await bucket.remove([path])
        else {
          const { data: check, error: checkError } = await admin.from('people').select('photos').eq('id', personId).maybeSingle()
          if (!checkError && !check?.photos?.includes('private-photo:' + path)) await bucket.remove([path])
          if (!checkError && check?.photos?.includes('private-photo:' + path)) return response(headers, 200, { uploaded: true })
        }
        return failure(headers, result.error === 'decided' ? 409 : 503,
          result.error === 'decided' ? '본인이 이미 확인했어요. 운영자에게 사진 추가를 요청해 주세요.' : '사진을 등록하지 못했어요.')
      }
      return response(headers, 200, { uploaded: true })
    }

    // A visitor edits or withdraws their own profile through the existing consent
    // page. The pass's person is trusted: it is set only by the visitor's own
    // registration or by the admin linking the visitor to that person.
    if (payload.action === 'my-profile-link') {
      const denied = () => failure(headers, 403, '이 링크로 수정할 수 있는 내 프로필이 없어요.')
      if (!visitor!.requestId || visitor!.personId === null) return denied()
      const { data: own, error: ownError } = await admin.from('people').select('id')
        .eq('id', visitor!.personId).maybeSingle()
      if (ownError) throw ownError
      if (!own) return denied()
      const { data: consent, error: consentError } = await admin.from('guest_profile_consents')
        .select('secret_nonce').eq('person_id', own.id).maybeSingle()
      if (consentError) throw consentError
      if (!consent?.secret_nonce) return denied()
      return response(headers, 200, {
        path: '/consent/' + own.id + '-' + await consentLinkCode(Number(own.id), consent.secret_nonce),
      })
    }

    // People this pass registered, newest first. No photos, no match history.
    if (payload.action === 'my-people') {
      const people = await ownedPeople(admin, visitor!.passId)
      const consents = await consentFacts(admin, people.map(p => Number(p.id)))
      const listed = people.length
        ? new Set((await approvedPeople(admin)).map(p => p.id)) : new Set<number>()
      return response(headers, 200, { people: people.map(p => {
        const consent = consents.get(Number(p.id)) ?? null
        return {
          id: Number(p.id), name: p.name ?? '', ...publicProfile(p),
          status: p.status, createdAt: p.created_at,
          editable: introducerCanEdit(consent),
          state: registeredPersonState(p.status, consent, listed.has(Number(p.id))),
        }
      }) })
    }

    // Consent link of one registered person, to forward to that person.
    if (payload.action === 'my-person-link') {
      const personId = parsePersonId(payload.personId)
      if (!personId) return failure(headers, 400, '대상을 확인해 주세요.')
      const [own] = await ownedPeople(admin, visitor!.passId, personId)
      if (!own) return failure(headers, 404, '내가 등록한 사람을 찾을 수 없어요.')
      const consent = (await consentFacts(admin, [personId])).get(personId) as
        { secret_nonce?: string } | undefined
      if (!consent?.secret_nonce) return failure(headers, 404, '이 사람의 동의 링크가 아직 없어요. 주선자에게 알려주세요.')
      if (!await withinRateLimit(admin, 'person-link', visitor!.passId, PERSON_LINK_LIMIT)) {
        return failure(headers, 429, '요청이 많아요. 잠시 후 다시 시도해 주세요.')
      }
      return response(headers, 200, {
        path: '/consent/' + personId + '-' + await consentLinkCode(personId, consent.secret_nonce),
        // The introducer's own request name, for the share message they send.
        fromName: visitor!.name,
      })
    }

    // Correct a registered person's profile until that person decides; the
    // RPC re-checks ownership and the pending state under row locks.
    if (payload.action === 'update-my-person') {
      const personId = parsePersonId(payload.personId)
      if (!personId) return failure(headers, 400, '대상을 확인해 주세요.')
      const profile = parseRegistrationProfile(payload.profile)
      if (!profile) return failure(headers, 400, '이름·성별과 프로필 입력값을 확인해 주세요.')
      const draft: PublicPerson = {
        id: personId, gender: profile.gender, year: profile.year, height: profile.height,
        location: profile.location, job: profile.job, is_direct: false,
        ideal_type: profile.ideal_type, note: profile.note, sort_order: null,
      }
      const { data, error: updateError } = await admin.rpc('update_guest_registered_person', {
        p_pass_id: visitor!.passId, p_person_id: personId,
        p_name: profile.name, p_profile: publicProfile(draft),
      })
      if (updateError) return failure(headers, 503, '프로필을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.')
      const result = (data ?? {}) as { updated?: boolean; error?: string }
      if (result.error || !result.updated) {
        const [code, message] = myPersonFailures[result.error ?? ''] ?? [503, '프로필을 저장하지 못했어요.']
        return failure(headers, code, message)
      }
      return response(headers, 200, { updated: true, personId })
    }

    // Pause or resume introducing a registered person. Any other status the
    // admin set (e.g. '휴식중') is left alone.
    if (payload.action === 'set-my-person-active') {
      const personId = parsePersonId(payload.personId)
      if (!personId || typeof payload.active !== 'boolean') return failure(headers, 400, '대상과 상태를 확인해 주세요.')
      const status = payload.active ? '활성' : '비활성'
      const { data: changed, error: updateError } = await admin.from('people')
        .update({ status }).eq('id', personId).eq('registered_by_pass_id', visitor!.passId)
        .in('status', ['활성', '비활성']).select('id,status').maybeSingle()
      if (updateError) throw updateError
      if (!changed) {
        const [own] = await ownedPeople(admin, visitor!.passId, personId)
        if (!own) return failure(headers, 404, '내가 등록한 사람을 찾을 수 없어요.')
        return failure(headers, 409, '주선자가 상태를 따로 정해 두어서 바꿀 수 없어요. 주선자에게 문의해 주세요.')
      }
      return response(headers, 200, { personId, status: changed.status })
    }

    // Interest others sent to my own candidate profile (self-registered or
    // consent-link pass). Only the person themself sees and answers it; an
    // introducer never sees interest sent to the people they registered.
    // The requester is never identified; only an already-public profile is shown.
    if (payload.action === 'received-interests') {
      const registeredNames = new Map<number, string>()
      if (visitor!.personId === null) return response(headers, 200, { interests: [] })
      const ids = [visitor!.personId]
      const { data: choices, error: choiceError } = await admin.from('guest_interest_choices')
        .select('request_id,person_id,response').in('person_id', ids).limit(1000)
      if (choiceError) throw choiceError
      const requestIds = [...new Set((choices ?? []).map(c => String(c.request_id)))]
      const { data: requests, error: requestError } = requestIds.length
        ? await admin.from('guest_interest_requests')
          .select('id,applicant_kind,applicant_person_id,status,created_at')
          .in('id', requestIds).neq('status', 'closed')
        : { data: [], error: null }
      if (requestError) throw requestError
      const publicProfiles = new Map((await approvedPeople(admin))
        .map(p => [p.id, publicProfile(p) as Record<string, unknown>]))
      return response(headers, 200, { interests: buildReceivedInterests({
        choices: choices ?? [], requests: requests ?? [],
        selfPersonId: visitor!.personId, registeredNames, publicProfiles,
      }) })
    }

    if (payload.action === 'respond-interest') {
      const requestId = parseUuid(payload.requestId)
      const personId = parsePersonId(payload.personId)
      const answer = parseInterestResponse(payload.response)
      if (!requestId || !personId || !answer) return failure(headers, 400, '응답을 확인해 주세요.')
      // Only the person themself answers; introducers cannot answer for others.
      if (visitor!.personId === null || personId !== visitor!.personId) {
        return failure(headers, 403, '이 관심 신청에는 응답할 수 없어요.')
      }
      const { data, error: respondError } = await admin.rpc('respond_guest_interest', {
        p_request_id: requestId, p_person_id: personId, p_response: answer,
        p_responded_by: 'person', p_pass_id: visitor!.passId,
      })
      if (respondError) return failure(headers, 503, '응답을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.')
      const result = (data ?? {}) as { changed?: boolean; response?: string; error?: string }
      if (result.error || typeof result.changed !== 'boolean') {
        const [code, message] = respondFailures[result.error ?? ''] ?? [503, '응답을 저장하지 못했어요.']
        return failure(headers, code, message)
      }
      if (result.changed) {
        // Best effort: the answer is already saved even if the history update fails.
        try { await syncDeclinedMatch(admin, requestId, personId, answer) } catch { /* ignored */ }
        try { await sendPush(admin, { body: '관심 신청에 응답이 도착했어요.', url: '/requests' }) }
        catch { /* intentionally ignored */ }
      }
      return response(headers, 200, { requestId, personId, response: answer, changed: result.changed })
    }

    if (payload.action === 'submit') {
      const link = await activeLink(admin, 'public')
      if (!link) return failure(headers, 503, '관리자가 소개팅 목록 링크를 준비해야 해요.')
      const nickname = visitor!.name.slice(0, 30)
      const kind = visitor!.kind
      const personIds = payload.personIds
      if (!Array.isArray(personIds) || !personIds.length || personIds.length > 500 ||
          !personIds.every((id: unknown) => Number.isSafeInteger(id) && Number(id) > 0) ||
          new Set(personIds).size !== personIds.length) {
        return failure(headers, 400, '닉네임과 관심 후보를 확인해 주세요.')
      }
      // Interest is always sent by the person themself, never on someone's behalf.
      const applicantPersonId = visitor!.personId
      const approved = await approvedPeople(admin)
      // Deduplicate only identical submissions from the same browser; the
      // public URL remains shared and has no total submission quota.
      const visitorId = typeof payload.visitorId === 'string'
        && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(payload.visitorId)
        ? payload.visitorId.toLowerCase() : null
      const submissionFingerprint = visitorId
        ? await accessSignature('interest-dedupe-v1:' + JSON.stringify([
            link.id, visitorId, nickname.toLowerCase().replace(/\s+/g, ' ').trim(),
            kind, [...personIds].sort((a, b) => Number(a) - Number(b)),
          ]))
        : null
      // Old frontends without a visitor ID still work with null fingerprint.
      // The applicant's own profile and their matched partners are not selectable.
      const approvedIds = new Set((await visiblePeopleForVisitor(admin, applicantPersonId, approved)).map(p => p.id))
      if (!personIds.every((id: number) => approvedIds.has(id))) {
        return failure(headers, 400, '현재 선택할 수 없는 후보가 있어요. 목록을 새로고침해 주세요.')
      }
      const { data: created, error: insertError } = await admin.from('guest_interest_requests')
        .insert({ link_id: link.id, nickname, applicant_kind: kind,
          applicant_person_id: applicantPersonId,
          submission_fingerprint: submissionFingerprint }).select('id').single()
      if (insertError?.code === '23505' && submissionFingerprint) {
        return failure(headers, 409, '이미 같은 내용으로 신청했어요. 다른 후보를 선택해 주세요.')
      }
      if (insertError || !created) return failure(headers, 503, '신청을 저장하지 못했어요.')
      const { error: choicesError } = await admin.from('guest_interest_choices').insert(
        personIds.map(personId => ({ request_id: created.id, person_id: personId }))
      )
      if (choicesError) {
        await admin.from('guest_interest_requests').delete().eq('id', created.id)
        return failure(headers, 503, '신청을 저장하지 못했어요.')
      }
      // Push is best effort; successful submissions must not fail if push fails.
      try { await sendPush(admin) } catch { /* intentionally ignored */ }
      return response(headers, 200, { submitted: true })
    }

    const actorId = await verifiedAdmin(request)
    if (!actorId) return failure(headers, 403, '관리자 로그인 후 사용할 수 있어요.')

    // Administrator-only read-only snapshot of the same consent-checked public profiles.
    if (payload.action === 'admin-preview') {
      const people = await approvedPeople(admin)
      return response(headers, 200, { people: people.map(p => ({
        id: p.id, sort_order: p.sort_order, ...publicProfile(p),
      })) })
    }

    // Administrator-only labels for people registered by visitors, keyed by
    // people.registered_by_pass_id (the admin reads that column via RLS).
    if (payload.action === 'admin-registrants') {
      const { data: owned, error: ownedError } = await admin.from('people')
        .select('registered_by_pass_id').not('registered_by_pass_id', 'is', null)
      if (ownedError) return failure(headers, 503, '등록한 사람 정보를 불러오지 못했어요.')
      const passIds = [...new Set((owned ?? []).map(row => String(row.registered_by_pass_id)))]
      if (!passIds.length) return response(headers, 200, { registrants: {} })
      const { data: passes, error: passError } = await admin.from('guest_access_passes')
        .select('id,request_id,revoked_at').in('id', passIds)
      if (passError) return failure(headers, 503, '등록한 사람 정보를 불러오지 못했어요.')
      const requestIds = (passes ?? []).map(p => p.request_id).filter((id): id is string => Boolean(id))
      const { data: requests, error: requestError } = requestIds.length
        ? await admin.from('guest_access_requests')
          .select('id,visitor_name,applicant_kind,referrer_id,referrer_note').in('id', requestIds)
        : { data: [], error: null }
      if (requestError) return failure(headers, 503, '등록한 사람 정보를 불러오지 못했어요.')
      const referrerIds = [...new Set((requests ?? []).map(r => r.referrer_id)
        .filter((id): id is string => Boolean(id)))]
      const { data: referrers, error: referrerError } = referrerIds.length
        ? await admin.from('guest_referrers').select('id,name').in('id', referrerIds)
        : { data: [], error: null }
      if (referrerError) return failure(headers, 503, '등록한 사람 정보를 불러오지 못했어요.')
      const requestById = new Map((requests ?? []).map(r => [r.id, r]))
      const referrerById = new Map((referrers ?? []).map(r => [r.id, r.name]))
      const registrants: Record<string, unknown> = {}
      for (const pass of passes ?? []) {
        const request = pass.request_id ? requestById.get(pass.request_id) : undefined
        registrants[pass.id] = {
          request_id: pass.request_id,
          visitor_name: request?.visitor_name ?? null,
          applicant_kind: request?.applicant_kind ?? null,
          referrer_name: request?.referrer_id ? referrerById.get(request.referrer_id) ?? null : null,
          referrer_note: request?.referrer_note ?? null,
          revoked_at: pass.revoked_at,
        }
      }
      return response(headers, 200, { registrants })
    }

    // Reset only while the request is open; the RPC clears the exact automatic failure atomically.
    if (payload.action === 'admin-reset-interest-response') {
      const requestId = parseUuid(payload.requestId)
      const personId = parsePersonId(payload.personId)
      if (!requestId || !personId) return failure(headers, 400, '응답을 확인해 주세요.')
      const { data, error } = await admin.rpc('reset_guest_interest_response', {
        p_request_id: requestId, p_person_id: personId,
      })
      if (error) return failure(headers, 503, '응답을 취소하지 못했어요. 잠시 후 다시 시도해 주세요.')
      const result = (data ?? {}) as { changed?: boolean; error?: string }
      if (result.error || typeof result.changed !== 'boolean') {
        const [code, message] = respondFailures[result.error ?? ''] ?? [503, '응답을 취소하지 못했어요.']
        return failure(headers, code, message)
      }
      return response(headers, 200, { requestId, personId, response: 'pending', changed: result.changed })
    }

    // Administrator answers for a chosen person (e.g. nobody reachable owns them).
    if (payload.action === 'admin-respond-interest') {
      const requestId = parseUuid(payload.requestId)
      const personId = parsePersonId(payload.personId)
      const answer = parseInterestResponse(payload.response)
      if (!requestId || !personId || !answer) return failure(headers, 400, '응답을 확인해 주세요.')
      const { data, error: respondError } = await admin.rpc('respond_guest_interest', {
        p_request_id: requestId, p_person_id: personId, p_response: answer,
        p_responded_by: 'admin', p_pass_id: null,
      })
      if (respondError) return failure(headers, 503, '응답을 저장하지 못했어요. 마이그레이션 적용 상태를 확인해 주세요.')
      const result = (data ?? {}) as { changed?: boolean; error?: string }
      if (result.error || typeof result.changed !== 'boolean') {
        const [code, message] = respondFailures[result.error ?? ''] ?? [503, '응답을 저장하지 못했어요.']
        return failure(headers, code, message)
      }
      if (result.changed) {
        try { await syncDeclinedMatch(admin, requestId, personId, answer) } catch { /* ignored */ }
      }
      return response(headers, 200, { requestId, personId, response: answer, changed: result.changed })
    }

    if (payload.action === 'get-access-status') {
      return response(headers, 200, { configured: Boolean(await guestSettings(admin)) })
    }
    if (payload.action === 'set-access-code') {
      const code = typeof payload.code === 'string' ? payload.code.trim() : ''
      if (code.length < 8 || code.length > 64) {
        return failure(headers, 400, '접속 코드는 8~64글자로 설정해 주세요.')
      }
      const before = await guestSettings(admin)
      const code_salt = bytesHex(crypto.getRandomValues(new Uint8Array(16)))
      const code_hash = await passwordHash(code, code_salt)
      const { error } = await admin.from('guest_access_settings')
        .upsert({ id: true, code_salt, code_hash,
          version: (before?.version ?? 0) + 1, updated_at: new Date().toISOString() })
      if (error) return failure(headers, 503, '접속 코드를 저장하지 못했어요.')
      return response(headers, 200, { configured: true })
    }

    if (payload.action === 'get-common-link') {
      const { data: existing, error } = await admin.from('guest_share_links')
        .select('id,token_hash,revoked_at').eq('is_common', true).is('revoked_at', null)
        .order('created_at', { ascending: false }).limit(1).maybeSingle()
      if (error) return failure(headers, 503, '소개팅 링크를 조회하지 못했어요.')
      if (!existing) return response(headers, 200, { url: null })
      const token = await commonToken(existing.id)
      if (await digest(token) !== existing.token_hash) {
        return failure(headers, 503, '공유 링크 검증에 실패했어요. 관리자가 링크를 재발급해야 해요.')
      }
      return response(headers, 200, {
        url: await commonUrl(existing.id, requestOrigin(request) || productionOrigin || previewOrigin, payload.format),
      })
    }

    if (payload.action === 'create-common-link' || payload.action === 'rotate-common-link') {
      const rotating = payload.action === 'rotate-common-link'
      const { data: existing, error: readError } = await admin.from('guest_share_links')
        .select('id,token_hash').eq('is_common', true).is('revoked_at', null)
        .order('created_at', { ascending: false }).limit(1).maybeSingle()
      if (readError) return failure(headers, 503, '공유 링크 상태를 조회하지 못했어요.')
      if (existing && !rotating) {
        return response(headers, 200, {
          url: await commonUrl(existing.id, requestOrigin(request) || productionOrigin || previewOrigin, payload.format),
        })
      }
      if (!existing && rotating) return failure(headers, 409, '기존 소개팅 링크가 없어요. 먼저 생성해 주세요.')
      const id = crypto.randomUUID()
      const token = await commonToken(id)
      // On rotation revoke first to satisfy the unique active-link constraint.
      // Revocation is reversible if insertion fails, while old interest history stays intact.
      if (existing) {
        const { error: revokeError } = await admin.from('guest_share_links')
          .update({ revoked_at: new Date().toISOString() }).eq('id', existing.id).is('revoked_at', null)
        if (revokeError) return failure(headers, 503, '이전 링크를 중지하지 못했어요.')
      }
      const { error: insertError } = await admin.from('guest_share_links').insert({
        id, token_hash: await digest(token), recipient_label: '소개팅 링크',
        created_by: actorId, is_common: true, expires_at: null,
      })
      if (insertError) {
        if (existing) await admin.from('guest_share_links').update({ revoked_at: null }).eq('id', existing.id)
        return failure(headers, 503, '소개팅 링크를 생성하지 못했어요.')
      }
      // Invalidate earlier per-recipient share links after the replacement exists.
      // Do not delete links: saved interest requests still reference them.
      await admin.from('guest_share_links').update({ revoked_at: new Date().toISOString() })
        .eq('is_common', false).is('revoked_at', null)
      return response(headers, 200, {
        url: await commonUrl(id, requestOrigin(request) || productionOrigin || previewOrigin, payload.format),
      })
    }

    if (payload.action === 'push-key') {
      if (!vapidPublic || !vapidPrivate || !vapidSubject) {
        return failure(headers, 503, '푸시 알림 서버 키가 아직 설정되지 않았어요.')
      }
      return response(headers, 200, { publicKey: vapidPublic })
    }

    if (payload.action === 'subscribe') {
      if (!validSubscription(payload.subscription)) return failure(headers, 400, '유효하지 않은 알림 구독이에요.')
      const sub = payload.subscription
      const { error } = await admin.from('guest_push_subscriptions')
        .upsert({ endpoint: sub.endpoint, owner_id: actorId, subscription: sub })
      if (error) return failure(headers, 503, '알림 구독을 저장하지 못했어요.')
      return response(headers, 200, { subscribed: true })
    }

    if (payload.action === 'unsubscribe') {
      const endpoint = payload.endpoint
      if (typeof endpoint !== 'string' || endpoint.length > 2048) return failure(headers, 400, '잘못된 구독이에요.')
      await admin.from('guest_push_subscriptions').delete().eq('owner_id', actorId).eq('endpoint', endpoint)
      return response(headers, 200, { unsubscribed: true })
    }
    return failure(headers, 400, '알 수 없는 요청이에요.')
  } catch {
    // Do not leak person data, tokens or server errors.
    return failure(headers, 500, '요청을 처리하지 못했어요. 다시 시도해 주세요.')
  }
})

