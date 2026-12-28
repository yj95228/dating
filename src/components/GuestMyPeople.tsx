import GuestPhotoUpload from '@/components/GuestPhotoUpload'
import { useCallback, useEffect, useRef, useState } from 'react'
import { S } from '@/styles'
import { getAge } from '@/constants'
import { validatedDraft, type ProfileDraft } from '@/lib/guestProfile'
import {
  STATE_LABEL, callGuestShare, sendConfirmRequest, type MyPerson, type PersonState,
} from '@/lib/guestShare'
import { GuestProfileInputs } from '@/components/GuestProfileFields'
import ConfirmDialog from '@/components/ConfirmDialog'

const BADGE_COLOR: Record<PersonState, string> = {
  waiting: '#fcd34d', opened: '#fcd34d', public: '#a7f3d0', private: '#c9c4df',
  'needs-review': '#fda4af', stopped: '#a9a3c9', 'deleted-requested': '#fda4af',
}

const draftOf = (p: MyPerson): ProfileDraft => ({
  year: p.year ?? '', height: p.height == null ? '' : String(p.height),
  location: p.location ?? '', job: p.job ?? '',
  public_ideal_type: p.public_ideal_type, public_traits: p.public_traits,
})

interface Props {
  deviceKey: string
  visitorName: string
  onBack: () => void
  onChanged: () => void
  onRegisterMore?: () => void
}

function EditForm({ person, deviceKey, onSaved, onCancel }: {
  person: MyPerson; deviceKey: string; onSaved: () => void; onCancel: () => void
}) {
  const [name, setName] = useState(person.name ?? '')
  const [gender, setGender] = useState<'male' | 'female'>(person.gender)
  const [draft, setDraft] = useState<ProfileDraft>(() => draftOf(person))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const save = async () => {
    if (busy) return
    let checked: ReturnType<typeof validatedDraft>
    try {
      if (!name.trim()) throw Error('이름을 입력해 주세요.')
      if (name.trim().length > 40) throw Error('이름은 40자 이하로 입력해 주세요.')
      checked = validatedDraft(draft)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : '입력한 내용을 확인해 주세요.')
      return
    }
    setBusy(true); setError('')
    const result = await callGuestShare(deviceKey, 'update-my-person', {
      personId: person.id,
      profile: { name: name.trim(), gender, year: checked.year ?? '', height: checked.height,
        location: checked.location ?? '', job: checked.job ?? '',
        public_ideal_type: checked.public_ideal_type, public_traits: checked.public_traits },
    }, '수정하지 못했어요. 다시 시도해 주세요.')
    setBusy(false)
    if (result.ok) { onSaved(); return }
    setError(result.message)
    if (result.status === 409) onSaved()
  }

  return (
    <div style={{ marginTop: 14, paddingTop: 14, borderTop: '1px solid rgba(255,255,255,0.1)' }}>
      <GuestProfileInputs kind="other" name={name} setName={setName} gender={gender}
        setGender={setGender} draft={draft}
        onChange={(key, value) => setDraft(current => ({ ...current, [key]: value }))} />
      {error && <p role="alert" style={{ color: '#f87171', fontSize: 13, lineHeight: 1.7 }}>{error}</p>}
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" disabled={busy} onClick={() => void save()}
          style={{ ...S.btnPrimary, flex: 1 }}>{busy ? '저장 중...' : '저장하기'}</button>
        <button type="button" className="btn-outline" disabled={busy} onClick={onCancel}
          style={{ padding: '10px 14px' }}>취소</button>
      </div>
    </div>
  )
}

export default function GuestMyPeople({ deviceKey, visitorName, onBack, onChanged, onRegisterMore }: Props) {
  const [people, setPeople] = useState<MyPerson[] | null>(null)
  const [error, setError] = useState('')
  const [editingId, setEditingId] = useState<number | null>(null)
  const [busyId, setBusyId] = useState<number | null>(null)
  const [confirming, setConfirming] = useState<MyPerson | null>(null)
  const [notes, setNotes] = useState<Record<number, { text: string; ok: boolean }>>({})
  const busyRef = useRef(false)

  const load = useCallback(async () => {
    const result = await callGuestShare<{ people?: MyPerson[] }>(deviceKey, 'my-people', {},
      '목록을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.')
    if (!result.ok) { setError(result.message); return }
    setPeople(Array.isArray(result.data.people) ? result.data.people : [])
    setError('')
  }, [deviceKey])

  useEffect(() => { void load() }, [load])

  const note = (id: number, text: string, ok: boolean) =>
    setNotes(current => ({ ...current, [id]: { text, ok } }))

  const send = async (person: MyPerson) => {
    if (busyRef.current) return
    busyRef.current = true
    setBusyId(person.id); note(person.id, '', true)
    const result = await sendConfirmRequest(deviceKey, person.id, visitorName)
    if (result.message) note(person.id, result.message, result.ok)
    busyRef.current = false
    setBusyId(null)
  }

  const setActive = async (person: MyPerson) => {
    setConfirming(null)
    if (busyRef.current) return
    busyRef.current = true
    setBusyId(person.id)
    const wasStopped = person.state === 'stopped'
    const result = await callGuestShare(deviceKey, 'set-my-person-active',
      { personId: person.id, active: wasStopped },
      '상태를 바꾸지 못했어요. 다시 시도해 주세요.')
    if (!result.ok) note(person.id, result.message, false)
    else note(person.id, wasStopped ? '다시 소개하기로 했어요.' : '소개를 중단했어요.', true)
    await load()
    onChanged()
    busyRef.current = false
    setBusyId(null)
  }

  return (
    <div style={{ marginTop: 22 }}>
      <button type="button" className="btn-icon" onClick={onBack}
        style={{ marginBottom: 12, fontSize: 13 }}>← 돌아가기</button>
      <h2 style={{ fontSize: 20, margin: '0 0 8px' }}>🙋 내가 올린 사람들</h2>
      <p style={{ fontSize: 12, color: '#a9a3c9', lineHeight: 1.75, margin: '0 0 16px' }}>
        내가 올린 사람은 본인이 확인하고 공개를 허락해야 다른 사람에게 보여요.
        아래에서 확인 요청을 보내고 진행 상태를 볼 수 있어요.
      </p>
      {error && <p role="alert" style={{ color: '#f87171', fontSize: 13, lineHeight: 1.7 }}>{error}</p>}
      {!people && !error && <p role="status" style={{ color: '#a9a3c9', fontSize: 13 }}>불러오는 중...</p>}
      {people && people.length === 0 && (
        <p style={{ color: '#a9a3c9', fontSize: 13, lineHeight: 1.8 }}>아직 올린 사람이 없어요.</p>
      )}
      {people?.map(person => {
        const label = person.name?.trim() || '이름 없음'
        const summary = [person.year && getAge(person.year), person.location, person.job]
          .filter(Boolean).join(' · ')
        const canSend = !['public', 'deleted-requested', 'stopped'].includes(person.state)
        const resend = ['opened', 'private', 'needs-review'].includes(person.state)
        const n = notes[person.id]
        const busy = busyId === person.id
        const canToggle = person.state === 'stopped'
          || (person.status === '활성' && person.state !== 'deleted-requested')
        return (
          <section key={person.id} style={{ ...S.card, padding: 16, marginBottom: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'baseline' }}>
              <strong style={{ fontSize: 15, overflowWrap: 'anywhere' }}>{label}</strong>
              <span style={{ fontSize: 12, color: '#a9a3c9', flexShrink: 0 }}>
                {person.gender === 'male' ? '남자' : '여자'}
              </span>
            </div>
            {summary && <p style={{ fontSize: 12, color: '#a9a3c9', margin: '4px 0 0',
              overflowWrap: 'anywhere' }}>{summary}</p>}
            <p style={{ margin: '10px 0 12px', fontSize: 12, fontWeight: 700,
              color: BADGE_COLOR[person.state] }}>● {STATE_LABEL[person.state]}</p>
            {canSend && (
              <button type="button" disabled={busyId !== null}
                onClick={() => void send(person)}
                style={{ ...S.btnPrimary, width: '100%', padding: '13px 12px' }}>
                {busy ? '링크 만드는 중...'
                  : `${label}님에게 확인 요청 ${resend ? '다시 보내기' : '보내기'}`}
              </button>
            )}
            {n?.text && <p role={n.ok ? 'status' : 'alert'} style={{ fontSize: 13, lineHeight: 1.7,
              margin: '8px 0 0', color: n.ok ? '#a7f3d0' : '#f87171' }}>{n.text}</p>}
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              {person.editable && editingId !== person.id && (
                <button type="button" className="btn-outline" disabled={busyId !== null}
                  onClick={() => setEditingId(person.id)}
                  style={{ flex: 1, padding: '9px 10px', fontSize: 13 }}>수정</button>
              )}
              {canToggle && (
                <button type="button" className="btn-outline" disabled={busyId !== null}
                  onClick={() => setConfirming(person)}
                  style={{ flex: 1, padding: '9px 10px', fontSize: 13 }}>
                  {person.state === 'stopped' ? '다시 소개하기' : '소개 중단'}
                </button>
              )}
            </div>
            {person.editable && person.status === '활성' && <GuestPhotoUpload deviceKey={deviceKey} personId={person.id} />}
            {editingId === person.id && (
              <EditForm person={person} deviceKey={deviceKey}
                onCancel={() => setEditingId(null)}
                onSaved={() => { setEditingId(null); void load(); onChanged() }} />
            )}
          </section>
        )
      })}
      {onRegisterMore && people && (
        <button type="button" className="btn-outline" onClick={onRegisterMore}
          style={{ width: '100%', padding: '12px 14px' }}>소개할 사람 더 올리기</button>
      )}
      {confirming && (
        <ConfirmDialog
          message={confirming.state === 'stopped'
            ? `${confirming.name ?? '이 사람'}님을 다시 소개할까요?`
            : `${confirming.name ?? '이 사람'}님 소개를 중단할까요?`}
          subMessage={confirming.state === 'stopped'
            ? '본인이 공개를 허락한 상태라면 다시 보이게 돼요.'
            : '중단하면 다른 사람에게 보이지 않아요. 언제든 다시 소개할 수 있어요.'}
          confirmLabel={confirming.state === 'stopped' ? '다시 소개하기' : '소개 중단'}
          onConfirm={() => void setActive(confirming)}
          onCancel={() => setConfirming(null)} />
      )}
    </div>
  )
}
