import type { ProfileDraft } from '@/lib/guestProfile'

export const fieldStyle = {
  display: 'block', width: '100%', background: 'rgba(255,255,255,0.055)',
  color: '#f1f0ff', border: '1px solid rgba(196,181,253,0.4)',
  borderRadius: 9, padding: '11px 12px', fontFamily: 'inherit',
  fontSize: 14, lineHeight: 1.6, boxSizing: 'border-box' as const,
}

export const detail = (label: string, value: string | number | null | undefined) =>
  value == null || value === '' ? null : (
    <div style={{ display: 'grid', gridTemplateColumns: '72px minmax(0,1fr)',
      gap: 8, padding: '6px 0', fontSize: 13, lineHeight: 1.65 }}>
      <strong style={{ color: '#a9a3c9' }}>{label}</strong>
      <span style={{ overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>{value}</span>
    </div>
  )

// Example text shown in empty fields (registration form and consent page).
const PLACEHOLDERS: Record<keyof ProfileDraft, string> = {
  year: '1996',
  height: '170',
  location: '서울 마포구',
  // Two examples: by company name or by work location, whichever is easier.
  job: '카카오 개발자 / 강남 병원 간호사',
  public_ideal_type: '대화가 잘 통하는 사람\n다정하고 배려심 있는 사람\n비슷한 지역이면 좋아요',
  public_traits: '기독교\n비흡연, 술은 가끔\n주말엔 등산이나 맛집 탐방을 좋아해요',
}

export function GuestDraftField({ field, label, value, onChange, multiline = false, maxLength = 1600 }: {
  field: keyof ProfileDraft
  label: string
  value: string
  onChange: (key: keyof ProfileDraft, value: string) => void
  multiline?: boolean
  maxLength?: number
}) {
  return (
    <label style={{ display: 'block', fontSize: 13, fontWeight: 600,
      lineHeight: 1.7, marginBottom: 12 }}>
      {label}
      {multiline ? (
        <textarea value={value} onChange={event => onChange(field, event.target.value)}
          maxLength={maxLength} rows={field === 'public_traits' ? 4 : 3}
          placeholder={'예: ' + PLACEHOLDERS[field]}
          style={{ ...fieldStyle, marginTop: 5, resize: 'vertical' }}/>
      ) : (
        <input type={field === 'height' ? 'number' : 'text'}
          inputMode={field === 'year' || field === 'height' ? 'numeric' : 'text'}
          min={field === 'height' ? 80 : undefined}
          max={field === 'height' ? 250 : undefined}
          step={field === 'height' ? 0.1 : undefined}
          value={value} onChange={event => onChange(field, event.target.value)}
          placeholder={'예: ' + PLACEHOLDERS[field]}
          maxLength={maxLength} style={{ ...fieldStyle, marginTop: 5 }}/>
      )}
    </label>
  )
}

const sectionTitle = { fontSize: 14, margin: '4px 0 6px', color: '#e9d5ff' }
const hint = { fontSize: 12, color: '#a9a3c9', lineHeight: 1.75, margin: '0 0 12px' }

// Name, gender and public fields. Used by the registration form and the introducer's edit form.
export function GuestProfileInputs({ kind, name, setName, gender, setGender, draft, onChange }: {
  kind: 'self' | 'other'
  name: string
  setName: (value: string) => void
  gender: 'male' | 'female' | ''
  setGender: (value: 'male' | 'female') => void
  draft: ProfileDraft
  onChange: (key: keyof ProfileDraft, value: string) => void
}) {
  const field = (key: keyof ProfileDraft, label: string, multiline = false, maxLength = 1600) => (
    <GuestDraftField key={key} field={key} label={label} value={draft[key]}
      onChange={onChange} multiline={multiline} maxLength={maxLength}/>
  )
  return (
    <>
      <h3 style={sectionTitle}>🙈 이름 (공개되지 않아요)</h3>
      <p style={hint}>
        {kind === 'self'
          ? '이름은 운영자만 볼 수 있어요.'
          : '이름은 운영자와 나만 볼 수 있어요. 다른 참여자에게는 보이지 않아요.'}
      </p>
      <label style={{ display: 'block', fontSize: 13, fontWeight: 600, lineHeight: 1.7,
        marginBottom: 18 }}>
        {kind === 'self' ? '내 이름' : '소개할 사람의 이름'}
        <input type="text" value={name} maxLength={40} autoComplete="off"
          placeholder="예: 김민지"
          onChange={event => setName(event.target.value)}
          style={{ ...fieldStyle, marginTop: 5 }}/>
      </label>
      <h3 style={sectionTitle}>👀 다른 참여자에게 보이는 정보</h3>
      <p style={hint}>
        아래 항목은 {kind === 'self' ? '공개에 동의하면' : '본인이 확인한 뒤'} 승인된 다른 참여자에게 보여요.
        비워 둔 항목은 보이지 않아요.
      </p>
      <div style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.7, marginBottom: 12 }}>
        성별
        <div style={{ display: 'flex', gap: 8, marginTop: 5 }}>
          {(['male', 'female'] as const).map(value => (
            <button key={value} type="button" aria-pressed={gender === value}
              onClick={() => setGender(value)}
              style={{ flex: 1, padding: '10px 0', borderRadius: 10, fontSize: 14,
                fontWeight: 700, fontFamily: 'inherit', cursor: 'pointer',
                border: `1px solid ${gender === value
                  ? (value === 'male' ? '#818cf8' : '#f472b6') : 'rgba(255,255,255,0.12)'}`,
                background: gender === value
                  ? (value === 'male' ? 'rgba(129,140,248,0.2)' : 'rgba(244,114,182,0.2)')
                  : 'transparent',
                color: gender === value ? '#fff' : 'rgba(255,255,255,0.55)' }}>
              {value === 'male' ? '남자' : '여자'}
            </button>
          ))}
        </div>
      </div>
      {field('year', '출생연도', false, 4)}
      {field('height', '키 (cm)', false, 6)}
      {field('location', '거주 지역', false, 100)}
      {field('job', '직장/직업', false, 140)}
      {field('public_ideal_type', '이상형', true, 600)}
      {field('public_traits', '특징', true, 1600)}
    </>
  )
}
