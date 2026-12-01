import type { ReactNode } from 'react'

export type GuestProfileLike = {
  gender: 'male' | 'female'
  year: string | null
  height: number | null
  location: string | null
  job: string | null
  public_ideal_type: string
  public_traits: string
}

// Public profile body shared by the browse list and the received-interest cards.
export default function GuestPersonSummary({ p, trailing }: { p: GuestProfileLike; trailing?: ReactNode }) {
  return (
    <>
      <span style={{ display: 'grid', gridTemplateColumns: '52px minmax(0,1fr) 26px',
        columnGap: 10, alignItems: 'center' }}>
        <span aria-hidden="true" style={{ display: 'flex', alignItems: 'center',
          justifyContent: 'center', justifySelf: 'center',
          width: 42, height: 42, borderRadius: '50%',
          fontSize: 19, fontWeight: 700, lineHeight: 1,
          color: p.gender === 'male' ? '#a5b4fc' : '#f9a8d4',
          background: p.gender === 'male' ? 'rgba(99,102,241,0.2)' : 'rgba(236,72,153,0.2)' }}>
          {p.gender === 'male' ? '남' : '여'}
        </span>
        <span style={{ minWidth: 0 }}>
          <strong style={{ display: 'block', fontSize: 15 }}>
            {p.year ? `${p.year}년생` : '프로필'}
          </strong>
          <span style={{ color: '#a9a3c9', fontSize: 12, display: 'block',
            marginTop: 3, overflowWrap: 'anywhere' }}>
            {[p.height && `${p.height}cm`, p.location, p.job].filter(Boolean).join(' · ')}
          </span>
        </span>
        {trailing ?? <span />}
      </span>
      {(p.public_ideal_type?.trim() || p.public_traits?.trim()) && (
        <span style={{ display: 'grid', gridTemplateColumns: '52px minmax(0,1fr)',
          columnGap: 10, rowGap: 10, marginTop: 14, paddingTop: 12,
          borderTop: '1px solid rgba(255,255,255,0.08)',
          fontSize: 12, lineHeight: 1.7 }}>
          {p.public_ideal_type?.trim() && (
            <>
              <strong style={{ color: '#f0cce8', fontSize: 11, alignSelf: 'start',
                textAlign: 'center', paddingTop: 1 }}>💕 이상형</strong>
              <span style={{ color: '#f0cce8', whiteSpace: 'pre-wrap',
                minWidth: 0, overflowWrap: 'anywhere' }}>
                {p.public_ideal_type.trim()}
              </span>
            </>
          )}
          {p.public_traits?.trim() && (
            <>
              <strong style={{ color: '#cdc5e8', fontSize: 11, alignSelf: 'start',
                textAlign: 'center', paddingTop: 1 }}>✨ 특징</strong>
              <span style={{ color: '#cdc5e8', whiteSpace: 'pre-wrap',
                minWidth: 0, overflowWrap: 'anywhere' }}>
                {p.public_traits.trim()}
              </span>
            </>
          )}
        </span>
      )}
    </>
  )
}
