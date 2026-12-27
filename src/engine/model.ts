import type { Issue, Match, Scenario, Window } from '../contract'

export const limit = Symbol('search limit')
export const tooLarge = Symbol('model size limit')

export interface Cell extends Window {
  court: number
  venue: string
}

export interface Choice extends Cell {
  // Original placements this assignment would have to dislodge.
  bumps: number[]
}

interface Link {
  other: number
  before: boolean
  after: boolean
  rest: number // -1 means precedence only
}

export interface Row {
  match: Match
  home: Cell
  fixed: boolean
  resources: number[]
  links: Link[]
  choices: Choice[]
  pending: boolean
  required: boolean
  earliest: number
  latest: number
  restBound?: { next: number; minutes: number }
}

export function overlaps(a: Window, b: Window) {
  return a.start < b.end && b.start < a.end
}

function fits(a: Window, windows: Window[]) {
  return windows.some(w => w.start <= a.start && a.end <= w.end)
}

// One travel time for every venue change obeys the triangle inequality. Thus
// testing all pairs for each resource also works if its new order isn't known.
export function incompatible(a: Cell, b: Cell, link: Link, travel: number) {
  if ((link.before && a.end > b.start) || (link.after && b.end > a.start)) return true
  if (link.rest < 0) return false
  const gap = Math.max(b.start - a.end, a.start - b.end)
  return gap < link.rest + (a.venue === b.venue ? 0 : travel)
}

function clock(minutes: number) {
  const day = Math.floor(minutes / 1440)
  const pad = (v: number) => String(v).padStart(2, '0')
  return (day ? `第${day + 1}天 ` : '') + pad(Math.floor(minutes / 60) % 24) + ':' + pad(minutes % 60)
}

function proof(code: string, message: string, ...matches: Match[]): Issue {
  return { code, message, severity: 'error', matchIds: matches.map(m => m.id) }
}

// Every game in a release-time suffix must still fit in that suffix. This
// includes confirmed unplayed games whose original starts are already past.
// Pack the candidate intervals backwards per court, ignoring game identities
// (even allowing one match multiple times). This is an upper bound, also
// for mixed durations, different grids, fragmented windows and overlapping bans.
function capacity(rows: Row[], s: Scenario, closed: Window[][]): Issue | undefined {
  const ordered = [...rows].sort((a, b) => b.earliest - a.earliest)
  const cells = rows.flatMap(row => row.choices).sort((a, b) => b.start - a.start || a.end - b.end)
  const freeUntil = Array<number>(s.courts.length).fill(Infinity)
  let i = 0, supply = 0, shortage = 0
  let demand = 0
  for (let j = 0; j < ordered.length; j++) {
    const cut = ordered[j].earliest
    if (ordered[j + 1]?.earliest === cut) continue
    while (i < cells.length && cells[i].start >= cut) {
      const cell = cells[i++]
      if (cell.end > freeUntil[cell.court]) continue
      freeUntil[cell.court] = cell.start
      supply++
    }
    if (j + 1 - supply > shortage) {
      demand = j + 1
      shortage = demand - supply
    }
  }
  if (!shortage) return

  // Only blame court capacity if even ignoring participants, order, locks
  // and the delay grid proves the shortage. Overlapping availability windows
  // may overcount this bound, never undercount it.
  const affected = ordered.slice(0, demand)
  const cut = affected[demand - 1].earliest
  const duration = affected.reduce((d, r) => Math.min(d, r.match.duration), Infinity)
  const end = s.rules.deadline + s.rules.extension
  let physical = 0
  for (const [c, court] of s.courts.entries()) {
    const bans = closed[c].sort((a, b) => a.start - b.start)
    for (const w of court.windows) {
      let cursor = Math.max(cut, w.start)
      const stop = Math.min(end, w.end)
      for (const ban of bans) {
        if (ban.start >= stop) break
        physical += Math.max(0, Math.floor((ban.start - cursor) / duration))
        cursor = Math.max(cursor, ban.end)
      }
      physical += Math.max(0, Math.floor((stop - cursor) / duration))
    }
  }
  const intro = `${clock(cut)} 起有 ${demand} 场不能提前。`
  if (physical <= demand - shortage) {
    return proof('capacity', intro + `每场至少占场 ${duration} 分钟，仅按开放窗口、封场与 ${clock(end)} 截止计算，最多放下 ${physical} 场，至少缺 ${demand - physical} 个位置。请确认能否增加场地或开放时段。`)
  }
  const summary = intro + `保留所有场次时，按现有限制最多有 ${demand - shortage} 个可用位置，至少缺 ${shortage} 个。`
  const prev = affected.find(r => r.restBound)
  if (prev?.restBound) {
    const { next, minutes } = prev.restBound
    const later = rows[next]
    const id = prev.resources.find(k => later.resources.includes(k) && s.resources[k].rest === minutes)!
    const example = `例如 ${s.resources[id].id} 的 ${later.match.id} 最晚 ${clock(later.latest)} 开赛。须留 ${minutes} 分钟休息，按 ${s.rules.step} 分钟步长，${prev.match.id} 最晚只能 ${clock(prev.latest)} 开赛。请核实间隔要求或开放更多时段。`
    return { ...proof('capacity', summary + example, prev.match, later.match), resourceIds: [s.resources[id].id] }
  }
  return proof('capacity', summary + '请核对可用窗口、推迟上限和锁定要求。')
}

/** Build only from a structurally validated scenario. No assumed roster,
 * implicit overtime windows or rounding to a shared start grid. */
export function prepare(s: Scenario, check: () => void): Row[] | Issue {
  const { rules, courts, resources, matches } = s
  const { step, deadline, extension } = rules
  const travel = rules.travel ?? 0
  const courtIndex = new Map(courts.map((c, i) => [c.id, i]))
  const resourceIndex = new Map(resources.map((r, i) => [r.id, i]))
  const matchIndex = new Map(matches.map((m, i) => [m.id, i]))
  const closed: Window[][] = courts.map(() => [])
  for (const w of s.closures) closed[courtIndex.get(w.courtId)!].push(w)
  const onCourt: number[][] = courts.map(() => [])
  const rows: Row[] = matches.map((m, i) => {
    const court = courtIndex.get(m.courtId)!
    onCourt[court].push(i)
    const fixed = !!(m.started || m.locked || (m.start < rules.now && m.unplayed !== true))
    // The delay grid and maxDelay are always relative to the published start.
    const overdue = m.unplayed === true ? Math.max(0, rules.now - m.start) : 0
    const earliest = m.start + Math.ceil(overdue / step) * step
    const home = { court, venue: courts[court].venue, start: m.start, end: m.start + m.duration }
    const latest = Math.min(deadline + extension - m.duration, m.start + (fixed ? 0 : rules.maxDelay ?? Infinity))
    return { match: m, home, fixed, earliest, latest, resources: m.resourceIds.map(id => resourceIndex.get(id)!),
      links: [], choices: [], pending: false, required: false }
  })

  // Combine precedence with the strictest shared rest requirement per pair.
  const links = rows.map(() => new Map<number, Link>())
  let edgeCount = 0
  function edge(i: number, j: number) {
    let link = links[i].get(j)
    if (!link) {
      if (++edgeCount > 500_000) throw tooLarge
      link = { other: j, before: false, after: false, rest: -1 }
      links[i].set(j, link)
      rows[i].links.push(link)
    }
    return link
  }
  const previous: number[][] = resources.map(() => [])
  for (const [i, row] of rows.entries()) {
    check()
    for (const id of row.match.after ?? []) {
      const j = matchIndex.get(id)!
      edge(i, j).after = edge(j, i).before = true
    }
    for (const id of row.resources) {
      const r = resources[id]
      for (const j of previous[id]) {
        const a = edge(i, j), b = edge(j, i)
        a.rest = b.rest = Math.max(a.rest, r.rest ?? 0)
        if (r.kind === 'team' || (r.kind === 'player' && rules.keepPlayerOrder)) {
          if (row.home.start < rows[j].home.start) a.before = b.after = true
          if (row.home.start > rows[j].home.start) a.after = b.before = true
        }
      }
      previous[id].push(i)
    }
    const m = row.match
    if (row.fixed && closed[row.home.court].some(w => overlaps(w, row.home))) {
      return { ...proof('locked-closure', `${m.id}（${clock(m.start)}–${clock(row.home.end)}，${m.courtId}）已锁定且与封场重叠。请核实现场状态和封场范围。`, m), courtId: m.courtId }
    }
  }

  // If the published schedule already works, zero disruption wins for every
  // priority. Avoid materializing a full day of minute-by-minute alternatives.
  const available = (c: Cell) => fits(c, courts[c.court].windows) && !closed[c.court].some(w => overlaps(w, c))
  if (rows.every(({ home, earliest, latest, match, resources: ids, links }, i) =>
    earliest === home.start && home.start <= latest && available(home) &&
    (!match.allowedCourtIds || match.allowedCourtIds.includes(match.courtId)) &&
    ids.every(id => !resources[id].windows || fits(home, resources[id].windows!)) &&
    !onCourt[home.court].some(j => i < j && overlaps(home, rows[j].home)) &&
    !links.some(l => i < l.other && incompatible(home, rows[l.other].home, l, travel))
  )) return rows

  // Propagate latest starts backwards on precedence chains. Ignore travel in
  // this bound because the two assignments may still end up in the same venue.
  const successors = rows.map(r => r.links.filter(l => l.before).length)
  const queue = rows.map((_, i) => i).filter(i => !successors[i])
  for (const j of queue) {
    const next = rows[j]
    for (const link of next.links) {
      if (!link.after) continue
      const i = link.other, prev = rows[i]
      const gap = next.latest - Math.max(link.rest, 0) - prev.home.end
      const latest = prev.home.start + Math.floor(gap / step) * step
      if (latest < prev.latest) {
        prev.latest = latest
        prev.restBound = link.rest > 0 ? { next: j, minutes: link.rest } : undefined
      }
      if (--successors[i] === 0) queue.push(i)
    }
  }
  if (queue.length !== rows.length) {
    return proof('order-cycle', '前置场次与保序规则形成循环。请核对各场的先后要求与参赛身份。')
  }

  let cellCount = 0, bumpCount = 0
  for (const [i, row] of rows.entries()) {
    const { match: m, fixed, home } = row
    const allowed = courts.map((_, c) => c).filter(c =>
      (!fixed || c === home.court) && (!m.allowedCourtIds || m.allowedCourtIds.includes(courts[c].id)))
    const windows = row.resources.map(id => resources[id].windows).filter(w => w !== undefined)
    let pinned: Match | undefined
    for (let start = row.earliest; start <= row.latest; start += step) {
      check()
      const end = start + m.duration
      if (!windows.every(ws => fits({ start, end }, ws))) continue
      court: for (const court of allowed) {
        const cell: Choice = { start, end, court, venue: courts[court].venue, bumps: [] }
        if (!available(cell)) continue
        for (const j of onCourt[court]) {
          if (j === i || !overlaps(cell, rows[j].home)) continue
          if (rows[j].fixed) { pinned = rows[j].match; continue court }
          cell.bumps.push(j)
        }
        for (const link of row.links) {
          const j = link.other
          if (!incompatible(cell, rows[j].home, link, travel)) continue
          if (rows[j].fixed) { pinned = rows[j].match; continue court }
          if (!cell.bumps.includes(j)) cell.bumps.push(j)
        }
        // Bound browser memory as well as CPU. Truncation is never a proof.
        bumpCount += cell.bumps.length
        if (++cellCount > 200_000 || bumpCount > 2_000_000) throw tooLarge
        row.choices.push(cell)
      }
    }
    if (!row.choices.length) {
      if (fixed && pinned) return proof('locked-conflict', `${m.id} 和 ${pinned.id} 均不能移动，场地、共用资源间隔或先后要求冲突。请核对这两场的锁定与资源。`, m, pinned)
      if (row.earliest > m.start && row.earliest > row.latest) {
        return proof('missed-window', `${m.id} 已确认未赛，按原定 ${clock(m.start)} 每 ${step} 分钟一档，当前最早可排 ${clock(row.earliest)}，已超出开赛上限。请核对单场推迟、后续场次与完赛上限。`, m)
      }
      const reason = fixed ? '已锁定，原时原场不可用' :
        row.latest < m.start ? '按先后、休息和结束上限反推，最晚开赛已早于原开赛时间' :
          `在 ${clock(row.earliest)}–${clock(row.latest)} 间按 ${step} 分钟步长没有可用位置`
      return proof('no-position', `${m.id} ${reason}。请核对可用窗口、封场、先后与锁定要求。`, m)
    }
    row.required = row.pending = !row.choices.some(c => c.start === m.start && c.court === home.court)
  }
  const shortage = capacity(rows, s, closed)
  if (shortage) return shortage

  // An input may already have a collision. Reconsider both endpoints and
  // permit either to stay. A collision with a fixed game was filtered above.
  for (const row of rows) {
    if (row.required || row.fixed) continue
    const old = row.choices.find(c => c.start === row.home.start && c.court === row.home.court)!
    for (const j of old.bumps) if (!rows[j].required) row.pending = rows[j].pending = true
  }
  return rows
}
