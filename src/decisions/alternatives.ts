import type { Court, Issue, Question, Resource, Scenario } from '../contract'
import { describe, fits, intersect, LocalSchedule, overlaps, range, sharedConflict, tag } from './local'
import type { Slot } from './local'

export interface Card extends Omit<Question, 'id'> {
  key: string[]
  priority: number
  sources: Issue[]
  apply: (s: Scenario, option: string) => Scenario
}

const option = (id: string, label: string, effect: string) => ({ id, label, effect })
const unique = (ids: string[]) => [...new Set(ids)]
const role = { team: '队伍', player: '选手', official: '裁判' }

function example(...slots: Slot[]) {
  slots.sort((a, b) => a.start - b.start)
  return {
    matchIds: slots.map(p => p.match.id),
    witness: '仅看这' + (slots.length === 1 ? '一场' : '两场') + '，' + slots.map(describe).join('、') + '。',
  }
}

function mergePeople(s: Scenario, a: Resource, b: Resource): Scenario {
  const map = (ids: string[]) => unique(ids.map(id => id === b.id ? a.id : id))
  const rest = a.rest === null ? b.rest : b.rest === null ? a.rest : Math.max(a.rest, b.rest)
  const windows = a.windows && b.windows ? intersect(a.windows, b.windows) : a.windows ?? b.windows
  const issues = s.issues.map(i => i.resourceIds ? { ...i, resourceIds: map(i.resourceIds) } : i)
  if (rest !== null && (a.rest === null || b.rest === null)) {
    issues.push({ code: 'rest', severity: 'gap', resourceIds: [a.id],
      message: `${a.id} 合并前有一项休息要求未提供。已保留已知的 ${rest} 分钟，请核实完整要求。` })
  }
  return {
    ...s, issues,
    resources: s.resources.filter(r => r.id !== b.id).map(r => r.id === a.id ? { ...r, rest, windows } : r),
    matches: s.matches.map(m => m.resourceIds.includes(b.id) ? { ...m, resourceIds: map(m.resourceIds) } : m),
  }
}

function mergeCourts(s: Scenario, a: Court, b: Court): Scenario {
  const map = (id: string) => id === b.id ? a.id : id
  return {
    ...s,
    courts: s.courts.filter(c => c.id !== b.id).map(c =>
      c.id === a.id ? { ...c, windows: intersect(a.windows, b.windows) } : c),
    closures: s.closures.map(c => ({ ...c, courtId: map(c.courtId) })),
    matches: s.matches.map(m => ({
      ...m, courtId: map(m.courtId),
      ...(m.allowedCourtIds && { allowedCourtIds: unique(m.allowedCourtIds.map(map)) }),
    })),
    issues: s.issues.map(i => i.courtId ? { ...i, courtId: map(i.courtId) } : i),
  }
}

function identity(local: LocalSchedule, a: Resource, b: Resource, sources: Issue[]): Card | undefined {
  const left = local.assignments.get(a.id) ?? [], right = local.assignments.get(b.id) ?? []
  if (!left.length || !right.length || a.kind !== b.kind) return
  const unit = a.kind === 'team' ? '队' : '人'
  const prompt = `${tag(a)} 和 ${tag(b)} 是同一${a.kind === 'team' ? '支' : '位'}${role[a.kind]}吗？`
  const apply = (s: Scenario, id: string) => id === 'same' ? mergePeople(s, a, b) : s
  const together = left.find(m => m.resourceIds.includes(b.id))
  if (together) {
    // A pair of entries within one game must not collapse to a single seat.
    const p = local.original(together)
    if (!sources.length || !p) return
    return {
      key: ['identity', a.id, b.id], sources, priority: 3, ...example(p),
      prompt: `${tag(a)} 与 ${tag(b)} 同场列出，确认是不同${role[a.kind]}吗？`,
      options: [option('distinct', '确认分开编号', '保留两条出场记录。如为重复录入，请更正原表。')],
      apply,
    }
  }
  const card = (slots: Slot[], problem?: string): Card => ({
    key: ['identity', a.id, b.id], sources, priority: problem ? 1 : 3,
    prompt,
    ...example(...slots),
    options: [
      option('same', '同一' + unit, (problem ? problem + '，此排法不通过。' : '两个编号合计影响 1 ' + unit + '。')
        + `统一用 ${a.id}，取可用时段交集及较严的已知休息要求。`),
      option('distinct', '分开编号', problem ? '各自核对行程，示例没有这项冲突。' : '两个编号合计影响 2 ' + unit + '，分别统计。'),
    ],
    apply,
  })

  // A window on the other ID can already disallow a single game.
  for (const [id, other] of [[a.id, b], [b.id, a]] as const) {
    if (!other.windows) continue
    for (const m of local.assignments.get(id)!) {
      const p = local.slots(m).find(p => !fits(other.windows, p))
      if (p) return card([p], `超出 ${other.id} 的可用时段`)
    }
  }
  let cost: Card | undefined, itinerary: Card | undefined
  const rest = Math.max(a.rest ?? 0, b.rest ?? 0)
  const singleCourt = local.s.courts.length === 1 && rest === 0
    && (a.kind === 'official' || a.kind === 'player' && !local.s.rules.keepPlayerOrder)
  for (const [p, q] of local.pairs(left, right)) {
    const conflict = sharedConflict(local.s, p, q, a.kind, rest)
    if (conflict) return card([p, q], conflict)
    if (!cost && p.moved && q.moved && local.slots(p.match)[0].moved && local.slots(q.match)[0].moved) {
      cost = card([p, q])
    }
    // A name-only import may explicitly require confirmation even when
    // timing cannot distinguish the IDs (e.g. all games share one court).
    // Keep this below timing/cost questions. Never claim a rule violation.
    if (!itinerary && sources.length) {
      const gap = Math.max(p.start, q.start) - Math.min(p.end, q.end)
      const unknown = a.rest === null || b.rest === null ||
        (p.court.venue !== q.court.venue && local.s.rules.travel === null)
      itinerary = {
        key: ['identity', a.id, b.id], sources, priority: 5, prompt, ...example(p, q), apply,
        options: [
          option('same', '同一' + unit, `用 ${a.id} 合并行程，两场相隔 ${gap} 分钟。`
            + (unknown ? '仍须核实休息或通行要求。' : '此例的间隔满足已知要求。')),
          option('distinct', '分开编号', '保留两份独立行程，不把这两场计作同一对象的连续出场。'),
        ],
      }
    }
    if (singleCourt && left.length === 1 && right.length === 1) break
  }
  return cost ?? itinerary
}

function court(local: LocalSchedule, a: Court, b: Court, sources: Issue[]): Card | undefined {
  if (a.venue !== b.venue) return
  const card = (slots: Slot[], problem: string): Card => ({
    key: ['court', a.id, b.id], sources, priority: 0,
    prompt: `${a.venue} 的 ${tag(a)} 和 ${tag(b)} 是同一片场地吗？`,
    ...example(...slots),
    options: [
      option('same', '同一片', `${problem}，此排法不通过。统一用 ${a.id}，两边的封场都生效，开放时段取交集。`),
      option('distinct', '两片独立', '分别计算容量与封场，示例没有这项冲突。'),
    ],
    apply: (s, id) => id === 'same' ? mergeCourts(s, a, b) : s,
  })
  // A court can be a backup with no published games of its own.
  const eligible = (c: Court) => local.s.matches.filter(m => m.courtId === c.id ||
    (!local.fixed(m) && (!m.allowedCourtIds || m.allowedCourtIds.includes(c.id))))
    .sort((x, y) => Number(y.courtId === c.id) - Number(x.courtId === c.id))
  const left = eligible(a), right = eligible(b)
  // A single placement distinguishes a closed alias from a spare court.
  if (local.s.closures.some(c => c.courtId === a.id || c.courtId === b.id) ||
      JSON.stringify(a.windows) !== JSON.stringify(b.windows)) {
    for (const m of new Set([...left, ...right])) for (const p of local.slots(m)) {
      const other = p.court.id === a.id ? b : p.court.id === b.id ? a : null
      if (!other) continue
      const hit = local.closed(p, other.id)
      if (hit) return card([p], `${other.id} 在 ${range(hit)} 停用`)
      if (!fits(other.windows, p)) return card([p], `${other.id} 此时没有完整开放`)
    }
  }
  for (const [p, q] of local.pairs(left, right, [a, b])) {
    if (overlaps(p, q)) return card([p, q], '两场同时占用一片场地')
  }
}

function lock(local: LocalSchedule, id: string, sources: Issue[]): Card | undefined {
  const m = local.matches.get(id)
  if (!m || local.fixed(m) || m.unplayed === true) return
  const p = local.slots(m).find(p => p.moved)
  if (!p) return
  const hit = local.closed(local.original(m)!, m.courtId)
  return {
    key: ['lock', m.id], sources, priority: 0,
    prompt: `${m.id} 的原时、原场是否已承诺不动？`, ...example(p),
    options: [
      option('locked', '已承诺不动', hit ? `原场在 ${range(hit)} 停用，锁定后无处可排。` : '保留原时和原场，示例中的变动不允许。'),
      option('movable', '可按规则改排', '允许示例中的变动，仍须遵守所有人员、场地与时间限制。'),
    ],
    apply: (s, choice) => ({ ...s, matches: s.matches.map(x => x.id === m.id ? { ...x, locked: choice === 'locked' } : x) }),
  }
}

function order(local: LocalSchedule, sources: Issue[]): Card | undefined {
  if (local.s.rules.keepPlayerOrder) return
  for (const r of local.s.resources) {
    if (r.kind !== 'player') continue
    const rows = local.assignments.get(r.id) ?? []
    for (const [p, q] of local.pairs(rows, rows)) {
      if (q.end > p.start) continue
      return {
        key: ['order'], sources, priority: 2,
        prompt: `选手兼项能换先后吗？例如 ${tag(r)} 原先先打 ${p.match.id}。`,
        ...example(q, p),
        options: [
          option('keep', '选手保持原序', `${q.match.id} 不能排在 ${p.match.id} 前。适用于全表选手。`),
          option('free', '允许选手换序', '可按示例换序，仍检查间隔、队伍顺序与前置场次。'),
        ],
        apply: (s, id) => ({ ...s, rules: { ...s.rules, keepPlayerOrder: id === 'keep' } }),
      }
    }
  }
}

// Normalisation suggests a question only. No equality is ever inferred.
const normal = (name: string) => name.normalize('NFKC').toLowerCase().replace(/[\s_·-]/g, '')
const courtKey = (c: Court) => {
  const label = normal(c.name).replace(/^(court|field|第|场地)|号?(场地|球场|场|片|号)$/g, '')
    .replace(/馆(?=\d)/g, '')
    .replace(/(^|\D)0+(?=\d)/g, '$1')
  return label && JSON.stringify([c.venue, label])
}

function groups<T extends { id: string }>(items: T[], key: (x: T) => string) {
  const buckets = new Map<string, string[]>()
  for (const item of items) {
    const k = key(item)
    if (!k) continue
    const bucket = buckets.get(k) ?? []
    bucket.push(item.id)
    buckets.set(k, bucket)
  }
  return buckets.values()
}

export function alternatives(local: LocalSchedule, separate: Set<string>,
  onLimit?: (kind: string, a: string, b: string) => void): Card[] {
  const { s } = local
  const cards: Card[] = []
  const hints = new Map<string, Issue[]>()
  const add = (key: string[], source?: Issue) => {
    const name = JSON.stringify(key)
    if (!hints.has(name)) hints.set(name, [])
    if (source) hints.get(name)!.push(source)
  }
  for (const i of s.issues) {
    if (i.severity !== 'gap') continue
    if (i.code === 'identity' && i.resourceIds?.length === 2) add(['identity', ...[...i.resourceIds].sort()], i)
    if (i.code === 'court-alias' && i.courtId) {
      const others = unique((i.matchIds ?? []).map(id => local.matches.get(id)?.courtId ?? '')
        .filter(id => id && id !== i.courtId))
      if (others.length === 1) add(['court', ...[i.courtId, others[0]].sort()], i)
    }
    if (i.code === 'lock') for (const id of i.matchIds ?? []) add(['lock', id], i)
    if (i.code === 'order') add(['order'], i)
  }
  // Queue only a spanning forest of questions. If A?B and A?C are open,
  // defer B?C until a "different" answer makes it useful. This graph affects
  // presentation only, never resource IDs, commitments or solver input.
  const queue = new Map<string, string>()
  const root = (id: string) => {
    while (queue.has(id)) id = queue.get(id)!
    return id
  }
  function offer(key: string, sources: Issue[]) {
    if (separate.has(key)) return
    const [kind, a, b] = JSON.parse(key) as string[]
    const left = root(kind + '/' + a), right = root(kind + '/' + b)
    if (b && left === right) return
    local.limited = false
    let card: Card | undefined
    if (kind === 'identity' && a !== b && local.resources.has(a) && local.resources.has(b)) {
      card = identity(local, local.resources.get(a)!, local.resources.get(b)!, sources)
    } else if (kind === 'court' && local.courts.has(a) && local.courts.has(b)) {
      card = court(local, local.courts.get(a)!, local.courts.get(b)!, sources)
    } else if (kind === 'lock') card = lock(local, a, sources)
    else if (kind === 'order') card = order(local, sources)
    if (card) {
      cards.push(card)
      if (b) queue.set(right, left)
    } else if (local.limited && !sources.length) {
      onLimit?.(kind, a, b)
    }
  }
  for (const [key, sources] of hints) offer(key, sources)
  function suggest(kind: string, buckets: Iterable<string[]>) {
    for (const ids of buckets) {
      if (ids.length < 2 || ids.every(id => root(kind + '/' + id) === root(kind + '/' + ids[0]))) continue
      for (let i = 1; i < ids.length; i++) for (let j = 0; j < i; j++) {
        if (root(kind + '/' + ids[j]) === root(kind + '/' + ids[i])) continue
        const key = JSON.stringify([kind, ...[ids[j], ids[i]].sort()])
        if (!hints.has(key)) offer(key, [])
      }
    }
  }
  suggest('court', groups(s.courts, courtKey))
  suggest('identity', groups(s.resources, r => r.kind === 'team' ? '' : r.kind + '/' + normal(r.name)))
  return cards
}
