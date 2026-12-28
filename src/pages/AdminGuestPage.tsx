import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useData } from '@/hooks/useData'
import { guestFn, supabase } from '@/lib/supabase'
import { loadGuestInterestCounts } from '@/lib/guestInterestCounts'
import { isTransientRead, ReadFailure, retryRead } from '@/lib/retryRead'
import { getPersonDisplayName } from '@/constants'
import { S } from '@/styles'

type RequestStatus = 'new' | 'checking' | 'connected' | 'closed'
type RequestTab = 'pending' | 'connected' | 'closed' | 'all'
interface Interest {
  id: string
  nickname: string
  applicant_kind: 'candidate' | 'introducer'
  applicant_person_id: number | null
  status: RequestStatus
  created_at: string
}
interface Choice {
  request_id: string; person_id: number
  response: 'pending' | 'accepted' | 'declined'
  responded_at: string | null
  responded_by: 'person' | 'admin' | null
}
const choiceStatus = (choice: Choice) => {
  if (choice.response === 'pending') return '응답 대기'
  return choice.response === 'accepted' ? '수락' : '거절'
}
type AccessRequest = {
  id: string; visitor_name: string; applicant_kind: 'candidate' | 'introducer'
  referrer_id: string | null; referrer_note: string | null
  status: 'pending' | 'approved' | 'rejected'; created_at: string
  person_id?: number | null; pass_id?: string | null; active?: boolean
}
type Referrer = { id: string; name: string; url: string; revoked_at: string | null; owner_pass_id?: string | null }
const portalInvoke = async (body: Record<string, unknown>) => {
  const { data, error } = await supabase.functions.invoke(guestFn('guest-portal'), { body })
  if (error || data?.error) {
    let message = typeof data?.error === 'string' ? data.error : '서버 요청에 실패했어요.'
    const context = error?.context
    if (context instanceof Response) {
      try { const payload = await context.clone().json(); if (payload?.error) message = payload.error }
      catch { /* use fallback */ }
    }
    throw Error(message)
  }
  return data as Record<string, unknown>
}

const statuses = [
  { value: 'new', label: '신규' },
  { value: 'checking', label: '확인 중' },
  { value: 'connected', label: '소개 완료' },
  { value: 'closed', label: '종료' },
] as const

const statusLabels: Record<RequestStatus, string> = {
  new: '신규',
  checking: '확인 중',
  connected: '소개 완료',
  closed: '종료',
}
const statusColors: Record<RequestStatus, string> = {
  new: '#f9a8d4',
  checking: '#fcd34d',
  connected: '#6ee7b7',
  closed: '#a9a3c9',
}
const PAGE_SIZE = 20

export default function AdminGuestPage() {
  const navigate = useNavigate()
  const { people, matches, addMatch, refetch, registrants, canManage } = useData()
  const [requests, setRequests] = useState<Interest[]>([])
  const [choices, setChoices] = useState<Choice[]>([])
  const [accessRequests, setAccessRequests] = useState<AccessRequest[]>([])
  const [referrers, setReferrers] = useState<Referrer[]>([])
  const [referrerDraft, setReferrerDraft] = useState('')
  const [issuedUrl, setIssuedUrl] = useState('')
  const [accessReloadKey, setAccessReloadKey] = useState(0)
  const [tab, setTab] = useState<RequestTab>('pending')
  const [page, setPage] = useState(0)
  const [total, setTotal] = useState(0)
  const [counts, setCounts] = useState<Record<RequestStatus, number>>({
    new: 0, checking: 0, connected: 0, closed: 0,
  })
  const [reloadKey, setReloadKey] = useState(0)
  const [listLoading, setListLoading] = useState(true)
  const [listError, setListError] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    if (!canManage) return
    let cancelled = false
    const refreshCounts = async () => {
      try {
        const next = await loadGuestInterestCounts(supabase)
        if (!cancelled && next) setCounts(next)
      } catch { /* Keep the previous totals on a transient request failure. */ }
    }
    void refreshCounts()
    return () => { cancelled = true }
  }, [canManage, reloadKey])

  useEffect(() => {
    if (!canManage) return
    let cancelled = false
    const controller = new AbortController()
    setListLoading(true)
    setListError('')
    const load = async () => {
      const { loaded, loadedChoices, count } = await retryRead(async signal => {
      let query = supabase.from('guest_interest_requests')
        .select('id,nickname,applicant_kind,applicant_person_id,status,created_at', { count: 'exact' })
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
      if (tab === 'pending') query = query.in('status', ['new', 'checking'])
      else if (tab !== 'all') query = query.eq('status', tab)
      const { data, error: queryError, count, status } = await query.range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE - 1).abortSignal(signal)
      if (queryError) throw new ReadFailure('신청 목록을 불러오지 못했어요.', isTransientRead(status, queryError.code))
      const loaded = (data ?? []) as Interest[]
      let loadedChoices: Choice[] = []
      if (loaded.length) {
        const result = await supabase.from('guest_interest_choices')
          .select('request_id,person_id,response,responded_at,responded_by').in('request_id', loaded.map(req => req.id)).abortSignal(signal)
        if (result.error) throw new ReadFailure('신청 응답을 불러오지 못했어요.', isTransientRead(result.status, result.error.code))
        loadedChoices = (result.data ?? []) as Choice[]
      }
        return { loaded, loadedChoices, count }
      }, { signal: controller.signal })
      if (cancelled) return
      setTotal(count ?? 0)
      setRequests(prev => page === 0 ? loaded :
        [...prev, ...loaded.filter(req => !prev.some(previous => previous.id === req.id))])
      setChoices(prev => page === 0 ? loadedChoices : [...prev.filter(choice => !loaded.some(req => req.id === choice.request_id)), ...loadedChoices])
    }
    void load().catch(err => {
      if (!cancelled) setListError(err instanceof Error ? err.message : '신청 목록을 불러오지 못했어요.')
    }).finally(() => { if (!cancelled) setListLoading(false) })
    return () => { cancelled = true; controller.abort() }
  }, [canManage, tab, page, reloadKey])

  useEffect(() => {
    if (!canManage) return
    let active = true
    void portalInvoke({ action: 'admin-list' }).then(data => {
      if (!active) return
      setAccessRequests(Array.isArray(data.requests) ? data.requests as AccessRequest[] : [])
      setReferrers(Array.isArray(data.referrers) ? data.referrers as Referrer[] : [])
    }).catch(err => {
      if (active) setError(err instanceof Error ? err.message : '접속 신청 목록을 확인하지 못했어요.')
    })
    return () => { active = false }
  }, [canManage, accessReloadKey])

  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setError('')
    setNotice('')
    try { await action() }
    catch (err) { setError(err instanceof Error ? err.message : '처리하지 못했어요.') }
    finally { setBusy(false) }
  }
  const refreshAccess = () => setAccessReloadKey(value => value + 1)
  const addReferrer = () => run(async () => {
    if (!referrerDraft.trim()) throw Error('중간 주선자 이름을 입력해 주세요.')
    const data = await portalInvoke({ action: 'admin-add-introducer', name: referrerDraft.trim() })
    if (typeof data.url !== 'string') throw Error('개인 링크를 발급하지 못했어요.')
    setReferrerDraft('')
    setIssuedUrl(data.url)
    refreshAccess()
    try {
      await navigator.clipboard.writeText(data.url)
      setNotice('중간 주선자 개인 링크를 발급하고 복사했어요.')
    } catch { setNotice('개인 링크를 발급했어요. 아래에서 복사해 주세요.') }
  })
  const reviewAccess = (id: string, status: 'approved' | 'rejected') => run(async () => {
    const data = await portalInvoke({ action: 'admin-review', id, status })
    if (data.done !== true) throw Error('처리하지 못했어요.')
    refreshAccess()
    setNotice(status === 'approved'
      ? '승인했어요. 신청자는 자신의 링크에서 바로 이용할 수 있어요.'
      : '이용 신청을 거절했어요.')
  })
  const copyPersonalUrl = (id: string) => run(async () => {
    const data = await portalInvoke({ action: 'admin-personal-url', id })
    if (typeof data.url !== 'string') throw Error('개인 링크를 가져오지 못했어요.')
    await navigator.clipboard.writeText(data.url)
    setNotice('개인 링크를 복사했어요. 해당 이용자에게만 전달해 주세요.')
  })
  // Linking lets the visitor act as that person (see admin-link-person), so confirm first.
  const linkVisitor = (item: AccessRequest, personId: number | null) => {
    const person = people.find(p => p.id === personId)
    const message = personId === null
      ? `${item.visitor_name}님의 인물 연결을 해제할까요?`
      : `${item.visitor_name}님을 "${person ? getPersonDisplayName(person, people) : '선택한 인물'}"(으)로 연결할까요?\n\n`
        + '이 방문자는 그 인물에게 온 관심을 보고 답할 수 있게 돼요. 같은 사람이 맞는지 꼭 확인해 주세요.'
    if (!window.confirm(message)) return
    void run(async () => {
      await portalInvoke({ action: 'admin-link-person', id: item.id, personId })
      setNotice(personId === null ? '인물 연결을 해제했어요.' : '방문자를 인물과 연결했어요.')
      refreshAccess()
    })
  }
  const revokeAccess = (id: string) => run(async () => {
    if (!window.confirm('이 이용자의 개인 링크와 공유 링크 이용을 중지할까요?')) return
    await portalInvoke({ action: 'admin-revoke', id })
    setNotice('해당 개인 링크를 중지했어요.')
    refreshAccess()
  })
  const revokeReferrer = (id: string) => run(async () => {
    if (!window.confirm('이 공유 링크를 중지할까요? 이미 승인된 방문자의 개인 권한은 유지돼요.')) return
    await portalInvoke({ action: 'admin-revoke-referrer', id })
    setNotice('소개 링크를 중지했어요.')
    refreshAccess()
  })
  const confirmConnection = (id: string) => {
    const selected = choices.filter(choice => choice.request_id === id)
    return (selected.length > 0 && selected.every(choice => choice.response === 'accepted'))
      || window.confirm('아직 수락하지 않았거나 거절한 상대가 있어요. 소개 완료로 변경하면 이 신청의 수락·거절을 바꿀 수 없어요. 계속할까요?')
  }
  const ownedShare = (item: AccessRequest) =>
    referrers.find(ref => ref.owner_pass_id && ref.owner_pass_id === item.pass_id)
  const possibleLegacyShare = (item: AccessRequest) =>
    item.applicant_kind === 'introducer' && item.status === 'approved' && item.active !== false && !ownedShare(item)
      ? referrers.find(ref => !ref.owner_pass_id && ref.id === item.referrer_id) : undefined
  // Keep every unmatched share in the same user list. Never merge by name.
  const standaloneShares = referrers.filter(ref =>
    (!ref.owner_pass_id || !accessRequests.some(item => item.pass_id === ref.owner_pass_id))
    && !accessRequests.some(item => possibleLegacyShare(item)?.id === ref.id))
  const managedVisitors = accessRequests.filter(item => item.status !== 'pending')
  const attachLegacy = (ref: Referrer, item: AccessRequest) => run(async () => {
    if (!window.confirm(`"${ref.name}" 공유 링크를 "${item.visitor_name}"님의 공유 링크로 연결할까요? 같은 사람인지 확인해 주세요. 기존 링크는 그대로 유지돼요.`)) return
    await portalInvoke({ action: 'admin-attach-share', id: ref.id, requestId: item.id })
    setNotice('기존 공유 링크를 이용자에게 연결했어요.')
    refreshAccess()
  })
  const copyShareUrl = (ref: Referrer) => run(async () => {
    await navigator.clipboard.writeText(ref.url)
    setNotice('친구 공유 링크를 복사했어요.')
  })
  const updateRequest = (id: string, changes: Partial<Interest>) => run(async () => {
    if (changes.status === 'connected' && !confirmConnection(id)) return
    const { error: updateError } = await supabase.from('guest_interest_requests')
      .update(changes).eq('id', id)
    if (updateError) throw updateError
    setRequests(prev => prev.map(req => req.id === id ? { ...req, ...changes } : req))
    if (changes.status) {
      setPage(0)
      setReloadKey(value => value + 1)
    }
  })
  const respondFor = (requestId: string, personId: number, response: 'accepted' | 'declined' | 'pending') => run(async () => {
    if (response === 'pending' && !window.confirm('이 응답을 취소하고 응답 대기로 돌릴까요? 자동 거절 기록만 정리돼요.')) return
    const { data, error: invokeError } = await supabase.functions.invoke(guestFn('guest-share'), {
      body: { action: response === 'pending' ? 'admin-reset-interest-response' : 'admin-respond-interest', requestId, personId, response },
    })
    if (invokeError || data?.error) {
      let message = typeof data?.error === 'string' ? data.error : '응답을 저장하지 못했어요.'
      const context = invokeError?.context
      if (context instanceof Response) {
        try { const payload = await context.clone().json(); if (payload?.error) message = payload.error }
        catch { /* use fallback */ }
      }
      throw Error(message)
    }
    setChoices(prev => prev.map(choice =>
      choice.request_id === requestId && choice.person_id === personId
        ? { ...choice, response, responded_by: response === 'pending' ? null : 'admin',
          responded_at: response === 'pending' ? null : new Date().toISOString() } : choice))
    // A decline may have added (or a later accept removed) an automatic '실패' match.
    await refetch()
    setNotice(response === 'pending' ? '응답을 취소했어요. 다시 응답할 수 있어요.' : '운영자 응답으로 저장했어요.')
  })
  // An accepted interest becomes a '진행중' match when the requester is linked to a
  // person of the opposite gender. A declined one is recorded as '실패' by the server.
  const matchPair = (applicantId: number | null, chosenId: number) => {
    const applicant = people.find(p => p.id === applicantId)
    const chosen = people.find(p => p.id === chosenId)
    if (!applicant || !chosen || applicant.gender === chosen.gender) return null
    return applicant.gender === 'male'
      ? { male_id: applicant.id, female_id: chosen.id }
      : { male_id: chosen.id, female_id: applicant.id }
  }
  const registerMatch = (requestId: string, pair: { male_id: number; female_id: number }) => run(async () => {
    if (!confirmConnection(requestId)) return
    await addMatch({ ...pair, result: '진행중', note: '관심 신청 수락' })
    const { error: updateError } = await supabase.from('guest_interest_requests')
      .update({ status: 'connected' }).eq('id', requestId)
    if (updateError) throw updateError
    setNotice('매칭 이력에 진행중으로 등록하고 신청을 소개 완료로 옮겼어요.')
    setPage(0)
    setReloadKey(value => value + 1)
  })
  const changeTab = (next: RequestTab) => {
    setTab(next)
    setPage(0)
    setRequests([])
    setChoices([])
  }
  const refreshRequests = () => {
    setPage(0)
    setReloadKey(value => value + 1)
  }
  const pendingAccess = accessRequests.filter(item => item.status === 'pending').length

  if (!canManage) return <p>관리자만 사용할 수 있어요.</p>
  const pending = counts.new + counts.checking
  const allCount = pending + counts.connected + counts.closed
  const tabs: { value: RequestTab; label: string; count: number }[] = [
    { value: 'pending', label: '처리할 신청', count: pending },
    { value: 'connected', label: '소개 완료', count: counts.connected },
    { value: 'closed', label: '종료', count: counts.closed },
    { value: 'all', label: '전체', count: allCount },
  ]

  return (
    <div style={{ paddingBottom: 70 }}>
      <button type="button" className="btn-outline"
        onClick={() => navigate('/public-preview')}
        style={{ width: '100%', padding: '13px 14px', marginBottom: 20,
          textAlign: 'left', fontWeight: 700 }}>👀 공개 프로필 보기 ›</button>
      {/* New visitors waiting for approval come first and are never collapsed. */}
      <section style={{ ...S.card, padding: 16, marginBottom: 24,
        ...(pendingAccess > 0 ? { border: '1px solid rgba(252,211,77,0.55)' } : {}) }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <h2 style={{ fontSize: 17, margin: 0 }}>
            🙋 신규 방문자 승인
            {pendingAccess > 0 && <span style={{ marginLeft: 8, fontSize: 13, color: '#fcd34d' }}>
              대기 {pendingAccess}건
            </span>}
          </h2>
          <button type="button" className="btn-icon" onClick={refreshAccess} disabled={busy}
            style={{ fontSize: 12 }}>↻ 새로고침</button>
        </div>
        {pendingAccess === 0 && (
          <p style={{ fontSize: 13, color: '#a9a3c9', margin: '10px 0 0' }}>대기 중인 이용 신청이 없어요.</p>
        )}
        {accessRequests.filter(item => item.status === 'pending').map(item => (
          <div key={item.id} style={{ borderTop: '1px solid rgba(255,255,255,0.1)',
            padding: '13px 0 2px', marginTop: 12 }}>
            <strong style={{ fontSize: 15 }}>{item.visitor_name}</strong>
            <p style={{ fontSize: 12, color: '#a9a3c9', lineHeight: 1.7, margin: '4px 0 10px' }}>
              {item.applicant_kind === 'introducer' ? '중간 주선자' : '소개받을 사람'}
              {' · '}
              {referrers.find(ref => ref.id === item.referrer_id)?.name
                || item.referrer_note || '소개 경로 미기재'}
              {' · '}{new Date(item.created_at).toLocaleDateString('ko-KR')}
            </p>
            <div style={{ display: 'flex', gap: 8 }}>
              <button type="button" disabled={busy} style={{ ...S.btnPrimary, flex: 1 }}
                onClick={() => void reviewAccess(item.id, 'approved')}>승인</button>
              <button type="button" disabled={busy} className="btn-outline"
                onClick={() => void reviewAccess(item.id, 'rejected')}>거절</button>
            </div>
          </div>
        ))}
      </section>
      <section style={{ ...S.card, padding: 16, marginBottom: 16 }}>
        <h2 style={{ fontSize: 17, margin: '0 0 10px' }}>👥 이용자 관리</h2>
        <form style={{ display: 'flex', gap: 8, marginBottom: 12 }} onSubmit={event => { event.preventDefault(); void addReferrer() }}>
          <input aria-label="중간 주선자 이름" value={referrerDraft} maxLength={40}
            onChange={event => setReferrerDraft(event.target.value)} placeholder="중간 주선자 이름"
            style={{ ...S.input, minWidth: 0, flex: 1 }} />
          <button type="submit" disabled={busy || !referrerDraft.trim()} style={S.btnPrimary}>+ 추가</button>
        </form>
        <p style={{ fontSize: 12, color: '#a9a3c9' }}>직접 추가한 중간 주선자는 별도 승인 없이 이용해요. 개인 링크는 본인에게만 보내 주세요.</p>
        {issuedUrl && <div style={{ marginBottom: 12 }}>
          <input aria-label="방금 발급한 개인 링크" readOnly value={issuedUrl} style={{ ...S.input, width: '100%', boxSizing: 'border-box', fontSize: 12 }} />
          <button type="button" className="btn-outline" onClick={() => void run(async () => {
            await navigator.clipboard.writeText(issuedUrl); setNotice('개인 링크를 복사했어요.')
          })}>개인 링크 복사</button>
          <button type="button" className="btn-outline" onClick={() => setIssuedUrl('')}>닫기</button>
        </div>}
        {managedVisitors.length === 0 && standaloneShares.length === 0 &&
          <p style={{ fontSize: 13, color: '#a9a3c9' }}>등록된 이용자가 없어요.</p>}
        {managedVisitors.map(item => (
            <div key={item.id} style={{ borderTop: '1px solid rgba(255,255,255,0.1)',
              padding: '10px 0' }}>
              <strong>{item.visitor_name}</strong>
              <span style={{ fontSize: 12, color: '#a9a3c9', marginLeft: 8 }}>
                {item.applicant_kind === 'introducer' ? '중간 주선자' : '소개받을 사람'} · {item.status === 'rejected' ? '거절' : item.active === false ? '이용 중지' : '이용 중'}
                {item.applicant_kind === 'candidate' && (' · 소개: ' + (referrers.find(ref => ref.id === item.referrer_id)?.name || item.referrer_note || '미기재'))}
              </span>
              {item.status === 'approved' && item.active !== false && (() => {
                const linkedPerson = people.find(p => p.id === item.person_id)
                // Linked to a profile this visitor uploaded themself: fixed, not editable here.
                const ownPass = linkedPerson?.registered_by_pass_id
                const selfRegistered = Boolean(ownPass && registrants[ownPass]?.request_id === item.id)
                return (
                  <>
                    {item.applicant_kind === 'introducer' ? (
                      <p style={{ fontSize: 12, color: '#a9a3c9', margin: '8px 0 0' }}>
                        등록한 인물 {people.filter(p => p.registered_by_pass_id && registrants[p.registered_by_pass_id]?.request_id === item.id).length}명
                        {item.person_id ? ' · 기존 인물 연결이 남아 있어요.' : ''}
                        {item.person_id && <button type="button" className="btn-outline" disabled={busy} onClick={() => linkVisitor(item, null)}>연결 해제</button>}
                      </p>
                    ) : selfRegistered ? (
                      <p style={{ fontSize: 12, color: '#6ee7b7', margin: '8px 0 0' }}>
                        연결된 인물: {getPersonDisplayName(linkedPerson!, people)} (본인이 올린 프로필)
                      </p>
                    ) : (
                      <select aria-label={`${item.visitor_name} 인물 연결`} value={item.person_id ?? ''}
                        disabled={busy}
                        onChange={event => linkVisitor(item, event.target.value ? Number(event.target.value) : null)}
                        style={{ display: 'block', width: 'auto', maxWidth: '100%', marginTop: 8,
                          padding: '5px 8px', fontSize: 12, borderRadius: 8, fontFamily: 'inherit',
                          color: item.person_id ? '#f1f0ff' : '#a9a3c9',
                          background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.12)' }}>
                        <option value="">인물 연결 ▾</option>
                        {people.map(person => (
                          <option key={person.id} value={person.id}>
                            {[
                              getPersonDisplayName(person, people),
                              person.gender === 'male' ? '남' : '여',
                              person.year ? person.year + '년생' : null,
                              person.location, person.job,
                              person.status !== '활성' ? person.status : null,
                            ].filter(Boolean).join(' · ')}
                          </option>
                        ))}
                      </select>
                    )}
                    <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                      <button type="button" disabled={busy} className="btn-outline"
                        onClick={() => void copyPersonalUrl(item.id)}>개인 링크 복사</button>
                      <button type="button" disabled={busy} className="btn-outline"
                        onClick={() => void revokeAccess(item.id)}>접근 중지</button>
                    </div>
                    {(() => {
                      const share = ownedShare(item)
                      const legacy = possibleLegacyShare(item)
                      return share ? <details style={{ marginTop: 8 }}>
                        <summary style={{ fontSize: 12, cursor: 'pointer', color: '#c4b5fd' }}>공유 링크 관리 {share.revoked_at ? '· 중지됨' : ''}</summary>
                        {!share.revoked_at && <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                          <button type="button" className="btn-outline" onClick={() => void copyShareUrl(share)}>공유 링크 복사</button>
                          <button type="button" className="btn-outline" disabled={busy} onClick={() => void revokeReferrer(share.id)}>공유 중지</button>
                        </div>}
                      </details> : legacy ? <details style={{ marginTop: 8 }}>
                        <summary style={{ fontSize: 12, cursor: 'pointer', color: '#c4b5fd' }}>기존 공유 링크 연결</summary>
                        <p style={{ fontSize: 12, color: '#a9a3c9' }}>이용 신청에 사용한 링크: {legacy.name}. 이 이용자의 링크가 맞다면 연결해 주세요.</p>
                        <div style={{ display: 'flex', gap: 8 }}>
                          <button type="button" className="btn-outline" disabled={busy} onClick={() => void attachLegacy(legacy, item)}>기존 링크 연결</button>
                          {!legacy.revoked_at && <button type="button" className="btn-outline" onClick={() => void copyShareUrl(legacy)}>공유 링크 복사</button>}
                          {!legacy.revoked_at && <button type="button" className="btn-outline" disabled={busy} onClick={() => void revokeReferrer(legacy.id)}>공유 중지</button>}
                        </div>
                      </details> : null
                    })()}
                  </>
                )
              })()}
            </div>
          ))}
        {standaloneShares.map(ref => (
          <div key={'share-' + ref.id} style={{ borderTop: '1px solid rgba(255,255,255,0.1)', padding: '10px 0' }}>
            <strong>{ref.name}</strong>
            <span style={{ fontSize: 12, color: '#a9a3c9', marginLeft: 8 }}>
              {ref.owner_pass_id ? '공유 링크 이용자' : '기존 초대 링크'} · {ref.revoked_at ? '공유 중지' : ref.owner_pass_id ? '공유 링크 발급됨' : '미연결'}
            </span>
            {!ref.revoked_at && <details style={{ marginTop: 8 }}>
              <summary style={{ fontSize: 12, cursor: 'pointer', color: '#c4b5fd' }}>공유 링크 관리</summary>
              <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                <button type="button" className="btn-outline" onClick={() => void copyShareUrl(ref)}>공유 링크 복사</button>
                <button type="button" className="btn-outline" disabled={busy} onClick={() => void revokeReferrer(ref.id)}>공유 중지</button>
              </div>
            </details>}
          </div>
        ))}
      </section>
      <h2 style={{ fontSize: 20, marginTop: 0 }}>💌 관심 신청 관리</h2>
      {error && <p role="alert" style={{ color: '#f87171', fontSize: 13 }}>{error}</p>}
      {notice && <p role="status" style={{ color: '#c4b5fd', fontSize: 13 }}>{notice}</p>}
      <section style={{ marginBottom: 26 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          marginBottom: 12, gap: 10 }}>
          <div>
            <strong style={{ fontSize: 15 }}>처리할 신청 {pending}건</strong>
            {counts.new > 0 && <span style={{ color: '#f9a8d4', fontSize: 12, marginLeft: 8 }}>
              신규 {counts.new}건
            </span>}
          </div>
          <button type="button" className="btn-icon" onClick={refreshRequests}
            disabled={listLoading || busy} style={{ fontSize: 12 }}>
            ↻ 새로고침
          </button>
        </div>
        <div role="group" aria-label="신청 상태별 보기"
          style={{ display: 'flex', gap: 6, overflowX: 'auto', marginBottom: 12, paddingBottom: 4 }}>
          {tabs.map(item => (
            <button type="button" key={item.value} aria-pressed={tab === item.value}
              onClick={() => changeTab(item.value)}
              style={{ whiteSpace: 'nowrap', flexShrink: 0, padding: '9px 12px', borderRadius: 10,
                fontWeight: 700, fontSize: 12, fontFamily: 'inherit', cursor: 'pointer',
                color: tab === item.value ? '#ddd6fe' : '#a9a3c9',
                background: tab === item.value ? 'rgba(167,139,250,0.2)' : 'rgba(255,255,255,0.035)',
                border: tab === item.value ? '1px solid #a78bfa' : '1px solid rgba(255,255,255,0.1)' }}>
              {item.label} {item.count}
            </button>
          ))}
        </div>
        {requests.length === 0 && !listLoading && !listError && (
          <p style={{ color: '#a9a3c9', fontSize: 13 }}>이 상태의 신청이 없어요.</p>
        )}
        {requests.map(req => {
          const chosen = choices.filter(choice => choice.request_id === req.id)
          const connected = people.find(p => p.id === req.applicant_person_id)
          const open = req.status === 'new' || req.status === 'checking'
          const mutual = open && chosen.length > 0 && chosen.every(choice => choice.response === 'accepted')
          return (
            <details key={req.id} style={{ ...S.card, padding: '12px 14px', marginBottom: 9,
              ...(mutual ? { border: '1px solid #6ee7b7' } : {}) }}>
              <summary style={{ cursor: 'pointer', listStyle: 'none', padding: '2px 0' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8,
                  justifyContent: 'space-between' }}>
                  <strong style={{ fontSize: 14, overflowWrap: 'anywhere' }}>{req.nickname}</strong>
                  <span style={{ fontSize: 11, fontWeight: 700, flexShrink: 0,
                    color: statusColors[req.status] }}>{statusLabels[req.status]}</span>
                </div>
                {mutual && <div style={{ fontSize: 12, fontWeight: 700, color: '#6ee7b7', marginTop: 6 }}>
                  💞 수락 — 매칭 등록할 차례
                </div>}
                <div style={{ fontSize: 11, color: '#a9a3c9', marginTop: 6 }}>
                  {req.applicant_kind === 'introducer' ? '중간 주선자' : '소개받을 사람'}
                  {' · 관심 '}{chosen.length}명
                  {' · '}{new Date(req.created_at).toLocaleDateString('ko-KR')}
                  <span style={{ float: 'right', color: '#c4b5fd' }}>상세 ▼</span>
                </div>
              </summary>
              <div style={{ marginTop: 14, paddingTop: 12,
                borderTop: '1px solid rgba(255,255,255,0.08)' }}>
                <div style={{ fontSize: 13, marginBottom: 10 }}>관심 있는 후보</div>
                {chosen.map(choice => {
                  const person = people.find(p => p.id === choice.person_id)
                  return (
                    <div key={choice.person_id} style={{ marginBottom: 10, padding: '11px 12px',
                      borderRadius: 12, background: 'rgba(255,255,255,0.035)',
                      border: '1px solid rgba(255,255,255,0.08)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <button type="button" onClick={() => navigate(`/people/${choice.person_id}`)}
                          style={{ flex: 1, minWidth: 0, textAlign: 'left', background: 'none', border: 'none',
                            padding: 0, color: '#f1f0ff', fontSize: 14, fontWeight: 700,
                            fontFamily: 'inherit', cursor: 'pointer', overflowWrap: 'anywhere' }}>
                          {person ? getPersonDisplayName(person, people) : '삭제된 후보'}
                          <span style={{ color: '#a9a3c9', fontWeight: 500, fontSize: 12 }}>
                            {' · '}{person?.year ?? '?'}년생 ›
                          </span>
                        </button>
                        <span style={{ flexShrink: 0, fontSize: 11, fontWeight: 700, padding: '4px 9px',
                          borderRadius: 999,
                          color: choice.response === 'accepted' ? '#6ee7b7'
                            : choice.response === 'declined' ? '#fda4af' : '#c4b5fd',
                          background: choice.response === 'accepted' ? 'rgba(110,231,183,0.12)'
                            : choice.response === 'declined' ? 'rgba(253,164,175,0.12)' : 'rgba(196,181,253,0.12)' }}>
                          {choiceStatus(choice)}
                        </span>
                      </div>
                      {/* Only while unanswered: the operator answers for a person who doesn't respond. */}
                      {open && choice.response === 'pending' && (
                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, marginTop: 8 }}>
                          {(['accepted', 'declined'] as const).map(value => (
                            <button key={value} type="button" disabled={busy}
                              onClick={() => void respondFor(req.id, choice.person_id, value)}
                              style={{ padding: '5px 14px', borderRadius: 8, fontSize: 12,
                                fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer',
                                color: '#e5e1f5', background: 'rgba(255,255,255,0.05)',
                                border: '1px solid rgba(255,255,255,0.14)' }}>
                              {value === 'accepted' ? '수락' : '거절'}
                            </button>
                          ))}
                        </div>
                      )}
                      {open && choice.response !== 'pending' && (
                        <button type="button" className="btn-icon" disabled={busy}
                          onClick={() => void respondFor(req.id, choice.person_id, 'pending')}
                          style={{ display: 'block', margin: '8px 0 0 auto', fontSize: 12, color: '#c4b5fd' }}>응답 취소</button>
                      )}
                      {open && choice.response === 'accepted' && (() => {
                        const pair = matchPair(req.applicant_person_id, choice.person_id)
                        if (!pair) return (
                          <p style={{ fontSize: 11, color: '#a9a3c9', margin: '6px 0 0', lineHeight: 1.6 }}>
                            아래에서 신청자를 인물과 연결하면 매칭으로 등록할 수 있어요.
                          </p>
                        )
                        const existing = matches.find(m => m.male_id === pair.male_id && m.female_id === pair.female_id)
                        return existing ? (
                          <p style={{ fontSize: 11, color: '#6ee7b7', margin: '6px 0 0' }}>
                            매칭 이력에 있어요 · {existing.result}
                          </p>
                        ) : (
                          <button type="button" disabled={busy}
                            onClick={() => void registerMatch(req.id, pair)}
                            style={{ ...S.btnPrimary, width: '100%', marginTop: 6, padding: '9px 12px', fontSize: 13 }}>
                            💞 매칭 진행중으로 등록
                          </button>
                        )
                      })()}
                    </div>
                  )
                })}
                <label htmlFor={`link-person-${req.id}`}
                  style={{ display: 'block', fontSize: 12, color: '#a9a3c9', marginTop: 12 }}>
                  신청자와 기존 인물 연결 (선택)
                </label>
                <select id={`link-person-${req.id}`} value={req.applicant_person_id ?? ''}
                  disabled={busy}
                  onChange={event => void updateRequest(req.id, {
                    applicant_person_id: event.target.value ? Number(event.target.value) : null,
                  })}
                  style={{ ...S.input, marginTop: 6 }}>
                  <option value="">연결 안 함 · 닉네임만 관리</option>
                  {people.map(person => (
                    <option key={person.id} value={person.id}>
                      {[
                        getPersonDisplayName(person, people),
                        person.gender === 'male' ? '남' : '여',
                        person.year ? person.year + '년생' : null,
                        person.location, person.job,
                        person.status !== '활성' ? person.status : null,
                      ].filter(Boolean).join(' · ')}
                    </option>
                  ))}
                </select>
                {connected && (
                  <button type="button" className="btn-icon"
                    style={{ marginTop: 8, color: '#c4b5fd' }}
                    onClick={() => navigate(`/people/${connected.id}`)}>
                    연결된 인물: {getPersonDisplayName(connected, people)} → 상세보기
                  </button>
                )}
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 12 }}>
                  <span style={{ color: '#a9a3c9', fontSize: 12 }}>진행 상태</span>
                  <select disabled={busy} value={req.status}
                    onChange={event => void updateRequest(req.id,
                      { status: event.target.value as Interest['status'] })}
                    style={{ ...S.input, flex: 1 }}>
                    {statuses.map(item => (
                      <option key={item.value} value={item.value}>{item.label}</option>
                    ))}
                  </select>
                </div>
              </div>
            </details>
          )
        })}
        {listLoading && <p role="status" style={{ fontSize: 12, color: '#a9a3c9' }}>
          신청을 불러오는 중...
        </p>}
        {listError && <div role="alert" style={{ fontSize: 12, color: '#f87171', marginTop: 8 }}>
          {listError} {requests.length > 0 && '기존 조회 결과를 표시하고 있어요.'}
          <button type="button" className="btn-outline" disabled={listLoading}
            onClick={() => setReloadKey(value => value + 1)} style={{ marginLeft: 8, fontSize: 12 }}>다시 시도</button>
        </div>}
        {!listLoading && !listError && requests.length < total && (
          <button type="button" className="btn-outline"
            style={{ display: 'block', width: '100%', marginTop: 10 }}
            onClick={() => setPage(current => current + 1)}>
            더 보기 ({requests.length}/{total})
          </button>
        )}
        {!listLoading && !listError && requests.length > 0 && requests.length >= total && (
          <p style={{ textAlign: 'center', color: '#a9a3c9', fontSize: 11 }}>
            {requests.length}건 표시 중
          </p>
        )}
      </section>

      <details style={{ ...S.card, padding: 16, marginBottom: 12 }}>
        <summary style={{ cursor: 'pointer', fontSize: 15, fontWeight: 700,
          color: '#ddd6fe' }}>🔗 일반 신청 링크</summary>
        <p style={{ color: '#a9a3c9', fontSize: 12, lineHeight: 1.7 }}>
          기존 후보는 각자 개인정보 동의 링크로 바로 이용하고,
          새 방문자는 이 링크로 신청한 뒤 위에서 승인해요. 회원가입은 필요 없어요.
        </p>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <input aria-label="일반 소개팅 링크" readOnly
            value={window.location.origin + '/i-need-money'}
            style={{ ...S.input, minWidth: 0, flex: 1, fontSize: 12 }} />
          <button type="button" className="btn-outline"
            onClick={() => void navigator.clipboard.writeText(window.location.origin + '/i-need-money')}>
            링크 복사
          </button>
        </div>
      </details>
    </div>
  )
}


