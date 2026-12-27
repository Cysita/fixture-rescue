import type { Court, Resource, Scenario, Window } from '../contract'
import type { Table } from './tables'
import type { Sheet } from './xlsx'
import { at, minutes, windows } from './time'

// The primary table only has rows for games. An unused court, a split
// opening, a closure or different rest requirements cannot live on one row.
// Keep them in a visible sheet. No personal names or previous approvals.
export const limitName = '改排约束'
const columns: Sheet['columns'] = [
  ['类型', 13], ['对象ID或规则', 27], ['数值或休息分钟', 20], ['当地时段', 54], ['场地名称或事由', 36], ['场馆', 20],
]
const roles = { team: '队伍', player: '选手', official: '裁判' }
const goals = { people: '少影响人', games: '少改场次', time: '按时优先' }
const rules = {
  now: '锁定时刻（累计分钟）', step: '推迟步长（分钟）', deadline: '完赛目标（累计分钟）',
  extension: '可延长（分钟）', maxDelay: '单场最多推迟（分钟）', travel: '跨馆通行（分钟）',
  keepPlayerOrder: '选手保持原序', preference: '首选方案',
} as const

export function limits(s: Scenario): Sheet {
  const span = (w: Window) => at(s.date, w.start).stamp + '–' + at(s.date, w.end).stamp
  const periods = (values?: Window[]) => values ? values.map(span).join('|') || '无' : ''
  const number = (v: number | null | undefined) => v == null ? '' : String(v)
  const rows = Object.entries(rules).map(([key, title]) => {
    const value = s.rules[key as keyof typeof rules]
    const text = typeof value === 'boolean' ? (value ? '是' : '否') : typeof value === 'string' ? goals[value] : number(value)
    return ['规则', title, text, key === 'now' || key === 'deadline' ? at(s.date, Number(value)).stamp : '']
  })
  for (const c of s.courts) rows.push(['场地', c.id, '', periods(c.windows), c.name, c.venue])
  for (const r of s.resources) rows.push([roles[r.kind], r.id, number(r.rest), periods(r.windows)])
  for (const c of s.closures) rows.push(['封场', c.courtId, '', span(c), c.reason ?? ''])
  return { name: limitName, columns, rows, highlight: 0 }
}

function periods(text: string, base: string): Window[] {
  if (text === '无') return []
  if (!text) throw new Error('缺少时段。')
  return windows(text, base)
}

function required(value: string) {
  if (!/^\d+$/.test(value)) throw new Error('规则应为非负整数分钟。')
  return minutes(value, '规则')
}

export function restoreLimits(s: Scenario, table: Table, count: string, step?: number) {
  const [header, ...rows] = table.rows
  if (!header || columns.some(([title], i) => header.cells[i] !== title) || String(rows.length) !== count) {
    throw new Error('改排约束表不完整，请保留整本新排期或从项目 JSON 恢复。')
  }
  const all = new Map<string, string>()
  const courts = new Map<string, Court>()
  const people = new Map<string, Pick<Resource, 'kind' | 'rest' | 'windows'>>()
  const closures: Scenario['closures'] = []
  for (const { number, cells } of rows) {
    const [type, id, value, time, label, venue] = cells
    try {
      if (!id) throw new Error('缺少编号或规则名称。')
      if (type === '规则') {
        if (all.has(id)) throw new Error('规则重复。')
        all.set(id, value)
      } else if (type === '场地') {
        if (courts.has(id) || !label || !venue) throw new Error('场地重复或缺少名称、场馆。')
        courts.set(id, { id, name: label, venue, windows: periods(time, s.date) })
      } else if (type === '封场') {
        const spans = periods(time, s.date)
        if (spans.length !== 1) throw new Error('每行应有一个封场时段。')
        closures.push({ courtId: id, ...spans[0], ...(label && { reason: label }) })
      } else {
        const kind = type === '队伍' ? 'team' : type === '选手' ? 'player' : type === '裁判' ? 'official' : undefined
        if (!kind || people.has(id)) throw new Error('身份类型无效或编号重复。')
        people.set(id, { kind, rest: value ? required(value) : null, ...(time && { windows: periods(time, s.date) }) })
      }
    } catch (e) {
      throw new Error('「改排约束」第 ' + number + ' 行 ' + (e as Error).message)
    }
  }
  for (const c of s.courts) {
    const original = courts.get(c.id)
    if (!original || c.venue !== original.venue || c.name !== original.name) throw new Error(c.id + ' 与改排约束中的场地或场馆不一致。')
  }
  const listed = new Map(s.resources.map(r => [r.id, r]))
  for (const r of s.resources) {
    if (people.get(r.id)?.kind !== r.kind) throw new Error(r.id + ' 的身份与改排约束不一致。')
  }
  s.resources = Array.from(people, ([id, detail]) => ({ id, name: listed.get(id)?.name || id, ...detail }))
  const preference = (Object.keys(goals) as (keyof typeof goals)[]).find(k => goals[k] === all.get(rules.preference))
  const order = all.get(rules.keepPlayerOrder)
  if (!preference || !order || !['是', '否'].includes(order) || Object.values(rules).some(key => !all.has(key))) {
    throw new Error('改排约束规则不完整，请核对原工作簿。')
  }
  const max = all.get(rules.maxDelay), travel = all.get(rules.travel)
  s.rules = {
    now: required(all.get(rules.now)!), deadline: required(all.get(rules.deadline)!),
    extension: required(all.get(rules.extension)!), step: required(all.get(rules.step)!),
    ...(max && { maxDelay: required(max) }), travel: travel ? required(travel) : null,
    keepPlayerOrder: order === '是', preference,
  }
  if (step != null && s.rules.step !== step) throw new Error('推迟步长与工作簿不一致。请先保留原步长，载入后在规则中修改。')
  s.courts = [...courts.values()]
  s.closures = closures
}
