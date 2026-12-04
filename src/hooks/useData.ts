import { useState, useEffect, useCallback, useContext, createContext, ReactNode, createElement } from 'react'
import { guestFn, supabase } from '@/lib/supabase'
import type { Person, Match, Registrant, PersonInsert, MatchInsert, MatchResult, PersonStatus, UserRole, Gender } from '@/types'

interface DataContextValue {
  people: Person[]
  matches: Match[]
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

export function DataProvider({ children, role, viewerGender }: { children: ReactNode; role: UserRole; viewerGender: Gender | null }) {
  const value = useDataInternal(role, viewerGender)
  return createElement(DataContext.Provider, { value }, children)
}

export function useData(): DataContextValue {
  const ctx = useContext(DataContext)
  if (!ctx) throw new Error('useData must be used inside DataProvider')
  return ctx
}

function useDataInternal(role: UserRole, viewerGender: Gender | null): DataContextValue {
  const [people, setPeople] = useState<Person[]>([])
  const [matches, setMatches] = useState<Match[]>([])
  const [loading, setLoading] = useState(true)
  const [initialized, setInitialized] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const canManage = role === 'admin'
  const [registrants, setRegistrants] = useState<Record<string, Registrant>>({})

  const fetchAll = useCallback(async () => {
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
            canManage
              ? supabase.from('matches').select('*').order('created_at', { ascending: false })
              : Promise.resolve({ data: [] as Match[], error: null, status: 200 }),
          ])
          const { data: p, error: pe } = peopleResult
          const { data: m, error: me } = matchResult
          if (pe) { status = peopleResult.status; throw pe }
          if (me) { status = matchResult.status; throw me }
          setPeople((p ?? []).map((person) => ({
            ...person,
            name: canManage && 'name' in person ? person.name : null,
            photos: canManage && 'photos' in person && Array.isArray(person.photos) ? person.photos : [],
          })) as Person[])
          setMatches(m ?? [])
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

  useEffect(() => { fetchAll() }, [fetchAll])

  // Labels for people registered by guests. Failure only means no labels are shown.
  useEffect(() => {
    if (!canManage) { setRegistrants({}); return }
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
  }, [canManage])

  const addPerson = async (data: PersonInsert) => {
    if (!canManage) throw new Error('Permission denied')
    const { error } = await supabase.from('people').insert(data)
    if (error) throw error
    await fetchAll()
  }

  const updatePerson = async (id: number, data: PersonInsert) => {
    if (!canManage) throw new Error('Permission denied')
    const { photos, gender, name, year, location, job, height, ideal_type, note, status, is_direct } = data
    const groupChanged = people.some(p => p.id === id && Boolean(p.is_direct) !== Boolean(is_direct))
    const changes = { photos, gender, name, year, location, job, height, ideal_type,
      note, status, is_direct, ...(groupChanged ? { sort_order: 2147483647 } : {}) }
    const { error } = await supabase.from('people')
      .update(changes)
      .eq('id', id)
    if (error) throw error
    await fetchAll()
  }

  const deletePerson = async (id: number) => {
    if (!canManage) throw new Error('Permission denied')
    await supabase.from('matches').delete().or(`male_id.eq.${id},female_id.eq.${id}`)
    const { error } = await supabase.from('people').delete().eq('id', id)
    if (error) throw error
    await fetchAll()
  }

  const updatePersonStatus = async (id: number, status: PersonStatus) => {
    if (!canManage) throw new Error('Permission denied')
    const { error } = await supabase.from('people')
      .update({ status })
      .eq('id', id)
    if (error) throw error
    await fetchAll()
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
    people, matches, loading, initialized, error, role, viewerGender, canManage, registrants, refetch: fetchAll,
    addPerson, updatePerson, deletePerson, updatePersonStatus, reorderPeople,
    addMatch, updateMatchResult, deleteMatch,
  }
}
