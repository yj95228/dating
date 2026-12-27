import type { Person } from '@/types'

export type PeopleDetailFilters = {
  minYear: string; maxYear: string; minHeight: string; maxHeight: string
  includeUnknownHeight: boolean
  regions: string[]; location: string
}

export const emptyPeopleDetailFilters = (): PeopleDetailFilters => ({
  minYear: '', maxYear: '', minHeight: '', maxHeight: '', includeUnknownHeight: true,
  regions: [], location: '',
})

const normalize = (value: string | null | undefined) =>
  (value ?? '').normalize('NFKC').toLocaleLowerCase('ko-KR').replace(/\s+/g, '')

// Administrative districts and familiar aliases, including legacy free-text locations.
// Ambiguous short names (e.g. 중구, 서구) are not assigned to a province.
export const REGION_ALIASES: Record<string, readonly string[]> = {
  서울: ['서울','종로','용산','성동구','광진','동대문','중랑','성북','강북','도봉','노원','은평','서대문','마포','양천','강서구','구로','금천','영등포','동작','관악','서초','강남','송파','강동','목동','여의도','선릉','역삼','연신내','삼전','잠실','홍대','신촌','광화문','성수','압구정','반포','이태원','합정','상암','신림','사당','신도림','가산디지털','공덕'],
  경기: ['경기','수원','광교','성남','분당','판교','용인','수지','기흥','동탄','화성','병점','부천','안양','군포','산본','의왕','과천','광명','안산','시흥','고양','일산','파주','김포','하남','미사','구리','남양주','의정부','양주','동두천','포천','연천','가평','양평','여주','이천','평택','오산','안성','청명역'],
  인천: ['인천','송도','청라','부평','계양','연수구','미추홀','영종','검단','강화','옹진'],
  부산: ['부산','해운대','서면','광안리','수영구','기장','사하구'],
  대구: ['대구','수성구','달서구','달성군'],
  대전: ['대전','유성구','대덕구'],
  광주: ['광주광역시','광산구'], // Bare 광주 can also be Gyeonggi.
  울산: ['울산','울주'],
  세종: ['세종'],
  강원: ['강원','춘천','원주','강릉','속초','동해시','삼척','홍천','평창','정선','철원','화천','양구','인제','고성군','양양','태백','횡성','영월'],
  충북: ['충북','충청북도','청주','충주','제천','음성','진천','증평','괴산','보은','옥천','영동','단양'],
  충남: ['충남','충청남도','천안','아산','당진','서산','공주','논산','계룡','보령','홍성','예산','태안','부여','서천','청양','금산'],
  전북: ['전북','전라북도','전주','익산','군산','정읍','남원','김제','완주','진안','무주','장수','임실','순창','고창','부안'],
  전남: ['전남','전라남도','목포','여수','순천','나주','광양','무안','신안','함평','영광','장성','담양','곡성','구례','고흥','보성','화순','장흥','강진','해남','영암','완도','진도'],
  경북: ['경북','경상북도','구미','포항','경주','김천','안동','영주','영천','상주','문경','경산','의성','청송','영양','영덕','청도','고령','성주','칠곡','예천','봉화','울진','울릉'],
  경남: ['경남','경상남도','창원','마산','진해','진주','김해','양산','거제','통영','사천','밀양','함안','창녕','의령','남해','하동','산청','함양','거창','합천'],
  제주: ['제주','서귀포'],
}
// 수도권 → 충청권 → 강원·전라·경상·제주 순서.
export const REGION_OPTIONS = ['서울', '경기', '인천', '충남', '충북', '대전', '세종', '강원',
  '전북', '전남', '광주', '경북', '대구', '경남', '부산', '울산', '제주']

function regionMatches(value: string, region: string): boolean {
  return (REGION_ALIASES[region] ?? []).some(term => value.includes(normalize(term)))
}
// Keep the dropdown short: only provinces represented in the actual list.
export function getAvailableRegions(people: Pick<Person, 'location'>[]): string[] {
  return REGION_OPTIONS.filter(region => people.some(person => regionMatches(normalize(person.location), region)))
}
function locationMatches(value: string, rawQuery: string): boolean {
  const query = normalize(rawQuery)
  if (!query) return true
  const region = REGION_OPTIONS.find(name => normalize(name) === query ||
    ['서울특별시','경기도','인천광역시','부산광역시','대구광역시','대전광역시','광주광역시','울산광역시','세종특별자치시','강원특별자치도','전북특별자치도'].includes(query) &&
    query.startsWith(name))
  return value.includes(query) || Boolean(region && regionMatches(value, region))
}
function parseBound(raw: string, low: number, high: number, integer: boolean): number | null {
  if (!raw.trim()) return null
  const value = Number(raw)
  return Number.isFinite(value) && value >= low && value <= high && (!integer || Number.isInteger(value)) ? value : NaN
}
function parseYear(raw: string | null, currentYear: number): number | null {
  const value = raw?.trim()
  if (!value) return null
  if (!/^\d{2}$|^\d{4}$/.test(value)) return NaN
  const n = Number(value)
  const year = value.length === 2 ? (n <= currentYear % 100 ? 2000 + n : 1900 + n) : n
  return year >= 1900 && year <= currentYear ? year : NaN
}
const inRange = (value: number | null, min: number | null, max: number | null) =>
  (min === null && max === null) ||
  (value !== null && Number.isFinite(value) && (min === null || value >= min) && (max === null || value <= max))

export function compilePeopleDetailFilters(filters: PeopleDetailFilters, canManage: boolean, currentYear = new Date().getFullYear()) {
  const { minYear, maxYear, minHeight, maxHeight, includeUnknownHeight, regions, location } = filters
  const yearActive = Boolean(minYear.trim() || maxYear.trim())
  const heightActive = Boolean(minHeight.trim() || maxHeight.trim())
  const locationActive = Boolean(regions.length || normalize(location))
  const activeCount = canManage ? [yearActive, heightActive || !includeUnknownHeight, locationActive].filter(Boolean).length : 0
  const yMin = parseYear(minYear, currentYear)
  const yMax = parseYear(maxYear, currentYear)
  const hMin = parseBound(minHeight, 1, 300, false)
  const hMax = parseBound(maxHeight, 1, 300, false)
  const invalid = (min: number | null, max: number | null) =>
    Number.isNaN(min) || Number.isNaN(max) || (min !== null && max !== null && min > max)
  const error = !canManage ? '' : invalid(yMin, yMax) ? '출생연도 범위를 확인해 주세요.'
    : invalid(hMin, hMax) ? '키 범위를 확인해 주세요.' : ''
  return {
    activeCount, error,
    matches(person: Pick<Person, 'year' | 'height' | 'location'>): boolean {
      if (!canManage || activeCount === 0) return true
      if (error) return false
      const height = typeof person.height === 'number' && Number.isFinite(person.height) && person.height > 0 ? person.height : null
      const loc = normalize(person.location)
      return inRange(parseYear(person.year, currentYear), yMin, yMax)
        && (height === null ? includeUnknownHeight : inRange(height, hMin, hMax))
        && (regions.length === 0 || regions.some(region => regionMatches(loc, region))) && locationMatches(loc, location)
    },
  }
}

