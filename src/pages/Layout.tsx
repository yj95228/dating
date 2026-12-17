import { useEffect, useRef, useState } from 'react'
import { Outlet, NavLink, useLocation } from 'react-router-dom'
import { useData } from '@/hooks/useData'
import type { User } from '@supabase/supabase-js'

export default function Layout({ user, onSignOut }: { user: User; onSignOut: () => unknown }) {
  const { matchStats: stats, matchesRequired, matchesLoaded, matchesError, loadMatches, canManage, role, loading, initialized, error, refetch } = useData()
  const location = useLocation()
  
  // 프로필 드롭다운 메뉴 상태 관리
  const [showProfileMenu, setShowProfileMenu] = useState(false)
  const profileButtonRef = useRef<HTMLButtonElement>(null)
  const profileMenuRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!showProfileMenu) return
    const closeOnOutside = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (profileButtonRef.current?.contains(target) || profileMenuRef.current?.contains(target)) return
      setShowProfileMenu(false)
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowProfileMenu(false)
        profileButtonRef.current?.focus()
      }
    }
    document.addEventListener('pointerdown', closeOnOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [showProfileMenu])

  useEffect(() => {
    setShowProfileMenu(false)
  }, [location.pathname])

  const isDetail = location.pathname.startsWith('/people/') && location.pathname !== '/people'

  if (loading && !initialized) return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#5a5a80', fontSize: 14, fontFamily: "'Noto Sans KR', sans-serif" }}>
      불러오는 중...
    </div>
  )

  if (error && !initialized) return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12, padding: 20 }}>
      <div style={{ color: '#f87171', fontFamily: "'Noto Sans KR', sans-serif" }}>데이터를 불러오지 못했어요</div>
      <div style={{ fontSize: 13, color: '#a0a0b8', fontFamily: "'Noto Sans KR', sans-serif", textAlign: 'center' }}>다시 시도해 주세요.</div>
      <button type="button" onClick={() => void refetch()} style={{ padding: '10px 24px', borderRadius: 10, border: '1px solid rgba(255,255,255,0.12)', background: '#38245d', color: '#e9ddff', fontSize: 14, fontWeight: 600, cursor: 'pointer' }}>다시 시도</button>
    </div>
  )

  const accountMenuActionStyle: React.CSSProperties = {
    display: 'block', boxSizing: 'border-box', width: '100%',
    padding: '10px 12px', borderRadius: 10, textAlign: 'center',
    textDecoration: 'none', border: '1px solid rgba(255,255,255,0.08)',
    background: 'rgba(255,255,255,0.04)', color: '#f1f0ff',
    fontSize: 13, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer',
  }

  const headerStyle: React.CSSProperties = {
    position: 'sticky', top: 0, zIndex: 50,
    borderBottom: '1px solid rgba(255,255,255,0.07)',
    background: 'rgba(13,11,30,0.92)',
    backdropFilter: 'blur(12px)',
  }

  return (
    <div style={{ minHeight: '100vh', paddingBottom: 80, fontFamily: "'Noto Sans KR', 'Apple SD Gothic Neo', sans-serif", color: '#f1f0ff' }}>
      <div style={headerStyle}>
        <div style={{ maxWidth: 560, margin: '0 auto', padding: '20px 20px 16px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <div>
              <h1 style={{ margin: 0, fontSize: 21, fontFamily: "'Noto Serif KR', serif", fontWeight: 700, background: 'linear-gradient(135deg,#c4b5fd,#f9a8d4)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>
                💘 소개팅 주선 노트
              </h1>
              {!isDetail && canManage && (
                <div style={{ fontSize: 11, color: '#5a5a80', marginTop: 4 }}>
                  주선 {stats.total}건 · 성공 {stats.success}건 · 진행중 {stats.ongoing}건
                </div>
              )}
            </div>
            
            {/* 우측 프로필 영역 */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, position: 'relative' }}>
              {user && (
                <>
                  {/* 프로필 아바타 버튼 */}
                  <button
                    ref={profileButtonRef}
                    type="button"
                    aria-label="계정 메뉴"
                    aria-haspopup="menu"
                    aria-expanded={showProfileMenu}
                    aria-controls={showProfileMenu ? 'profile-account-menu' : undefined}
                    onClick={() => setShowProfileMenu(!showProfileMenu)}
                    style={{ 
                      width: 34, height: 34, borderRadius: '50%', 
                      background: 'linear-gradient(135deg,#7c3aed,#ec4899)', 
                      border: 'none', color: '#fff', fontWeight: 700, fontSize: 14, 
                      cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
                      boxShadow: '0 2px 8px rgba(0,0,0,0.2)'
                    }}
                  >
                    {user.email?.[0].toUpperCase() ?? '👤'}
                  </button>

                  {/* 드롭다운 메뉴 */}
                  {showProfileMenu && (
                    <>
                      {/* 실제 팝업 메뉴: 바깥 클릭·터치는 문서 이벤트로 처리 */}
                      <div id="profile-account-menu" ref={profileMenuRef} role="menu" style={{ 
                        position: 'absolute', top: 44, right: 0, zIndex: 50,
                        background: '#1a1830', border: '1px solid rgba(255,255,255,0.1)',
                        borderRadius: 14, padding: '14px', minWidth: 200,
                        boxShadow: '0 8px 24px rgba(0,0,0,0.6)'
                      }}>
                        <div style={{ fontSize: 11, color: '#8080c0', marginBottom: 4 }}>로그인된 계정</div>
                        <div style={{ fontSize: 13, color: '#e0d0ff', marginBottom: 16, wordBreak: 'break-all', fontWeight: 500 }}>
                          {user.email}
                        </div>
                        {role === 'admin' && (
                          <NavLink to="/settings" role="menuitem"
                            onClick={() => setShowProfileMenu(false)}
                            style={{ ...accountMenuActionStyle, marginBottom: 8 }}>
                            ⚙️ 설정
                          </NavLink>
                        )}
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setShowProfileMenu(false)
                            onSignOut()
                          }}
                          style={accountMenuActionStyle}
                        >
                          로그아웃
                        </button>
                      </div>
                    </>
                  )}
                </>
              )}
            </div>
          </div>
        </div>

        {!isDetail && canManage && (
          <div style={{ maxWidth: 560, margin: '0 auto', padding: '0 16px 10px', display: 'flex', gap: 6 }}>
            {[{ to: '/people', label: '인물' }, { to: '/matches', label: '매칭' }, { to: '/requests', label: '💌 신청' }].map(({ to, label }) => (
              <NavLink key={to} to={to}
                style={({ isActive }) => ({
                  flex: 1, textAlign: 'center', padding: '8px 0', borderRadius: 10,
                  fontSize: 14, fontWeight: 700, textDecoration: 'none',
                  background: isActive ? 'linear-gradient(135deg,#7c3aed,#ec4899)' : 'rgba(255,255,255,0.04)',
                  color: isActive ? '#fff' : '#6060a0',
                  transition: 'all 0.2s',
                })}
              >
                {label}
              </NavLink>
            ))}
          </div>
        )}
      </div>

      <div style={{ maxWidth: 560, margin: '0 auto', padding: '20px 16px 0' }}>
        {error && (
          <div role="status" style={{ marginBottom: 12, color: '#f87171', fontSize: 13 }}>
            목록을 새로 불러오지 못했어요.{' '}
            <button type="button" onClick={() => void refetch()} style={{ color: '#e9ddff', background: 'transparent', border: 0, textDecoration: 'underline', cursor: 'pointer', fontSize: 'inherit' }}>다시 시도</button>
          </div>
        )}
        {matchesRequired && !matchesLoaded ? (
          <div role="status" style={{ color: '#a0a0b8', textAlign: 'center', padding: 20 }}>
            {matchesError ? <>매칭 데이터를 불러오지 못했어요.{' '}
              <button type="button" onClick={() => void loadMatches()} style={{ color: '#e9ddff', background: 'transparent', border: 0, textDecoration: 'underline', cursor: 'pointer' }}>다시 시도</button>
            </> : '매칭 불러오는 중...'}
          </div>
        ) : <Outlet />}
      </div>
    </div>
  )
}

