import type { CheckedPlan, Closure, Court, Id, Issue, Match, Placement, Preference, Resource, Scenario, Window } from '../contract'

export const goals: Record<Preference, string> = { people: '少影响人', games: '少改场次', time: '按时优先' }
export const roles: Record<Resource['kind'], string> = { team: '队伍', player: '选手', official: '裁判' }

// Keep all times relative to the event's midnight, including overnight events.
export function clock(minutes: number) {
  return String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0')
}

export function parseTime(value: string) {
  const parts = /^(\d+):([0-5]\d)$/.exec(value.trim().replace('：', ':'))
  if (!parts) return NaN
  const n = Number(parts[1]) * 60 + Number(parts[2])
  return Number.isSafeInteger(n) ? n : NaN
}

export const dayLabel = (minutes: number) => minutes < 1440 ? '' : minutes < 2880 ? '次日' : '第'+(Math.floor(minutes / 1440) + 1)+'天'
export const localTime = (minutes: number) => [dayLabel(minutes), clock(minutes % 1440)].filter(Boolean).join(' ')
// Add event-local calendar days, never interpreting input as the device's time.
export function calendarDay(date: string, minutes: number) {
  const day = Math.floor(minutes / 1440)
  const stamp = new Date(date + 'T00:00:00Z')
  stamp.setUTCDate(stamp.getUTCDate() + day)
  return Number.isNaN(stamp.getTime()) ? dayLabel(minutes) || '首日'
    : (stamp.getUTCMonth() + 1) + '月' + stamp.getUTCDate() + '日'
}
export const range = ({ start, end }: Window) => localTime(start) + '–' +
  (dayLabel(start) === dayLabel(end) ? clock(end % 1440) : localTime(end))
export const durationText = (minutes: number) => minutes < 180 ? minutes + ' 分' :
  Math.floor(minutes / 60) + ' 小时' + (minutes % 60 ? ' '+(minutes % 60)+' 分' : '')
export const frozen = (s: Scenario, m: Match) => !!(m.locked || m.started || (m.start < s.rules.now && m.unplayed !== true))
export const overdue = (s: Scenario, m: Match) => !!m.unplayed && m.start < s.rules.now && !frozen(s, m)
export const overlap = (a: Window, b: Window) => a.start < b.end && b.start < a.end
export const courtName = (court: Court) => court.name || court.id
export const byId = <T extends { id: Id }>(items: T[]) => new Map(items.map(item => [item.id, item]))

export interface Row {
  match: Match
  before: Placement
  after: Placement
  affected: boolean
  changed: boolean
  fixed: boolean
  makeup: boolean
  search: string
}

function indexByCourt<T extends { courtId: Id }>(values: T[]) {
  const map = new Map<Id, T[]>()
  for (const value of values) {
    const list = map.get(value.courtId)
    if (list) list.push(value)
    else map.set(value.courtId, [value])
  }
  return map
}

export function prepare(s: Scenario, plan?: CheckedPlan) {
  const resources = byId(s.resources)
  const courts = byId(s.courts)
  const court = (id: Id) => courts.get(id)?.name || id
  const place = (p: Placement) => localTime(p.start) + ' ' + court(p.courtId)
  const next = new Map(plan?.placements.map(p => [p.matchId, p]))
  const closures = indexByCourt(s.closures)
  const rows: Row[] = s.matches.map(match => {
    const { id, start, courtId, duration, resourceIds } = match
    const before = { matchId: id, start, courtId }
    const after = next.get(id) ?? before
    const affected = !!closures.get(courtId)?.some(c => overlap({ start, end: start + duration }, c))
    const changed = start !== after.start || courtId !== after.courtId
    const search = [id, clock(before.start), clock(after.start), match.event, match.group, match.label, ...resourceIds, ...resourceIds.map(r => resources.get(r)?.name),
      ...[before, after].flatMap(p => [place(p), p.courtId, courts.get(p.courtId)?.venue])].join(' ').toLowerCase()
    return { match, before, after, affected, changed, fixed: frozen(s, match), makeup: overdue(s, match), search }
  }).sort((a, b) => a.before.start - b.before.start || a.before.courtId.localeCompare(b.before.courtId))
  return {
    s, plan, courts, resources, court, place, rows, closures,
    byMatch: new Map(rows.map(r => [r.match.id, r])),
    changes: rows.filter(r => r.changed),
    affected: rows.filter(r => r.affected),
    disrupted: rows.filter(r => r.affected || r.makeup),
    fixed: rows.filter(r => r.fixed),
    groups: [...new Set(rows.map(r => r.match.group).filter(Boolean))],
    events: [...new Set(rows.map(r => r.match.event).filter(Boolean))],
  }
}
export type Model = ReturnType<typeof prepare>

export function closureGroups(closures: Closure[]) {
  const groups = new Map<string, Closure[]>()
  for (const c of closures) {
    const key = JSON.stringify([c.start, c.end, c.reason || ''])
    const group = groups.get(key)
    if (group) group.push(c)
    else groups.set(key, [c])
  }
  return Array.from(groups.values()).sort(([a], [b]) => a.start - b.start)
}

// Keep worksheet labels and every source row when collapsing repeated errors.
export function groupImportIssues(items: Issue[]) {
  const groups = new Map<string, { issue: Issue; rows: number[] }>()
  for (const issue of items) {
    const message = issue.row == null ? issue.message : issue.message.replace('第 '+issue.row+' 行 ', '')
    const key = JSON.stringify([issue.severity, issue.code, message, issue.row != null])
    const group = groups.get(key) ?? { issue, rows: [] }
    if (issue.row != null) group.rows.push(issue.row)
    groups.set(key, group)
  }
  return Array.from(groups.values(), ({ issue, rows }) => {
    if (rows.length < 2) return issue
    const spans: string[] = []
    const sorted = [...new Set(rows)].sort((a,b) => a-b)
    for (let i = 0; i < sorted.length; i++) {
      const start = sorted[i]
      while (sorted[i+1] === sorted[i]+1) i++
      spans.push(start === sorted[i] ? String(start) : start+'–'+sorted[i])
    }
    const message = issue.message.replace('第 '+issue.row+' 行 ', '')
    return { ...issue, row: undefined, message: '第 '+spans.join('、')+' 行（共 '+rows.length+' 条） · '+message }
  })
}

export function uniqueIssues(...sources: Issue[][]) {
  const grouped = new Map<string, Issue>()
  for (const issues of sources) for (const issue of issues) {
    grouped.set(JSON.stringify([issue.severity, issue.code, issue.row, issue.message, issue.matchIds, issue.resourceIds, issue.courtId]), issue)
  }
  return Array.from(grouped.values())
}

// Choose the axis independently of the filter or the selected layer so a
// comparison never moves the original and proposed slots under the pointer.
export function axis(model: Model, extra: Placement[] = []) {
  let first = Infinity
  let last = -Infinity
  const durations = []
  for (const r of model.rows) {
    first = Math.min(first, r.before.start, r.after.start)
    last = Math.max(last, Math.max(r.before.start, r.after.start) + r.match.duration)
    durations.push(r.match.duration)
  }
  for (const p of extra) last = Math.max(last, p.start + (model.byMatch.get(p.matchId)?.match.duration || 0))
  for (const c of model.s.closures) {
    first = Math.min(first, c.start)
    last = Math.max(last, c.end)
  }
  durations.sort((a, b) => a - b)
  const typical = Math.max(1, durations[Math.floor(durations.length / 3)] || 30)
  const step = [5, 10, 15, 20, 30, 60, 120, 240, 360].find(n => n >= typical * (typical >= 60 ? .6 : .9)) || 720
  const start = Number.isFinite(first) ? Math.floor(first / Math.min(step,30)) * Math.min(step,30) : 0
  const end = Math.max(start + step, start + Math.ceil((last - start) / step) * step)
  return { start, end, step, typical }
}

export function unavailable(windows: Window[], start: number, end: number) {
  let cursor = start
  const off = []
  for (const w of [...windows].sort((a, b) => a.start - b.start)) {
    if (cursor >= end) break
    if (w.start > cursor) off.push({ start: cursor, end: Math.min(end, w.start) })
    cursor = Math.max(cursor, w.end)
  }
  if (cursor < end) off.push({ start: cursor, end })
  return off
}

export type Layer = 'before' | 'after'
export type Status = 'all' | 'changed' | 'affected' | 'fixed' | 'makeup'
export function filterBoard(model: Model, layer: Layer, query: string, status: Status, group: string, event: string, courtId: Id) {
  const terms = query.trim().toLowerCase().split(/\s+/)
  const matching = model.rows.filter(r => (status === 'all' || r[status])
    && (!group || group === r.match.group) && (!event || event === r.match.event)
    && (!courtId || r[layer].courtId === courtId) && terms.every(term => r.search.includes(term)))
  const placed = indexByCourt(matching.map(row => ({ ...row[layer], row })))
  const lanes = model.s.courts.filter(c => !courtId || c.id === courtId).map(court => {
    const items = (placed.get(court.id) || []).sort((a, b) => a.start - b.start)
    // Stack overlapping input matches instead of hiding one beneath another.
    const ends: number[] = []
    const blocks = items.map(({ row, start }) => {
      let lane = ends.findIndex(end => end <= start)
      if (lane < 0) lane = ends.length
      ends[lane] = start + row.match.duration
      return { row, lane, start }
    })
    return { court, blocks, count: Math.max(1, ends.length) }
  })
  return { lanes, matching }
}
