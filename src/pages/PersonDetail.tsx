import PrivatePhoto from '@/components/PrivatePhoto'
import { readPhotoBlob } from '@/lib/privatePhoto'
import { useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useData } from '@/hooks/useData'
import Modal from '@/components/Modal'
import PersonForm from '@/components/PersonForm'
import ConfirmDialog from '@/components/ConfirmDialog'
import Lightbox from '@/components/Lightbox'
import Avatar from '@/components/Avatar'
import GuestConsentAdmin from '@/components/GuestConsentAdmin'
import { S } from '@/styles'
import { getAge, getPersonDisplayName, getRegistrantLabel, getPersonProfileTitle, getIntroducerName, getAutomaticIntroducer, getIntroducerOptions, RESULT_COLORS, RESULT_EMOJI } from '@/constants'
import type { PersonFormState, PersonStatus } from '@/types'

const STATUS_BADGE: Record<string, { color: string; bg: string; border: string }> = {
  '활성': { color: '#6ee7b7', bg: 'rgba(52,211,153,0.15)', border: '#34d399' },
  '휴식중': { color: '#fde68a', bg: 'rgba(251,191,36,0.15)', border: '#fbbf24' },
  '비활성': { color: 'rgba(255,255,255,0.3)', bg: 'rgba(255,255,255,0.05)', border: 'rgba(255,255,255,0.15)' },
}
const STATUS_EMOJI: Record<string, string> = {
  '활성': '💚', '휴식중': '💛', '비활성': '🩶',
}
const STATUS_OPTIONS: PersonStatus[] = ['활성', '휴식중', '비활성']

export default function PersonDetail() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { people, matches, canManage, registrants, updatePerson, updatePersonStatus, deletePerson } = useData()
  const [showEdit, setShowEdit] = useState(false)
  const [showStatusMenu, setShowStatusMenu] = useState(false)
  const [showConfirmDelete, setShowConfirmDelete] = useState(false)
  const [lightbox, setLightbox] = useState<{ photos: string[]; idx: number } | null>(null)
  const [showShareSheet, setShowShareSheet] = useState(false)

  const person = people.find((p) => p.id === Number(id))

  if (!person) {
    return (
      <div style={{ textAlign: 'center', padding: '64px 0', color: 'rgba(255,255,255,0.25)' }}>
        <div style={{ fontSize: 40, marginBottom: 12 }}>👤</div>
        <div>인물을 찾을 수 없어요</div>
      </div>
    )
  }

  const isInactive = person.status === '비활성'
  const status = person.status ?? '활성'
  const sb = STATUS_BADGE[status]
  const displayName = canManage ? getPersonDisplayName(person, people) : getPersonProfileTitle(person)
  const registrantLabel = getRegistrantLabel(person, registrants)
  const introducerName = canManage ? getIntroducerName(person, registrants) : null
  const relatedMatches = matches.filter((m) => m.male_id === person.id || m.female_id === person.id)
  const metaParts = [
    person.year && `${person.year}년생 (${getAge(person.year)})`,
    person.height && `${person.height}cm`,
    person.location,
    person.job,
  ].filter(Boolean)

  const handleSave = async (form: PersonFormState) => {
    await updatePerson(person.id, form)
    setShowEdit(false)
  }

  const shareText = [
    person.year && `${person.year}년생`,
    person.height && `${person.height}cm`,
    person.location,
    person.job,
    person.note,
  ].filter(Boolean).join('\n')

  const handleShareTextOnly = async () => {
    setShowShareSheet(false)
    if (navigator.share) {
      await navigator.share({ text: shareText })
    } else {
      await navigator.clipboard.writeText(shareText)
      alert('클립보드에 복사됐어요!')
    }
  }

  const handleSharePhotosOnly = async () => {
    setShowShareSheet(false)
    if (!person.photos.length) return
    try {
      const files = await Promise.all(
        person.photos.map(async (url, i) => {
          const blob = await readPhotoBlob(url)
          return new File([blob], `photo_${i + 1}.jpg`, { type: blob.type })
        })
      )
      if (navigator.canShare?.({ files })) {
        await navigator.share({ files })
      }
    } catch (e) {
      console.error(e)
    }
  }

  const handleShareBoth = async () => {
    setShowShareSheet(false)
    await navigator.clipboard.writeText(shareText)
    if (!person.photos.length) {
      alert('텍스트가 클립보드에 복사됐어요!')
      return
    }
    try {
      const files = await Promise.all(
        person.photos.map(async (url, i) => {
          const blob = await readPhotoBlob(url)
          return new File([blob], `photo_${i + 1}.jpg`, { type: blob.type })
        })
      )
      if (navigator.canShare?.({ files })) {
        alert('텍스트가 클립보드에 복사됐어요!\n사진 공유창이 열립니다.')
        await navigator.share({ files })
      }
    } catch (e) {
      console.error(e)
    }
  }

  const handleStatusChange = async (nextStatus: PersonStatus) => {
    setShowStatusMenu(false)
    await updatePersonStatus(person.id, nextStatus)
  }

  const handleDelete = async () => {
    await deletePerson(person.id)
    navigate('/people')
  }

  const genderStyle = person.gender === 'male'
    ? { color: '#c7d2fe', bg: 'rgba(129,140,248,0.2)', border: '#818cf8' }
    : { color: '#fbcfe8', bg: 'rgba(244,114,182,0.2)', border: '#f472b6' }

  const badge = (label: string, color: string, bg: string, border: string) => (
    <span style={{ fontSize: 11, fontWeight: 700, padding: '3px 10px', borderRadius: 9999, border: `1px solid ${border}`, background: bg, color }}>
      {label}
    </span>
  )

  return (
    <div style={{ opacity: isInactive ? 0.75 : 1 }}>
      <button onClick={() => navigate(-1)} className="btn-icon"
        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, padding: '6px 12px', marginBottom: 20 }}>
        ← 목록으로
      </button>

      {/* 프로필 헤더 */}
      <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start', marginBottom: 24 }}>
        <Avatar
          photos={person.photos} name={displayName}
          label={canManage ? undefined : person.gender === 'male' ? '남' : '여'}
          gender={person.gender} pid={person.id} size={80}
          onClick={person.photos.length > 0 ? () => setLightbox({ photos: person.photos, idx: 0 }) : undefined}
        />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div style={canManage ? undefined : S.balancedText}>
              <div style={{ fontSize: 20, fontWeight: 700, color: 'rgba(255,255,255,0.9)', marginBottom: 4 }}>
                {displayName}
              </div>
              {canManage && metaParts.length > 0 && (
                <div style={{ fontSize: 13, color: 'rgba(255,255,255,0.4)', lineHeight: 1.8 }}>
                  {metaParts.map((m, i) => <div key={i}>{m}</div>)}
                </div>
              )}
            </div>
            {canManage && <div style={{ display: 'flex', gap: 6, flexShrink: 0, position: 'relative' }}>
              {!isInactive && (
                <>
                  <button onClick={() => setShowEdit(true)} className="btn-icon">✏️</button>
                  <button onClick={() => setShowShareSheet(true)} className="btn-icon">🔗</button>
                </>
              )}
              <button onClick={() => setShowStatusMenu((v) => !v)} className="btn-icon" title="상태 변경">🏷️</button>
              {isInactive && (
                <button onClick={() => setShowConfirmDelete(true)} className="btn-icon">🗑️</button>
              )}
              {showStatusMenu && (
                <div style={{
                  position: 'absolute', top: '100%', right: 0, zIndex: 20, marginTop: 6, minWidth: 132,
                  background: '#1a1830', border: '1px solid rgba(255,255,255,0.12)', borderRadius: 10,
                  padding: 6, boxShadow: '0 12px 32px rgba(0,0,0,0.35)',
                }}>
                  {STATUS_OPTIONS.filter((s) => s !== status).map((s) => (
                    <button key={s} onClick={() => handleStatusChange(s)}
                      style={{
                        width: '100%', display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px',
                        border: 0, borderRadius: 8, background: 'transparent', color: 'rgba(255,255,255,0.78)',
                        fontSize: 12, fontWeight: 700, cursor: 'pointer', fontFamily: 'inherit', textAlign: 'left',
                      }}>
                      <span>{STATUS_EMOJI[s]}</span>
                      <span>{s}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>}
          </div>

          {/* 배지들 */}
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 10 }}>
            {canManage && badge(person.gender === 'male' ? '남자' : '여자', genderStyle.color, genderStyle.bg, genderStyle.border)}
            {badge(`${STATUS_EMOJI[status]} ${status}`, sb.color, sb.bg, sb.border)}
            {!person.is_direct && badge('🤝 건너건너', '#c4b5fd', 'rgba(167,139,250,0.2)', '#a78bfa')}
          </div>
          {canManage && introducerName && registrantLabel !== '등록: ' + introducerName + ' (소개자)' && (
            <div style={{ fontSize: 12, color: '#c4b5fd', marginTop: 8 }}>주선: {introducerName}</div>
          )}
          {canManage && registrantLabel && (
            <div style={{ fontSize: 12, color: '#fbcfe8', marginTop: 8 }}>{registrantLabel}</div>
          )}
        </div>
      </div>

      {canManage && (
        <GuestConsentAdmin key={person.id} personId={person.id} profileVersion={JSON.stringify([
          person.gender, person.year, person.height, person.location, person.job,
          person.is_direct, person.ideal_type, person.note, person.status,
        ])} />
      )}

      {/* 메모 */}
      {person.note && (
        <div style={{ marginBottom: 24, background: 'rgba(168,85,247,0.08)', borderRadius: 12, padding: '12px 14px', fontSize: 14, color: 'rgba(196,181,253,0.8)', lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>
          {person.note}
        </div>
      )}

      {/* 이상형 */}
      {(canManage ? person.ideal_type : person.ideal_type?.trim()) && (
        <div style={{ marginBottom: 24 }}>
          <div className="section-label">이상형 / 조건</div>
          <div style={{ background: 'rgba(244,114,182,0.06)', border: '1px solid rgba(244,114,182,0.15)', borderRadius: 12, padding: '12px 14px', fontSize: 14, color: 'rgba(251,207,232,0.8)', lineHeight: 1.6, whiteSpace: 'pre-wrap', overflowWrap: canManage ? undefined : 'anywhere' }}>
            {person.ideal_type}
          </div>
        </div>
      )}

      {/* 사진 갤러리 */}
      {person.photos.length > 0 && (
        <div style={{ marginBottom: 24 }}>
          <div className="section-label">사진 ({person.photos.length}장)</div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
            {person.photos.map((ph, i) => (
              <PrivatePhoto key={i} src={ph}
                onClick={() => setLightbox({ photos: person.photos, idx: i })}
                style={{ width: '100%', aspectRatio: '1', objectFit: 'cover', borderRadius: 12, cursor: 'pointer', border: '1px solid rgba(255,255,255,0.08)' }}
              />
            ))}
          </div>
        </div>
      )}

      {/* 매칭 히스토리 */}
      {canManage && <div>
        <div className="section-label">매칭 히스토리 ({relatedMatches.length}건)</div>
        {relatedMatches.length === 0 ? (
          <div style={{ fontSize: 14, color: 'rgba(255,255,255,0.25)', padding: '16px 0' }}>아직 매칭 기록이 없어요</div>
        ) : (
          relatedMatches.map((m) => {
            const partnerId = m.male_id === person.id ? m.female_id : m.male_id
            const partner = people.find((p) => p.id === partnerId)
            const c = RESULT_COLORS[m.result]
            const partnerGender = m.male_id === person.id ? 'female' : 'male'
            return (
              <div key={m.id} onClick={() => navigate(`/people/${partnerId}`)}
                style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 14px', background: 'rgba(255,255,255,0.04)', borderRadius: 12, marginBottom: 8, cursor: 'pointer', border: '1px solid rgba(255,255,255,0.06)', transition: 'background 0.15s' }}>
                <Avatar photos={partner?.photos} name={partner?.name ?? '?'} gender={partnerGender} pid={partner?.id ?? 0} size={40} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div title={partner ? getPersonDisplayName(partner, people) : '이름 없음'} style={{ ...S.singleLineEllipsis, fontSize: 14, fontWeight: 600 }}>{partner ? getPersonDisplayName(partner, people) : '이름 없음'}</div>
                  <div style={{ ...S.balancedText, fontSize: 12, color: 'rgba(255,255,255,0.4)', marginTop: 2 }}>
                    {[partner?.year && `${partner.year}년생`, partner?.location].filter(Boolean).join(' · ')}
                  </div>
                </div>
                <span style={{ fontSize: 12, fontWeight: 700, padding: '3px 10px', borderRadius: 9999, whiteSpace: 'nowrap', color: c, background: `${c}20`, border: `1px solid ${c}50` }}>
                  {RESULT_EMOJI[m.result]} {m.result}
                </span>
              </div>
            )
          })
        )}
      </div>}

      {showEdit && (
        <Modal title="인물 수정" onClose={() => setShowEdit(false)}>
          <PersonForm initial={person} lockProfile={Boolean(person.registered_by_pass_id)}
            introducerNames={getIntroducerOptions(people, registrants)}
            automaticIntroducer={getAutomaticIntroducer(person, registrants)} onSave={handleSave} />
        </Modal>
      )}

      {showConfirmDelete && (
        <ConfirmDialog
          message={`${person.name ?? '이 인물'}을 완전히 삭제할까요?`}
          subMessage="되돌릴 수 없어요. 관련 매칭도 삭제됩니다"
          confirmLabel="완전 삭제"
          confirmColor="linear-gradient(135deg,#ef4444,#dc2626)"
          onConfirm={handleDelete}
          onCancel={() => setShowConfirmDelete(false)}
        />
      )}

      {lightbox && (
        <Lightbox photos={lightbox.photos} startIdx={lightbox.idx} onClose={() => setLightbox(null)} />
      )}

      {showShareSheet && (
        <div
          onClick={() => setShowShareSheet(false)}
          style={{ position: 'fixed', inset: 0, zIndex: 300, background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'flex-end' }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ width: '100%', background: '#1a1830', borderRadius: '20px 20px 0 0', padding: '20px 16px 36px', border: '1px solid rgba(255,255,255,0.1)' }}
          >
            <div style={{ fontSize: 13, color: 'rgba(255,255,255,0.4)', textAlign: 'center', marginBottom: 16 }}>공유 방식 선택</div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <button onClick={handleShareTextOnly}
                style={{ padding: '14px 16px', borderRadius: 12, border: '1px solid rgba(255,255,255,0.1)', background: 'rgba(255,255,255,0.04)', color: 'rgba(255,255,255,0.85)', fontSize: 14, fontWeight: 600, cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit' }}>
                📋 텍스트만 공유
              </button>
              {person.photos.length > 0 && (
                <button onClick={handleSharePhotosOnly}
                  style={{ padding: '14px 16px', borderRadius: 12, border: '1px solid rgba(255,255,255,0.1)', background: 'rgba(255,255,255,0.04)', color: 'rgba(255,255,255,0.85)', fontSize: 14, fontWeight: 600, cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit' }}>
                  🖼️ 사진만 공유
                </button>
              )}
              {person.photos.length > 0 && (
                <button onClick={handleShareBoth}
                  style={{ padding: '14px 16px', borderRadius: 12, border: '1px solid rgba(255,255,255,0.1)', background: 'rgba(255,255,255,0.04)', color: 'rgba(255,255,255,0.85)', fontSize: 14, fontWeight: 600, cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit' }}>
                  📋🖼️ 텍스트 + 사진 함께
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
