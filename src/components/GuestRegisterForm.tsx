import GuestPhotoUpload from '@/components/GuestPhotoUpload'
import { useRef, useState } from 'react'
import { guestFn, supabase } from '@/lib/supabase'
import { S } from '@/styles'
import {
  GUEST_PROFILE_POLICY_VERSION, messageFrom, parseRegistration, statusOf, validatedDraft,
  type ProfileDraft, type Registration,
} from '@/lib/guestProfile'
import { GuestProfileInputs } from '@/components/GuestProfileFields'
import { sendConfirmRequest } from '@/lib/guestShare'
import { GuestConsentChecks, GuestPrivacyNotices } from '@/components/GuestConsentParts'

const emptyDraft: ProfileDraft = {
  year: '', height: '', location: '', job: '', public_ideal_type: '', public_traits: '',
}

type Done = { kind: 'self' | 'other'; name: string; listed: boolean; personId: number | null }

interface Props {
  kind: 'self' | 'other'
  deviceKey: string
  visitorName?: string
  onShowMyPeople?: () => void
  onRegistered: (registration: Registration | null) => void
  onRefresh: () => void
  onClose: () => void
}

const STEPS = ['정보 입력', '본인에게 확인 요청 보내기', '본인이 확인하면 공개']
// current: the step the introducer is on now (1-based); earlier steps show a check.
export function GuestSteps({ current }: { current: 1 | 2 | 3 }) {
  return (
    <ol style={{ listStyle: 'none', margin: '0 0 14px', padding: 0, fontSize: 12, lineHeight: 1.7 }}>
      {STEPS.map((label, index) => {
        const doneStep = index + 1 < current
        const active = index + 1 === current
        return (
          <li key={label} aria-current={active ? 'step' : undefined}
            style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '3px 0',
              color: doneStep ? '#a7f3d0' : active ? '#f1f0ff' : '#a9a3c9',
              fontWeight: active ? 700 : 500 }}>
            <span aria-hidden="true" style={{ width: 20, height: 20, borderRadius: '50%',
              flexShrink: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
              fontSize: 11, fontWeight: 700,
              background: doneStep ? 'rgba(110,231,183,0.18)' : active ? '#a78bfa' : 'rgba(255,255,255,0.08)',
              color: doneStep ? '#a7f3d0' : active ? '#1a1830' : '#a9a3c9' }}>
              {doneStep ? '✓' : index + 1}
            </span>
            {['①', '②', '③'][index]} {label}{doneStep ? ' ✓' : ''}
          </li>
        )
      })}
    </ol>
  )
}

const hint = { fontSize: 12, color: '#a9a3c9', lineHeight: 1.75, margin: '0 0 12px' }

export default function GuestRegisterForm({ kind, deviceKey, visitorName = '', onShowMyPeople, onRegistered, onRefresh, onClose }: Props) {
  const [name, setName] = useState('')
  const [gender, setGender] = useState<'male' | 'female' | ''>('')
  const [draft, setDraft] = useState<ProfileDraft>(emptyDraft)
  const [confirmedOwner, setConfirmedOwner] = useState(false)
  const [useAgreed, setUseAgreed] = useState(false)
  const [shareAgreed, setShareAgreed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState<Done | null>(null)
  const [canAddMore, setCanAddMore] = useState(false)
  const [shareBusy, setShareBusy] = useState(false)
  const [shareNotice, setShareNotice] = useState('')
  const [shareError, setShareError] = useState('')
  const sharing = useRef(false)

  const sendRequest = async () => {
    if (sharing.current || !done?.personId) return
    sharing.current = true
    setShareBusy(true); setShareNotice(''); setShareError('')
    const result = await sendConfirmRequest(deviceKey, done.personId, visitorName)
    if (result.ok) setShareNotice(result.message)
    else setShareError(result.message)
    sharing.current = false
    setShareBusy(false)
  }

  const change = (key: keyof ProfileDraft, value: string) =>
    setDraft(current => ({ ...current, [key]: value }))

  const ready = Boolean(name.trim()) && gender !== ''
    && (kind === 'other' || (confirmedOwner && useAgreed))

  const reset = () => {
    setName(''); setGender(''); setDraft(emptyDraft); setError(''); setDone(null)
    setShareNotice(''); setShareError('')
  }

  const submit = async () => {
    if (busy || !ready) return
    const trimmedName = name.trim()
    let checked: ReturnType<typeof validatedDraft>
    try {
      if (trimmedName.length > 40) throw Error('이름은 40자 이하로 입력해 주세요.')
      checked = validatedDraft(draft)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '입력한 내용을 확인해 주세요.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const { data, error: invokeError } = await supabase.functions.invoke(guestFn('guest-share'), {
        body: {
          action: 'register-profile', accessToken: deviceKey,
          profile: {
            name: trimmedName, gender, year: checked.year ?? '', height: checked.height,
            location: checked.location ?? '', job: checked.job ?? '',
            public_ideal_type: checked.public_ideal_type, public_traits: checked.public_traits,
          },
          // The server requires consent for self-registration and rejects it for others.
          ...(kind === 'self' ? { consent: { confirmedOwner, useAgreed, shareAgreed,
            policyVersion: GUEST_PROFILE_POLICY_VERSION } } : {}),
        },
      })
      if (invokeError || data?.registered !== true) {
        if (statusOf(invokeError) === 409) onRefresh()
        setError(await messageFrom(invokeError, typeof data?.error === 'string' ? data.error
          : '등록하지 못했어요. 다시 시도해 주세요.'))
        return
      }
      const registration = parseRegistration(data.registration)
      setCanAddMore(registration?.canRegister === true)
      setDone({ kind, name: trimmedName, listed: data.public === true,
        personId: typeof data.personId === 'number' ? data.personId : null })
      onRegistered(registration)
    } catch {
      setError('연결이 원활하지 않아요. 다시 시도해 주세요.')
    } finally { setBusy(false) }
  }

  if (done) {
    return (
      <section style={{ ...S.card, textAlign: 'center', padding: '32px 20px', marginTop: 22 }}>
        <div aria-hidden="true" style={{ display: 'inline-flex', alignItems: 'center',
          justifyContent: 'center', width: 52, height: 52, borderRadius: '50%',
          background: 'rgba(110,231,183,0.12)', color: '#a7f3d0',
          fontSize: 28, fontWeight: 700, marginBottom: 12 }}>✓</div>
        {done.kind === 'self' ? (
          <>
            <h2 style={{ fontSize: 20, margin: '0 0 12px' }}>프로필을 등록했어요!</h2>
            <p style={{ fontSize: 13, color: done.listed ? '#a7f3d0' : '#ddd6fe',
              lineHeight: 1.8, margin: '0 0 8px' }}>
              {done.listed
                ? '이제 승인된 다른 참여자가 내 프로필을 볼 수 있어요. 이름·사진은 보이지 않아요.'
                : '내 정보는 운영자에게만 맡겼어요. 다른 사람에게 내 프로필은 공개되지 않아요.'}
            </p>
            <p style={{ fontSize: 12, color: '#a9a3c9', lineHeight: 1.8, margin: '0 0 20px' }}>
              내 프로필은 내 목록에는 보이지 않아요. 정상이에요.
            </p>
          </>
        ) : (
          <>
            <h2 style={{ fontSize: 20, margin: '0 0 8px' }}>아직 끝나지 않았어요</h2>
            <p style={{ fontSize: 13, color: '#ddd6fe', lineHeight: 1.8, margin: '0 0 14px' }}>
              {done.name}님이 직접 확인해야 다른 사람에게 보여요.
            </p>
            <div style={{ textAlign: 'left', marginBottom: 16 }}>
              <GuestSteps current={2} />
            </div>
            {done.personId ? (
              <>
                <GuestPhotoUpload deviceKey={deviceKey} personId={done.personId} />
                <button type="button" disabled={shareBusy} onClick={() => void sendRequest()}
                  style={{ ...S.btnPrimary, width: '100%', padding: '16px 14px', fontSize: 15,
                    marginBottom: 10 }}>
                  {shareBusy ? '링크 만드는 중...' : `${done.name}님에게 확인 요청 보내기`}
                </button>
                <p style={{ fontSize: 12, color: '#a9a3c9', lineHeight: 1.75, margin: '0 0 6px' }}>
                  누르면 카카오톡 등으로 보낼 수 있는 메시지가 열려요. 링크는 본인에게만 보내 주세요.
                </p>
                {shareNotice && <p role="status" style={{ fontSize: 13, color: '#a7f3d0',
                  lineHeight: 1.7, margin: '4px 0 12px' }}>{shareNotice}</p>}
                {shareError && <p role="alert" style={{ fontSize: 13, color: '#f87171',
                  lineHeight: 1.7, margin: '4px 0 12px' }}>{shareError}</p>}
              </>
            ) : (
              <p style={{ fontSize: 12, color: '#fcd34d', lineHeight: 1.75, margin: '0 0 14px' }}>
                확인 요청은 &quot;내가 올린 사람들&quot;에서 보낼 수 있어요.
              </p>
            )}
          </>
        )}
        {done.kind === 'other' && canAddMore && (
          <button type="button" className="btn-outline"
            style={{ width: '100%', padding: '11px 14px', marginBottom: 10 }}
            onClick={reset}>한 명 더 등록</button>
        )}
        {done.kind === 'other' && onShowMyPeople && (
          <button type="button" className="btn-outline"
            style={{ width: '100%', padding: '11px 14px', marginBottom: 10 }}
            onClick={onShowMyPeople}>내가 올린 사람들 보기</button>
        )}
        <button type="button" className={done.kind === 'other' ? 'btn-icon' : undefined}
          style={done.kind === 'other' ? { width: '100%', fontSize: 13 }
            : { ...S.btnPrimary, width: '100%' }}
          onClick={onClose}>
          {done.kind === 'self' ? '프로필 둘러보기' : '돌아가기'}
        </button>
      </section>
    )
  }

  return (
    <div style={{ marginTop: 22 }}>
      <button type="button" className="btn-icon" disabled={busy} onClick={onClose}
        style={{ marginBottom: 12, fontSize: 13 }}>← 돌아가기</button>
      <h2 style={{ fontSize: 20, margin: '0 0 8px' }}>
        {kind === 'self' ? '💌 내 프로필 올리기' : '💌 소개할 사람 올리기'}
      </h2>
      {kind === 'other' && <GuestSteps current={1} />}
      <p style={{ ...hint, marginBottom: 16 }}>
        {kind === 'self'
          ? '이름·사진을 뺀 프로필만 다른 참여자에게 보여요. 공개는 아래에서 직접 선택해요.'
          : '소개하려는 사람의 정보를 적어 주세요. 본인이 확인하기 전에는 아무에게도 보이지 않아요.'}
      </p>
      <section style={{ ...S.card, padding: 18, marginBottom: 16 }}>
        <GuestProfileInputs kind={kind} name={name} setName={setName} gender={gender}
          setGender={setGender} draft={draft} onChange={change} />
      </section>
      {kind === 'self' ? (
        <>
          <GuestPrivacyNotices />
          <section style={{ ...S.card, padding: 18, marginBottom: 12 }}>
            <GuestConsentChecks confirmedOwner={confirmedOwner} useAgreed={useAgreed}
              shareAgreed={shareAgreed} setConfirmedOwner={setConfirmedOwner}
              setUseAgreed={setUseAgreed} setShareAgreed={setShareAgreed} />
            {error && <p role="alert" style={{ color: '#f87171', fontSize: 13,
              lineHeight: 1.7 }}>{error}</p>}
            <button type="button" style={{ ...S.btnPrimary, width: '100%' }}
              disabled={busy || !ready} onClick={() => void submit()}>
              {busy ? '등록 중...' : shareAgreed
                ? '정보 보관 및 프로필 공개에 동의하고 등록하기'
                : '정보 보관에만 동의하고 등록하기'}
            </button>
          </section>
        </>
      ) : (
        <section style={{ ...S.card, padding: 18, marginBottom: 12 }}>
          <div style={{ borderLeft: '3px solid rgba(252,211,77,0.7)', padding: '6px 0 6px 12px',
            fontSize: 12, lineHeight: 1.85, color: '#fde68a', marginBottom: 14 }}>
            <span style={{ display: 'block' }}>
              소개하는 분에게 등록한다고 미리 말해 주세요.
            </span>
          </div>
          {error && <p role="alert" style={{ color: '#f87171', fontSize: 13,
            lineHeight: 1.7 }}>{error}</p>}
          <button type="button" style={{ ...S.btnPrimary, width: '100%' }}
            disabled={busy || !ready} onClick={() => void submit()}>
            {busy ? '등록 중...' : '등록하기'}
          </button>
        </section>
      )}
    </div>
  )
}
