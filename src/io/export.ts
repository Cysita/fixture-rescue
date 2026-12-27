import type { CheckedPlan, Draft, Drafts, ExportFile, Match, Placement, Resource, Scenario } from '../contract'
import { verify } from '../verify'
import { limits } from './limits'
import { serialize } from './project'
import { at } from './time'
import { spreadsheet, type Sheet } from './xlsx'

const roles = { team: '队伍', player: '选手', official: '裁判' }
const goals = { people: '少影响人', games: '少改场次', time: '按时优先' }
const yes = (value?: boolean) => value ? '是' : '否'
const ids = (list: string[]) => list.some(x => /[|｜,，;；、\r\n]/.test(x) || x.startsWith('[')) ? JSON.stringify(list) : list.join('|')
const stamp = () => new Date().toISOString().replace(/[-:.]/g, '').slice(0, 18) + 'Z'

function context(s: Scenario, plan: CheckedPlan) {
  if (plan.verification?.status !== 'verified' || !Array.isArray(plan.placements)) return
  // A prior "verified" label alone cannot authorize a download. Re-check the
  // current scenario, including assignments that did not move, at delivery.
  const check = verify(s, plan.placements)
  if (check.status !== 'verified' || !check.metrics) return
  const matches = new Map(s.matches.map(m => [m.id, m]))
  const resources = new Map(s.resources.map(r => [r.id, r]))
  const courts = new Map(s.courts.map(c => [c.id, c]))
  const rows = plan.placements.map(p => {
    const m = matches.get(p.matchId)!
    return { m, p, court: courts.get(p.courtId)!, changed: p.start !== m.start || p.courtId !== m.courtId }
  }).sort((a, b) => a.p.start - b.p.start || a.p.courtId.localeCompare(b.p.courtId))
  const changes = rows.filter(r => r.changed)
  const zone = s.timezone === 'local' ? '当地时间' : s.timezone
  const exercise = /演练|模拟|合成/.test(s.title) || s.issues.some(i => i.code === 'assumptions' || /演练|假设故障/.test(i.message))
  const missing = (kind: Resource['kind']) => s.matches.some(m => !m.resourceIds.some(id => resources.get(id)?.kind === kind))
  const range = [
    exercise ? '演练·非实际通知' : '',
    !s.resources.some(x => x.kind === 'player') ? '参赛方只核到队伍' : missing('player') ? '未列选手另核' : '仅核对已列选手',
    missing('official') ? '未列裁判另核' : '仅核对已列裁判',
  ].filter(Boolean).join('，')
  const place = ({ start, courtId }: Placement | Match) => {
    const c = courts.get(courtId)!
    const name = c.name === c.id ? c.id : c.name + '（' + c.id + '）'
    const repeated = c.venue === '未注明场馆' || c.venue === c.name || c.venue === c.id || name.startsWith(c.venue + ' · ')
    return at(s.date, start).stamp + ' ' + (repeated ? '' : c.venue + ' ') + name
  }
  const target = goals[plan.preference]
  const metrics = check.metrics
  const notes: Sheet = {
    name: '核验说明', columns: [['项目', 22], ['说明', 94]], highlight: 0,
    rows: [
      ['核验范围', range + '。仅对已提供并确认的约束通过独立校验，未列人员和表外承诺另核。'],
      ['排期', s.title + ' · ' + zone + ' · ' + target],
      ['本次变更', metrics.moved + ' 场，涉及 ' + metrics.teams + ' 支队伍、' + metrics.people + ' 名已列个人。完赛 ' + at(s.date, metrics.finish).stamp + '。'],
      ...s.closures.map(c => ['封场', c.courtId + ' ' + at(s.date, c.start).stamp + ' 至 ' + at(s.date, c.end).stamp + (c.reason ? ' · ' + c.reason : '')]),
      ...s.issues.filter(i => i.severity === 'note').map(i => [i.code === 'source' ? '来源' : '说明', i.message]),
      ...s.answers.map(a => ['核对记录', a.summary]),
      ['继续调整', '整本新排期 XLSX 含改排约束和人员代号，供赛务内部使用。再导入后按新时刻计算推迟，需重新核对现场承诺。以原时刻为基准请保存项目 JSON。'],
      ['通知', '本工具不会发送消息。请逐份核对草稿，勿整表转发给个人。'],
    ],
  }
  return { s, resources, courts, rows, changes, target, place, range, zone, notes, exercise }
}

type Context = NonNullable<ReturnType<typeof context>>

function messages({ resources, changes, range, zone, place }: Context): Draft[] {
  const byRecipient = new Map<string, typeof changes>()
  for (const row of changes) {
    for (const id of row.m.resourceIds) {
      const list = byRecipient.get(id) ?? []
      list.push(row)
      byRecipient.set(id, list)
    }
  }
  return [...byRecipient].map(([resourceId, list]) => {
    const r = resources.get(resourceId)!
    const recipient = r.name === r.id ? r.id : r.name + '（' + r.id + '）'
    const lines = list.map(({ m, p }) =>
      [m.id, m.event, m.group].filter(Boolean).join(' · ') + '　' + place(m) + ' → ' + place(p))
    return {
      resourceId,
      matchIds: list.map(x => x.m.id),
      text: '【通知草稿·未发送】' + roles[r.kind] + ' ' + recipient + '，请核对以下改排（' + zone + '）。\n' +
        lines.join('\n') + '\n' + range + '。请确认能否按新安排到场。',
    }
  })
}

export const drafts: Drafts = (s, plan) => {
  const verified = context(s, plan)
  return verified ? messages(verified) : []
}

function published({ s, rows, resources, range }: Context, limitCount: number): Sheet {
  const provenance = s.issues.filter(i => i.severity === 'note' && (
    ['assumptions', 'synthetic', 'source'].includes(i.code) ||
    (i.code === 'previous-scope' && /https?:\/\/|CC BY/.test(i.message))
  )).map(i => i.message).join('\n')
  return {
    name: '新排期', highlight: 1,
    columns: [
      ['场次ID', 15], ['变更', 12], ['日期', 16], ['开始时间', 14], ['结束时间', 23], ['场馆', 20], ['场地', 16],
      ['项目', 16], ['组别', 12], ['对阵', 32], ['原核验范围', 41], ['时长(分钟)', 15], ['场地ID', 14],
      ['队伍ID', 22], ['队伍', 28], ['选手ID', 26], ['裁判ID', 16], ['锁定', 10], ['已开赛', 11], ['未开赛', 11], ['前置场次ID', 20],
      ['可用场地ID', 21], ['基准日期', 16], ['时区', 24], ['排期来源与假设', 88], ['约束记录数', 15],
    ],
    rows: rows.map(({ m, p, court, changed }, i) => {
      const start = at(s.date, p.start)
      const byRole = (kind: Resource['kind']) => m.resourceIds.filter(id => resources.get(id)!.kind === kind)
      const teams = byRole('team')
      return [m.id, changed ? '已调整' : '原安排', start.date, start.time, at(s.date, p.start + m.duration).stamp,
        court.venue, court.name, m.event, m.group, m.label, range, String(m.duration), court.id,
        ids(teams), ids(teams.map(id => resources.get(id)!.name)), ids(byRole('player')), ids(byRole('official')),
        yes(m.locked), yes(m.started), m.unplayed == null ? '' : yes(m.unplayed), ids(m.after ?? []),
        ids(m.allowedCourtIds ?? []), s.date, s.timezone, i ? '' : provenance, String(limitCount)]
    }),
  }
}

function comparison({ s, changes, range, courts }: Context): Sheet {
  return {
    name: '变更单', highlight: 5,
    columns: [['场次ID', 15], ['项目', 15], ['组别', 13], ['对阵', 28], ['原开始时间', 23], ['新开始时间', 23],
      ['原场馆', 18], ['原场地', 17], ['原场地ID', 12], ['新场馆', 18], ['新场地', 17], ['新场地ID', 12],
      ['推迟(分钟)', 15], ['待补赛', 11], ['核验范围', 42]],
    rows: changes.map(({ m, p, court }) => {
      const prev = courts.get(m.courtId)!
      return [m.id, m.event, m.group, m.label, at(s.date, m.start).stamp, at(s.date, p.start).stamp,
        prev.venue, prev.name, prev.id, court.venue, court.name, court.id, String(p.start - m.start), m.unplayed ? '是' : '', range]
    }),
  }
}

function recipients(data: Context): Sheet {
  return {
    name: '通知草稿', highlight: 3,
    columns: [['对象ID', 16], ['角色', 11], ['变更场次ID', 23], ['通知草稿（未发送）', 88], ['核验范围', 42]],
    rows: messages(data).map(d => [d.resourceId, roles[data.resources.get(d.resourceId)!.kind], ids(d.matchIds), d.text, data.range]),
  }
}

function template() {
  const sheet: Sheet = {
    name: '排期', highlight: 0,
    columns: [['场次ID', 14], ['日期', 16], ['开始时间', 14], ['时长(分钟)', 15], ['场地ID', 12], ['场馆', 14],
      ['项目', 14], ['组别', 12], ['对阵', 26], ['队伍ID', 20], ['选手ID', 22], ['裁判ID', 14], ['锁定', 10],
      ['休息分钟', 14], ['裁判休息分钟', 18], ['跨馆分钟', 14], ['开放时段', 22], ['未开赛', 12], ['排期来源与假设', 40]],
    rows: [
      ['001', '2026-08-10', '09:00', '25', 'A1', '一馆', '双打', '甲组', '红队 vs 蓝队', 'T01|T02', '', '', '否', '5', '', '', '09:00-10:00', '', '模板演练，场次与队伍均为虚构。'],
      ['002', '2026-08-10', '09:00', '25', 'A2', '一馆', '双打', '乙组', '紫队 vs 橙队', 'T03|T04', '', '', '否', '5', '', '', '09:00-10:00', '', '模板演练，场次与队伍均为虚构。'],
      ['003', '2026-08-10', '09:30', '25', 'A1', '一馆', '双打', '乙组', '橙队 vs 绿队', 'T04|T05', '', '', '否', '5', '', '', '09:00-10:00', '', '模板演练，场次与队伍均为虚构。'],
    ],
  }
  const help: Sheet = {
    name: '填写说明', columns: [['项目', 18], ['填写方法', 86]], highlight: 0,
    rows: [
      ['示例', '排期表内 3 行均为虚构示例。试用时可以封 A1 场 09:00 至 09:25。实际使用请整个替换示例行。'],
      ['时间', '按比赛当地时间填写。可用结束时间替代时长。跨日可写次日00:15 或完整日期与时刻。'],
      ['编号', '每场一个唯一编号。同一队、场地或个人跨组共用同一个编号。保留前导零，多个编号用 | 分隔。'],
      ['可用时段', '同场地各行填写同一完整时段，例如 09:00-12:00|13:00-17:00。多日请附年月日。'],
      ['核对', '休息分钟适用于队伍和选手，裁判单列。未知请留空，明确无需间隔才填 0。已开赛的比赛应锁定。'],
      ['未开赛', '只有确认未开赛、需补排时才填是。不能同时锁定或标为已开赛。补排不早于当前时刻与原定时刻。'],
      ['隐私', '请用代号，不填联系方式或证件。公式先复制、粘贴为值。通知只生成草稿。'],
    ],
  }
  return spreadsheet('赛程应变台-导入模板-' + stamp(), [sheet, help])
}

export const exportFile: ExportFile = (kind, s, plan) => {
  if (kind === 'template') return template()
  if (!s) throw new Error('请先载入排期。')
  if (kind === 'project') {
    return { filename: '赛程应变台-项目-' + stamp() + '.json', mime: 'application/json;charset=utf-8', content: serialize(s) }
  }
  const data = plan && context(s, plan)
  if (!data) throw new Error('请先补齐核验资料，并让完整方案通过独立校验。')
  const rules = kind === 'schedule' ? limits(s) : undefined
  const table = rules ? published(data, rules.rows.length) : kind === 'changes' ? comparison(data) : recipients(data)
  const name = ['赛程应变台', data.exercise ? '演练' : '', table.name, data.target, stamp()].filter(Boolean).join('-')
  return spreadsheet(name, rules ? [table, data.notes, rules] : [table, data.notes])
}
