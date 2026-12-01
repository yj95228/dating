import { S } from '@/styles'

// The disclosure text is stored as the consent record, so every page that collects
// consent must show exactly this text.
export function GuestPrivacyNotices({ registeredByName }: { registeredByName?: string } = {}) {
  return (
    <>
      <section style={{ ...S.card, padding: 16, marginBottom: 12 }}>
        <details>
          <summary style={{ cursor: 'pointer', fontSize: 15, fontWeight: 700, lineHeight: 1.7 }}>
            🔒 개인정보 수집·이용 안내 (필수) · 자세히 보기
          </summary>
          <div style={{ fontSize: 12, color: '#d3d0ea', lineHeight: 1.9, marginTop: 12 }}>
            <p><strong>정보 관리 주체:</strong> 소개팅 주선 노트 운영자(동의 링크를 관리하는 사람)</p>
            <p><strong>이용 목적:</strong> 소개팅 상대 검토·연결 및 진행 상황 관리</p>
            <p><strong>보관 정보:</strong> 이름, 사진, 성별, 출생연도, 키, 거주지, 직장/직업, 이상형, 특징, 소개 진행 상황과 매칭 이력 등. 사진은 별도 이미지 저장 서비스에 보관될 수 있어요.</p>
            <p><strong>보관 기간:</strong> 소개팅 주선이 필요한 동안이에요. 동의를 철회하거나 주선이 끝나면 불필요한 정보는 주선자가 삭제를 처리해요.</p>
            <p><strong>거부하면:</strong> 소개팅 정보 보관·관리에 참여하지 않아요. 이미 저장된 정보는 삭제를 요청할 수 있어요.</p>
          </div>
        </details>
        <p style={{ fontSize: 12, color: '#c9c4df', lineHeight: 1.8, margin: '8px 0 0' }}>
          소개팅 주선·관리를 위해 이름·사진·프로필·매칭 이력을 보관해요.
          주선 목적이 끝나거나 철회하면 불필요한 정보는 정리해요.
          거부할 수 있지만 주선에 참여할 수 없어요.
        </p>
        {registeredByName && (
          <p style={{ fontSize: 12, color: '#fde68a', lineHeight: 1.8, margin: '8px 0 0' }}>
            동의하면 운영자와 {registeredByName}님이 이 정보를 함께 보고 관리해요.
          </p>
        )}
      </section>
      <section style={{ ...S.card, padding: 16, marginBottom: 16 }}>
        <details>
          <summary style={{ cursor: 'pointer', fontSize: 15, fontWeight: 700, lineHeight: 1.7 }}>
            🌐 프로필 공개 안내 (선택) · 자세히 보기
          </summary>
          <div style={{ fontSize: 12, color: '#d3d0ea', lineHeight: 1.9, marginTop: 12 }}>
            <p><strong>공개 목적:</strong> 소개팅 상대 확인과 관심 신청</p>
            <p><strong>보여줄 정보:</strong> 위에 표시된 성별, 출생연도, 키, 거주지, 직장/직업, 관계 구분, 이상형, 특징 중 입력된 항목이에요.</p>
            <p><strong>누가 볼 수 있나요:</strong> 운영자에게 이용 승인을 받은 방문자와 기존에 등록되어 개인정보 동의를 마친 사람이에요. 개인 열람 링크가 전달되면 다른 사람도 볼 수 있어요.</p>
            <p><strong>공개 기간:</strong> 소개팅 주선이 필요한 동안이에요. 철회하거나 주선이 끝나면 공개를 중단하고, 내용이 바뀌면 다시 동의받아요.</p>
            <p><strong>거부하면:</strong> 소개팅 연결을 위한 내부 보관만 동의할 수 있고, 다른 사람에게는 공개하지 않아요. 공개 동의는 언제든 철회할 수 있어요.</p>
          </div>
        </details>
        <p style={{ fontSize: 12, color: '#c9c4df', lineHeight: 1.8, margin: '8px 0 0' }}>
          이름·사진을 제외한 프로필을 승인된 방문자·동의한 참여자에게
          소개팅 검토 목적으로 제공해요. 주선 종료나 철회 시 공개를 멈춰요.
          선택 동의를 거부해도 주선자에게만 정보를 맡길 수 있어요.
        </p>
      </section>
    </>
  )
}

export function GuestConsentChecks({ confirmedOwner, useAgreed, shareAgreed,
  setConfirmedOwner, setUseAgreed, setShareAgreed }: {
  confirmedOwner: boolean
  useAgreed: boolean
  shareAgreed: boolean
  setConfirmedOwner: (value: boolean) => void
  setUseAgreed: (value: boolean) => void
  setShareAgreed: (value: boolean) => void
}) {
  return (
    <>
      <label style={{ display: 'flex', gap: 10, marginBottom: 14, fontSize: 13, lineHeight: 1.7 }}>
        <input type="checkbox" checked={confirmedOwner}
          onChange={e => setConfirmedOwner(e.target.checked)} />
        <span>위 프로필이 제 정보임을 확인했어요.</span>
      </label>
      <label style={{ display: 'flex', gap: 10, marginBottom: 14, fontSize: 13, lineHeight: 1.7 }}>
        <input type="checkbox" checked={useAgreed}
          onChange={e => { setUseAgreed(e.target.checked); if (!e.target.checked) setShareAgreed(false) }} />
        <span>개인정보 보관·이용에 동의해요 <strong>(필수)</strong></span>
      </label>
      <label style={{ display: 'flex', gap: 10, marginBottom: 12, fontSize: 13, lineHeight: 1.7 }}>
        <input type="checkbox" checked={shareAgreed} disabled={!useAgreed}
          onChange={e => setShareAgreed(e.target.checked)} />
        <span>프로필 공개에 동의해요 <strong>(선택)</strong></span>
      </label>
    </>
  )
}
