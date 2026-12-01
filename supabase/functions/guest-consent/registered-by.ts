// Pure rules for people registered by a visitor pass (guest-share
// register-profile). No database access, so node --test can cover them.

export type RegisteringPass = { id: string; person_id: number | string | null }

// An introducer registration: registered by a visitor pass that is not the
// person's own (self) pass. NULL registered_by_pass_id means the admin did it.
export const isIntroducerRegistration = (
  personId: number, pass: RegisteringPass | null,
): boolean => pass !== null && (pass.person_id === null || Number(pass.person_id) !== personId)

// Best-effort guard: the consent page sends the browse page's device key when
// the same browser has one. If that browser belongs to the introducer pass that
// registered this person, the person's own consent cannot be given from it.
export const blocksIntroducerDevice = (
  personId: number, registeringPass: RegisteringPass | null, devicePassId: string | null,
): boolean => devicePassId !== null && registeringPass !== null
  && devicePassId === registeringPass.id && isIntroducerRegistration(personId, registeringPass)

export const SELF_CONSENT_BLOCKED =
  '이 링크는 소개받는 본인이 직접 열어야 해요. 소개한 분의 기기에서는 동의할 수 없어요.'

// The management snapshot records who else can see and manage the profile.
// Additive only: no consent version changes, and nothing compares this field.
export const withSharedWith = <T extends Record<string, unknown>>(summary: T, introducerName: string | null) =>
  introducerName ? { ...summary, sharedWith: introducerName } : summary
