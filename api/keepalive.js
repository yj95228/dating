// Vercel Cron에서 하루 한 번 호출합니다. GitHub 예약 워크플로가 저장소 비활동으로
// 꺼져도 Supabase Free 프로젝트에 DB 활동이 남도록 하는 보조 경로입니다.
// 공개용 anon 키로 읽기 전용 RPC만 호출하며 앱 데이터는 읽지 않습니다.
export default async function handler(_req, res) {
  const url = process.env.VITE_SUPABASE_URL
  const key = process.env.VITE_SUPABASE_ANON_KEY
  if (!url || !key) {
    res.status(500).json({ ok: false, error: 'Supabase 환경변수가 없습니다.' })
    return
  }

  try {
    const response = await fetch(`${url}/rest/v1/rpc/keepalive_ping`, {
      method: 'POST',
      headers: { apikey: key, 'Content-Type': 'application/json' },
      body: '{}',
    })
    const body = await response.text()
    const ok = response.ok && body.trim() === 'true'
    res.status(ok ? 200 : 502).json({ ok, status: response.status })
  } catch {
    res.status(502).json({ ok: false, error: 'Supabase 요청 실패' })
  }
}
