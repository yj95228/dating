import { useRef, useState } from 'react'
import { S } from '@/styles'
import { callGuestShare } from '@/lib/guestShare'
import GuestPersonSummary, { type GuestProfileLike } from '@/components/GuestPersonSummary'

export type ReceivedInterest = {
  requestId: string
  personId: number
  myPersonName?: string
  response: 'pending' | 'accepted' | 'declined'
  connected?: boolean
  createdAt: string
  applicant: { kind: 'candidate' | 'introducer'; profile: GuestProfileLike | null }
}

interface Props {
  deviceKey: string
  interests: ReceivedInterest[] | null
  loading: boolean
  loadError: string
  onBack: () => void
  onReload: () => Promise<void>
}

// One request can reach several of my people, so the pair identifies a row.
const keyOf = (item: ReceivedInterest) => `${item.requestId}:${item.personId}`

export default function GuestReceivedInterests({ deviceKey, interests, loading, loadError, onBack, onReload }: Props) {
  const [busyKey, setBusyKey] = useState('')
  const [messages, setMessages] = useState<Record<string, string>>({})
  const busy = useRef(false)

  const respond = async (item: ReceivedInterest, response: 'accepted' | 'declined') => {
    if (busy.current || item.connected) return
    busy.current = true
    const key = keyOf(item)
    setBusyKey(key)
    const result = await callGuestShare(deviceKey, 'respond-interest',
      { requestId: item.requestId, personId: item.personId, response },
      '답변을 저장하지 못했어요. 다시 시도해 주세요.')
    setMessages(current => ({ ...current, [key]: result.ok ? '' : result.message }))
    // A 409 means the answer is locked, so show the latest state.
    await onReload()
    busy.current = false
    setBusyKey('')
  }

  return (
    <div style={{ marginTop: 22 }}>
      <button type="button" className="btn-icon" onClick={onBack}
        style={{ marginBottom: 12, fontSize: 13 }}>← 돌아가기</button>
      <h2 style={{ fontSize: 20, margin: '0 0 8px' }}>💌 받은 관심</h2>
      <p style={{ fontSize: 12, color: '#a9a3c9', lineHeight: 1.75, margin: '0 0 16px' }}>
        내 프로필에 온 관심과 소개 진행 상태를 확인해 주세요.
      </p>
      {loading && <p role="status" style={{ fontSize: 12, color: '#a9a3c9' }}>받은 관심을 불러오는 중...</p>}
      {loadError && <p role="alert" style={{ color: '#f87171', fontSize: 12 }}>
        {loadError} <button type="button" className="btn-outline" disabled={loading} onClick={() => void onReload()}>다시 시도</button>
      </p>}
      {!loading && !loadError && interests?.length === 0 && (
        <p style={{ color: '#a9a3c9', fontSize: 13, lineHeight: 1.8 }}>아직 받은 관심이 없어요.</p>
      )}
      {(interests ?? []).map(item => {
        const key = keyOf(item)
        const kindLabel = item.applicant.kind === 'introducer' ? '소개자' : '참여자'
        const target = item.myPersonName ? `${item.myPersonName}님에게 온 관심` : '내 프로필에 온 관심'
        const answered = item.response !== 'pending'
        const connected = item.connected === true
        const message = messages[key]
        return (
          <section key={key} style={{ ...S.card, padding: 16, marginBottom: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8,
              fontSize: 12, marginBottom: 10 }}>
              <strong style={{ color: '#e9d5ff', overflowWrap: 'anywhere' }}>{target}</strong>
              <span style={{ color: '#a9a3c9', flexShrink: 0 }}>
                {new Date(item.createdAt).toLocaleDateString('ko-KR')}
              </span>
            </div>
            {item.applicant.profile ? (
              <div style={{ background: 'rgba(255,255,255,0.045)', borderRadius: 12,
                padding: '13px 12px', border: '1px solid rgba(255,255,255,0.12)', marginBottom: 12 }}>
                <GuestPersonSummary p={item.applicant.profile} />
              </div>
            ) : (
              <p style={{ fontSize: 13, color: '#c9c4df', lineHeight: 1.75, margin: '0 0 12px' }}>
                공개 프로필이 없는 {kindLabel}가 보냈어요.
              </p>
            )}
            {connected ? (
              <>
                <p role="status" style={{ fontSize: 13, fontWeight: 700, color: '#a7f3d0', margin: '0 0 8px' }}>
                  소개 진행 중
                </p>
                <p style={{ fontSize: 12, color: '#a9a3c9', lineHeight: 1.75, margin: 0 }}>
                  주선자가 소개를 진행하고 있어요. 변경을 원하시면 주선자에게 말씀해 주세요.
                </p>
              </>
            ) : <>
            {answered && (
              <p role="status" style={{ fontSize: 13, fontWeight: 700, margin: '0 0 8px',
                color: item.response === 'accepted' ? '#a7f3d0' : '#c9c4df' }}>
                {item.response === 'accepted' ? '✓ 수락' : '거절'}
              </p>
            )}
            <div style={{ display: 'flex', gap: 8 }}>
              {(['accepted', 'declined'] as const).map(value => {
                const current = item.response === value
                return (
                  <button key={value} type="button" disabled={busyKey !== '' || current}
                    aria-pressed={current}
                    className="btn-outline"
                    onClick={() => void respond(item, value)}
                    style={{ flex: 1, padding: '10px 8px', fontSize: 13 }}>
                    {value === 'accepted' ? '수락' : '거절'}
                    {answered && !current ? ' (바꾸기)' : ''}
                  </button>
                )
              })}
            </div>
            {message && <p role="alert" style={{ color: '#f87171', fontSize: 13, lineHeight: 1.7,
              margin: '8px 0 0' }}>{message}</p>}
            <p style={{ fontSize: 11, color: '#a9a3c9', lineHeight: 1.75, margin: '10px 0 0' }}>
              수락하면 운영자가 연결해 드려요. 연락처는 그때 전달돼요. 거절해도 상대에게 따로 알리지 않아요.
            </p>
            </>}
          </section>
        )
      })}
    </div>
  )
}
