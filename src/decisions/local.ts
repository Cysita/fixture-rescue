import type { Court, Match, Resource, Scenario, Window } from '../contract'

export function clock(t: number) {
  return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0')
}

export const range = (w: Window) => `${clock(w.start)}–${clock(w.end)}`
export const tag = (x: { id: string; name: string }) => x.id === x.name ? x.id : `${x.name}（${x.id}）`
export const fits = (windows: Window[] | undefined, slot: Window) =>
  !windows || windows.some(w => w.start <= slot.start && w.end >= slot.end)
export const overlaps = (a: Window, b: Window) => a.start < b.end && b.start < a.end

// Two sources must both allow a placement. Adjacent windows stay separate:
// the entire game must fit a single opening in each original source.
export function intersect(a: Window[], b: Window[]) {
  return a.flatMap(x => b.filter(y => overlaps(x, y))
    .map(y => ({ start: Math.max(x.start, y.start), end: Math.min(x.end, y.end) })))
}

// The importer may infer every court's hours from the *whole day's* first
// and last match. Surface the holes on each individual court before consent,
// even if the one illustrative same-time move used a different court.
export function availabilityScope(s: Scenario) {
  const spans = new Map<string, Set<string>>()
  const blanks = new Map<string, Set<string>>()
  const reserved = new Map<string, Window[]>()
  let abbreviated = false
  const times = (values: string[]) => {
    if (values.length <= 5) return values.join('、')
    abbreviated = true
    return values.slice(0, 2).join('、') + '…' + values.at(-1) + `（共 ${values.length} 段）`
  }
  const add = (groups: Map<string, Set<string>>, time: string, name: string) => {
    if (!groups.has(time)) groups.set(time, new Set())
    groups.get(time)!.add(name)
  }
  const display = ({ start, end }: Window) => {
    const day = Math.floor(start / 1440)
    return (day ? `第${day + 1}天 ` : '') + range({ start: start - day * 1440, end: end - day * 1440 })
  }
  for (const m of s.matches) {
    if (!reserved.has(m.courtId)) reserved.set(m.courtId, [])
    reserved.get(m.courtId)!.push({ start: m.start, end: m.start + m.duration })
  }
  for (const c of s.courts) {
    const hours = [...c.windows].sort((a, b) => a.start - b.start)
    const name = tag(c)
    add(spans, hours.map(display).join('、') || '不开放', name)
    const games = reserved.get(c.id) ?? []
    const busy = [...games, ...s.closures.filter(x => x.courtId === c.id)].sort((a, b) => a.start - b.start)
    for (const w of hours) {
      const onSheet = games.filter(g => overlaps(g, w))
      const first = onSheet.reduce((v, g) => Math.min(v, g.start), Infinity)
      const last = onSheet.reduce((v, g) => Math.max(v, g.end), -Infinity)
      const until = Math.min(w.end, s.rules.deadline + s.rules.extension)
      let start = Math.max(w.start, s.rules.now)
      for (const block of [...busy, { start: until, end: until }]) {
        if (start >= until) break
        const end = Math.min(until, block.start)
        if (start < end) {
          const edge = !onSheet.length ? '（该时段未排）' : end <= first ? '（首场前）' : start >= last ? '（末场后）' : ''
          add(blanks, display({ start, end }) + edge, name)
        }
        start = Math.max(start, block.end)
      }
    }
  }
  const describe = (names: Set<string>) => {
    if (names.size <= 6) return [...names].join('、')
    abbreviated = true
    return [...names].slice(0, 4).join('、') + `等 ${names.size} 片场地`
  }
  const openings = [...spans].slice(0, 4).map(([time, names]) => describe(names) + ' ' + times(time.split('、'))).join('，')
  const holes = new Map<string, { names: Set<string>; periods: string[] }>()
  for (const [time, names] of [...blanks].sort(([a], [b]) => Number(b.endsWith('）')) - Number(a.endsWith('）')))) {
    const who = JSON.stringify([...names])
    if (!holes.has(who)) holes.set(who, { names, periods: [] })
    holes.get(who)!.periods.push(time)
  }
  const empty = [...holes.values()].slice(0, 5).map(({ names, periods }) => describe(names) + ' ' + times(periods)).join('，')
  const extra = abbreviated || spans.size > 4 || holes.size > 5
  return `所列场地时段为 ${openings}。` + (empty ? `扣除封场后，原表空档包括 ${empty}。` : '仍须扣除全部封场。')
    + (extra ? '此处为摘要，请在「编辑约束 → 开放场地」核对全部时段。' : '')
}

export interface Slot extends Window { match: Match; court: Court; moved: boolean }

export function describe(p: Slot) {
  const m = p.match
  const group = [m.event, m.group, m.label !== m.id && m.label].filter(Boolean).join('·')
  const before = p.moved ? `${clock(m.start)} ${m.courtId} → ` : ''
  return `${m.id}${group ? ' ' + group : ''} ${before}${range(p)} ${tag(p.court)}`
}

function gap(s: Scenario, a: Slot, b: Slot, rest: number) {
  const cross = a.court.venue !== b.court.venue
  const travel = cross ? (s.rules.travel ?? 0) : 0
  const actual = b.start - a.end
  if (actual < 0) return `两场重叠 ${Math.min(a.end, b.end) - b.start} 分钟`
  if (actual < rest + travel) {
    return `间隔仅 ${actual} 分钟，至少需 ${rest + travel} 分钟${travel ? '（含转场 ' + travel + ' 分钟）' : ''}`
  }
}

// The first interpretation treats the two IDs as independent. Return a
// *specific* contradiction introduced by sharing this resource, if any.
export function sharedConflict(s: Scenario, p: Slot, q: Slot, kind: Resource['kind'], rest: number) {
  const [a, b] = p.start <= q.start ? [p, q] : [q, p]
  const conflict = gap(s, a, b, rest)
  if (conflict) return conflict
  if (a.match.start > b.match.start && (kind === 'team' || (kind === 'player' && s.rules.keepPlayerOrder))) {
    return `${b.match.id} 应先于 ${a.match.id}`
  }
}

const index = <T extends { id: string }>(rows: T[]) => new Map(rows.map(r => [r.id, r]))

/** A small counterexample search, never an infeasibility test. Check one or
 * two actual rows, their fixed neighbours and the known hard rules. The
 * complete timetable is still solved and independently verified by the app. */
export class LocalSchedule {
  readonly courts
  readonly resources
  readonly matches
  readonly assignments = new Map<string, Match[]>()
  private readonly pinned: Slot[] = []
  private readonly cache = new Map<Match, Slot[]>()
  private readonly clipped = new Set<Match>()
  limited = false

  constructor(readonly s: Scenario) {
    this.courts = index(s.courts)
    this.resources = index(s.resources)
    this.matches = index(s.matches)
    for (const m of s.matches) {
      for (const id of m.resourceIds) {
        const rows = this.assignments.get(id)
        if (rows) rows.push(m)
        else this.assignments.set(id, [m])
      }
      const p = this.original(m)
      if (p && this.fixed(m)) this.pinned.push(p)
    }
  }

  original(m: Match): Slot | undefined {
    const court = this.courts.get(m.courtId)
    if (court) return { match: m, start: m.start, end: m.start + m.duration, court, moved: false }
  }

  fixed(m: Match) {
    return m.locked || m.started || (m.unplayed !== true && m.start < this.s.rules.now)
  }

  closed(p: Window, courtId: string) {
    return this.s.closures.find(c => c.courtId === courtId && overlaps(c, p))
  }

  private compatible(p: Slot, q: Slot) {
    const x = p.match, y = q.match
    if (x.id === y.id || (p.court.id === q.court.id && overlaps(p, q))) return false
    if (x.after?.includes(y.id) && q.end > p.start) return false
    if (y.after?.includes(x.id) && p.end > q.start) return false
    return x.resourceIds.every(id => {
      if (!y.resourceIds.includes(id)) return true
      const r = this.resources.get(id)
      return r && !sharedConflict(this.s, p, q, r.kind, r.rest ?? 0)
    })
  }

  slots(m: Match): Slot[] {
    const cached = this.cache.get(m)
    if (cached) {
      if (this.clipped.has(m)) this.limited = true
      return cached
    }
    const { rules } = this.s
    const last = Math.min(rules.deadline + rules.extension - m.duration,
      m.start + (this.fixed(m) ? 0 : (rules.maxDelay ?? Infinity)))
    const courts = this.s.courts.filter(c => (!m.allowedCourtIds || m.allowedCourtIds.includes(c.id))
      && (!this.fixed(m) || c.id === m.courtId))
      .sort((a, b) => Number(b.id === m.courtId) - Number(a.id === m.courtId))
    const rows: Slot[] = []
    this.cache.set(m, rows)
    if (!Number.isSafeInteger(rules.step) || rules.step <= 0 || m.duration <= 0) return rows
    if (m.unplayed === true && (m.locked || m.started)) return rows
    const ticks = m.unplayed === true ? Math.max(0, Math.ceil((rules.now - m.start) / rules.step)) : 0
    const first = m.start + ticks * rules.step
    // A bounded search keeps large imports interactive. No witness does not
    // mean equivalent interpretations and never clears a source gap.
    let tests = 0
    const truncate = () => {
      this.clipped.add(m)
      this.limited = true
      return rows
    }
    for (let start = first; start <= last; start += rules.step) {
      if (++tests > 8192) return truncate()
      const end = start + m.duration
      if (!m.resourceIds.every(id => this.resources.has(id)
        && fits(this.resources.get(id)?.windows, { start, end }))) continue
      for (const court of courts) {
        if (++tests > 8192 || rows.length >= 512) return truncate()
        const p = { match: m, start, end, court, moved: start !== m.start || court.id !== m.courtId }
        if (!fits(court.windows, p) || this.closed(p, court.id)) continue
        if (this.pinned.every(q => m === q.match || this.compatible(p, q))) rows.push(p)
      }
    }
    return rows
  }

  // Prefer the original program or a forced move. Scan by number of extra
  // changes so that a speculative two-game move cannot hide a one-game one.
  *pairs(left: Match[], right: Match[], courts?: [Court, Court]): Generator<[Slot, Slot]> {
    let tests = 0
    const target = new Map<Match, Slot[]>()
    const onRight = (m: Match) => {
      if (!courts) return this.slots(m)
      if (!target.has(m)) target.set(m, this.slots(m).filter(p => p.court === courts[1]))
      return target.get(m)!
    }
    for (let extra = 0; extra <= 2; extra++) {
      for (const x of left) for (const y of right) {
        if (++tests > 100_000) { this.limited = true; return }
        if (x === y || (left === right && x.start >= y.start)) continue
        const a = this.slots(x), b = onRight(y)
        if (!a.length || !b.length) continue
        const forceY = this.slots(y)[0].moved
        for (const p of a) {
          if (courts && p.court !== courts[0]) continue
          const moved = Number(p.moved && !a[0].moved)
          if (moved > extra) break
          for (const q of b) {
            if (++tests > 100_000) { this.limited = true; return }
            if (courts && q.start >= p.end) break
            if (courts && q.end <= p.start) continue
            const count = moved + Number(q.moved && !forceY)
            if (count > extra) break
            if (count === extra && this.compatible(p, q)) yield [p, q]
          }
        }
      }
    }
  }
}
