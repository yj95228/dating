import { useEffect, useRef, useState } from 'react'
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useData } from '@/hooks/useData'
import Modal from '@/components/Modal'
import PersonCard from '@/components/PersonCard'
import PersonForm from '@/components/PersonForm'
import { clearPersonDraft, readPersonDraft, writePersonDraft } from '@/lib/personDraft'
import { getRegistrantLabel, sortPeopleForList, getIntroducerName, getAutomaticIntroducer, getIntroducerOptions, matchesIntroducer, normalizeIntroducer } from '@/constants'
import type { Person, PersonFormState, GenderFilter, PersonStatus } from '@/types'
import { compilePeopleDetailFilters, emptyPeopleDetailFilters, getAvailableRegions, type PeopleDetailFilters } from '@/lib/peopleDetailFilters'

type StatusFilter = 'all' | 'active' | 'resting' | 'inactive'

const filterRowStyle: CSSProperties = {
  display: 'grid', gridTemplateColumns: '38px minmax(0, 1fr)', alignItems: 'center', gap: 6,
}
const filterLabelStyle: CSSProperties = {
  fontSize: 12, lineHeight: '16px', color: '#a9a3c9', fontWeight: 600, whiteSpace: 'nowrap',
}
const filterControlsStyle: CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap', minWidth: 0,
}
// Use the same dimensions for native fields, filter choices and reset.
const filterControlStyle: CSSProperties = {
  boxSizing: 'border-box', height: 32, minHeight: 32, borderRadius: 20,
  border: '1px solid rgba(255,255,255,0.12)', padding: '0 10px',
  fontFamily: 'inherit', fontSize: 12, fontWeight: 600, lineHeight: '16px', margin: 0,
}
const introducerControlStyle: CSSProperties = {
  ...filterControlStyle, minWidth: 0, width: '100%', background: 'rgba(255,255,255,0.03)',
}
const appliedChipStyle: CSSProperties = {
  ...filterControlStyle, flex: '0 0 auto', maxWidth: 180, display: 'inline-flex',
  alignItems: 'center', gap: 5, background: 'rgba(167,139,250,0.1)', color: '#c4b5fd', cursor: 'pointer',
}

export default function PeoplePage({ userId }: { userId: string }) {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { people, canManage, viewerGender, registrants, addPerson, updatePerson, updatePersonStatus, deletePerson, reorderPeople } = useData()
  const [showFilter, setShowFilter] = useState(false)
  // Private names stay in component state instead of appearing in URLs.
  const [introducerQuery, setIntroducerQuery] = useState('')
  const [introducerSelected, setIntroducerSelected] = useState('')
  const [detailFilters, setDetailFilters] = useState(emptyPeopleDetailFilters)
  const setDetail = <K extends keyof PeopleDetailFilters>(key: K, value: PeopleDetailFilters[K]) =>
    setDetailFilters(prev => ({ ...prev, [key]: value }))
  const [sortMode, setSortMode] = useState(false)
  const [sortBusy, setSortBusy] = useState(false)
  const [sortError, setSortError] = useState('')
  const [draggingId, setDraggingId] = useState<number | null>(null)
  const [dragPreview, setDragPreview] = useState<{ isDirect: boolean; ids: number[] } | null>(null)
  const dragRef = useRef<{ cleanup: () => void } | null>(null)
  useEffect(() => () => { dragRef.current?.cleanup() }, [])
  const [formState, setFormState] = useState<{ open: boolean; person: Person | null }>(() => ({
    open: canManage && readPersonDraft(userId).open,
    person: null,
  }))

  const defaultGender: GenderFilter = !canManage && viewerGender === 'male'
    ? 'female'
    : !canManage && viewerGender === 'female'
      ? 'male'
      : 'all'
  const genderParam = searchParams.get('gender')
  const filterG: GenderFilter = genderParam === 'male' || genderParam === 'female' || genderParam === 'all'
    ? genderParam
    : defaultGender
  const statusParam = searchParams.get('status')
  const statusFilter: StatusFilter = searchParams.get('inactive') === 'true'
    ? 'inactive'
    : statusParam === 'all' || statusParam === 'resting' || statusParam === 'inactive'
      ? statusParam
      : 'active'
  const showInactive = statusFilter === 'inactive'
  const showDirect = searchParams.get('direct')
  const registeredParam = searchParams.get('registered')
  const registeredFilter: 'all' | 'me' | 'others' = registeredParam === 'me' || registeredParam === 'others'
    ? registeredParam : 'all'

  // Matchmaking filters apply only to active candidates; status browsing stays available.
  const filtersEnabled = statusFilter === 'active'
  const activePeople = people.filter(p => p.status === '활성')
  const details = compilePeopleDetailFilters(detailFilters, canManage && filtersEnabled)
  const regionOptions = canManage ? getAvailableRegions(activePeople) : []
  const introducerNames = canManage ? getIntroducerOptions(activePeople, registrants) : []
  const hasIntroducerFilter = canManage && filtersEnabled && Boolean(normalizeIntroducer(introducerQuery) || introducerSelected)
  const setFilter = (key: string, value: string | null) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      if (value === null) next.delete(key)
      else next.set(key, value)
      return next
    }, { replace: true })
  }

  const setStatusFilter = (value: StatusFilter) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      next.delete('inactive')
      if (value === 'active') next.delete('status')
      else next.set('status', value)
      return next
    }, { replace: true })
  }

  const openAdd = () => {
    writePersonDraft(userId, { open: true })
    setFormState({ open: true, person: null })
  }
  const openEdit = (p: Person) => {
    writePersonDraft(userId, { open: false })
    setFormState({ open: true, person: p })
  }
  const closeForm = () => {
    if (!formState.person) writePersonDraft(userId, { open: false })
    setFormState({ open: false, person: null })
  }

  const handleSave = async (form: PersonFormState) => {
    if (formState.person) await updatePerson(formState.person.id, form)
    else {
      await addPerson(form)
      clearPersonDraft(userId)
    }
    setFormState({ open: false, person: null })
  }

  const handleStatusChange = async (id: number, status: PersonStatus) => {
    await updatePersonStatus(id, status)
  }

  const base = people.filter((p) => {
    if (statusFilter === 'active') return p.status === '활성'
    if (statusFilter === 'resting') return p.status === '휴식중'
    if (showInactive) return p.status === '비활성'
    return true
  })

  const filtered = sortPeopleForList(base
    .filter((p) => filterG === 'all' || p.gender === filterG)
    .filter((p) => !filtersEnabled || showDirect === null || (showDirect === 'true' ? p.is_direct : !p.is_direct))
    .filter((p) => !filtersEnabled || !canManage || registeredFilter === 'all'
      || (registeredFilter === 'me' ? !p.registered_by_pass_id : Boolean(p.registered_by_pass_id)))
    .filter(p => matchesIntroducer(p, registrants, introducerSelected, introducerQuery, canManage && filtersEnabled))
    .filter(details.matches))

  // Preview each move locally: don't wait for the database to show the new order.
  // Save the full group in one RPC only when the user releases the handle.
  const orderFor = (isDirect: boolean) =>
    sortPeopleForList(people.filter(p => Boolean(p.is_direct) === isDirect)).map(p => p.id)

  const reorderIds = (current: number[], sourceId: number, targetId: number, after: boolean) => {
    const next = current.filter(id => id !== sourceId)
    const index = next.indexOf(targetId)
    if (index < 0) return current
    next.splice(index + (after ? 1 : 0), 0, sourceId)
    return next
  }

  const isSameOrder = (a: number[], b: number[]) =>
    a.length === b.length && a.every((id, i) => id === b[i])

  const persistOrder = async (isDirect: boolean, original: number[], next: number[]) => {
    if (isSameOrder(original, next)) {
      setDragPreview(null)
      return
    }
    setSortBusy(true)
    setSortError('')
    try {
      await reorderPeople(isDirect, next)
    } catch (err) {
      // The original people state was never changed; removing the preview rolls back.
      setSortError(err instanceof Error ? err.message : '순서를 저장하지 못했어요.')
    } finally {
      setDragPreview(null)
      setSortBusy(false)
    }
  }

  const beginDrag = (event: ReactPointerEvent<HTMLButtonElement>, personId: number) => {
    if (sortBusy || dragRef.current || (event.pointerType === 'mouse' && event.button !== 0)) return
    const person = people.find(p => p.id === personId)
    if (!person) return
    event.preventDefault()
    event.stopPropagation()
    const isDirect = Boolean(person.is_direct)
    const pointerId = event.pointerId
    const originY = event.clientY
    const original = orderFor(isDirect)
    const visible = new Set(filtered.filter(p => Boolean(p.is_direct) === isDirect).map(p => p.id))
    let current = [...original]
    let moved = false
    setDraggingId(personId)
    setSortError('')

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onEnd)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('blur', onCancel)
    }
    const clear = () => {
      cleanup()
      dragRef.current = null
      setDraggingId(null)
    }
    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return
      e.preventDefault()
      if (!moved && Math.abs(e.clientY - originY) < 5) return
      moved = true
      if (e.clientY < 76) window.scrollBy(0, -12)
      else if (e.clientY > window.innerHeight - 76) window.scrollBy(0, 12)
      const target = document.elementFromPoint(e.clientX, e.clientY)
        ?.closest('[data-reorder-person]') as HTMLElement | null
      const targetId = target ? Number(target.dataset.reorderPerson) : null
      if (targetId === null || targetId === personId || !visible.has(targetId)) return
      const rect = target!.getBoundingClientRect()
      const after = e.clientY >= rect.top + rect.height / 2
      const next = reorderIds(current, personId, targetId, after)
      if (isSameOrder(current, next)) return
      current = next
      setDragPreview({ isDirect, ids: next })
    }
    const onEnd = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return
      clear()
      if (moved && !isSameOrder(original, current)) {
        setDragPreview({ isDirect, ids: current })
        void persistOrder(isDirect, original, current)
      } else {
        setDragPreview(null)
      }
    }
    const onCancel = () => {
      clear()
      setDragPreview(null)
    }
    dragRef.current = { cleanup }
    window.addEventListener('pointermove', onMove, { passive: false })
    window.addEventListener('pointerup', onEnd)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('blur', onCancel)
  }

  const cancelDrag = () => {
    dragRef.current?.cleanup()
    dragRef.current = null
    setDraggingId(null)
    setDragPreview(null)
  }

  const keyboardMove = (personId: number, direction: -1 | 1) => {
    const person = filtered.find(p => p.id === personId)
    if (!person || sortBusy || dragRef.current) return
    const isDirect = Boolean(person.is_direct)
    const visibleGroup = filtered.filter(p => Boolean(p.is_direct) === isDirect)
    const index = visibleGroup.findIndex(p => p.id === personId)
    const target = visibleGroup[index + direction]
    if (!target) return
    const original = orderFor(isDirect)
    const next = reorderIds(original, personId, target.id, direction > 0)
    if (isSameOrder(original, next)) return
    setDragPreview({ isDirect, ids: next })
    void persistOrder(isDirect, original, next)
  }

  const previewPositions = dragPreview
    ? new Map(dragPreview.ids.map((id, index) => [id, index]))
    : null
  const displayedPeople = previewPositions
    ? [...filtered].sort((a, b) => {
      if (Boolean(a.is_direct) !== Boolean(b.is_direct)) {
        return Number(b.is_direct) - Number(a.is_direct)
      }
      if (Boolean(a.is_direct) !== dragPreview!.isDirect) return 0
      return (previewPositions.get(a.id) ?? Number.MAX_SAFE_INTEGER)
        - (previewPositions.get(b.id) ?? Number.MAX_SAFE_INTEGER)
    })
    : filtered

  // Default status is active, so it is not an extra applied condition.
  const resetFilters = () => {
    setSearchParams(prev => {
      const next = new URLSearchParams(prev)
      for (const key of ['direct', 'registered', 'status', 'inactive']) next.delete(key)
      return next
    }, { replace: true })
    setIntroducerSelected('')
    setIntroducerQuery('')
    setDetailFilters(emptyPeopleDetailFilters())
  }
  const activeFilters: { key: string; label: string; clear: () => void }[] = []
  if (filtersEnabled && showDirect !== null) activeFilters.push({ key: 'direct', label: showDirect === 'true' ? '직접 아는 사이' : '건너건너', clear: () => setFilter('direct', null) })
  if (filtersEnabled && canManage && registeredFilter !== 'all') activeFilters.push({ key: 'registered', label: registeredFilter === 'me' ? '내가 등록' : '다른 사람이 등록', clear: () => setFilter('registered', null) })
  if (statusFilter !== 'active') activeFilters.push({ key: 'status', label: statusFilter === 'all' ? '상태 전체' : statusFilter === 'resting' ? '휴식중' : '비활성', clear: () => setStatusFilter('active') })
  if (hasIntroducerFilter) activeFilters.push({ key: 'introducer', label: introducerSelected || introducerQuery.trim(), clear: () => { setIntroducerSelected(''); setIntroducerQuery('') } })
  const rangeLabel = (min: string, max: string, unit: string) =>
    min && max ? min + '~' + max + unit : min ? min + unit + ' 이상' : max ? max + unit + ' 이하' : ''
  if (canManage && filtersEnabled) {
    const year = rangeLabel(detailFilters.minYear, detailFilters.maxYear, '년생')
    if (year) activeFilters.push({ key: 'year', label: year, clear: () => setDetailFilters(prev => ({ ...prev, minYear: '', maxYear: '' })) })
    const height = rangeLabel(detailFilters.minHeight, detailFilters.maxHeight, 'cm')
    if (height || !detailFilters.includeUnknownHeight) activeFilters.push({
      key: 'height', label: [height, !detailFilters.includeUnknownHeight ? '미입력 제외' : ''].filter(Boolean).join(' · '),
      clear: () => setDetailFilters(prev => ({ ...prev, minHeight: '', maxHeight: '', includeUnknownHeight: true })),
    })
    const region = [detailFilters.regions.join('·'), detailFilters.location.trim()].filter(Boolean).join(' / ')
    if (region) activeFilters.push({ key: 'region', label: region, clear: () => setDetailFilters(prev => ({ ...prev, regions: [], location: '' })) })
  }
  const activeFilterCount = activeFilters.length
  const chipContent = (label: string) => (
    <>
      <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
      <span aria-hidden="true" style={{ flexShrink: 0, fontSize: 14 }}>×</span>
    </>
  )

  const genderBtn = (label: string, value: GenderFilter, activeColor: { border: string; bg: string; color: string }) => (
    <button type="button" key={value} aria-pressed={filterG === value} onClick={() => setFilter('gender', value)}
      style={{
        ...filterControlStyle, flex: '0 0 auto', minWidth: 42, padding: '0 8px', whiteSpace: 'nowrap',
        cursor: 'pointer', transition: 'all 0.15s',
        borderColor: filterG === value ? activeColor.border : 'rgba(255,255,255,0.12)',
        background: filterG === value ? activeColor.bg : 'rgba(255,255,255,0.03)',
        color: filterG === value ? activeColor.color : 'rgba(255,255,255,0.4)',
      }}>
      {label}
    </button>
  )

  const filterChip = (label: string, active: boolean, onClick: () => void, activeColor = { border: '#a78bfa', bg: 'rgba(167,139,250,0.2)', color: '#c4b5fd' }) => (
    <button type="button" aria-pressed={active} onClick={onClick} style={{
      ...filterControlStyle, flex: '0 0 auto', minWidth: 46, whiteSpace: 'nowrap',
      display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
      cursor: 'pointer', transition: 'all 0.15s',
      borderColor: active ? activeColor.border : 'rgba(255,255,255,0.12)',
      background: active ? activeColor.bg : 'rgba(255,255,255,0.03)',
      color: active ? activeColor.color : 'rgba(255,255,255,0.4)',
    }}>
      {label}
    </button>
  )

  return (
    <>
      {/* 상단 바: 적용 조건은 필터 옆부터 표시하고 공간 부족 시 자연스럽게 줄바꿈 */}
      <div style={{ display: 'flex', gap: 5, marginBottom: 10, alignItems: 'flex-start', minWidth: 0 }}>
        <div role="group" aria-label="성별 및 적용 필터"
          style={{ display: 'flex', gap: 5, alignItems: 'center', flex: '1 1 auto', minWidth: 0, flexWrap: 'wrap', padding: '2px 0' }}>
          {genderBtn('전체', 'all', { border: 'rgba(168,85,247,0.5)', bg: 'rgba(168,85,247,0.2)', color: '#d8b4fe' })}
          {genderBtn('남자', 'male', { border: '#818cf8', bg: 'rgba(129,140,248,0.2)', color: '#c7d2fe' })}
          {genderBtn('여자', 'female', { border: '#f472b6', bg: 'rgba(244,114,182,0.2)', color: '#fbcfe8' })}
          <button type="button" aria-expanded={showFilter} aria-controls="people-filter-panel"
            title={activeFilters.map(filter => filter.label).join(', ') || '필터'}
            onClick={() => setShowFilter(v => !v)}
            style={{
              ...filterControlStyle, flex: '0 0 auto', padding: '0 8px', whiteSpace: 'nowrap',
              cursor: 'pointer', transition: 'all 0.15s',
              borderColor: showFilter || activeFilterCount > 0 ? '#a78bfa' : 'rgba(255,255,255,0.12)',
              background: showFilter || activeFilterCount > 0 ? 'rgba(167,139,250,0.2)' : 'rgba(255,255,255,0.03)',
              color: showFilter || activeFilterCount > 0 ? '#c4b5fd' : 'rgba(255,255,255,0.4)',
            }}>
            필터{activeFilterCount ? ' ' + activeFilterCount : ''} {showFilter ? '▲' : '▼'}
          </button>
          {activeFilters.length > 0 && (
            <div role="group" aria-label="적용 조건" style={{ display: 'flex', gap: 5, flexWrap: 'wrap',
              flex: '0 1 auto', width: 'max-content', maxWidth: '100%', minWidth: 0 }}>
              {activeFilters.map(({ key, label, clear }) => (
                <button key={key} type="button" aria-label={label + ' 필터 해제'} title={label + ' 필터 해제'}
                  onClick={clear} style={appliedChipStyle}>{chipContent(label)}</button>
              ))}
            </div>
          )}
        </div>
        <button onClick={openAdd} className="btn-outline"
          style={{ display: canManage ? undefined : 'none', marginLeft: 'auto', marginTop: 2, flexShrink: 0, height: 32,
            padding: '0 8px', fontSize: 12, whiteSpace: 'nowrap' }}>+ 인물 추가</button>
      </div>
      {/* 필터 패널 */}
      {showFilter && (
        <div id="people-filter-panel" style={{
          background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)',
          borderRadius: 14, padding: '9px 10px', marginBottom: 10,
          display: 'grid', gap: 7,
        }}>
          {filtersEnabled && (
            <>
          <div style={filterRowStyle}>
            <div style={filterLabelStyle}>관계</div>
            <div style={filterControlsStyle} role="group" aria-label="관계 필터">
              {filterChip('전체', showDirect === null, () => setFilter('direct', null))}
              {filterChip('직접 아는 사이', showDirect === 'true', () => setFilter('direct', showDirect === 'true' ? null : 'true'))}
              {filterChip('건너건너', showDirect === 'false', () => setFilter('direct', showDirect === 'false' ? null : 'false'))}
            </div>
          </div>

          {canManage && (
            <div style={filterRowStyle}>
              <div style={filterLabelStyle}>등록자</div>
              <div style={filterControlsStyle} role="group" aria-label="등록자 필터">
                {filterChip('전체', registeredFilter === 'all', () => setFilter('registered', null))}
                {filterChip('내가 등록', registeredFilter === 'me', () => setFilter('registered', 'me'))}
                {filterChip('다른 사람이 등록', registeredFilter === 'others', () => setFilter('registered', 'others'))}
              </div>
            </div>
          )}

          {canManage && (
            <div style={filterRowStyle}>
              <div style={filterLabelStyle}>주선자</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr) 32px', gap: 5, alignItems: 'center', minWidth: 0, width: '100%', maxWidth: 300, justifySelf: 'start' }}>
                <select aria-label="주선자 선택" value={introducerSelected} className="input-field"
                  onChange={e => { setIntroducerSelected(e.target.value); setIntroducerQuery('') }}
                  style={introducerControlStyle}>
                  <option value="">전체</option>
                  {introducerSelected && !introducerNames.includes(introducerSelected) &&
                    <option value={introducerSelected}>{introducerSelected}</option>}
                  {introducerNames.map(name => <option key={name} value={name}>{name}</option>)}
                </select>
                <input aria-label="주선자 이름 검색" placeholder="이름 검색" value={introducerQuery}
                  className="input-field" type="search" maxLength={60}
                  onChange={e => { setIntroducerQuery(e.target.value); setIntroducerSelected('') }}
                  style={{ ...introducerControlStyle, appearance: 'none', WebkitAppearance: 'none' }} />
                <button type="button" aria-label="주선자 필터 초기화" title="주선자 필터 초기화"
                  disabled={!hasIntroducerFilter}
                  onClick={() => { setIntroducerSelected(''); setIntroducerQuery('') }}
                  style={{ ...filterControlStyle, padding: 0, width: 32,
                    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                    background: 'rgba(255,255,255,0.03)', color: '#c4b5fd', fontSize: 16,
                    cursor: hasIntroducerFilter ? 'pointer' : 'default', opacity: hasIntroducerFilter ? 1 : 0.35 }}>↺</button>
              </div>
            </div>
          )}

            </>
          )}
          <div style={filterRowStyle}>
            <div style={filterLabelStyle}>상태</div>
            <div style={filterControlsStyle} role="group" aria-label="상태 필터">
              {filterChip('전체', statusFilter === 'all', () => setStatusFilter('all'),
                { border: '#a78bfa', bg: 'rgba(167,139,250,0.2)', color: '#c4b5fd' })}
              {filterChip('💚 활성', statusFilter === 'active', () => setStatusFilter('active'),
                { border: '#34d399', bg: 'rgba(52,211,153,0.15)', color: '#6ee7b7' })}
              {filterChip('💛 휴식중', statusFilter === 'resting', () => setStatusFilter('resting'),
                { border: '#fbbf24', bg: 'rgba(251,191,36,0.15)', color: '#fde68a' })}
              {filterChip('🩶 비활성', showInactive, () => setStatusFilter('inactive'),
                { border: 'rgba(255,255,255,0.3)', bg: 'rgba(255,255,255,0.08)', color: 'rgba(255,255,255,0.6)' })}
            </div>
          </div>
          {/* 상세 조건: 기본 필터와 한 번에 펼칩니다. */}
          {canManage && filtersEnabled && (
            <>
                  {([
                    { label: '출생년도', min: 'minYear', max: 'maxYear', unit: '년', limit: new Date().getFullYear(), step: 1 },
                    { label: '키', min: 'minHeight', max: 'maxHeight', unit: 'cm', limit: 300, step: 0.1 },
                  ] as const).map(({ label, min, max, unit, limit, step }) => (
                    <div key={min} style={filterRowStyle}>
                      <span style={{ ...filterLabelStyle, fontSize: label === '출생년도' ? 10 : 12 }} title={label === '출생년도' ? '1995 또는 95처럼 입력' : '센티미터'}>{label}</span>
                      <div style={{ display: 'grid', gridTemplateColumns: min === 'minHeight' ? 'minmax(0, 1fr) auto minmax(0, 1fr) auto' : 'minmax(0, 1fr) auto minmax(0, 1fr)', gap: 5, alignItems: 'center',
                        width: '100%', maxWidth: 300, minWidth: 0, justifySelf: 'start' }}>
                        {([min, max] as const).map((key, index) => (
                          <div key={key} style={{ display: 'contents' }}>
                            {index === 1 && <span aria-hidden="true" style={{ color: '#a9a3c9', fontSize: 12 }}>~</span>}
                            <input type={min === 'minYear' ? 'text' : 'number'} inputMode={step === 1 ? 'numeric' : 'decimal'}
                              min={min === 'minYear' ? undefined : 1} max={min === 'minYear' ? undefined : limit} step={step}
                              maxLength={min === 'minYear' ? 4 : undefined}
                              aria-label={(index === 0 ? '최소 ' : '최대 ') + label + ' (' + unit + ')'}
                              placeholder={min === 'minYear' ? (index === 0 ? '예: 95' : '예: 00') : (index === 0 ? '최소 ' : '최대 ') + unit}
                              className="input-field" style={introducerControlStyle}
                              value={detailFilters[key]} onChange={e => setDetail(key, e.target.value)} />
                          </div>
                        ))}
                        {min === 'minHeight' && (
                          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 11,
                            color: '#a9a3c9', whiteSpace: 'nowrap', cursor: 'pointer' }}>
                            <input type="checkbox" aria-label="키 미입력 포함" checked={detailFilters.includeUnknownHeight}
                              onChange={e => setDetail('includeUnknownHeight', e.target.checked)}
                              style={{ accentColor: '#a78bfa', margin: 0 }} />
                            미입력 포함
                          </label>
                        )}
                      </div>
                    </div>
                  ))}
                  <div style={filterRowStyle}>
                    <span style={filterLabelStyle}>지역</span>
                    <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1fr)', gap: 5,
                      width: '100%', maxWidth: 300, minWidth: 0, justifySelf: 'start' }}>
                      <div style={{ position: 'relative', minWidth: 0 }}>
                        <details>
                          <summary aria-label="지역 여러 개 선택" style={{ ...introducerControlStyle, display: 'flex',
                            alignItems: 'center', justifyContent: 'space-between', gap: 4, cursor: 'pointer', listStyle: 'none' }}>
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {detailFilters.regions.length === 0 ? '전체' : detailFilters.regions.length === 1 ? detailFilters.regions[0] : detailFilters.regions.length + '개 선택'}
                            </span>
                            <span aria-hidden="true">▾</span>
                          </summary>
                          <div role="group" aria-label="지역 복수 선택" style={{ position: 'absolute', zIndex: 5, top: 'calc(100% + 4px)',
                            left: 0, minWidth: '100%', width: 'max-content', maxWidth: 'min(220px, 70vw)', maxHeight: 220, overflowY: 'auto',
                            background: '#201b35', border: '1px solid rgba(167,139,250,0.35)', borderRadius: 12, padding: 6,
                            boxShadow: '0 6px 20px rgba(0,0,0,0.25)' }}>
                            <label style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 8px', fontSize: 12, cursor: 'pointer' }}>
                              <input type="checkbox" checked={detailFilters.regions.length === 0}
                                onChange={() => setDetail('regions', [])} style={{ accentColor: '#a78bfa', margin: 0 }} /> 전체
                            </label>
                            {Array.from(new Set([...regionOptions, ...detailFilters.regions])).map(option => (
                              <label key={option} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 8px', fontSize: 12, cursor: 'pointer' }}>
                                <input type="checkbox" checked={detailFilters.regions.includes(option)}
                                  onChange={e => setDetailFilters(prev => ({ ...prev, regions: e.target.checked
                                    ? [...prev.regions, option] : prev.regions.filter(region => region !== option) }))}
                                  style={{ accentColor: '#a78bfa', margin: 0 }} /> {option}
                              </label>
                            ))}
                          </div>
                        </details>
                      </div>
                      <input type="search" aria-label="지역 검색" placeholder="상세 지역 검색" maxLength={80}
                        className="input-field" style={{ ...introducerControlStyle, appearance: 'none', WebkitAppearance: 'none' }}
                        value={detailFilters.location} onChange={e => setDetail('location', e.target.value)} />
                    </div>
                  </div>
              {details.error && <p role="alert" style={{ color: '#fca5a5', fontSize: 12, margin: 0 }}>{details.error}</p>}
            </>
          )}
          {activeFilterCount > 0 && (
            <div style={{ ...filterControlsStyle, justifyContent: 'flex-end' }}>
              <button type="button" onClick={resetFilters} style={{ ...filterControlStyle, background: 'transparent',
                color: '#c4b5fd', cursor: 'pointer' }}>초기화</button>
            </div>
          )}
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between',
        alignItems: 'center', gap: 8, margin: '14px 0 10px' }}>
        <span style={{ display: 'flex', flex: 1, minWidth: 0,
          flexWrap: 'wrap', alignItems: 'center', gap: '3px 7px',
          fontSize: 12, color: '#a9a3c9' }}>
          <span>{filtered.length}명</span>
          <span>· 남자 {filtered.filter(p => p.gender === 'male').length}명</span>
          <span>· 여자 {filtered.filter(p => p.gender === 'female').length}명</span>
        </span>
        {canManage && (
          <button type="button" disabled={sortBusy}
            aria-pressed={sortMode}
            onClick={() => { cancelDrag(); setSortMode(v => !v); setSortError('') }}
            style={{ padding: '8px 12px', borderRadius: 10, fontSize: 12,
              fontWeight: 700, cursor: sortBusy ? 'wait' : 'pointer', fontFamily: 'inherit',
              border: sortMode ? '1px solid #a78bfa' : '1px solid rgba(255,255,255,0.13)',
              background: sortMode ? 'rgba(167,139,250,0.2)' : 'rgba(255,255,255,0.045)',
              color: sortMode ? '#ddd6fe' : '#c4b5fd' }}>
            {sortMode ? '✓ 정렬 완료' : '↕ 순서 편집'}
          </button>
        )}
      </div>
      {sortBusy && <p role="status" style={{ color: '#c4b5fd', fontSize: 12 }}>변경한 순서를 저장하고 있어요…</p>}
      {sortError && <p role="alert" style={{ color: '#f87171', fontSize: 12 }}>{sortError}</p>}

      {filtered.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '64px 0', color: 'rgba(255,255,255,0.25)' }}>
          <div style={{ fontSize: 40, marginBottom: 12 }}>👤</div>
          {details.error || (hasIntroducerFilter || details.activeCount > 0 ? '조건에 맞는 인물이 없어요' : showInactive ? '비활성 인물이 없어요' : '등록된 인물이 없어요')}
        </div>
      ) : (
        displayedPeople.map((p, index) => {
          const card = (
            <PersonCard key={p.id} person={p}
              people={people}
              canManage={canManage}
              registrantLabel={getRegistrantLabel(p, registrants)}
              introducerName={canManage ? getIntroducerName(p, registrants) : null}
              onEdit={openEdit}
              onStatusChange={handleStatusChange}
              onDelete={(id) => deletePerson(id)}
              onPhotoClick={() => { if (!sortMode) navigate(`/people/${p.id}`) }}
              onClick={() => { if (!sortMode) navigate(`/people/${p.id}`) }}
            />
          )
          if (!canManage || !sortMode) return card
          return (
            <div key={p.id}>
              {(index === 0 || Boolean(displayedPeople[index - 1].is_direct) !== Boolean(p.is_direct)) && (
                <p style={{ color: '#c4b5fd', fontSize: 13, fontWeight: 700, margin: '14px 0 8px' }}>
                  {p.is_direct ? '🤝 주선자가 직접 아는 사이' : '🔗 건너건너 아는 사이'}
                </p>
              )}
              <div data-reorder-person={p.id}
                style={{ display: 'grid', gridTemplateColumns: '30px minmax(0,1fr)',
                  gap: 6, alignItems: 'start', borderRadius: 12,
                  border: draggingId === p.id ? '1px solid rgba(196,181,253,0.85)' : '1px solid transparent',
                  background: draggingId === p.id ? 'rgba(167,139,250,0.10)' : 'transparent',
                  opacity: draggingId === p.id ? 0.74 : 1,
                  transition: 'background 120ms ease' }}>
                <button type="button"
                  aria-label={`${p.name || '후보'} 순서 이동. 드래그하거나 방향키 위아래로 이동`}
                  title="끌어서 위치 이동 · 키보드 ↑↓"
                  disabled={sortBusy}
                  onClick={event => event.stopPropagation()}
                  onPointerDown={event => beginDrag(event, p.id)}
                  onKeyDown={event => {
                    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                      event.preventDefault()
                      keyboardMove(p.id, event.key === 'ArrowUp' ? -1 : 1)
                    }
                  }}
                  style={{ marginTop: 15, width: 30, height: 54, padding: 0,
                    touchAction: 'none', userSelect: 'none',
                    background: draggingId === p.id ? 'rgba(167,139,250,0.25)' : 'rgba(255,255,255,0.07)',
                    border: '1px solid rgba(196,181,253,0.35)', borderRadius: 9,
                    color: '#ddd6fe', fontSize: 21, fontWeight: 700,
                    cursor: draggingId === p.id ? 'grabbing' : 'grab' }}>
                  ⋮⋮
                </button>
                <div style={{ minWidth: 0, pointerEvents: 'none' }}>{card}</div>
              </div>
            </div>
          )
        })
      )}

      {canManage && formState.open && (
        <Modal title={formState.person ? '인물 수정' : '인물 추가'} onClose={closeForm}
          initialScrollTop={formState.person ? 0 : readPersonDraft(userId).scrollTop}
          onScrollPositionChange={formState.person ? undefined : (scrollTop) => { writePersonDraft(userId, { scrollTop }) }}>
          <PersonForm initial={formState.person} lockProfile={Boolean(formState.person?.registered_by_pass_id)}
            introducerNames={introducerNames}
            automaticIntroducer={formState.person ? getAutomaticIntroducer(formState.person, registrants) : null}
            draftUserId={formState.person ? undefined : userId} onSave={handleSave} />
        </Modal>
      )}
    </>
  )
}
