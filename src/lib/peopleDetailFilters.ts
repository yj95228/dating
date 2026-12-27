import type { Person } from '@/types'

export type PeopleDetailFilters = {
  minAge: string; maxAge: string; minHeight: string; maxHeight: string
  location: string; job: string
}

export const emptyPeopleDetailFilters = (): PeopleDetailFilters => ({
  minAge: '', maxAge: '', minHeight: '', maxHeight: '', location: '', job: '',
})

const normalize = (value: string | null | undefined) =>
  (value ?? '').normalize('NFKC').toLocaleLowerCase('ko-KR').replace(/\s+/g, '')

function parseBound(raw: string, limit: number, integer: boolean): number | null {
  if (!raw.trim()) return null
  const value = Number(raw)
  return Number.isFinite(value) && value >= 1 && value <= limit && (!integer || Number.isInteger(value))
    ? value : NaN
}

const inRange = (value: number | null, min: number | null, max: number | null) =>
  (min === null && max === null) ||
  (value !== null && Number.isFinite(value) && (min === null || value >= min) && (max === null || value <= max))

// Same calendar-year counting age as the existing person cards.
function ageOf(year: string | null, currentYear: number): number | null {
  const trimmed = year?.trim()
  if (!trimmed || !/^\d{4}$/.test(trimmed)) return null
  const age = currentYear - Number(trimmed) + 1
  return age >= 1 && age <= 130 ? age : null
}

export function compilePeopleDetailFilters(filters: PeopleDetailFilters, canManage: boolean, currentYear = new Date().getFullYear()) {
  const { minAge, maxAge, minHeight, maxHeight, location, job } = filters
  const ageActive = Boolean(minAge.trim() || maxAge.trim())
  const heightActive = Boolean(minHeight.trim() || maxHeight.trim())
  const locationQuery = normalize(location)
  const jobQuery = normalize(job)
  const activeCount = canManage ? [ageActive, heightActive, Boolean(locationQuery), Boolean(jobQuery)].filter(Boolean).length : 0
  const aMin = parseBound(minAge, 130, true)
  const aMax = parseBound(maxAge, 130, true)
  const hMin = parseBound(minHeight, 300, false)
  const hMax = parseBound(maxHeight, 300, false)
  const invalid = (min: number | null, max: number | null) =>
    Number.isNaN(min) || Number.isNaN(max) || (min !== null && max !== null && min > max)
  const error = !canManage ? '' : invalid(aMin, aMax) ? '나이 범위를 확인해 주세요.'
    : invalid(hMin, hMax) ? '키 범위를 확인해 주세요.' : ''
  return {
    activeCount, error,
    matches(person: Pick<Person, 'year' | 'height' | 'location' | 'job'>): boolean {
      if (!canManage || activeCount === 0) return true
      if (error) return false
      return inRange(ageOf(person.year, currentYear), aMin, aMax)
        && inRange(person.height, hMin, hMax)
        && (!locationQuery || normalize(person.location).includes(locationQuery))
        && (!jobQuery || normalize(person.job).includes(jobQuery))
    },
  }
}
