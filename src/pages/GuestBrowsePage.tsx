import { isTransientRead, ReadFailure, retryRead } from '@/lib/retryRead'
import { Fragment, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { guestFn, supabase } from '@/lib/supabase'
import { S } from '@/styles'
import GuestRegisterForm from '@/components/GuestRegisterForm'
import GuestMyPeople from '@/components/GuestMyPeople'
import GuestReceivedInterests, { type ReceivedInterest } from '@/components/GuestReceivedInterests'
import GuestPersonSummary from '@/components/GuestPersonSummary'
import { callGuestShare } from '@/lib/guestShare'
import { parseRegistration, type Registration } from '@/lib/guestProfile'

type GuestPerson = {
  id: number
  gender: 'male' | 'female'
  is_direct: boolean
  sort_order: number
  year: string | null
  height: number | null
  location: string | null
  job: string | null
  public_ideal_type: string
  public_traits: string
  mine?: boolean
}

const errorMessage = (data: unknown, fallback: string) =>
  data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
    ? data.error : fallback

const ACCESS_STORAGE = 'dating-guest-personal-v1'
const DEVICE_STORAGE = 'dating-guest-device-v1'
// Stored as the request's referrer note when the visitor got the link from the operator.
const OPERATOR_REFERRER = '운영자 직접'
const newDeviceSecret = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('')

const VISITOR_STORAGE = 'dating-guest-visitor-v1'
const getVisitorId = () => {
  try {
    const stored = localStorage.getItem(VISITOR_STORAGE)
    if (stored && /^[0-9a-f-]{36}$/i.test(stored)) return stored
  } catch { /* Browser storage may be unavailable. */ }
  const next = crypto.randomUUID()
  try { localStorage.setItem(VISITOR_STORAGE, next) } catch { /* Private browsing. */ }
  return next
}
const isUnauthorized = (error: unknown) => {
  if (!error || typeof error !== 'object' || !('context' in error)) return false
  const response = (error as { context?: unknown }).context
  return response instanceof Response && response.status === 401
}
const isConflict = (error: unknown) => {
  if (!error || typeof error !== 'object' || !('context' in error)) return false
  const response = (error as { context?: unknown }).context
  return response instanceof Response && response.status === 409
}
const failureText = async (error: unknown, fallback: string) => {
  if (!error || typeof error !== 'object' || !('context' in error)) return fallback
  const response = (error as { context?: unknown }).context
  if (!(response instanceof Response)) return fallback
  try {
    const data: unknown = await response.clone().json()
    return errorMessage(data, fallback)
  } catch { return fallback }
}

// Optional extras never block the candidate list. Retry transient reads only.
const fetchInterests = async (deviceKey: string): Promise<ReceivedInterest[]> =>
  retryRead(async signal => {
    const result = await callGuestShare<{ interests?: ReceivedInterest[] }>(deviceKey, 'received-interests', {}, undefined, signal)
    if (!result.ok) throw new ReadFailure(result.message, isTransientRead(result.status))
    if (!Array.isArray(result.data.interests)) throw new ReadFailure('받은 관심을 불러오지 못했어요.', true)
    return result.data.interests
  })

export default function GuestBrowsePage() {

  const [people, setPeople] = useState<GuestPerson[]>([])
  const [selected, setSelected] = useState<number[]>([])
  const [genderFilter, setGenderFilter] = useState<'all' | 'male' | 'female'>('all')
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [step, setStep] = useState<'browse' | 'apply' | 'done' | 'register' | 'mine' | 'received'>('browse')
  const [registration, setRegistration] = useState<Registration | null>(null)
  const [profileBusy, setProfileBusy] = useState(false)
  const [interests, setInterests] = useState<ReceivedInterest[] | null>(null)
  const [interestsError, setInterestsError] = useState('')
  const [interestsLoading, setInterestsLoading] = useState(false)
  const [error, setError] = useState('')
  const [inviteToken, setInviteToken] = useState(() => new URLSearchParams(window.location.hash.slice(1)).get('invite') ?? '')
  const [forwardInvite, setForwardInvite] = useState('')
  const [shareUrl, setShareUrl] = useState('')
  const [shareBusy, setShareBusy] = useState(false)
  const [accessToken, setAccessToken] = useState(() => {
    const fromLink = new URLSearchParams(window.location.hash.slice(1)).get('key') ?? ''
    if (/^[0-9a-f]{64}$/.test(fromLink)) {
      try { localStorage.setItem(ACCESS_STORAGE, fromLink) } catch { /* private browser */ }
      return fromLink
    }
    try { return localStorage.getItem(ACCESS_STORAGE) ?? '' } catch { return '' }
  })
  const [deviceKey, setDeviceKey] = useState(() => {
    try { return localStorage.getItem(DEVICE_STORAGE) ?? '' } catch { return '' }
  })
  const [browserState, setBrowserState] = useState<'checking' | 'link' | 'ready'>('checking')
  const [pairCode, setPairCode] = useState('')
  const [pairingKey, setPairingKey] = useState('')
  const [approvalCode, setApprovalCode] = useState('')
  const [pairBusy, setPairBusy] = useState(false)
  const [pairNotice, setPairNotice] = useState('')
  const [needsCode, setNeedsCode] = useState(false)
  const [visitorName, setVisitorName] = useState('')
  const [referrerName, setReferrerName] = useState('')
  // Most visitors get the link from the operator directly; typing a name is only for others.
  const [fromOperator, setFromOperator] = useState(true)
  const [applicantKind, setApplicantKind] = useState<'candidate' | 'introducer'>('candidate')
  const [accessState, setAccessState] = useState<'checking' | 'pending' | 'approved' | 'rejected'>('checking')
  const [visitorId] = useState(getVisitorId)
  const [authBusy, setAuthBusy] = useState(false)
  const [linkCopied, setLinkCopied] = useState(false)
  const personalUrl = accessToken
    ? window.location.origin + '/i-need-money#key=' + encodeURIComponent(accessToken) : ''

  useEffect(() => {
    if (window.location.hash.startsWith('#key=')) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search)
    }
  }, [])

  // Received interest is only for the person themself (self or consent-link pass).
  const loadExtras = async (key: string, kind: Registration['kind'], stale: () => boolean = () => false) => {
    if (kind === 'other') {
      if (!stale()) { setInterests(null); setInterestsError(''); setInterestsLoading(false) }
      return
    }
    if (stale()) return
    setInterestsLoading(true); setInterestsError('')
    try {
      const received = await fetchInterests(key)
      if (!stale()) setInterests(received)
    } catch {
      if (!stale()) setInterestsError('받은 관심을 불러오지 못했어요. 다시 시도해 주세요.')
    } finally {
      if (!stale()) setInterestsLoading(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      setLoading(true)
      setError('')
      try {
        if (!accessToken && !deviceKey) {
          setPeople([])
          setBrowserState('checking')
          setNeedsCode(true)
          setAccessState('checking')
          return
        }
        setNeedsCode(false)
        if (accessToken) {
          // Pending visitors still keep their original request link; it cannot browse.
          const { data: status, error: statusError } = await supabase.functions.invoke(guestFn('guest-portal'), {
            body: { action: 'status', accessToken },
          })
          if (cancelled) return
          if (statusError || !status?.status) {
            try { localStorage.removeItem(ACCESS_STORAGE) } catch { /* ignored */ }
            setAccessToken('')
            setError('개인 링크를 확인하지 못했어요. 주선자에게 문의해 주세요.')
            return
          }
          if (status.status !== 'approved') {
            setAccessState(status.status === 'pending' ? 'pending' : 'rejected')
            setPeople([])
            setBrowserState('checking')
            return
          }
          setForwardInvite(typeof status.inviteToken === 'string' && /^[0-9a-f]{64}$/.test(status.inviteToken) ? status.inviteToken : '')
          setAccessState('approved')
          const { data: check, error: checkError } = await supabase.functions.invoke(guestFn('guest-share'), {
            body: { action: 'device-check', linkKey: accessToken, deviceKey },
          })
          if (cancelled) return
          if (checkError || !check?.state) throw Error(await failureText(checkError,
            errorMessage(check, '브라우저 인증 상태를 확인하지 못했어요.')))
          if (check.state === 'link') {
            setBrowserState('link')
            setPeople([])
            return
          }
          if (check.state === 'first') {
            const key = newDeviceSecret()
            const { data: claimed, error: claimError } = await supabase.functions.invoke(guestFn('guest-share'), {
              body: { action: 'device-enroll', linkKey: accessToken, deviceKey: key },
            })
            if (cancelled) return
            if (claimError || claimed?.state !== 'ready') {
              // A simultaneous first-open might have claimed the link first.
              if (isConflict(claimError)) {
                setBrowserState('link')
                setPeople([])
                return
              }
              throw Error(await failureText(claimError, errorMessage(claimed,
                '이 브라우저를 등록하지 못했어요. 다시 시도해 주세요.')))
            }
            try {
              localStorage.setItem(DEVICE_STORAGE, key)
              localStorage.removeItem(ACCESS_STORAGE)
            } catch { /* Browser may prohibit persistence. */ }
            setDeviceKey(key)
            setBrowserState('ready')
            return
          }
          if (check.state !== 'ready') throw Error('브라우저 인증 상태가 올바르지 않아요.')
        } else {
          const { data: verified, error: verifyError } = await supabase.functions.invoke(guestFn('guest-share'), {
            body: { action: 'device-verify', deviceKey },
          })
          if (cancelled) return
          if (verifyError || verified?.state !== 'ready') {
            try { localStorage.removeItem(DEVICE_STORAGE) } catch { /* ignored */ }
            setDeviceKey('')
            setPeople([])
            setNeedsCode(true)
            setAccessState('checking')
            return
          }
        }
        setBrowserState('ready')
        setAccessState('approved')
        const { data, error: invokeError } = await supabase.functions.invoke(guestFn('guest-share'), {
          body: { action: 'browse', token: 'public', accessToken: deviceKey },
        })
        if (cancelled) return
        if (isUnauthorized(invokeError)) {
          setAccessState('rejected')
          setPeople([])
        } else if (invokeError || !Array.isArray(data?.people)) {
          setError(await failureText(invokeError, errorMessage(data,
            '프로필을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.')))
        } else {
          setPeople(data.people as GuestPerson[])
          const parsed = parseRegistration(data.registration)
          setRegistration(parsed)
          setNeedsCode(false)
          setError('')
          void loadExtras(deviceKey, parsed?.kind ?? null, () => cancelled)
        }
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message
          : '연결을 확인하지 못했어요. 다시 접속해 주세요.')
      } finally { if (!cancelled) setLoading(false) }
    }
    void load()
    return () => { cancelled = true }
  }, [accessToken, deviceKey])

  useEffect(() => {
    if (!pairCode || !pairingKey) return
    let active = true
    const timer = window.setInterval(() => {
      void supabase.functions.invoke(guestFn('guest-share'), {
        body: { action: 'device-verify', deviceKey: pairingKey },
      }).then(({ data, error }) => {
        if (!active || error || data?.state !== 'ready') return
        try {
          localStorage.setItem(DEVICE_STORAGE, pairingKey)
          localStorage.removeItem(ACCESS_STORAGE)
        } catch { /* ignored */ }
        setPairCode('')
        setDeviceKey(pairingKey)
        setAccessToken('')
        setBrowserState('checking')
      })
    }, 3000)
    return () => { active = false; window.clearInterval(timer) }
  }, [pairCode, pairingKey])

  const startPairing = async () => {
    if (!accessToken || pairBusy) return
    setPairBusy(true)
    setError('')
    try {
      const key = newDeviceSecret()
      const { data, error: requestError } = await supabase.functions.invoke(guestFn('guest-share'), {
        body: { action: 'device-start', linkKey: accessToken, deviceKey: key },
      })
      if (requestError || typeof data?.code !== 'string') {
        throw Error(await failureText(requestError, errorMessage(data,
          '새 브라우저 연결을 요청하지 못했어요.')))
      }
      setPairingKey(key)
      setPairCode(data.code)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '연결번호를 만들지 못했어요.')
    } finally { setPairBusy(false) }
  }
  const approvePairing = async () => {
    if (!deviceKey || pairBusy) return
    setPairBusy(true)
    setPairNotice('')
    try {
      const { data, error: approvalError } = await supabase.functions.invoke(guestFn('guest-share'), {
        body: { action: 'device-confirm', deviceKey, code: approvalCode.replace(/\s/g, '') },
      })
      if (approvalError || data?.linked !== true) {
        throw Error(await failureText(approvalError, errorMessage(data,
          '연결번호를 확인하지 못했어요.')))
      }
      setApprovalCode('')
      setPairNotice('새 브라우저를 연결했어요. PC 화면도 곧 열려요.')
    } catch (cause) {
      setPairNotice(cause instanceof Error ? cause.message : '연결번호를 확인하지 못했어요.')
    } finally { setPairBusy(false) }
  }
  const applyAsNewVisitor = () => {
    try {
      localStorage.removeItem(ACCESS_STORAGE)
      localStorage.removeItem(DEVICE_STORAGE)
    } catch { /* Browser storage is optional. */ }
    const referral = forwardInvite || inviteToken
    setInviteToken(referral)
    setForwardInvite('')
    setShareUrl('')
    setLinkCopied(false)
    window.history.replaceState(null, '', '/i-need-money' + (referral ? '#invite=' + encodeURIComponent(referral) : ''))
    setPairCode('')
    setPairingKey('')
    setDeviceKey('')
    setAccessToken('')
    setPeople([])
    setError('')
    setNeedsCode(true)
    setBrowserState('checking')
    setAccessState('checking')
  }

  const unlock = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (authBusy || !visitorName.trim() || (!inviteToken && !fromOperator && !referrerName.trim())) return
    setAuthBusy(true)
    setError('')
    try {
      const { data, error: invokeError } = await supabase.functions.invoke(guestFn('guest-portal'), {
        body: { action: 'request', name: visitorName.trim(), kind: applicantKind,
          referrerName: fromOperator ? OPERATOR_REFERRER : referrerName.trim(), inviteToken },
      })
      if (invokeError || typeof data?.accessToken !== 'string') {
        throw new Error(await failureText(invokeError,
          errorMessage(data, '이용 신청을 저장하지 못했어요.')))
      }
      try { localStorage.setItem(ACCESS_STORAGE, data.accessToken) } catch { /* ignored */ }
      setAccessToken(data.accessToken)
      setNeedsCode(false)
      setAccessState('pending')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '신청을 저장하지 못했어요.')
    } finally { setAuthBusy(false) }
  }

  // Re-reads the list without the loading screen, so the registration flow stays on screen.
  const refreshBrowse = async () => {
    if (!deviceKey) return
    try {
      const { data, error: invokeError } = await supabase.functions.invoke(guestFn('guest-share'), {
        body: { action: 'browse', token: 'public', accessToken: deviceKey },
      })
      if (invokeError || !Array.isArray(data?.people)) return
      setPeople(data.people as GuestPerson[])
      const parsed = parseRegistration(data.registration)
      setRegistration(parsed)
      setSelected(current => current.filter(id =>
        (data.people as GuestPerson[]).some(person => person.id === id && !person.mine)))
      await loadExtras(deviceKey, parsed?.kind ?? null)
    } catch { /* The next full load will retry. */ }
  }

  // A self-registered visitor edits, hides or withdraws on their own consent page.
  const openMyProfile = async () => {
    if (!deviceKey || profileBusy) return
    setProfileBusy(true)
    setError('')
    try {
      const { data, error: invokeError } = await supabase.functions.invoke(guestFn('guest-share'), {
        body: { action: 'my-profile-link', token: 'public', accessToken: deviceKey },
      })
      if (invokeError || typeof data?.path !== 'string' || !data.path.startsWith('/consent/')) {
        setError('내 프로필을 열지 못했어요. 잠시 후 다시 시도해 주세요.')
        return
      }
      window.location.assign(data.path)
    } catch {
      setError('연결이 원활하지 않아요. 다시 시도해 주세요.')
    } finally { setProfileBusy(false) }
  }

  const toggle = (id: number) => {
    setError('')
    setSelected(current =>
      current.includes(id) ? current.filter(value => value !== id)
        : [...current, id])
  }

  const copyProfileLink = async () => {
    if (shareBusy) return
    setShareBusy(true)
    setError('')
    setShareUrl('')
    setLinkCopied(false)
    try {
      let link = personalUrl
      if (accessState !== 'pending') {
        const { data, error: shareError } = await supabase.functions.invoke(guestFn('guest-portal'), {
          body: { action: 'share-link', deviceKey },
        })
        if (shareError || typeof data?.url !== 'string') throw Error(await failureText(shareError,
          errorMessage(data, '친구 공유 링크를 가져오지 못했어요.')))
        // The sharing button must never copy the private credential.
        const url = new URL(data.url)
        if (url.origin !== window.location.origin || url.pathname !== '/i-need-money' || !/^#invite=[0-9a-f]{64}$/.test(url.hash))
          throw Error('공유 링크를 확인하지 못했어요.')
        link = url.href
      }
      if (!link) throw Error('복사할 링크가 없어요.')
      try {
        await navigator.clipboard.writeText(link)
        setLinkCopied(true)
      } catch {
        if (accessState !== 'pending') setShareUrl(link)
        setError(accessState === 'pending' ? '링크를 복사하지 못했어요. 브라우저에서 복사를 허용해 주세요.'
          : '자동 복사하지 못했어요. 표시된 주소를 길게 눌러 복사해 주세요.')
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '링크를 가져오지 못했어요.')
    } finally { setShareBusy(false) }
  }

  const submit = async () => {
    if (sending || !selected.length) return
    setSending(true)
    setError('')
    try {
      const { data, error: invokeError } = await supabase.functions.invoke(guestFn('guest-share'), {
        body: { action: 'submit', token: 'public', accessToken: deviceKey,
          personIds: selected, visitorId },
      })
      if (isUnauthorized(invokeError)) {
        try { localStorage.removeItem(DEVICE_STORAGE) } catch { /* ignore */ }
        setDeviceKey('')
        setAccessState('rejected')
        setError('이용할 수 없는 개인 링크예요. 주선자에게 문의해 주세요.')
      } else if (invokeError || !data?.submitted) {
        setError(await failureText(invokeError, errorMessage(data,
          '신청을 저장하지 못했어요. 다시 시도해 주세요.')))
      } else {
        setStep('done')
      }
    } catch {
      setError('연결이 원활하지 않아요. 다시 시도해 주세요.')
    } finally { setSending(false) }
  }

  // Direct acquaintances first, then second-degree acquaintances.
  // Grouping happens after gender filtering, so the visual separator always stays correct.
  const filteredPeople = people
    .filter(person => genderFilter === 'all' || person.gender === genderFilter)
    .sort((a, b) => Number(b.is_direct) - Number(a.is_direct)
      || (a.sort_order ?? 2147483647) - (b.sort_order ?? 2147483647)
      || a.id - b.id)

  const filterStyle = (selected: boolean, color: string, background: string) => ({
    border: `1px solid ${selected ? color : 'rgba(255,255,255,0.12)'}`,
    background: selected ? background : 'transparent',
    color: selected ? color : 'rgba(255,255,255,0.64)',
    fontSize: 12, fontWeight: 600 as const, fontFamily: 'inherit',
    padding: '8px 13px', borderRadius: 16, cursor: 'pointer',
  })

  return (
    <main style={{ minHeight: '100vh', maxWidth: 560, margin: '0 auto', padding: '32px 18px 80px',
      color: '#f1f0ff', fontFamily: "'Noto Sans KR', sans-serif" }}>
      <h1 style={{ fontSize: 24, marginBottom: 6 }}>💘 소개팅 프로필 보기</h1>
      <p style={{ color: '#a9a3c9', fontSize: 13, lineHeight: 1.8 }}>
        <span style={{ display: 'block' }}>프로필을 살펴보고 관심 있는 사람을 골라 주세요.</span>
        <span style={{ display: 'block' }}>소개 가능 여부는 주선자가 확인한 뒤 안내해 드려요.</span>
      </p>
      {needsCode ? (
        <form onSubmit={unlock} style={{ ...S.card, padding: '24px 20px', marginTop: 26 }}>
          <h2 style={{ fontSize: 18, marginTop: 0 }}>소개팅 둘러보기</h2>
          <p style={{ color: '#a9a3c9', fontSize: 12, lineHeight: 1.7, marginBottom: 20 }}>
            회원가입 없이 이용할 수 있어요. 처음 방문했다면 간단히 신청해 주세요.
          </p>
          <label htmlFor="guest-name" style={{ display: 'block', fontSize: 13, marginBottom: 7 }}>이름</label>
          <input id="guest-name" maxLength={40} autoComplete="name"
            value={visitorName} onChange={event => setVisitorName(event.target.value)}
            placeholder="운영자가 알아볼 수 있는 이름" style={S.input} />
          <label htmlFor="guest-kind" style={{ display: 'block', fontSize: 13, margin: '16px 0 7px' }}>
            이용 목적
          </label>
          <select id="guest-kind" value={applicantKind}
            onChange={event => setApplicantKind(event.target.value as 'candidate' | 'introducer')}
            style={S.input}>
            <option value="candidate">소개팅 상대를 찾고 있어요</option>
            <option value="introducer">다른 사람을 소개해 주려고 해요</option>
          </select>
          {inviteToken ? (
            <p style={{ fontSize: 12, color: '#c4b5fd', marginTop: 16 }}>
              소개 링크를 통해 오셨네요. 소개해 준 사람은 자동으로 기록돼요.
            </p>
          ) : (
            <fieldset style={{ border: 'none', padding: 0, margin: '16px 0 0' }}>
              <legend style={{ fontSize: 13, marginBottom: 7, padding: 0 }}>이 링크는 누구에게 받았나요?</legend>
              <div style={{ display: 'flex', gap: 8 }}>
                {([[true, '운영자에게 직접'], [false, '다른 사람에게']] as const).map(([value, label]) => (
                  <button key={label} type="button" aria-pressed={fromOperator === value}
                    onClick={() => setFromOperator(value)}
                    style={{ flex: 1, padding: '10px 0', borderRadius: 10, fontSize: 13,
                      fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer',
                      border: `1px solid ${fromOperator === value ? '#c4b5fd' : 'rgba(255,255,255,0.12)'}`,
                      background: fromOperator === value ? 'rgba(196,181,253,0.18)' : 'transparent',
                      color: fromOperator === value ? '#fff' : 'rgba(255,255,255,0.6)' }}>
                    {label}
                  </button>
                ))}
              </div>
              {!fromOperator && (
                <>
                  <label htmlFor="guest-referrer" style={{ display: 'block', fontSize: 13,
                    margin: '12px 0 7px' }}>소개해 준 사람</label>
                  <input id="guest-referrer" maxLength={100} value={referrerName}
                    onChange={event => setReferrerName(event.target.value)}
                    placeholder="예: 김지영 (대학교 친구)" style={S.input} />
                </>
              )}
            </fieldset>
          )}
          <p style={{ fontSize: 12, lineHeight: 1.7, color: '#a9a3c9' }}>
            입력한 이름과 소개 경로는 이용 승인과 소개팅 연결을 위해 운영자가 확인해요.
            다른 방문자에게 공개하지 않아요.
          </p>
          <p style={{ color: '#c4b5fd', fontSize: 12, fontWeight: 600,
            lineHeight: 1.75, margin: '10px 0 0' }}>
            소개팅이 잘되면 주선자에게 소소한 보답도 환영이에요 😊
          </p>
          {error && <p role="alert" style={{ color: '#f87171', fontSize: 13 }}>{error}</p>}
          <button type="submit" disabled={!visitorName.trim() || (!inviteToken && !fromOperator && !referrerName.trim()) || authBusy}
            style={{ ...S.btnPrimary, width: '100%', marginTop: 10 }}>
            {authBusy ? '신청 중...' : '이용 신청하기'}
          </button>
        </form>
      ) : browserState === 'link' ? (
        <section style={{ ...S.card, padding: 22, marginTop: 26 }}>
          <h2 style={{ fontSize: 19, marginTop: 0 }}>🔐 새 브라우저에서 접속했어요</h2>
          <p style={{ fontSize: 13, color: '#a9a3c9', lineHeight: 1.8 }}>
            본인이 다른 기기에서 이용 중이라면 기존에 사용하던 브라우저에서 연결해 주세요.
          </p>
          {pairCode ? (
            <div style={{ textAlign: 'center', margin: '16px 0' }}>
              <p style={{ fontSize: 12, color: '#c4b5fd' }}>기존 브라우저에서 아래 번호를 입력하세요 (10분 유효)</p>
              <strong style={{ fontSize: 26, letterSpacing: 3 }}>{pairCode}</strong>
              <p style={{ fontSize: 12, color: '#a9a3c9' }}>인증이 완료되면 이 화면이 자동으로 전환돼요.</p>
            </div>
          ) : (
            <button type="button" disabled={pairBusy} style={{ ...S.btnPrimary, width: '100%' }}
              onClick={() => void startPairing()}>
              {pairBusy ? '연결번호 만드는 중...' : '내 다른 브라우저 연결하기'}
            </button>
          )}
          {error && <p role="alert" style={{ fontSize: 12, color: '#f87171' }}>{error}</p>}
          <div style={{ marginTop: 22, paddingTop: 18, borderTop: '1px solid rgba(255,255,255,0.12)' }}>
            <strong style={{ fontSize: 14 }}>다른 사람이 전달한 링크인가요?</strong>
            <p style={{ fontSize: 12, color: '#a9a3c9', lineHeight: 1.8 }}>
              이 링크는 전달한 사람의 개인 링크예요. 본인 이름으로 이용 신청할 수 있어요.
            </p>
            <button type="button" className="btn-outline" style={{ width: '100%' }}
              onClick={applyAsNewVisitor}>내 이용 신청하기</button>
          </div>
        </section>
      ) : accessState === 'pending' || accessState === 'rejected' ? (
        <section style={{ ...S.card, padding: 24, marginTop: 26 }}>
          <h2 style={{ fontSize: 19 }}>
            {accessState === 'pending' ? '💌 신청을 받았어요' : '이용 신청을 확인해 주세요'}
          </h2>
          <p style={{ color: '#a9a3c9', lineHeight: 1.85, fontSize: 13, margin: '12px 0 22px' }}>
            {accessState === 'pending'
              ? '운영자가 확인하면 이 링크에서 바로 프로필을 볼 수 있어요.'
              : '현재 이 링크로는 이용할 수 없어요. 주선자에게 문의해 주세요.'}
          </p>
          {accessState === 'pending' && (
            <>
              <p style={{ color: '#c4b5fd', fontSize: 12, lineHeight: 1.85, margin: '0 0 14px' }}>
                이 링크를 보관하면 다른 브라우저에서도 승인 상태를 확인할 수 있어요.
                다른 사람에게는 전달하지 말아 주세요.
              </p>
              <button type="button" onClick={() => void copyProfileLink()}
                style={{ ...S.btnPrimary, display: 'block', width: '100%', padding: '14px 16px', fontSize: 14 }}>
                {linkCopied ? '✓ 소개팅 프로필 링크 복사 완료' : '🔗 소개팅 프로필 링크 복사'}
              </button>
              <button type="button" className="btn-outline"
                onClick={() => window.location.reload()}
                style={{ display: 'block', marginTop: 14, width: '100%', padding: '11px 14px' }}>
                승인 상태 새로고침
              </button>
            </>
          )}
        </section>
      ) : step === 'done' ? (
        <div style={{ ...S.card, textAlign: 'center', padding: '38px 20px' }}>
          <div style={{ fontSize: 40 }}>💌</div>
          <h2 style={{ fontSize: 20 }}>관심 신청을 보냈어요!</h2>
          <p style={{ color: '#a9a3c9', fontSize: 14 }}>관리자가 확인한 뒤 직접 소개를 연결할 거예요.</p>
          <p style={{ color: '#a9a3c9', fontSize: 12 }}>이 화면에서는 별도 연락처를 수집하지 않아요.</p>
          <button type="button" style={{ ...S.btnPrimary, width: '100%', marginTop: 18 }}
            onClick={() => { setSelected([]); setError(''); setStep('browse'); void refreshBrowse() }}>
            다른 프로필 더 보기
          </button>
        </div>
      ) : step === 'register' && registration?.kind ? (
        <GuestRegisterForm kind={registration.kind} deviceKey={deviceKey} visitorName={visitorName}
          onShowMyPeople={() => { setError(''); setStep('mine') }}
          onRegistered={next => { if (next) setRegistration(next); void refreshBrowse() }}
          onRefresh={() => void refreshBrowse()}
          onClose={() => { setError(''); setStep('browse') }} />
      ) : step === 'mine' && registration?.kind === 'other' ? (
        <GuestMyPeople deviceKey={deviceKey} visitorName={visitorName}
          onBack={() => { setError(''); setStep('browse') }}
          onChanged={() => void refreshBrowse()}
          onRegisterMore={registration.canRegister ? () => setStep('register') : undefined} />
      ) : step === 'received' ? (
        <GuestReceivedInterests deviceKey={deviceKey} interests={interests}
          loading={interestsLoading} loadError={interestsError}
          onBack={() => { setError(''); setStep('browse') }}
          onReload={() => loadExtras(deviceKey, registration?.kind ?? null)} />
      ) : loading ? (
        <p role="status" style={{ color: '#a9a3c9', fontSize: 13, lineHeight: 1.85,
          margin: '24px 0 26px', padding: '12px 2px' }}>프로필을 불러오는 중...</p>
      ) : step === 'apply' ? (
        <div style={{ ...S.card, padding: 20 }}>
          <button type="button" onClick={() => setStep('browse')} className="btn-icon">← 다시 선택하기</button>
          <h2 style={{ fontSize: 19 }}>💌 관심 신청하기</h2>
          <p style={{ color: '#a9a3c9', fontSize: 13 }}>
            선택한 사람 {selected.length}명에게 관심을 신청할까요?
            최초 이용 신청에 사용한 이름으로 주선자에게 전달돼요.
          </p>
          {error && <p role="alert" style={{ color: '#f87171', fontSize: 13 }}>{error}</p>}
          <button type="button" style={{ ...S.btnPrimary, width: '100%', marginTop: 12 }}
            disabled={sending} onClick={submit}>
            {sending ? '신청 중...' : '관심 신청 보내기'}
          </button>
        </div>
      ) : (
        <>
          <section style={{ margin: '22px 0 26px' }}>
            <button type="button" disabled={shareBusy} onClick={() => void copyProfileLink()}
              style={{ ...S.btnPrimary, display: 'block', width: '100%',
                padding: '14px 16px', fontSize: 14 }}>
              {shareBusy ? '공유 링크 준비 중...' : linkCopied ? '✓ 친구 공유 링크 복사 완료' : '🔗 친구에게 소개팅 링크 공유'}
            </button>
            <p style={{ fontSize: 12, color: '#a9a3c9', lineHeight: 1.85,
              margin: '10px 2px 0' }}>
              개인 인증 정보는 전달되지 않아요. 단톡방에 공유해도 각자 이용 신청하고, 소개해 준 사람은 자동 기록돼요.
            </p>
            {shareUrl && <input aria-label="친구 공유 링크" readOnly value={shareUrl}
              style={{ ...S.input, width: '100%', boxSizing: 'border-box', fontSize: 12 }} />}
          </section>
          {registration?.kind && (registration.kind === 'other'
            || registration.canRegister || registration.hasSelfProfile) && (
            <section style={{ ...S.card, padding: 16, marginBottom: 16 }}>
              {registration.kind === 'self' && registration.hasSelfProfile ? (
                <>
                  <p role="status" style={{ margin: 0, fontSize: 13, fontWeight: 700,
                    color: '#a7f3d0', lineHeight: 1.7 }}>✓ 내 프로필 등록 완료</p>
                  <button type="button" className="btn-outline" disabled={profileBusy}
                    onClick={() => void openMyProfile()}
                    style={{ display: 'block', width: '100%', padding: '12px 14px',
                      fontSize: 14, marginTop: 10 }}>
                    {profileBusy ? '여는 중...' : '✏️ 내 프로필 보기·수정'}
                  </button>
                  <p style={{ fontSize: 12, color: '#a9a3c9', lineHeight: 1.8, margin: '10px 2px 0' }}>
                    내용 수정, 공개 여부 변경, 삭제 요청을 할 수 있어요.
                  </p>
                </>
              ) : registration.canRegister ? (
                <>
                  <button type="button" className="btn-outline"
                    onClick={() => { setError(''); setStep('register') }}
                    style={{ display: 'block', width: '100%', padding: '12px 14px', fontSize: 14 }}>
                    {registration.kind === 'self' ? '✍️ 내 프로필 올리기'
                      : `✍️ 소개할 사람 올리기 (${registration.registeredCount}/${registration.limit}명 등록)`}
                  </button>
                  {registration.kind === 'other' && (
                    <button type="button" className="btn-outline"
                      onClick={() => { setError(''); setStep('mine') }}
                      style={{ display: 'block', width: '100%', padding: '12px 14px',
                        fontSize: 14, marginTop: 10 }}>
                      🙋 내가 올린 사람들 ({registration.registeredCount}명)
                    </button>
                  )}
                  <p style={{ fontSize: 12, color: '#a9a3c9', lineHeight: 1.8, margin: '10px 2px 0' }}>
                    {registration.kind === 'self'
                      ? '공개에 동의하면 프로필을 다른 참여자가 볼 수 있어요. 이름과 사진은 공개되지 않아요.'
                      : '등록한 뒤 본인이 직접 확인해야 다른 사람에게 보여요.'}
                  </p>
                </>
              ) : (
                <>
                  <p style={{ margin: 0, fontSize: 13, color: '#a9a3c9', lineHeight: 1.7 }}>
                    소개할 사람을 모두 등록했어요 ({registration.registeredCount}/{registration.limit}명)
                  </p>
                  <button type="button" className="btn-outline"
                    onClick={() => { setError(''); setStep('mine') }}
                    style={{ display: 'block', width: '100%', padding: '12px 14px',
                      fontSize: 14, marginTop: 10 }}>
                    🙋 내가 올린 사람들 ({registration.registeredCount}명)
                  </button>
                </>
              )}
            </section>
          )}
          {registration?.kind !== 'other' && (Boolean(interests?.length) || Boolean(interestsError)) && (
            <button type="button" className="btn-outline"
              onClick={() => { setError(''); setStep('received'); void loadExtras(deviceKey, registration?.kind ?? null) }}
              style={{ display: 'block', width: '100%', padding: '13px 14px', fontSize: 14,
                marginBottom: 16, textAlign: 'left' }}>
              💌 받은 관심
              {(interests ?? []).filter(item => item.response === 'pending' && !item.connected).length > 0 && (
                <span style={{ marginLeft: 8, padding: '2px 8px', borderRadius: 10, fontSize: 12,
                  fontWeight: 700, background: '#f472b6', color: '#1a1830' }}>
                  {(interests ?? []).filter(item => item.response === 'pending' && !item.connected).length}
                </span>
              )}
              <span style={{ float: 'right', color: '#c4b5fd' }}>›</span>
            </button>
          )}
          <details style={{ ...S.card, padding: 14, marginBottom: 16 }}>
            <summary style={{ fontSize: 13, cursor: 'pointer', color: '#c4b5fd' }}>
              🔐 PC·다른 브라우저 연결
            </summary>
            <p style={{ fontSize: 12, lineHeight: 1.8, color: '#a9a3c9' }}>
              PC에 표시된 9자리 연결번호를 이 브라우저에서 입력하면
              PC에서도 같은 프로필을 볼 수 있어요.
            </p>
            <input aria-label="새 브라우저 연결번호" inputMode="numeric" maxLength={11}
              value={approvalCode} onChange={event => setApprovalCode(event.target.value)}
              placeholder="9자리 연결번호" style={{ ...S.input, marginBottom: 10 }} />
            <button type="button" className="btn-outline"
              disabled={pairBusy || !/^\d{9}$/.test(approvalCode.replace(/\s/g, ''))}
              onClick={() => void approvePairing()}>새 브라우저 승인</button>
            {pairNotice && <p role="status" style={{ fontSize: 12, color: '#c4b5fd' }}>{pairNotice}</p>}
          </details>
          {error && <p role="alert" style={{ color: '#f87171', fontSize: 13,
            lineHeight: 1.85, margin: '16px 0 20px' }}>{error}</p>}
          {!error && people.length === 0 && (
            <p style={{ color: '#a9a3c9', fontSize: 13, lineHeight: 1.85,
              margin: '20px 0 26px', padding: '8px 2px' }}>현재 공개된 프로필이 없어요.</p>
          )}
          {people.length > 0 && (
            <div style={{ margin: '16px 0 14px' }}>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
                {([
                  { value: 'all', label: '전체', color: '#d8b4fe', bg: 'rgba(168,85,247,0.2)' },
                  { value: 'male', label: '남자', color: '#c7d2fe', bg: 'rgba(129,140,248,0.2)' },
                  { value: 'female', label: '여자', color: '#fbcfe8', bg: 'rgba(244,114,182,0.2)' },
                ] as const).map(option => (
                  <button type="button" key={option.value}
                    aria-pressed={genderFilter === option.value}
                    style={filterStyle(genderFilter === option.value, option.color, option.bg)}
                    onClick={() => setGenderFilter(option.value)}>{option.label}</button>
                ))}
              </div>
              <p style={{ fontSize: 12, color: '#a9a3c9', margin: '12px 0 0' }}>
                {filteredPeople.length}명 표시 · 관심 선택 {selected.length}명
              </p>
            </div>
          )}
          {people.length > 0 && filteredPeople.length === 0 && (
            <p style={{ color: '#a9a3c9', fontSize: 13 }}>선택한 조건에 맞는 프로필이 없어요.</p>
          )}
          {filteredPeople.map((p, index) => {
            const active = selected.includes(p.id)
            const sectionStart = index === 0 || filteredPeople[index - 1].is_direct !== p.is_direct
            return (
              <Fragment key={p.id}>
                {sectionStart && (
                  <section aria-label={p.is_direct ? '주선자가 직접 아는 사이' : '건너건너 아는 사이'}
                    style={{ margin: p.is_direct ? '12px 0 14px' : '28px 0 16px' }}>
                    {index > 0 && <div style={{ height: 1, background: 'rgba(196,181,253,0.3)',
                      marginBottom: 18 }} />}
                    <h2 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 7px',
                      color: '#e9d5ff' }}>
                      {p.is_direct ? '🤝 주선자가 직접 아는 사이' : '🔗 건너건너 아는 사이'}
                    </h2>
                    {!p.is_direct && (
                      <div style={{ borderLeft: '3px solid rgba(196,181,253,0.6)',
                        padding: '6px 0 6px 12px', fontSize: 12, lineHeight: 1.85,
                        color: '#c9c4df' }}>
                        <span style={{ display: 'block' }}>
                          건너건너 아는 분들은 현재 솔로 여부가 바로 업데이트되지 않을 수 있어요.
                        </span>
                        <span style={{ display: 'block' }}>
                          신청 후 주선자가 다시 확인하고 소개 가능 여부를 안내해 드려요.
                        </span>
                        <span style={{ display: 'block', marginTop: 5 }}>
                          <span style={{ display: 'block' }}>
                            소개 연결에 필요한 확인과 조율을 작은 후원으로 응원해 주셔도 좋아요 ☕
                          </span>
                          <span style={{ display: 'block' }}>
                            후원은 선택 사항이며 소개 성사와는 무관해요.
                          </span>
                        </span>
                      </div>
                    )}
                  </section>
                )}
                {p.mine ? (
                  <div style={{ display: 'block', width: '100%', marginBottom: 10, padding: '15px 12px',
                    background: 'rgba(255,255,255,0.025)', color: '#f1f0ff',
                    border: '1px dashed rgba(255,255,255,0.18)', borderRadius: 14,
                    boxSizing: 'border-box' }}>
                    <span style={{ display: 'inline-block', marginBottom: 10, padding: '2px 9px',
                      borderRadius: 10, fontSize: 11, fontWeight: 700,
                      background: 'rgba(196,181,253,0.18)', color: '#ddd6fe' }}>내가 올린 사람</span>
                    <GuestPersonSummary p={p} />
                  </div>
                ) : (
                <button type="button" onClick={() => toggle(p.id)}
                  aria-pressed={active}
                  aria-label={`${p.gender === 'male' ? '남자' : '여자'} · ${p.year ? `${p.year}년생` : '프로필'} · ${active ? '관심 선택됨' : '관심 선택하기'}`}
                  style={{ display: 'block', width: '100%', marginBottom: 10, padding: '15px 12px',
                    textAlign: 'left', fontFamily: 'inherit',
                    background: 'rgba(255,255,255,0.045)', color: '#f1f0ff',
                    border: `1px solid ${active ? '#c4b5fd' : 'rgba(255,255,255,0.12)'}`,
                    borderRadius: 14 }}>
                  <GuestPersonSummary p={p} trailing={
                    <span aria-hidden="true" style={{ justifySelf: 'end',
                      fontSize: 24, color: active ? '#f472b6' : '#a9a3c9' }}>
                      {active ? '♥' : '♡'}
                    </span>} />
                </button>
                )}
              </Fragment>
            )
          })}
          {people.length > 0 && (
            <div style={{ position: 'sticky', bottom: 16, paddingTop: 16,
              background: 'linear-gradient(transparent,#0d0b1e 40%)' }}>
              <button type="button" style={{ ...S.btnPrimary, width: '100%', padding: 15 }}
                disabled={selected.length === 0} onClick={() => { setError(''); setStep('apply') }}>
                선택한 {selected.length}명 관심 신청하기
              </button>
              <p style={{ color: '#a9a3c9', fontSize: 11, textAlign: 'center' }}>관심 있는 사람을 원하는 만큼 선택해 주세요.</p>
            </div>
          )}
        </>
      )}
    </main>
  )
}

