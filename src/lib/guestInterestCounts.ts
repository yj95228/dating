import type { SupabaseClient } from '@supabase/supabase-js'

const statuses = ['new', 'checking', 'connected', 'closed'] as const
type Status = typeof statuses[number]
type Counts = Record<Status, number>
const MAX_INLINE = 500

// Most installations have very few interest requests. Read only their status in
// one round trip, but never infer totals from a truncated PostgREST result.
export async function loadGuestInterestCounts(db: SupabaseClient): Promise<Counts | null> {
  const result = await db.from('guest_interest_requests')
    .select('status', { count: 'exact' }).range(0, MAX_INLINE - 1)
  if (result.error) return null
  if (result.count !== null && Array.isArray(result.data) && result.data.length === result.count) {
    const counts: Counts = { new: 0, checking: 0, connected: 0, closed: 0 }
    for (const row of result.data) {
      if (statuses.includes(row.status as Status)) counts[row.status as Status]++
    }
    return counts
  }
  // Preserve exact totals at scale or if the server limits returned rows.
  const results = await Promise.all(statuses.map(status =>
    db.from('guest_interest_requests').select('id', { count: 'exact', head: true }).eq('status', status)))
  if (results.some(result => result.error || result.count === null)) return null
  return { new: results[0].count!, checking: results[1].count!,
    connected: results[2].count!, closed: results[3].count! }
}
