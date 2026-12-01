// Pure input/permission rules for visitor profile registration. No database
// access here, so the rules can be unit-tested with node --test.

export type RegistrationKind = 'self' | 'other'
export const REGISTRATION_LIMITS: Record<RegistrationKind, number> = { self: 1, other: 20 }

// The kind is derived only from server-side state: an approved request pass and
// the applicant kind stored on its request. Consent-link (person-only) passes
// and any unknown applicant kind cannot register anyone.
export const registrationKindFor = (
  pass: { request_id: string | null }, applicantKind: unknown,
): RegistrationKind | null => {
  if (!pass.request_id) return null
  return applicantKind === 'candidate' ? 'self'
    : applicantKind === 'introducer' ? 'other' : null
}

export type RegistrationStatus = {
  kind: RegistrationKind | null
  registeredCount: number
  limit: number
  hasSelfProfile: boolean
  canRegister: boolean
}
export const registrationStatus = (
  kind: RegistrationKind | null, registeredCount: number, linkedPersonId: number | null,
): RegistrationStatus => {
  const limit = kind ? REGISTRATION_LIMITS[kind] : 0
  const hasSelfProfile = linkedPersonId !== null || (kind === 'self' && registeredCount > 0)
  return {
    kind, registeredCount, limit, hasSelfProfile,
    canRegister: kind === 'self' ? !hasSelfProfile && registeredCount < limit
      : kind === 'other' ? registeredCount < limit : false,
  }
}

// Stored columns, already normalized exactly like guest-consent editableProfile
// would store them (empty optional text -> null, ideal type/traits -> '').
export type RegistrationProfile = {
  name: string; gender: 'male' | 'female'
  year: string | null; height: number | null
  location: string | null; job: string | null
  ideal_type: string; note: string
}
const PUBLIC_FIELDS = ['year', 'height', 'location', 'job', 'public_ideal_type', 'public_traits']
const REGISTRATION_FIELDS = ['name', 'gender', ...PUBLIC_FIELDS]

// Duplicated from editableProfile in supabase/functions/guest-consent/index.ts
// (functions do not share modules yet). Keep both in sync.
export const parseRegistrationProfile = (value: unknown, now = new Date()): RegistrationProfile | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const input = value as Record<string, unknown>
  if (Object.keys(input).length !== REGISTRATION_FIELDS.length
      || Object.keys(input).some(key => !REGISTRATION_FIELDS.includes(key))) return null
  const rawName = input.name
  if (typeof rawName !== 'string' || /[\x00-\x1f\x7f]/.test(rawName)) return null
  const name = rawName.trim()
  if (name.length < 1 || name.length > 40) return null
  const gender = input.gender
  if (gender !== 'male' && gender !== 'female') return null
  const text = (key: string, max: number) => {
    const v = input[key]
    if (typeof v !== 'string' || v.length > max) return null
    return v.trim()
  }
  const year = text('year', 4)
  const location = text('location', 100)
  const job = text('job', 140)
  const ideal = text('public_ideal_type', 600)
  const traits = text('public_traits', 1600)
  if (year === null || location === null || job === null || ideal === null || traits === null) return null
  if (year && (!/^(19|20)\d{2}$/.test(year) || Number(year) > now.getFullYear())) return null
  const h = input.height
  if (h !== null && (typeof h !== 'number' || !Number.isFinite(h)
      || h < 80 || h > 250 || Math.round(h * 10) !== h * 10)) return null
  return {
    name, gender,
    year: year || null, height: h as number | null,
    location: location || null, job: job || null,
    ideal_type: ideal, note: traits,
  }
}

// Self registration carries the same three checkboxes as the consent page:
// ownership and management consent are required, public disclosure optional.
export type RegistrationConsent = { decision: 'approved' | 'declined' }
export const parseRegistrationConsent = (
  value: unknown, policyVersion: string,
): RegistrationConsent | 'stale-policy' | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const input = value as Record<string, unknown>
  const allowed = ['confirmedOwner', 'useAgreed', 'shareAgreed', 'policyVersion']
  if (Object.keys(input).some(key => !allowed.includes(key))) return null
  if (input.confirmedOwner !== true || input.useAgreed !== true
      || typeof input.shareAgreed !== 'boolean') return null
  if (input.policyVersion !== policyVersion) return 'stale-policy'
  return { decision: input.shareAgreed ? 'approved' : 'declined' }
}

// Must equal managementSummary() in guest-consent for a person with no photos.
export const MANAGEMENT_FIELDS = ['이름', '사진', '성별', '출생연도', '키', '거주지', '직장/직업',
  '이상형', '특징', '후보 상태', '매칭 이력']
export const registrationManagementSummary = (name: string) => ({
  nameStored: Boolean(name.trim()),
  photoCount: 0,
  fields: [...MANAGEMENT_FIELDS],
})
