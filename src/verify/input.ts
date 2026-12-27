import type { Issue, Match, Validate, Window } from '../contract'

type Evidence = Pick<Issue, 'matchIds' | 'resourceIds' | 'courtId' | 'row'>

export function error(code: string, message: string, evidence?: Evidence): Issue {
  return { severity: 'error', code, message, ...evidence }
}

export const record = (v: unknown) => v !== null && typeof v === 'object' && !Array.isArray(v)
export const minute = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
const text = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0
const id = (v: unknown): v is string => text(v) && v.trim() === v
const interval = (w: Window) => record(w) && minute(w.start) && minute(w.end) && w.start < w.end
const windows = (v: Window[]) => Array.isArray(v) && Array.from(v).every(interval)
const optionalIds = (v?: string[]) => v === undefined || (Array.isArray(v) && Array.from(v).every(id))

function validDate(date: string) {
  if (date === '') return true
  if (typeof date !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(date)) return false
  const [year, month, day] = date.split('-').map(Number)
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)
  return day >= 1 && day <= [0, 31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month]
}

function validZone(zone: string) {
  if (!text(zone)) return false
  if (zone === 'local' || /^(?:UTC|GMT)?[+-](?:[01]?\d|2[0-3])(?::?[0-5]\d)?$/.test(zone)) return true
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone }) // Name check only. No timestamp conversion.
    return true
  } catch {
    return false
  }
}

function uniqueIds(rows: { id: string }[], label: string, issues: Issue[]) {
  const ids = new Set<string>()
  for (const [i, row] of rows.entries()) {
    if (!id(row.id) || ids.has(row.id)) {
      const reason = id(row.id) ? `编号「${row.id}」重复` : '编号缺失或首尾含空白'
      issues.push(error('id', `${label}第 ${i + 1} 项${reason}，请核对 ID。`, { row: i + 1 }))
    } else ids.add(row.id)
  }
  return ids
}

function references(m: Match, key: 'resourceIds' | 'allowedCourtIds' | 'after', ids: Set<string>, issues: Issue[]) {
  const values = m[key]
  const refs = { matchIds: [m.id] }
  if (values === undefined && key !== 'resourceIds') return
  const field = { resourceIds: '队伍与人员', allowedCourtIds: '可用场地', after: '前置场次' }[key]
  if (!Array.isArray(values)) {
    issues.push(error('references', `${m.id} 的${field}（${key}）应为编号列表。`, refs))
    return
  }
  const seen = new Set<string>()
  for (const value of values) {
    let reason = ''
    if (!id(value) || !ids.has(value)) reason = '找不到编号'
    else if (seen.has(value)) reason = '重复列出编号'
    else if (key === 'after' && value === m.id) reason = '不能把自己设为前置场次'
    if (reason) {
      issues.push(error('references', `${m.id} 的${field}（${key}）${reason}「${text(value) ? value : '空或格式错误'}」。`, {
        ...refs, ...(key === 'resourceIds' && id(value) ? { resourceIds: [value] } : {}),
      }))
    }
    seen.add(value)
  }
}

/** Check the source and its unresolved assumptions. A valid input may need repairs,
 * even when a closure now intersects a locked game. Feasibility belongs to verify. */
export const validate: Validate = s => {
  if (!record(s) || s.version !== 1 || !record(s.rules)) {
    return [error('scenario', '请提供版本为 1 且含 rules 的赛程项目。')]
  }
  for (const key of ['matches', 'courts', 'resources', 'closures', 'issues', 'answers'] as const) {
    const rows = s[key]
    if (!Array.isArray(rows) || !Array.from<unknown>(rows).every(record)) {
      return [error('scenario', `${key} 应为记录列表，不能有空行。`)]
    }
  }
  const issues: Issue[] = []
  for (const issue of s.issues) {
    if (text(issue.code) && text(issue.message) && ['error', 'gap', 'note'].includes(issue.severity)
      && optionalIds(issue.matchIds) && optionalIds(issue.resourceIds)
      && (issue.courtId === undefined || id(issue.courtId)) && (issue.row === undefined || minute(issue.row))) {
      issues.push(issue)
    } else issues.push(error('issue', '来源说明须保留级别、代码、内容及有效的定位字段。'))
  }
  if (!s.answers.every(a => id(a.questionId) && id(a.optionId) && typeof a.summary === 'string')) {
    issues.push(error('answer', '规则选择记录缺少问题编号、选项编号或说明。'))
  }
  if (typeof s.title !== 'string' || !validDate(s.date) || !validZone(s.timezone)) {
    issues.push(error('scenario', '请检查项目标题、日期（YYYY-MM-DD 或留空）及时区（如 local）。'))
  }
  const r = s.rules
  const names = { now: '改排时刻', step: '改排步长', deadline: '完赛目标', extension: '延期上限', maxDelay: '单场推迟上限', travel: '跨馆通行时间' }
  for (const field of ['now', 'step', 'deadline', 'extension', 'maxDelay', 'travel'] as const) {
    const v = r[field]
    if ((field === 'maxDelay' && v === undefined) || (field === 'travel' && v === null)) continue
    if (!minute(v) || (field === 'step' && v === 0)) {
      issues.push(error('rules', `${names[field]}（${field}）应为${field === 'step' ? '正' : '非负'}整数分钟。`))
    }
  }
  if (minute(r.deadline) && minute(r.extension) && !minute(r.deadline + r.extension)) {
    issues.push(error('rules', '完赛目标与延期上限之和超出可计算范围。'))
  }
  if (typeof r.keepPlayerOrder !== 'boolean' || !['people', 'games', 'time'].includes(r.preference)) {
    issues.push(error('rules', '请核对选手顺序规则 keepPlayerOrder 和改排偏好 preference。'))
  }
  if (!s.matches.length || !s.courts.length) issues.push(error('empty', '至少需要一场比赛和一片场地。'))
  const courts = uniqueIds(s.courts, '场地', issues)
  const resources = uniqueIds(s.resources, '队伍与人员', issues)
  const matches = uniqueIds(s.matches, '比赛', issues)
  for (const c of s.courts) {
    if (!id(c.id)) continue
    if (!text(c.name) || !id(c.venue) || !windows(c.windows)) {
      issues.push(error('court', `场地 ${c.id} 请核对名称、场馆和开放时段。每段结束须晚于开始。`, { courtId: c.id }))
    }
  }
  for (const [i, c] of s.closures.entries()) {
    if (!courts.has(c.courtId) || !interval(c) || (c.reason !== undefined && typeof c.reason !== 'string')) {
      issues.push(error('closure', `第 ${i + 1} 条停用记录请核对场地编号、起止时刻和事由，跨日须累计分钟。`,
        { row: i + 1, ...(id(c.courtId) ? { courtId: c.courtId } : {}) }))
    }
  }
  for (const p of s.resources) {
    if (!id(p.id)) continue
    if (!text(p.name) || !['team', 'player', 'official'].includes(p.kind)
      || (p.rest !== null && !minute(p.rest)) || (p.windows !== undefined && !windows(p.windows))) {
      issues.push(error('resource', `${p.id} 请核对名称、身份类型、休息分钟与可用时段。`, { resourceIds: [p.id] }))
    }
  }

  const counts = new Map<string, number>()
  const unlisted: string[] = []
  const competitors = new Set(s.resources.filter(p => p.kind !== 'official').map(p => p.id))
  for (const m of s.matches) {
    if (!id(m.id)) continue
    const refs = { matchIds: [m.id] }
    if (![m.event, m.group, m.label].every(v => typeof v === 'string')
      || ![m.locked, m.started, m.unplayed].every(v => v === undefined || typeof v === 'boolean')) {
      issues.push(error('match', `${m.id} 请核对项目、分组、对阵及锁定、已开赛、未开赛标记。`, refs))
    } else if (m.unplayed === true && (m.started || m.locked)) {
      const reason = m.started ? '已开赛，不能同时标为未开赛' : '已锁定，请先确认能否解除锁定，再标记未开赛'
      issues.push(error('unplayed-conflict', `${m.id} ${reason}。`, refs))
    }
    if (!minute(m.start) || !minute(m.duration) || m.duration === 0 || !minute(m.start + m.duration)) {
      issues.push(error('duration', `${m.id} 开赛须为非负整数分钟，时长须为正整数分钟。`, refs))
    }
    if (!courts.has(m.courtId)) issues.push(error('court', `${m.id} 的原场地编号不在场地表内。`, refs))
    references(m, 'allowedCourtIds', courts, issues)
    references(m, 'after', matches, issues)
    references(m, 'resourceIds', resources, issues)
    if (!Array.isArray(m.resourceIds)) continue
    if (!m.resourceIds.some(p => competitors.has(p))) unlisted.push(m.id)
    for (const p of m.resourceIds) counts.set(p, (counts.get(p) ?? 0) + 1)
  }
  const repeated = s.resources.filter(p => (counts.get(p.id) ?? 0) > 1)
  const unknown = repeated.filter(p => p.rest === null).map(p => p.id)
  const hasGap = (code: string) => issues.some(i => i.severity === 'gap' && i.code === code)
  // Waiving individual checks cannot create missing team identities.
  if (unlisted.length && !hasGap('participants')) {
    issues.push({ severity: 'gap', code: 'participants', matchIds: unlisted,
      message: `${unlisted.slice(0, 3).join('、')} 缺少参赛方编号。请补填队伍 ID 或选手 ID 后重新导入，单凭对阵文字无法核对冲突。` })
  }
  if (unknown.length && !hasGap('rest')) {
    issues.push({ severity: 'gap', code: 'rest', message: `请确认 ${unknown.slice(0, 3).join('、')} 的最短休息时间。`, resourceIds: unknown })
  }
  if (r.travel === null && repeated.length && new Set(s.courts.map(c => c.venue)).size > 1 && !hasGap('travel')) {
    issues.push({ severity: 'gap', code: 'travel', resourceIds: repeated.map(p => p.id),
      message: '有队伍或人员多次出场，请确认跨馆通行时间。' })
  }
  return issues
}
