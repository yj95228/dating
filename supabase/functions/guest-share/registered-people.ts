// Pure rules for "people I registered" and interest responses. No database
// access here, so the rules can be unit-tested with node --test.

export type RegisteredPersonState =
  | 'waiting' | 'opened' | 'public' | 'private' | 'needs-review' | 'stopped' | 'deleted-requested'

export type ConsentFacts = {
  decision: string
  management_agreed: boolean | null
  deletion_requested_at: string | null
  first_viewed_at: string | null
} | null

// Precedence, first match wins:
// 1. deleted-requested: the person asked for removal; nothing else matters.
// 2. stopped: status is not '활성' (introducer pause or admin '휴식중'/'비활성').
// 3. public: exactly the approvedPeople rule (computed by the caller).
// 4. needs-review: approved before, but no longer passes the public check
//    (profile signature/management version no longer match).
// 5. private: the person decided (management consent given, or any non-pending
//    decision) but the profile is not listed.
// 6. opened / waiting: still pending; split by whether the link was opened.
export const registeredPersonState = (
  status: string, consent: ConsentFacts, isPublic: boolean,
): RegisteredPersonState => {
  if (consent?.deletion_requested_at) return 'deleted-requested'
  if (status !== '활성') return 'stopped'
  if (isPublic) return 'public'
  if (!consent) return 'waiting'
  if (consent.decision === 'approved') return 'needs-review'
  if (consent.management_agreed === true || consent.decision !== 'pending') return 'private'
  return consent.first_viewed_at ? 'opened' : 'waiting'
}

// The introducer may correct the profile only until the person decides.
// Must match the checks in public.update_guest_registered_person.
export const introducerCanEdit = (consent: ConsentFacts): boolean =>
  consent !== null && consent.decision === 'pending'
  && consent.management_agreed !== true && !consent.deletion_requested_at

export const parsePersonId = (value: unknown): number | null =>
  Number.isSafeInteger(value) && Number(value) > 0 ? Number(value) : null

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const parseUuid = (value: unknown): string | null =>
  typeof value === 'string' && UUID.test(value) ? value.toLowerCase() : null

export type InterestResponse = 'accepted' | 'declined'
export const parseInterestResponse = (value: unknown): InterestResponse | null =>
  value === 'accepted' || value === 'declined' ? value : null

// Fixed-window counter stored in guest_access_attempts (failures = calls in
// the window, locked_until = window end). Best effort, like the other limits.
export type WindowRow = { failures: number; locked_until: string | null } | null
export const nextRateWindow = (
  row: WindowRow, nowMs: number, limit: { windowMs: number; max: number },
): { allowed: boolean; failures: number; locked_until: string } => {
  const end = row?.locked_until ? Date.parse(row.locked_until) : NaN
  if (!row || !Number.isFinite(end) || end <= nowMs) {
    return { allowed: true, failures: 1, locked_until: new Date(nowMs + limit.windowMs).toISOString() }
  }
  if (row.failures >= limit.max) return { allowed: false, failures: row.failures, locked_until: row.locked_until! }
  return { allowed: true, failures: row.failures + 1, locked_until: row.locked_until! }
}

// Received interests: only "my people" choices, and nothing that identifies the
// requester beyond a profile that is currently public anyway.
export type ChoiceRow = {
  request_id: string; person_id: number; response: string | null
}
export type RequestRow = {
  id: string; applicant_kind: string; applicant_person_id: number | null
  status: string; created_at: string
}
export type ReceivedInterest = {
  requestId: string; personId: number; myPersonName?: string
  response: string; connected: boolean; createdAt: string
  applicant: { kind: string; profile: Record<string, unknown> | null }
}
export const buildReceivedInterests = (input: {
  choices: readonly ChoiceRow[]
  requests: readonly RequestRow[]
  selfPersonId: number | null
  registeredNames: ReadonlyMap<number, string>
  publicProfiles: ReadonlyMap<number, Record<string, unknown>>
}): ReceivedInterest[] => {
  const requests = new Map(input.requests.map(r => [r.id, r]))
  const items: ReceivedInterest[] = []
  for (const choice of input.choices) {
    const personId = Number(choice.person_id)
    const isSelf = input.selfPersonId !== null && personId === input.selfPersonId
    if (!isSelf && !input.registeredNames.has(personId)) continue
    const request = requests.get(choice.request_id)
    if (!request || request.status === 'closed') continue
    const applicantId = request.applicant_person_id === null ? null : Number(request.applicant_person_id)
    items.push({
      requestId: request.id,
      personId,
      ...(isSelf ? {} : { myPersonName: input.registeredNames.get(personId)! }),
      response: choice.response ?? 'pending',
      connected: request.status === 'connected',
      createdAt: request.created_at,
      applicant: {
        kind: request.applicant_kind,
        profile: applicantId !== null ? input.publicProfiles.get(applicantId) ?? null : null,
      },
    })
  }
  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.personId - b.personId)
}
