import type { MatchResult, Person, Registrant } from '@/types'

export const RESULTS: MatchResult[] = ['진행중', '성공', '실패']

export const RESULT_COLORS: Record<MatchResult, string> = {
  '진행중': '#f59e0b',
  '성공': '#ec4899',
  '실패': '#6b7280',
}

export const RESULT_EMOJI: Record<MatchResult, string> = {
  '진행중': '⏳',
  '성공': '💕',
  '실패': '✖',
}

const MALE_GRADIENTS = [
  'linear-gradient(135deg,#6366f1,#818cf8)',
  'linear-gradient(135deg,#3b82f6,#60a5fa)',
  'linear-gradient(135deg,#0ea5e9,#38bdf8)',
]

const FEMALE_GRADIENTS = [
  'linear-gradient(135deg,#ec4899,#f9a8d4)',
  'linear-gradient(135deg,#f43f5e,#fb7185)',
  'linear-gradient(135deg,#a855f7,#d8b4fe)',
]

// Who registered this person: null when the admin did.
export const getRegistrantLabel = (person: Person, registrants: Record<string, Registrant>): string | null => {
  const passId = person.registered_by_pass_id
  if (!passId) return null
  const registrant = registrants[passId]
  if (!registrant) return '등록: 외부 참여자'
  if (registrant.applicant_kind === 'candidate') return '등록: 본인'
  const who = registrant.visitor_name?.trim()
  return who ? `등록: ${who} (소개자)` : '등록: 소개자'
}

// Explicit admin attribution takes priority over automatic registration metadata.
export const normalizeIntroducer = (value: string | null | undefined): string =>
  (value ?? '').normalize('NFKC').replace(/\s+/g, '').toLocaleLowerCase('ko-KR')

export const getAutomaticIntroducer = (person: Person, registrants: Record<string, Registrant>): string | null => {
  const registrant = person.registered_by_pass_id ? registrants[person.registered_by_pass_id] : undefined
  if (!registrant) return null
  if (registrant.applicant_kind === 'introducer') return registrant.visitor_name?.trim() || null
  if (registrant.applicant_kind !== 'candidate') return null
  const referrer = registrant.referrer_name?.trim()
  if (referrer) return referrer
  const note = registrant.referrer_note?.trim()
  return note && normalizeIntroducer(note) !== normalizeIntroducer('운영자 직접') ? note : null
}

export const getIntroducerName = (person: Person, registrants: Record<string, Registrant>): string | null =>
  person.introducer_name?.trim() || getAutomaticIntroducer(person, registrants)

export const getIntroducerOptions = (people: Person[], registrants: Record<string, Registrant>): string[] => {
  const names = new Map<string, string>()
  for (const person of people) {
    const name = getIntroducerName(person, registrants)
    if (name && !names.has(normalizeIntroducer(name))) names.set(normalizeIntroducer(name), name)
  }
  return [...names.values()].sort((a, b) => a.localeCompare(b, 'ko'))
}

// Use one mode at a time: exact name from the list, or a partial name search.
export const matchesIntroducer = (person: Person, registrants: Record<string, Registrant>,
  selected: string, query: string, canManage: boolean): boolean => {
  if (!canManage) return true
  const name = normalizeIntroducer(getIntroducerName(person, registrants))
  const exact = normalizeIntroducer(selected)
  const partial = normalizeIntroducer(query)
  return exact ? name === exact : !partial || name.includes(partial)
}

export const getAge = (year: string | null): string =>
  year ? `${new Date().getFullYear() - Number(year) + 1}살` : ''

export const getAvatarBg = (gender: 'male' | 'female', id: number): string =>
  (gender === 'male' ? MALE_GRADIENTS : FEMALE_GRADIENTS)[id % 3]

export const getPersonProfileTitle = (person: Person): string => {
  const year = person.year?.trim()
  return [
    year && `${year}년생`,
    person.height != null ? `${person.height}cm` : null,
    person.location?.trim(),
    person.job?.trim(),
  ].filter(Boolean).join(' · ') || '프로필'
}

export const sortPeopleForList = (people: Person[]): Person[] =>
  [...people].sort((a, b) =>
    Number(b.is_direct) - Number(a.is_direct)
    || (a.sort_order ?? 2147483647) - (b.sort_order ?? 2147483647)
    || (a.created_at ?? '').localeCompare(b.created_at ?? '')
    || a.id - b.id
  )

export const getPersonDisplayName = (person: Person, people: Person[]): string => {
  if (person.name?.trim()) return person.name.trim()

  const sameGender = people
    .filter((candidate) => candidate.gender === person.gender)
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id - b.id)
  const sequence = sameGender.findIndex((candidate) => candidate.id === person.id) + 1

  return `${person.gender === 'male' ? '남자' : '여자'} ${sequence || 1}`
}
