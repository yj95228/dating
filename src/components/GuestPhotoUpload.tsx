import { useRef, useState } from 'react'
import { callGuestShare } from '@/lib/guestShare'

// Re-encode client-side to remove embedded EXIF and keep the private upload small.
async function jpegOf(file: File): Promise<string> {
  if (!file.type.startsWith('image/') || file.size > 20 * 1024 * 1024) throw Error('20MB 이하의 사진을 선택해 주세요.')
  const url = URL.createObjectURL(file)
  try {
    const img = new Image()
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve(); img.onerror = () => reject(Error('사진을 열지 못했어요.'))
      img.src = url
    })
    const canvas = document.createElement('canvas')
    const scale = Math.min(1, 1280 / Math.max(img.width, img.height))
    canvas.width = Math.max(1, Math.round(img.width * scale))
    canvas.height = Math.max(1, Math.round(img.height * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) throw Error('사진을 처리하지 못했어요.')
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    for (const quality of [0.82, 0.65, 0.45, 0.3]) {
      const encoded = canvas.toDataURL('image/jpeg', quality).split(',')[1]
      if (encoded && encoded.length <= 1048576) return encoded
    }
    throw Error('사진 용량이 커요. 다른 사진을 선택해 주세요.')
  } finally { URL.revokeObjectURL(url) }
}

export default function GuestPhotoUpload({ deviceKey, personId }: { deviceKey: string; personId: number }) {
  const [allowed, setAllowed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [failed, setFailed] = useState(false)
  const fileRef = useRef<HTMLInputElement>(null)
  const running = useRef(false)
  const send = async (files: FileList | null) => {
    if (!files?.length || running.current || !allowed) return
    running.current = true; setBusy(true); setMessage(''); setFailed(false)
    let count = 0
    try {
      for (const file of Array.from(files)) {
        const jpeg = await jpegOf(file)
        const result = await callGuestShare<{ uploaded?: boolean }>(deviceKey, 'upload-introducer-photo',
          { personId, permissionConfirmed: true, jpeg }, '사진을 등록하지 못했어요.')
        if (!result.ok) throw Error(result.message)
        if (!result.data.uploaded) throw Error('사진을 등록하지 못했어요.')
        count++
      }
      setMessage(count + '장 등록했어요.')
    } catch (error) {
      setFailed(true); setMessage((count ? count + '장 등록했어요. ' : '') + (error instanceof Error ? error.message : '사진을 등록하지 못했어요.'))
    } finally {
      setBusy(false); running.current = false
      if (fileRef.current) fileRef.current.value = ''
    }
  }
  return (
    <details style={{ textAlign: 'left', margin: '10px 0', fontSize: 12, color: '#c9c4df' }}>
      <summary style={{ cursor: 'pointer', color: '#c4b5fd', fontWeight: 600 }}>📷 사진 등록 (선택)</summary>
      <p style={{ lineHeight: 1.7, margin: '8px 0' }}>운영자만 볼 수 있어요. 본인이 확인한 이후에는 운영자에게 추가를 요청해 주세요.</p>
      <label style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 8 }}>
        <input type="checkbox" checked={allowed} disabled={busy} onChange={e => setAllowed(e.target.checked)} />
        사진을 전달해도 된다는 본인의 허락을 받았어요.
      </label>
      <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={e => void send(e.target.files)} />
      <button type="button" className="btn-outline" disabled={!allowed || busy}
        onClick={() => fileRef.current?.click()} style={{ fontSize: 12 }}>{busy ? '사진 등록 중...' : '사진 추가'}</button>
      {message && <p role={failed ? 'alert' : 'status'} style={{ color: failed ? '#f87171' : '#a7f3d0', margin: '8px 0 0' }}>{message}</p>}
    </details>
  )
}
