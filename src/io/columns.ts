import type { ImportOptions, ImportResult, Issue } from '../contract'
import type { Table, Row } from './tables'

// The first alias doubles as the Chinese column label in the mapping UI.
const names = {
  id: '场次ID 场次编号 比赛编号 比赛ID 场次 比赛场次 场序 编号 序号 赛号 场次号 matchid matchno matchnumber fixtureid gameid gameno id',
  date: '日期 比赛日期 赛事日期 开赛日期 date matchdate gamedate',
  dateMDY: '日期(月/日/年) mm/dd/yyyy',
  dateDMY: '日期(日/月/年) dd/mm/yyyy',
  baseDate: '基准日期 basedate',
  timezone: '时区 timezone',
  start: '开始时间 开赛 开始 开赛时间 起始时间 开球时间 比赛时间 时间 时段 时间段 计划开赛 原时间 开始时刻 开赛时刻 start starttime kickoff time datetime startdatetime',
  end: '结束时间 结束 结束时刻 完赛时间 截止时间 end endtime finish',
  duration: '时长(分钟) 时长 比赛时长 比赛时长分钟 持续时间 分钟 用时 赛时 场长 duration minutes durationmin durationminutes length',
  courtId: '场地ID 场地编号 球场编号 courtid fieldid pitchid',
  court: '场地 场地号 场号 场地名称 比赛场地 比赛地点 球场 台号 桌号 赛场 球台 场区 court courtname field pitch table location',
  venue: '场馆 场馆名称 赛馆 馆名 体育馆 venue hall site',
  event: '项目 赛事 竞赛项目 比赛项目 项目名称 event sport discipline',
  group: '组别 组 小组 分组 组名 组次 级别 group pool division category',
  label: '对阵 对战 对阵双方 对阵名称 比赛 比赛名称 场次名称 对阵信息 标题 matchup pairing fixture label title match',
  teamIds: '队伍ID 队伍编号 队ID 参赛队ID 球队ID teamids teamid',
  teams: '队伍 队伍名称 球队 参赛队 参赛队伍 teams team teamnames',
  home: '主队 队伍A 队伍1 甲队 队1 队A 主场队 主队名称 参赛方A 队名1 team1 teama home hometeam sidea',
  away: '客队 队伍B 队伍2 乙队 队2 队B 客场队 客队名称 参赛方B 队名2 team2 teamb away awayteam sideb',
  homeId: '主队ID 队伍AID 甲队ID 队伍1ID team1id teamAid homeid hometeamid',
  awayId: '客队ID 队伍BID 乙队ID 队伍2ID team2id teamBid awayid awayteamid',
  playerIds: '选手ID 选手编号 球员ID 球员编号 运动员ID 参赛人ID 运动员编号 人员ID playerid playerids athleteids',
  players: '选手 球员 参赛人 运动员 参赛选手 选手姓名 球员名单 人员 players player playernames athletes',
  playerA: '选手A 选手1 甲方选手 playera player1',
  playerB: '选手B 选手2 乙方选手 playerb player2',
  officialIds: '裁判ID 裁判编号 裁判员ID 裁判员编号 refereeids refereeid officialids officialid refid',
  officials: '裁判 裁判员 执裁 裁判姓名 主裁 主裁判 referee referees officials official ref',
  locked: '锁定 是否锁定 固定 不可移动 不可改 锁定状态 是否承诺不动 locked fixed pinned',
  started: '已开赛 已开始 是否已开始 进行中 started inprogress',
  unplayed: '未开赛 待补赛 是否未开赛 是否待补赛 unplayed',
  allowedCourtIds: '可用场地ID 允许场地ID 限定场地 可用场地 allowedcourtids allowedcourts',
  after: '前置场次ID 前置场次 依赖场次 after predecessors',
  rest: '休息分钟 休息 最短休息 最小间隔 最短休息分钟 休息时间 rest restmin restminutes',
  officialRest: '裁判休息分钟 裁判间隔 裁判休息 officialrest refereerest',
  travel: '跨馆分钟 转场分钟 通行分钟 转场时间 跨馆时间 travel travelmin travelminutes',
  windows: '开放时段 场地开放时段 场地可用时段 开放时间 courtwindows windows',
  scope: '原核验范围 原适用范围',
  provenance: '排期来源与假设',
  limitCount: '约束记录数',
} as const

type Field = keyof typeof names
const keys = Object.keys(names) as Field[]
export const fields = keys.map(key => ({ key, label: names[key].split(' ')[0], required: key === 'start' }))
const normal = (v: string) => v.normalize('NFKC').toLowerCase().replace(/[\s_():./*#-]/g, '')
const aliases = new Map(keys.flatMap(k => names[k].split(' ').map(s => [normal(s), k] as const)))
const inheritable = new Set<Field>(['group', 'date', 'dateMDY', 'dateDMY', 'venue', 'event', 'start'])
const allSheets = '合并全部工作表'

export type DataRow = Record<Field, string> & { sheet: string; row: number; hasId: boolean }
export function issue(message: string, row?: number, sheet = '', code = 'row'): Issue {
  const prefix = (sheet ? '「' + sheet + '」' : '') + (row ? '第 ' + row + ' 行 ' : '')
  return { severity: 'error', code, message: prefix + message, ...(row && { row }) }
}

const nonempty = (r: Row) => r.cells.some(Boolean)

function header(rows: Row[]) {
  // Accept a short title or blank lines before the column labels.
  const first = rows.findIndex(nonempty)
  for (let i = first; i >= 0 && i < Math.min(rows.length, first + 10); i++) {
    const known = rows[i].cells.map(v => aliases.get(normal(v))).filter(Boolean)
    if (known.includes('start') && known.length >= 2) return i
    if (rows[i].cells.filter(Boolean).length > 1) return i
  }
  return first
}

function mapHeaders(headers: string[], options: ImportOptions) {
  const normalized = headers.map(normal)
  const sportsConnect = ['order', 'round', 'awayteam', 'hometeam', 'date', 'starttime', 'endtime', 'location', 'field']
    .every(key => normalized.includes(key))
  const hasField = normalized.some(key => key !== 'location' && ['court', 'courtId'].includes(aliases.get(key) ?? ''))
  const columns = new Map<Field, number>()
  const used = new Set<number>()
  const seen = new Set<string>()
  for (const h of headers.filter(Boolean)) {
    if (seen.has(h)) throw new Error('重复列名「' + h + '」，请重命名后再导入。')
    seen.add(h)
  }
  for (const key of keys) {
    const mapped = options.mapping?.[key]
    if (!mapped) continue
    const column = headers.indexOf(mapped)
    if (column < 0) throw new Error('未找到映射列「' + mapped + '」，请重新选择。')
    if (used.has(column)) throw new Error('同一列「' + mapped + '」不能重复映射。')
    columns.set(key, column)
    used.add(column)
  }
  headers.forEach((h, i) => {
    const label = normalized[i]
    const key = label === 'location' && hasField ? 'venue'
      : label === 'order' && sportsConnect ? 'id'
      : label === 'date' && sportsConnect ? 'dateMDY'
      : aliases.get(label)
    if (!key || used.has(i) || options.mapping?.[key]) return
    if (columns.has(key)) throw new Error('多列都可作为「' + names[key].split(' ')[0] + '」，请手动选择。')
    columns.set(key, i)
  })
  const missing = []
  if (!columns.has('start')) missing.push('开始时间')
  if (!columns.has('courtId') && !columns.has('court')) missing.push('场地或场地ID')
  if (missing.length) throw new Error('缺少' + missing.join('、') + '，请补列或指定对应表头。')
  if (Number(columns.has('date')) + Number(columns.has('dateDMY')) + Number(columns.has('dateMDY')) > 1) {
    throw new Error('有多个日期列，请保留一个比赛日期列。')
  }
  return columns
}

export function extract(tables: Table[], options: ImportOptions, result: ImportResult): DataRow[] {
  result.fields = fields
  const sheets = tables.map(t => t.sheet)
  const multi = tables.length > 1
  const companion = multi && (
    (sheets[0] === '新排期' && sheets[1] === '核验说明') || (sheets[0] === '排期' && sheets[1] === '填写说明'))
  const combine = multi && !companion && !sheets.includes(allSheets)
  if (sheets[0]) result.sheets = combine ? [...sheets, allSheets] : sheets
  const selected = combine && options.sheet === allSheets ? tables : tables.filter(t => t.sheet === (options.sheet || sheets[0]))
  if (!selected.length) throw new Error('找不到指定的工作表，请重新选择。')
  const output: DataRow[] = []
  for (const { sheet, rows } of selected) {
    const index = header(rows)
    if (index < 0) {
      result.issues.push(issue('表格为空，请检查工作表。', undefined, sheet))
      continue
    }
    const head = rows[index]
    result.headers ??= head.cells.filter(Boolean)
    const published = head.cells.includes('原核验范围') && head.cells.includes('变更')
    if (published && !head.cells.includes('可用场地ID')) {
      result.issues.push(issue('旧版新排期没有保留可用场地限制。请从原项目 JSON 重新导出，或对照原排期补回约束。', head.number, sheet, 'limits'))
      continue
    }
    if (published && head.cells.includes('约束记录数')) {
      const required = ['场次ID', '场地ID', '前置场次ID', '锁定', '已开赛', '未开赛', '队伍ID', '选手ID', '裁判ID', '基准日期', '时区']
      const absent = required.find(h => !head.cells.includes(h))
      if (absent) {
        result.issues.push(issue('新排期缺少「' + absent + '」列，请保留完整限制。', head.number, sheet, 'limits'))
        continue
      }
    }
    let columns
    try {
      columns = mapHeaders(head.cells, options)
    } catch (e) {
      result.issues.push(issue((e as Error).message, head.number, sheet, 'columns'))
      continue
    }
    const hasId = columns.has('id')
    if (columns.has('dateMDY') || columns.has('dateDMY')) {
      result.issues.push({ severity: 'note', code: 'date-order',
        message: '本表日期按' + (columns.has('dateMDY') ? '月/日/年' : '日/月/年') + '读取，请核对。' })
    }
    if (!hasId) result.issues.push({ severity: 'note', code: 'generated-id', message: '未提供场次ID，已按行生成临时编号。请保存项目，避免排序后编号改变。' })
    for (const entry of rows.slice(index + 1)) {
      if (!nonempty(entry)) continue
      if (entry.cells.some((v, i) => v && !head.cells[i])) {
        result.issues.push(issue('存在没有表头的数据，检查列数、分隔符和双引号。', entry.number, sheet))
        continue
      }
      const record = {} as Record<Field, string>
      for (const key of keys) {
        const i = columns.get(key)
        record[key] = i === undefined ? '' : entry.cells[i] || (inheritable.has(key) && entry.merged?.get(i)) || ''
      }
      output.push({ ...record, row: entry.number, sheet, hasId })
    }
  }
  if (combine && selected.length === 1) {
    result.issues.push({ severity: 'note', code: 'sheet', message: '只读取「' + selected[0].sheet + '」。如有跨表共场，可选择合并全部工作表。' })
  }
  return output
}
