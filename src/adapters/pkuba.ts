import type { Court, ImportOptions, ImportResult, Issue, Match, Resource, Scenario } from '../contract'
import { workbook, type Row, type Table } from '../io/tables'
import { calendar } from '../io/time'
import { validate } from '../verify'

// Independent reader for the three-sheet 3.3.0 interchange format.
// https://github.com/jiumao2/PKUBA_Miniprogram/blob/main/docs/SCHEDULE_IMPORT_V3.md
type Slot = { division: string; stage: string; round: string; prefix: string }
type Column = { start: number; court: Court; finalOnly: boolean }

function problem(message: string): Issue {
  return { code: 'pkuba', severity: 'error', message }
}

function invalid(sheet: string, row: number, reason: string): never {
  throw new Error('「' + sheet + '」第 ' + row + ' 行 ' + reason)
}

function readSlots(table: Table) {
  const slots = new Map<string, Slot>()
  if (table.rows[4]?.cells.slice(0, 4).join('|') !== '组别|场次信息|轮次|签位代码') {
    invalid(table.sheet, 5, '缺少组别、场次信息、轮次或签位代码。请使用带签位提示的原表。')
  }
  // The second sheet is advisory upstream. Never infer a missing roster or
  // collapse the men's and women's copies of a code into one participant.
  const families = new Map<string, Slot>()
  for (const { cells, number } of table.rows.slice(5)) {
    if (!cells.some(Boolean)) continue
    const [division, stage, round, code] = cells
    if (!/^[男女]/.test(division) || !stage || !/^[1-9]\d*$/.test(round) || !/^[A-Za-z][1-9]\d*$/.test(code)) {
      invalid(table.sheet, number, '需要以男或女开头的组别、阶段、正整数轮次和区分大小写的签位代码。')
    }
    const key = division[0] + code
    if (slots.has(key)) invalid(table.sheet, number, '签位 ' + key + ' 重复，无法确定所属队伍。')
    const family = division[0] + code[0]
    const existing = families.get(family)
    if (existing && (existing.division !== division || existing.stage !== stage || existing.round !== round)) {
      invalid(table.sheet, number, '签位前缀 ' + family + ' 对应多个组别、阶段或轮次。')
    }
    const slot = existing ?? { division, stage, round, prefix: code[0] }
    families.set(family, slot)
    slots.set(key, slot)
  }
  return slots
}

function readColumns(grid: Table) {
  const times = grid.rows[4]?.cells
  const places = grid.rows[5]?.cells
  if (times?.[0] !== '日期' || times[1] !== '星期' || !places) invalid(grid.sheet, 5, '需要日期、星期和双层时间场地表头。')
  const columns: Column[] = []
  const courts = new Map<string, Court>()
  const occupied = new Set<string>()
  let width = Math.max(times.length, places.length)
  while (width > 2 && !times[width - 1] && !places[width - 1]) width--
  if (width < 3 || width > 66) invalid(grid.sheet, 5, '需要 1 至 64 列连续的时间与场地。')
  for (let i = 2; i < width; i++) {
    const time = /^([01]?\d|2[0-3]):([0-5]\d)(?::00)?$/.exec(times[i])
    if (!time) invalid(grid.sheet, 5, '第 ' + (i + 1) + ' 列需要当天的开赛时间，如 09:30。')
    const start = Number(time[1]) * 60 + Number(time[2])
    const place = (places[i] || '').normalize('NFKC').trim()
    const name = place.replace(/\(\s*仅决赛\s*\)$/, '').trim()
    if (!name || name.includes('仅决赛')) invalid(grid.sheet, 6, '第 ' + (i + 1) + ' 列缺少场地或“仅决赛”标记格式不明。')
    const finalOnly = name !== place
    const id = name.replace(/\s/g, '').toLowerCase()
    const court = courts.get(id) ?? { id, name, venue: name, windows: [] }
    if (court.name !== name) invalid(grid.sheet, 6, '疑似同场异名，请统一「' + court.name + '」与「' + name + '」。')
    if (occupied.has(start + '/' + id)) invalid(grid.sheet, 6, name + ' 在 ' + times[i] + ' 重复出现。')
    if (columns.some(c => c.court === court && c.finalOnly !== finalOnly)) {
      invalid(grid.sheet, 6, name + ' 同时含普通和仅决赛时段。暂不支持同场分时限制，请分开核对。')
    }
    occupied.add(start + '/' + id)
    courts.set(id, court)
    columns.push({ start, court, finalOnly })
  }
  return { columns, courts: [...courts.values()] }
}

function pairing(value: string) {
  const pair = /^([A-Za-z][1-9]\d*)\s*vs\s*([A-Za-z][1-9]\d*)\s*(\(女\))?$/i.exec(value.normalize('NFKC'))
  if (!pair) return
  const [, home, away, female] = pair
  const sex = female ? '女' : '男'
  return { home, away, sex, key: sex + [home, away].sort().join('-') }
}

function playingDays(grid: Table, width: number) {
  const dates = new Set<string>()
  const days = new Map<string, Row>()
  for (const row of grid.rows.slice(6)) {
    if (!row.cells.some(Boolean)) continue
    if (row.cells.slice(width + 2).some(Boolean)) invalid(grid.sheet, row.number, '存在表头范围之外的比赛。')
    let date: string
    try { date = calendar(row.cells[0]) } catch { invalid(grid.sheet, row.number, '比赛日期无效。') }
    if (!date || dates.has(date)) invalid(grid.sheet, row.number, '日期为空或重复，无法按日区分比赛。')
    const weekday = '日一二三四五六'[new Date(date + 'T00:00:00Z').getUTCDay()]
    if (row.cells[1] && row.cells[1].replace(/^周|^星期/, '').replace('天', '日') !== weekday) {
      invalid(grid.sheet, row.number, date + ' 应为周' + weekday + '，请核对原表日期。')
    }
    dates.add(date)
    if (row.cells.slice(2).some(Boolean)) days.set(date, row)
  }
  return days
}

function readDay(row: Row, days: Map<string, Row>, slots: Map<string, Slot>, columns: Column[], duration: number) {
  const matches: Match[] = []
  const resources = new Map<string, Resource>()
  const normal = [...new Set(columns.filter(c => !c.finalOnly).map(c => c.court.id))]
  const used = new Set<string>()
  const stages = new Map<string, Set<string>>()
  for (const [i, { start, court, finalOnly }] of columns.entries()) {
    const value = row.cells[i + 2]
    if (!value) continue
    const fail = (why: string): never => invalid('赛程网格', row.number, '第 ' + (i + 3) + ' 列「' + value + '」' + why)
    const pair = pairing(value)
    if (!pair) return fail('无法识别，请用 A1vsA2 或 A1vsA2（女）。')
    const { home, away, sex } = pair
    const slot = slots.get(sex + home)
    if (!slot || !slots.has(sex + away)) return fail('在签位定义中找不到对应性别的签位，请核对大小写和女子标记。')
    if (home === away || slots.get(sex + away) !== slot) return fail('双方须为同一签位族内的不同签位。')
    if (finalOnly && slot.stage !== '决赛') return fail('普通比赛不能占用仅决赛列。')
    const id = [slot.division, slot.stage, slot.round, ...[home, away].sort()].join('-')
    if (used.has(pair.key)) return fail('与另一场对阵重复。')
    used.add(pair.key)
    if (start + duration > 1440) return fail('按填写的时长会跨日，请改用逐场明细表。')
    const resourceIds = [home, away].map(code => {
      const rid = slot.division + '-' + code
      resources.set(rid, { id: rid, name: slot.division + ' 签位 ' + code, kind: 'team', rest: null })
      return rid
    })
    if (matches.some(m => Math.abs(m.start - start) < duration &&
      (m.courtId === court.id || m.resourceIds.some(r => resourceIds.includes(r))))) {
      return fail('按填写的时长与原表其他比赛撞场或撞队，请核准时长和签位。')
    }
    if (!stages.has(slot.division)) stages.set(slot.division, new Set())
    stages.get(slot.division)!.add(slot.stage + '-' + slot.round)
    const pool = /^(小组赛|循环赛)$/.test(slot.stage) ? ' ' + slot.prefix + '组' : ''
    matches.push({
      id, event: slot.division, group: slot.stage + pool + ' · 第' + slot.round + '轮',
      label: slot.division + ' ' + home + ' vs ' + away, start, duration, courtId: court.id, resourceIds,
      ...(finalOnly ? { locked: true, allowedCourtIds: [court.id] } : { allowedCourtIds: normal }),
    })
    // Exact occupied intervals only. Adjacent starts must remain distinct.
    court.windows.push({ start, end: start + duration })
  }
  // A rescheduled pairing left behind on another date is not two games.
  for (const [date, other] of days) {
    if (other === row) continue
    for (const cell of other.cells.slice(2)) {
      const pair = cell && pairing(cell)
      if (pair && used.has(pair.key)) invalid('赛程网格', other.number, date + ' 的「' + cell + '」与所选比赛日重复，请确认保留哪一天。')
    }
  }
  const mixed = [...stages].filter(([, values]) => values.size > 1).map(([division]) => division)
  return { matches: matches.sort((a, b) => a.start - b.start), resources: [...resources.values()], mixed }
}

/** Read only. If the caller already decoded the workbook, use importPkubaTables. */
export async function importPkuba(content: Uint8Array, options: ImportOptions = {}): Promise<ImportResult | null> {
  if (content.length > 8 * 1024 * 1024) return { issues: [problem('文件过大，请使用 8 MB 以内的 XLSX。')] }
  if (content[0] !== 80 || content[1] !== 75) return null
  try {
    return importPkubaTables(await workbook(content), options)
  } catch (error) {
    return { issues: [problem(error instanceof Error ? error.message : '无法读取工作簿。')] }
  }
}

export function importPkubaTables(tables: Table[], options: ImportOptions = {}): ImportResult | null {
  const info = tables.find(t => t.sheet === '填写说明')
  if (!info || !/^PKUBA\s*赛程编排\s*V3\b/i.test(info.rows[0]?.cells[0] ?? '')) return null
  if (tables.map(t => t.sheet).join('|') !== '填写说明|签位定义|赛程网格'
    || info.rows[3]?.cells[0] !== '格式版本' || info.rows[3]?.cells[1] !== '3.3.0') {
    return { issues: [problem('请使用 PKUBA 3.3.0 原始三页工作簿，保留填写说明、签位定义和赛程网格。')] }
  }
  const result: ImportResult = { issues: [] }
  try {
    const slots = readSlots(tables[1])
    const { columns, courts } = readColumns(tables[2])
    const days = playingDays(tables[2], columns.length)
    if (!days.size) return { issues: [problem('赛程网格中没有安排比赛。')] }
    result.sheets = [...days.keys()].sort()
    const sheet = options.sheet === '赛程网格' ? '' : options.sheet
    if (sheet && options.date && sheet !== options.date) throw new Error('工作表与比赛日期不一致，请只选一个比赛日。')
    const date = sheet || options.date || (days.size === 1 ? result.sheets[0] : '')
    const row = days.get(date)
    if (!row) result.issues.push(problem(date ? '所选日期没有比赛，请重新选择。' :
      '已识别 PKUBA 网格，共 ' + days.size + ' 个比赛日。请在“工作表”选一天，将载入当天所有组别。'))
    const duration = options.duration
    if (!duration || !Number.isSafeInteger(duration) || duration < 1) {
      result.issues.push(problem('原表只列开赛时间，请在“补充日期、时区、时长或推迟步长”填写统一时长（分），再重新导入。'))
      return result
    }
    if (!row) return result
    const { matches, resources, mixed } = readDay(row, days, slots, columns, duration)
    for (const c of courts) c.windows.sort((a, b) => a.start - b.start)
    const season = info.rows[4]?.cells[1] || ''
    const demo = /示例|模拟|演练/.test(season)
    const issues: Issue[] = [
      { code: 'source', severity: 'note', row: row.number,
        message: 'PKUBA 3.3.0 排期草稿' + (demo ? '（示例演练）' : '') + '，仅核对 ' + date + ' 当日签位。统一占场 ' + duration + ' 分钟。需对照最新正式赛程，不回写。' },
      { code: 'availability', severity: 'gap',
        message: '只开放原有比赛的占场时段。核实容量、预留及管理员调赛权限后才能在“开放场地”补空档。请设定锁定时刻、锁住已有承诺，并核准各队可用时间。' },
      { code: 'pkuba-grid', severity: 'note',
        message: '场馆暂用场地名区分，请核准同馆关系和通行时间。“仅决赛”场地不接普通比赛，原有决赛专用格默认锁定。' },
      { code: 'roster', severity: 'gap', message: '签位定义仅供提示。请核实实际球队与签位对应、跨日安排及未列的参赛人员。' },
      { code: 'officials', severity: 'gap', message: '网格不含裁判指派，须另行核对。' },
    ]
    if (mixed.length) issues.push({ code: 'pkuba-stage', severity: 'gap',
      message: mixed.join('、') + ' 同日跨阶段或轮次，签位不能确定实际晋级关系。本次仅试排，请用含真实队伍编号和前置场次的明细表重新导入。' })
    const scenario: Scenario = {
      version: 1, title: 'PKUBA · ' + (demo ? '示例演练 · ' : '') + date, date, timezone: options.timezone || 'local',
      matches, courts, resources, issues, answers: [], closures: [],
      rules: { now: 0, step: options.step ?? 5, deadline: Math.max(...matches.map(m => m.start + m.duration)),
        extension: 0, keepPlayerOrder: true, preference: 'games', travel: null },
    }
    result.issues = validate(scenario)
    if (!result.issues.some(i => i.severity === 'error')) result.scenario = scenario
  } catch (error) {
    result.issues.push(problem(error instanceof Error ? error.message : '请核对 PKUBA 表格。'))
  }
  return result
}
