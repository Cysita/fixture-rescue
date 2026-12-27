import type { Court, ImportOptions, ImportResult, Issue, Match, Resource, Scenario, Window } from '../contract'
import { validate } from '../verify'
import { extract, issue, type DataRow } from './columns'
import { limitName, restoreLimits } from './limits'
import type { Table } from './tables'
import { calendar, dayOffset, minutes, timing, windows } from './time'

function flag(value: string, label: string) {
  if (label === '未开赛' && /^(未开赛|未开始|待补赛|待补排)$/.test(value)) return true
  if (label === '未开赛' && /^(已开始|已开赛|进行中)$/.test(value)) throw new Error('未开赛列请填是或否，已开始的比赛请用已开赛列标记。')
  if (!value || /^(否|无|0|n|no|false|未锁定|未开始|未开赛|×|✗)$/i.test(value)) return false
  if (/^(是|有|1|y|yes|true|已锁定|锁定|固定|已开赛|已开始|进行中|✓|√)$/i.test(value)) return true
  throw new Error(label + '请填写是或否。')
}

function list(value: string): string[] {
  if (!value) return []
  // JSON lists on re-import can carry IDs which themselves contain separators.
  const parts = value.startsWith('[') ? JSON.parse(value) : value.split(/[|｜,，;；、\r\n]/)
  if (!Array.isArray(parts) || !parts.every(p => typeof p === 'string' && p.trim())) throw new Error('请用 | 分隔非空的编号或名称。')
  return parts.map(p => p.trim())
}

const labels = { team: '队', player: '选手', official: '裁判' }
const pending = (s: string) => /^(?:TBD|TBC|TBA|BYE|待定|未定|未知|待确认|待公布|未确定|待晋级|轮空|空缺|[?？-]+)$/i.test(s?.trim())
type Role = Resource['kind']

function roster(issues: Issue[]) {
  const resources = new Map<string, Resource>()
  const temporary = new Map<string, string>()
  const generated = new Set<string>()
  const names = new Map<string, string>()
  const firstMatch = new Map<string, string>()
  function add(row: DataRow, match: Match) {
    const rest = row.rest ? minutes(row.rest, '休息分钟') : null
    const officialRest = row.officialRest ? minutes(row.officialRest, '裁判休息分钟') : null
    function register(kind: Role, id: string, name: string) {
      if (!id && !name) return
      if (pending(id) || pending(name)) {
        // A placeholder occupies court time. It is neither a shared resource
        // nor a recipient. A team-level waiver cannot establish the opponent.
        issues.push({ severity: 'gap', row: row.row, matchIds: [match.id],
          code: kind === 'team' ? 'pending-team' : kind === 'official' ? 'officials' : 'roster',
          message: '场次 ' + match.id + ' 的' + (kind === 'team' ? '参赛队伍' : labels[kind]) + '待定，未据此合并或生成收件人。' +
            (kind === 'team' ? '请在原表补齐对阵后重新导入，轮空请核实是否占场。' : '请核对名单及适用范围。') })
        return
      }
      const min = kind === 'official' ? officialRest : rest
      if (!id) {
        // Within one event and pool the same team name denotes one team.
        // A person's name alone never suffices to link two appearances.
        const scope = kind === 'team' ? [match.event, match.group] : [match.id, match.resourceIds.length]
        const key = JSON.stringify([kind, ...scope, name])
        id = temporary.get(key) ?? labels[kind] + '-' + String(temporary.size + 1).padStart(3, '0')
        if (!temporary.has(key) && resources.has(id)) throw new Error('临时编号与已有编号冲突，请补充' + labels[kind] + 'ID。')
        temporary.set(key, id)
        generated.add(id)
      } else if (generated.has(id)) throw new Error('输入的编号与临时编号重名，请补充完整 ID。')
      if (match.resourceIds.includes(id)) throw new Error('本场重复列出编号「' + id + '」。')
      const existing = resources.get(id)
      if (existing) {
        if (kind !== existing.kind || (name && existing.name !== name && existing.name !== id)) {
          throw new Error('编号「' + id + '」对应多个名称或角色，请核对。')
        }
        if (min != null && existing.rest != null && min !== existing.rest) throw new Error('编号「' + id + '」的休息分钟不一致。')
        existing.rest ??= min
        if (name) existing.name = name
      } else {
        resources.set(id, { kind, id, name: name || id, rest: min })
        firstMatch.set(id, match.id)
      }
      match.resourceIds.push(id)
      if (name) {
        const key = JSON.stringify([kind, name])
        const other = names.get(key)
        if (other && other !== id && !existing && !match.resourceIds.includes(other)) {
          issues.push({ severity: 'gap', code: 'identity', resourceIds: [other, id], matchIds: [firstMatch.get(other)!, match.id],
            message: '「' + name + '」对应两个' + labels[kind] + '编号，待确认是否为同一对象。' })
        } else if (!other) names.set(key, id)
      }
    }
    function many(kind: Role, ids: string[], names: string[]) {
      if (ids.length && names.length && ids.length !== names.length) throw new Error(labels[kind] + '的编号与名称数量不一致。')
      for (let i = 0; i < Math.max(ids.length, names.length); i++) register(kind, ids[i], names[i])
    }
    if (row.homeId || row.awayId) {
      if (row.teamIds || row.teams) throw new Error('请只选用主客队编号列或合并的队伍ID列。')
      register('team', row.homeId, row.home)
      register('team', row.awayId, row.away)
    } else {
      if (row.teams && (row.home || row.away)) throw new Error('队伍列与主客队列重复，请核对。')
      many('team', list(row.teamIds), row.teams ? list(row.teams) : [row.home, row.away].filter(Boolean))
    }
    if (row.players && (row.playerA || row.playerB)) throw new Error('选手列重复，请核对。')
    many('player', list(row.playerIds), row.players ? list(row.players) : [row.playerA, row.playerB].filter(Boolean))
    many('official', list(row.officialIds), list(row.officials))
  }
  return { resources, add }
}

function dayWindows(matches: Match[]) {
  // Do not open the entire night between two competition days by default.
  const days = new Map<number, Window>()
  for (const m of matches) {
    const d = Math.floor(m.start / 1440)
    const w = days.get(d)
    days.set(d, { start: Math.min(w?.start ?? m.start, m.start), end: Math.max(w?.end ?? 0, m.start + m.duration) })
  }
  return [...days.values()].sort((a, b) => a.start - b.start)
}

export function schedule(tables: Table[], options: ImportOptions): ImportResult {
  const result: ImportResult = { issues: [] }
  const source: Issue[] = []
  const { resources, add } = roster(source)
  const matches: Match[] = []
  const courts = new Map<string, Court>()
  const rows = extract(tables, options, result)
  const locations = new Map<string, DataRow>()
  const hasError = () => result.issues.some(i => i.severity === 'error')
  if (hasError()) return result
  if (!rows.length) return { ...result, issues: [issue('表头下没有比赛记录。')] }
  let base = calendar(options.date?.trim() ?? '')
  let timezone = options.timezone?.trim()
  const venues = new Map<string, Set<string>>()
  for (const row of rows) {
    if (row.baseDate) {
      try {
        const anchor = calendar(row.baseDate)
        if (base && anchor !== base) throw new Error('基准日期不一致。请使用同一比赛起始日。')
        base = anchor
      } catch (e) {
        result.issues.push(issue((e as Error).message, row.row, row.sheet))
      }
    }
    if (timezone && row.timezone && row.timezone !== timezone) {
      result.issues.push(issue('时区不一致。请先将比赛时间整理为同一当地时区。', row.row, row.sheet))
    }
    timezone ||= row.timezone
    if (!row.court || row.courtId) continue
    const set = venues.get(row.court) ?? new Set<string>()
    set.add(row.venue)
    venues.set(row.court, set)
  }
  const timed = rows.flatMap(row => {
    try {
      const date = row.dateMDY ? calendar(row.dateMDY, 'mdy') : row.dateDMY ? calendar(row.dateDMY, 'dmy') : row.date
      return [{ row, ...timing({ ...row, date }, { ...options, date: base }) }]
    } catch (e) {
      result.issues.push(issue((e as Error).message, row.row, row.sheet, 'time'))
      return []
    }
  })
  const date = base || timed.map(t => t.date).filter(Boolean).sort()[0] || ''
  let travel: number | null = null
  const scopes = new Set<string>()
  const provenance = new Set<string>()
  for (const [i, t] of timed.entries()) {
    const r = t.row
    try {
      const id = r.hasId ? r.id : 'M' + String(i + 1).padStart(3, '0')
      const prev = locations.get(id)
      if (!id) throw new Error('场次ID为空。请补全或删除整列以按行编号。')
      if (prev) throw new Error('场次ID「' + id + '」与' + prev.sheet + '第 ' + prev.row + ' 行重复。')
      locations.set(id, r)
      if (date && !t.date) throw new Error('缺少日期，其他行带有日期，请补齐本行或指定默认日期。')
      const start = dayOffset(t.date, date) + t.start
      if (start < 0) throw new Error('比赛早于指定的基准日期，请检查日期。')
      if (t.overnight) source.push({ severity: 'note', code: 'overnight', row: r.row, matchIds: [id], message: id + ' 按跨午夜比赛读取，请核对结束日期。' })
      const local = !r.courtId && (venues.get(r.court)?.size ?? 0) > 1
      if (local && !r.venue) throw new Error('多馆共用同一场号，请补齐本行场馆或填写唯一场地ID。')
      const name = local ? r.venue + ' · ' + r.court : r.court
      const courtId = r.courtId || name
      if (!courtId) throw new Error('缺少场地或场地ID。')
      if (pending(courtId) || pending(r.court)) throw new Error('场地待定，请先给出可核对的场地。')
      const court = courts.get(courtId) ?? { id: courtId, name: '', venue: '', windows: [] }
      if ((court.venue && r.venue && court.venue !== r.venue) || (court.name && name && court.name !== name)) {
        throw new Error('场地「' + courtId + '」对应不同场馆或名称，请使用唯一场地ID。')
      }
      court.name ||= name
      court.venue ||= r.venue
      if (r.windows) {
        const value = windows(r.windows, date)
        if (court.windows.length && JSON.stringify(value) !== JSON.stringify(court.windows)) throw new Error('同一场地的开放时段不一致，请集中列出所有时段。')
        court.windows = value
      }
      courts.set(courtId, court)
      if (r.travel) {
        const value = minutes(r.travel, '跨馆分钟')
        if (travel != null && travel !== value) throw new Error('跨馆分钟不一致，请填写统一的跨馆时间。')
        travel = value
      }
      const lockUnknown = pending(r.locked) || /^(不确定|待核对|待核实)$/.test(r.locked)
      if (lockUnknown) source.push({ code: 'lock', severity: 'gap', row: r.row, matchIds: [id],
        message: id + ' 尚未核定能否移动，请核对锁定承诺。' })
      const match: Match = {
        id, event: r.event, group: r.group || (options.sheet === '合并全部工作表' ? r.sheet : ''), label: r.label,
        start, duration: t.duration, courtId, resourceIds: [],
        ...(!lockUnknown && flag(r.locked, '锁定') && { locked: true }),
        ...(flag(r.started, '已开赛') && { started: true }),
        ...(r.unplayed && { unplayed: flag(r.unplayed, '未开赛') }),
        ...(r.after && { after: list(r.after) }),
        ...(r.allowedCourtIds && { allowedCourtIds: list(r.allowedCourtIds) }),
      }
      if (match.unplayed && (match.locked || match.started || lockUnknown)) throw new Error('未开赛（待补赛）不能与已开赛或锁定并用。请先撤锁并核实状态。')
      add(r, match)
      const participants = match.resourceIds.map(x => resources.get(x)!).filter(x => x.kind !== 'official')
      match.label ||= [r.home, r.away].filter(Boolean).join(' vs ') || participants.filter(x => x.kind === 'team').map(x => x.name).join(' vs ') || id
      if (r.scope) scopes.add(r.scope)
      if (r.provenance) provenance.add(r.provenance)
      matches.push(match)
    } catch (e) {
      const message = e instanceof SyntaxError ? '列表格式有误，请用 | 分隔各项。' : (e as Error).message
      result.issues.push(issue(message, r.row, r.sheet))
    }
  }
  if (hasError()) return result
  const spans = dayWindows(matches)
  const inferred: string[] = []
  let unnamed = false
  for (const court of courts.values()) {
    court.name ||= court.id
    if (!court.venue) {
      unnamed = true
      court.venue = '未注明场馆'
    }
    if (!court.windows.length) {
      inferred.push(court.id)
      court.windows = spans.map(w => ({ ...w }))
    }
  }
  const missing = (kind: Role) => matches.filter(m => !m.resourceIds.some(id => resources.get(id)!.kind === kind)).map(m => m.id)
  const noParticipants = matches.filter(m => !m.resourceIds.some(id => resources.get(id)!.kind !== 'official'))
  const rosterGaps = missing('player')
  const officialGaps = missing('official')
  if (noParticipants.length) {
    const first = noParticipants[0]
    const row = locations.get(first.id)!.row
    source.push({ code: 'roster', severity: 'gap', row, matchIds: noParticipants.map(m => m.id),
      message: '第 ' + row + ' 行 ' + first.id + ' 等 ' + noParticipants.length + ' 场没有队伍或选手。请补充队伍ID、选手ID或主客队列后再导入，无法仅凭对阵文字核对。' })
  } else if (rosterGaps.length) source.push({ code: 'roster', severity: 'gap', matchIds: rosterGaps,
    message: '有 ' + rosterGaps.length + ' 场没有个人名单，请确认是否只需检查队伍。' })
  if (officialGaps.length) source.push({ code: 'officials', severity: 'gap', matchIds: officialGaps,
    message: '有 ' + officialGaps.length + ' 场缺少裁判编号，请确认裁判安排。' })
  const availability = [
    inferred.length && (inferred.length + ' 片场地暂按每天原赛程首场至末场开放'),
    unnamed && '未标场馆的场地暂按同一馆处理',
    '队伍、选手和裁判的可用时间尚未核对',
  ].filter(Boolean).join('，')
  source.push({ code: 'availability', severity: 'gap', message: availability + '。' })
  for (const scope of scopes) source.push({ code: 'previous-scope', severity: 'note', message: '原表说明（本次须重新核对）' + scope })
  for (const text of provenance) source.push({ code: 'source', severity: 'note', message: text })
  if (!date) source.push({ code: 'local-date', severity: 'note', message: '未提供日期，按赛事首日当地时间排期，24:00 起为次日。' })
  const scenario: Scenario = {
    version: 1, title: '导入赛程' + (date ? ' · ' + date : ''), date, timezone: timezone || 'local',
    matches, courts: [...courts.values()], resources: [...resources.values()], closures: [], answers: [], issues: source,
    rules: { now: 0, step: options.step ?? 5, deadline: Math.max(...spans.map(w => w.end)), extension: 0, travel, keepPlayerOrder: true, preference: 'games' },
  }
  const saved = tables.find(t => t.sheet === limitName)
  if (result.headers?.includes('约束记录数') || (saved && rows[0].sheet === '新排期')) {
    if (saved) {
      try {
        if (rows.some(r => r.limitCount !== rows[0].limitCount)) throw new Error('约束记录数不一致，请检查原工作簿。')
        restoreLimits(scenario, saved, rows[0].limitCount, options.step)
      } catch (e) {
        result.issues.push(issue((e as Error).message, undefined, '', 'limits'))
        return result
      }
      const review = source.find(i => i.code === 'availability')!
      review.message = '已恢复场地、人员时段、休息、封场和规则。请核对这些限制仍适用。本轮推迟及其上限以新排期为基准，原时刻请查项目 JSON。'
    } else {
      source.push({ code: 'missing-limits', severity: 'gap',
        message: '新排期缺少改排约束表，无法验证完整的开放、人员和封场限制。请导入整本 XLSX 或原项目 JSON。' })
    }
  }
  for (const problem of validate(scenario)) {
    const location = locations.get(problem.matchIds?.[0] ?? '')
    result.issues.push(problem.severity === 'error' && location
      ? { ...problem, ...issue(problem.message, location.row, location.sheet, problem.code) }
      : problem)
  }
  if (!hasError()) result.scenario = scenario
  return result
}
