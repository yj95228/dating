import { removePrivatePhotos } from '@/lib/privatePhoto'
import { useState, useEffect, useCallback, useRef, useContext, createContext, ReactNode, createElement } from 'react'
import { guestFn, supabase } from '@/lib/supabase'
import type { Person, Match, Registrant, PersonInsert, MatchInsert, MatchResult, PersonStatus, UserRole, Gender } from '@/types'

import type { AppBootstrap, MatchStats } from './useAuth'

const emptyStats: MatchStats = { total: 0, success: 0, ongoing: 0 }
function normalizePeople(people: Person[], canManage: boolean): Person[] {
  return people.map(person => ({
    ...person,
    name: canManage && 'name' in person ? person.name : null,
    photos: canManage && 'photos' in person && Array.isArray(person.photos) ? person.photos : [],
    introducer_name: canManage ? person.introducer_name ?? null : null,
  }))
}

interface DataContextValue {
  people: Person[]
  matches: Match[]
  matchStats: MatchStats
  matchesRequired: boolean
  matchesLoaded: boolean
  matchesError: boolean
  loadMatches: () => Promise<void>
  loading: boolean
  initialized: boolean
  error: string | null
  role: UserRole
  viewerGender: Gender | null
  canManage: boolean
  registrants: Record<string, Registrant>
  refetch: () => Promise<void>
  addPerson: (data: PersonInsert) => Promise<void>
  updatePerson: (id: number, data: PersonInsert) => Promise<void>
  deletePerson: (id: number) => Promise<void>
  updatePersonStatus: (id: number, status: PersonStatus) => Promise<void>
  reorderPeople: (isDirect: boolean, orderedIds: number[]) => Promise<void>
  addMatch: (data: MatchInsert) => Promise<void>
  updateMatchResult: (id: number, result: MatchResult) => Promise<void>
  deleteMatch: (id: number) => Promise<void>
}

const DataContext = createContext<DataContextValue | null>(null)

const RETRY_DELAYS = [1000, 2000, 4000]

function isRetryableReadError(error: unknown, status?: number) {
  if (status === 0 || status === 408 || status === 429 || (status !== undefined && status >= 500 && status <= 599)) return true
  if (error instanceof TypeError) return /fetch|network|load failed/i.test(error.message)
  if (!error || typeof error !== 'object' || !('code' in error)) return false
  return ['57014', 'PGRST000', 'PGRST001', 'PGRST002', 'PGRST003'].includes(String(error.code))
}

function logReadError(error: unknown, status: number | undefined, attempt: number) {
  const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined
  // Log diagnostic metadata only, never profile data, tokens or raw error details.
  console.warn('Failed to load app data', { status, code, attempt, type: error instanceof Error ? error.name : undefined })
}

export function DataProvider({ children, role, viewerGender, initialData, matchesRequired = false, registrantsRequired = false }: {
  children: ReactNode; role: UserRole; viewerGender: Gender | null; initialData?: AppBootstrap; matchesRequired?: boolean; registrantsRequired?: boolean
}) {
  const value = useDataInternal(role, viewerGender, initialData, matchesRequired, registrantsRequired)
  return createElement(DataContext.Provider, { value }, children)
}

export function useData(): DataContextValue {
  const ctx = useContext(DataContext)
  if (!ctx) throw new Error('useData must be used inside DataProvider')
  return ctx
}

function useDataInternal(role: UserRole, viewerGender: Gender | null, initialData: AppBootstrap | undefined, matchesRequired: boolean, registrantsRequired: boolean): DataContextValue {
  // Keep the verified bootstrap in memory only; the keyed provider is remounted on account/role changes.
  const [seed] = useState(initialData)
  const [people, setPeople] = useState<Person[]>(() => normalizePeople(seed?.people ?? [], role === 'admin'))
  const [matches, setMatches] = useState<Match[]>([])
  const [loading, setLoading] = useState(!seed)
  const [initialized, setInitialized] = useState(Boolean(seed))
  const [error, setError] = useState<string | null>(null)
  const canManage = role === 'admin'
  const [registrants, setRegistrants] = useState<Record<string, Registrant>>({})
  const [matchesLoaded, setMatchesLoaded] = useState(!canManage)
  const [matchesError, setMatchesError] = useState(false)
  const matchFlight = useRef<Promise<void> | null>(null)
  const matchStats = matchesLoaded ? {
    total: matches.length,
    success: matches.filter(m => m.result === '성공').length,
    ongoing: matches.filter(m => m.result === '진행중').length,
  } : seed?.matchStats ?? emptyStats

  const loadMatches = useCallback((): Promise<void> => {
    if (!canManage) return Promise.resolve()
    if (matchFlight.current) return matchFlight.current
    setMatchesError(false)
    const request = (async () => {
      try {
        const { data, error } = await supabase.from('matches').select('*').order('created_at', { ascending: false })
        if (error) throw error
        setMatches(data ?? [])
        setMatchesLoaded(true)
      } catch {
        setMatchesError(true)
      }
    })()
    matchFlight.current = request
    void request.then(() => { if (matchFlight.current === request) matchFlight.current = null })
    return request
  }, [canManage])

  const fetchAll = useCallback(async (includeMatches = true) => {
    setLoading(true)
    setError(null)
    try {
      for (let attempt = 0; attempt <= RETRY_DELAYS.length; attempt++) {
        let status: number | undefined
        try {
          const peopleQuery = canManage
            ? supabase.from('people').select('*').order('created_at', { ascending: true })
            : supabase.from('people_public').select('*').order('created_at', { ascending: true })

          const [peopleResult, matchResult] = await Promise.all([
            peopleQuery,
            canManage && includeMatches
              ? supabase.from('matches').select('*').order('created_at', { ascending: false })
              : Promise.resolve({ data: [] as Match[], error: null, status: 200 }),
          ])
          const { data: p, error: pe } = peopleResult
          const { data: m, error: me } = matchResult
          if (pe) { status = peopleResult.status; throw pe }
          if (me) { status = matchResult.status; throw me }
          setPeople(normalizePeople((p ?? []) as Person[], canManage))
          if (includeMatches || !canManage) {
            setMatches(m ?? [])
            setMatchesLoaded(true)
            setMatchesError(false)
          }
          setInitialized(true)
          return
        } catch (e) {
          logReadError(e, status, attempt + 1)
          if (attempt === RETRY_DELAYS.length || !isRetryableReadError(e, status)) {
            setError('데이터를 불러오지 못했어요')
            return
          }
          await new Promise<void>((resolve) => setTimeout(resolve, RETRY_DELAYS[attempt]))
        }
      }
    } finally {
      setLoading(false)
    }
  }, [canManage])

  useEffect(() => { if (!seed) void fetchAll() }, [fetchAll, seed])
  useEffect(() => {
    if (initialized && !loading && matchesRequired && !matchesLoaded) void loadMatches()
  }, [initialized, loading, matchesRequired, matchesLoaded, loadMatches])

  const needsRegistrants = people.some(person => Boolean(person.registered_by_pass_id)) || registrantsRequired

  // Labels for people registered by guests. Failure only means no labels are shown.
  useEffect(() => {
    if (!canManage || !initialized || !needsRegistrants) { setRegistrants({}); return }
    let cancelled = false
    void (async () => {
      try {
        const { data, error: invokeError } = await supabase.functions.invoke(guestFn('guest-share'), {
          body: { action: 'admin-registrants' },
        })
        if (cancelled || invokeError || !data?.registrants || typeof data.registrants !== 'object') return
        setRegistrants(data.registrants as Record<string, Registrant>)
      } catch { /* Labels are optional. */ }
    })()
    return () => { cancelled = true }
  }, [canManage, initialized, needsRegistrants])

  const addPerson = async (data: PersonInsert) => {
    if (!canManage) throw new Error('Permission denied')
    const { error } = await supabase.from('people').insert({
      ...data, ...(data.introducer_name !== undefined ? { introducer_name: data.introducer_name?.trim() || null } : {}),
    })
    if (error) throw error
    await fetchAll(false)
  }

  const updatePerson = async (id: number, data: PersonInsert) => {
    if (!canManage) throw new Error('Permission denied')
    const { photos, gender, name, year, location, job, height, ideal_type, note, status, is_direct, introducer_name } = data
    const groupChanged = people.some(p => p.id === id && Boolean(p.is_direct) !== Boolean(is_direct))
    const changes = { photos, gender, name, year, location, job, height, ideal_type,
      note, status, is_direct,
      ...(introducer_name !== undefined ? { introducer_name: introducer_name?.trim() || null } : {}),
      ...(groupChanged ? { sort_order: 2147483647 } : {}) }
    const { error } = await supabase.from('people')
      .update(changes)
      .eq('id', id)
    if (error) throw error
    const removed = (people.find(p => p.id === id)?.photos ?? []).filter(photo => !photos.includes(photo))
    try { await removePrivatePhotos(removed) } finally { await fetchAll(false) }
  }

  const deletePerson = async (id: number) => {
    if (!canManage) throw new Error('Permission denied')
    await supabase.from('matches').delete().or(`male_id.eq.${id},female_id.eq.${id}`)
    const removed = people.find(p => p.id === id)?.photos ?? []
    const { error } = await supabase.from('people').delete().eq('id', id)
    if (error) throw error
    try { await removePrivatePhotos(removed) } finally { await fetchAll() }
  }

  const updatePersonStatus = async (id: number, status: PersonStatus) => {
    if (!canManage) throw new Error('Permission denied')
    const { error } = await supabase.from('people')
      .update({ status })
      .eq('id', id)
    if (error) throw error
    await fetchAll(false)
  }

  // The atomic RPC checks admin access and the full group before changing ranks.
  const reorderPeople = async (isDirect: boolean, orderedIds: number[]) => {
    if (!canManage) throw new Error('Permission denied')
    const { error } = await supabase.rpc('reorder_people_group', {
      p_is_direct: isDirect,
      p_ids: orderedIds,
    })
    if (error) throw error
    const rank = new Map(orderedIds.map((id, index) => [id, (index + 1) * 1000]))
    setPeople(prev => prev.map(person => {
      const sortOrder = rank.get(person.id)
      return sortOrder === undefined ? person : { ...person, sort_order: sortOrder }
    }))
  }

  const addMatch = async (data: MatchInsert) => {
    if (!canManage) throw new Error('Permission denied')
    const { error } = await supabase.from('matches').insert(data)
    if (error) throw error
    await fetchAll()
  }

  const updateMatchResult = async (id: number, result: MatchResult) => {
    if (!canManage) throw new Error('Permission denied')
    const { error } = await supabase.from('matches').update({ result }).eq('id', id)
    if (error) throw error
    setMatches((prev) => prev.map((m) => (m.id === id ? { ...m, result } : m)))
  }

  const deleteMatch = async (id: number) => {
    if (!canManage) throw new Error('Permission denied')
    const { error } = await supabase.from('matches').delete().eq('id', id)
    if (error) throw error
    setMatches((prev) => prev.filter((m) => m.id !== id))
  }

  return {
    people, matches, matchStats, matchesRequired, matchesLoaded, matchesError, loadMatches,
    loading, initialized, error, role, viewerGender, canManage, registrants, refetch: fetchAll,
    addPerson, updatePerson, deletePerson, updatePersonStatus, reorderPeople,
    addMatch, updateMatchResult, deleteMatch,
  }
}

