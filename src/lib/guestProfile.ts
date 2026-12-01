// Shared by the consent page (/consent/:token) and the self-registration form on /i-need-money.
// Must match CONSENT_VERSION in supabase/functions/guest-share/index.ts.
export const GUEST_PROFILE_POLICY_VERSION = 'guest-profile-v4'

export type Registration = {
  kind: 'self' | 'other' | null
  registeredCount: number
  limit: number
  hasSelfProfile: boolean
  canRegister: boolean
}

export type ProfileDraft = {
  year: string
  height: string
  location: string
  job: string
  public_ideal_type: string
  public_traits: string
}

export const validatedDraft = (draft: ProfileDraft) => {
  const year = draft.year.trim()
  const heightText = draft.height.trim()
  const location = draft.location.trim()
  const job = draft.job.trim()
  const ideal = draft.public_ideal_type.trim()
  const traits = draft.public_traits.trim()
  if (year && (!/^(19|20)\d{2}$/.test(year) || Number(year) > new Date().getFullYear()))
    throw Error('출생연도는 1900~올해 사이의 4자리 숫자로 입력해 주세요.')
  const height = heightText ? Number(heightText) : null
  if (height !== null && (!Number.isFinite(height) || height < 80 || height > 250
      || Math.round(height * 10) !== height * 10))
    throw Error('키는 80~250cm 사이에서 소수점 첫째 자리까지만 입력해 주세요.')
  if (location.length > 100 || job.length > 140 || ideal.length > 600 || traits.length > 1600)
    throw Error('입력 내용이 너무 길어요. 내용을 조금 줄여 주세요.')
  return { year: year || null, height,
    location: location || null, job: job || null,
    public_ideal_type: ideal, public_traits: traits }
}

// Reads the Korean `{ error }` message out of a failed Edge Function invoke.
export const messageFrom = async (error: unknown, fallback: string) => {
  if (!error || typeof error !== 'object' || !('context' in error)) return fallback
  const response = (error as { context?: unknown }).context
  if (!(response instanceof Response)) return fallback
  try {
    const result: unknown = await response.clone().json()
    if (result && typeof result === 'object' && 'error' in result
      && typeof result.error === 'string') return result.error
  } catch { /* parse error */ }
  return fallback
}

export const statusOf = (error: unknown) => {
  if (!error || typeof error !== 'object' || !('context' in error)) return 0
  const response = (error as { context?: unknown }).context
  return response instanceof Response ? response.status : 0
}

export const parseRegistration = (value: unknown): Registration | null => {
  if (!value || typeof value !== 'object') return null
  const r = value as Record<string, unknown>
  if (r.kind !== 'self' && r.kind !== 'other' && r.kind !== null) return null
  if (typeof r.registeredCount !== 'number' || typeof r.limit !== 'number'
    || typeof r.hasSelfProfile !== 'boolean' || typeof r.canRegister !== 'boolean') return null
  return r as unknown as Registration
}
