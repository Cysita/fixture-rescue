import type { Court, Issue, Match, Metrics, Placement, Resource, Scenario, Verify, Window } from '../contract'
import { error, minute, record, validate } from './input'

export { validate }

// Only the time and the court come from the candidate. Rebuild the rest from the source.
interface Booking {
  match: Match
  court: Court
  start: number
  end: number
}

const fits = (b: Booking, windows: Window[]) => windows.some(w => w.start <= b.start && b.end <= w.end)
const moved = (b: Booking) => b.start !== b.match.start || b.court.id !== b.match.courtId
const failed = (issues: Issue[]) => issues.some(i => i.severity === 'error')

function clock(t: number) {
  const day = Math.floor(t / 1440)
  const pad = (v: number) => String(v).padStart(2, '0')
  return (day ? `第${day + 1}天 ` : '') + `${pad(Math.floor(t / 60) % 24)}:${pad(t % 60)}`
}

function rebuild(s: Scenario, placements: Placement[], issues: Issue[]) {
  const bookings = new Map<string, Booking>()
  const matches = new Map(s.matches.map(m => [m.id, m]))
  const courts = new Map(s.courts.map(c => [c.id, c]))
  const seen = new Set<string>()
  for (const [i, p] of placements.entries()) {
    if (!record(p) || typeof p.matchId !== 'string' || !matches.has(p.matchId)) {
      const name = record(p) && typeof p.matchId === 'string' ? p.matchId : ''
      issues.push(error('unknown-match', `方案第 ${i + 1} 行找不到原场次「${name}」。`, { row: i + 1 }))
      continue
    }
    const match = matches.get(p.matchId)!
    const refs = { matchIds: [match.id], row: i + 1 }
    if (seen.has(match.id)) {
      issues.push(error('duplicate-match', `${match.id} 在方案中出现多次。`, refs))
      continue
    }
    seen.add(match.id)
    const extra = Object.keys(p).filter(k => !['matchId', 'start', 'courtId'].includes(k))
    if (extra.length) {
      issues.push(error('placement-fields', `${match.id} 只允许调整开赛时间和场地，请移除额外字段 ${extra.join('、')}。`, refs))
    }
    const court = courts.get(p.courtId)
    if (!court) {
      const name = typeof p.courtId === 'string' ? p.courtId : ''
      issues.push(error('unknown-court', `${match.id} 新场地编号「${name}」不在场地表内。`, refs))
      continue
    }
    if (!minute(p.start) || !minute(p.start + match.duration)) {
      issues.push(error('time', `${match.id} 新开赛时刻须为非负整数分钟，结束不能超出可计算范围。`, refs))
      continue
    }
    bookings.set(match.id, { match, court, start: p.start, end: p.start + match.duration })
  }
  for (const id of matches.keys()) {
    if (!seen.has(id)) issues.push(error('missing-match', `方案漏排 ${id}，未变动的场次也须保留。`, { matchIds: [id] }))
  }
  return bookings
}

function checkBooking(s: Scenario, b: Booking, all: Map<string, Booking>, issues: Issue[]) {
  const { start, end, court, match: m } = b
  const refs = { matchIds: [m.id], courtId: court.id }
  const r = s.rules
  const delay = start - m.start
  const frozenByTime = m.start < r.now && m.unplayed !== true
  if (moved(b) && (m.locked || m.started || frozenByTime)) {
    const why = m.started ? '已开赛' : m.locked ? '已锁定' : `早于改排时刻 ${clock(r.now)}`
    issues.push(error('locked', `${m.id} ${why}，须保留 ${clock(m.start)} ${m.courtId}。`, refs))
  }
  if (m.unplayed === true && start < r.now) {
    issues.push(error('before-now', `${m.id} 已确认尚未开赛，补赛不能早于改排时刻 ${clock(r.now)}。`, refs))
  }
  if (delay < 0) {
    issues.push(error('earlier', `${m.id} 不能早于原定 ${clock(m.start)} 开赛。`, refs))
  } else if (delay % r.step !== 0) {
    issues.push(error('step', `${m.id} 从 ${clock(m.start)} 推迟 ${delay} 分钟，须按 ${r.step} 分钟的整倍数调整。`, refs))
  }
  if (r.maxDelay !== undefined && delay > r.maxDelay) {
    issues.push(error('max-delay', `${m.id} 推迟 ${delay} 分钟，单场上限为 ${r.maxDelay} 分钟。`, refs))
  }
  if (end > r.deadline + r.extension) {
    issues.push(error('deadline', `${m.id} 将于 ${clock(end)} 结束，超过最晚完赛时刻 ${clock(r.deadline + r.extension)}。`, refs))
  }
  if (m.allowedCourtIds && !m.allowedCourtIds.includes(court.id)) {
    issues.push(error('allowed-court', `${m.id} 未获准使用 ${court.name}（${court.id}）。`, refs))
  }
  if (!fits(b, court.windows)) {
    issues.push(error('court-window', `${m.id} 的 ${clock(start)}–${clock(end)} 未完整落在 ${court.name} 的一个开放时段内。`, refs))
  }
  const hit = s.closures.find(c => c.courtId === court.id && c.start < end && start < c.end)
  if (hit) {
    issues.push(error('closed', `${m.id} 与 ${court.name} 的停用时段 ${clock(hit.start)}–${clock(hit.end)} 重叠。`, refs))
  }
  for (const id of m.after ?? []) {
    const prior = all.get(id)!
    if (prior.end > start) {
      issues.push(error('after', `${id} 在 ${clock(prior.end)} 才结束，${m.id} 不能于 ${clock(start)} 开始。`, { matchIds: [id, m.id] }))
    }
  }
}

function checkPair(p: Resource, a: Booking, b: Booking, s: Scenario, issues: Issue[]) {
  const refs = { matchIds: [a.match.id, b.match.id], resourceIds: [p.id] }
  const pair = `${p.name}（${p.id}）的 ${a.match.id} 与 ${b.match.id}`
  const ordered = p.kind === 'team' || (p.kind === 'player' && s.rules.keepPlayerOrder)
  if (ordered && a.match.start > b.match.start) {
    issues.push(error('order', `${pair} 颠倒了原开赛顺序。`, refs))
  }
  const gap = b.start - a.end
  const rest = p.rest ?? 0
  const travel = a.court.venue !== b.court.venue ? s.rules.travel ?? 0 : 0
  if (gap < 0) {
    issues.push(error('resource-overlap', `${pair} 时间重叠，前场 ${clock(a.end)} 结束，后场 ${clock(b.start)} 开赛。`, refs))
  } else if (gap < rest + travel) {
    const need = [rest && `休息 ${rest} 分钟`, travel && `跨馆 ${travel} 分钟`].filter(Boolean).join('，另需')
    issues.push(error(gap < rest ? 'rest-conflict' : 'travel-conflict', `${pair} 间隔 ${gap} 分钟，需要${need}。`, refs))
  }
}

/** A single chronological sweep checks each court and each merged itinerary.
 * Equal end/start times are allowed. Nights do not reset order, rest or travel. */
export const verify: Verify = (s, placements) => {
  const issues = validate(s)
  if (!Array.isArray(placements)) issues.push(error('placements', '方案须提供全部场次的排期列表。'))
  if (failed(issues)) return { status: 'invalid', issues }
  const all = rebuild(s, placements, issues)
  if (failed(issues)) return { status: 'invalid', issues }

  const resources = new Map(s.resources.map(p => [p.id, p]))
  const lastCourt = new Map<string, Booking>()
  const lastResource = new Map<string, Booking>()
  const people = new Set<string>()
  const teams = new Set<string>()
  const metrics: Metrics = { moved: 0, people: 0, teams: 0, finish: 0, overtime: 0, maxDelay: 0, totalDelay: 0 }
  for (const b of [...all.values()].sort((a, b) => a.start - b.start)) {
    checkBooking(s, b, all, issues)
    const { court, match: m } = b
    const prior = lastCourt.get(court.id)
    if (prior && prior.end > b.start) {
      issues.push(error('court-overlap', `${court.name} 的 ${prior.match.id} 尚未结束，${m.id} 已于 ${clock(b.start)} 开赛。`,
        { matchIds: [prior.match.id, m.id], courtId: court.id }))
    }
    if (!prior || prior.end <= b.end) lastCourt.set(court.id, b)

    const changed = moved(b)
    for (const id of m.resourceIds) {
      const p = resources.get(id)!
      if (p.windows && !fits(b, p.windows)) {
        issues.push(error('resource-window', `${m.id} 的 ${clock(b.start)}–${clock(b.end)} 超出 ${p.name}（${p.id}）的可用时段。`,
          { matchIds: [m.id], resourceIds: [id] }))
      }
      const previous = lastResource.get(id)
      if (previous) checkPair(p, previous, b, s, issues)
      lastResource.set(id, b)
      if (changed) (p.kind === 'team' ? teams : people).add(id)
    }
    metrics.finish = Math.max(metrics.finish, b.end)
    if (changed) {
      const delay = b.start - m.start
      metrics.moved++
      metrics.maxDelay = Math.max(metrics.maxDelay, delay)
      metrics.totalDelay += delay
    }
  }
  if (!minute(metrics.totalDelay) && !failed(issues)) issues.push(error('delay', '累计推迟分钟数超出可计算范围。'))
  if (failed(issues)) return { status: 'invalid', issues }
  metrics.people = people.size
  metrics.teams = teams.size
  metrics.overtime = Math.max(0, metrics.finish - s.rules.deadline)
  return { status: issues.some(i => i.severity === 'gap') ? 'provisional' : 'verified', issues, metrics }
}
