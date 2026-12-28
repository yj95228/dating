import { guestFn, supabase } from '@/lib/supabase'
import { messageFrom, statusOf } from '@/lib/guestProfile'

export type PersonState = 'waiting' | 'opened' | 'public' | 'private'
  | 'needs-review' | 'stopped' | 'deleted-requested'

export type MyPerson = {
  id: number
  name: string | null
  gender: 'male' | 'female'
  year: string | null
  height: number | null
  location: string | null
  job: string | null
  is_direct: boolean
  public_ideal_type: string
  public_traits: string
  status: string
  createdAt: string
  editable: boolean
  state: PersonState
}

export const STATE_LABEL: Record<PersonState, string> = {
  waiting: '확인 요청 전이거나 아직 안 열어봤어요',
  opened: '열어봤어요 · 아직 결정 전',
  public: '공개 중',
  private: '본인이 공개를 원하지 않아요',
  'needs-review': '다시 확인이 필요해요',
  stopped: '소개 중단됨',
  'deleted-requested': '본인이 삭제를 요청했어요',
}

export type CallResult<T> = { ok: true; data: T } | { ok: false; status: number; message: string }

// Calls a visitor action on the guest-share Edge Function and normalizes the error text.
export async function callGuestShare<T = Record<string, unknown>>(
  deviceKey: string, action: string, body: Record<string, unknown> = {},
  fallback = '처리하지 못했어요. 잠시 후 다시 시도해 주세요.', signal?: AbortSignal,
): Promise<CallResult<T>> {
  try {
    const { data, error } = await supabase.functions.invoke(guestFn('guest-share'), {
      body: { action, token: 'public', accessToken: deviceKey, ...body }, signal,
    })
    if (error || (data && typeof data === 'object' && 'error' in data)) {
      return { ok: false, status: statusOf(error),
        message: await messageFrom(error, typeof data?.error === 'string' ? data.error : fallback) }
    }
    return { ok: true, data: data as T }
  } catch {
    return { ok: false, status: 0, message: '연결이 원활하지 않아요. 다시 시도해 주세요.' }
  }
}

export type ShareOutcome = { ok: true; message: string } | { ok: false; message: string }

// Fetches the person's confirmation link at click time and hands it to the share sheet,
// falling back to the clipboard. Shared by the registration done screen and the list.
export async function sendConfirmRequest(
  deviceKey: string, personId: number, visitorName: string,
): Promise<ShareOutcome> {
  const result = await callGuestShare<{ path?: string; fromName?: string }>(deviceKey, 'my-person-link', { personId },
    '확인 링크를 만들지 못했어요. 잠시 후 다시 시도해 주세요.')
  if (!result.ok) return { ok: false, message: result.message }
  const path = result.data.path
  if (typeof path !== 'string' || !path.startsWith('/consent/'))
    return { ok: false, message: '확인 링크를 만들지 못했어요. 잠시 후 다시 시도해 주세요.' }
  const url = window.location.origin + path
  const title = '소개팅 주선 노트 프로필 확인'
  const serverName = typeof result.data.fromName === 'string' ? result.data.fromName.trim() : ''
  const text = `${visitorName.trim() || serverName || '지인'}님이 소개팅 주선 노트에 회원님 프로필을 올렸어요. `
    + '아래 링크에서 내용을 확인하고, 공개할지 직접 정해 주세요.'
  try {
    if (typeof navigator.share !== 'function') throw Error('unsupported')
    await navigator.share({ title, text, url })
    return { ok: true, message: '확인 요청을 보냈어요. 본인이 열어 보면 상태가 바뀌어요.' }
  } catch (caught) {
    if (caught instanceof DOMException && caught.name === 'AbortError')
      return { ok: false, message: '' }
    try {
      await navigator.clipboard.writeText(`${text}\n${url}`)
      return { ok: true, message: '메시지를 복사했어요. 카톡에 붙여넣어 보내 주세요.' }
    } catch {
      return { ok: false, message: '링크를 복사하지 못했어요. 브라우저에서 복사를 허용해 주세요.' }
    }
  }
}
