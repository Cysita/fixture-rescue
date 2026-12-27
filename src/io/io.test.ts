import assert from 'node:assert/strict'
import { test } from 'node:test'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import type { CheckedPlan, ImportOptions, Scenario } from '../contract'
import { decide, prepareDecisions, questions } from '../decisions'
import { solve } from '../engine'
import { verify } from '../verify'
import { drafts, exportFile, importSchedule } from './index'
import { workbook } from './tables'
import { spreadsheet } from './xlsx'

async function load(input: string | Uint8Array, options?: ImportOptions) {
  const r = await importSchedule(input, typeof input === 'string' ? 'pasted.txt' : '排期.xlsx', options)
  assert.ok(r.scenario, JSON.stringify(r.issues))
  return r.scenario
}

// Simulate the specific scope confirmations available to a team-only event.
function confirm(s: Scenario) {
  s = prepareDecisions(s)
  for (const choice of ['teams', 'external', 'available', 'listed']) {
    const q = questions(s).find(q => q.options.some(o => o.id === choice))
    if (q) s = decide(s, q.id, choice)
  }
  return s
}

function checked(s: Scenario, after: Record<string, [number, string]>): CheckedPlan {
  const placements = s.matches.map(m => ({
    matchId: m.id, start: after[m.id]?.[0] ?? m.start, courtId: after[m.id]?.[1] ?? m.courtId,
  }))
  return { preference: 'games', placements, verification: verify(s, placements) }
}

test('CSV and paste preserve codes, grouping and local calendar minutes', async () => {
  const input = '\uFEFF场次ID,日期,开始时间,结束时间,组别,场地,队伍ID,对阵,电话\r\n' +
    '001,2026年12月31日,23:50,次日00:20,甲,01,001|002,"红, ""蓝""",private\r\n' +
    '002,2027-1-1,凌晨12:30,01:00,乙,01,001|003,跨组,private'
  const s = await load(input)
  assert.deepEqual(s.matches.map(m => [m.id, m.start, m.duration]), [['001', 1430, 30], ['002', 1470, 30]])
  assert.equal(s.matches[0].label, '红, "蓝"')
  assert.deepEqual(s.resources.map(r => [r.id, r.rest]), [['001', null], ['002', null], ['003', null]])
  assert.equal(s.courts.length, 1)
  assert.ok(!JSON.stringify(s).includes('private'))
  const t = await load('时点\t位置\t队伍ID\n下午1点半\t07\t001|002', { duration: 25, mapping: { start: '时点', court: '位置' } })
  assert.deepEqual([t.matches[0].start, t.matches[0].courtId], [810, '07'])
})

test('missing and ambiguous inputs identify the original row, without partial imports', async () => {
  const csv = '日期,时间,场地,时长\n03/08/2026,10:00,A,30'
  const ambiguous = await importSchedule(csv, 'input.csv')
  assert.ok(!ambiguous.scenario && ambiguous.issues.some(i => i.row === 2 && i.message.includes('歧义')))
  assert.equal((await load(csv, { mapping: { dateDMY: '日期' } })).date, '2026-08-03')
  assert.equal((await load(csv, { mapping: { dateMDY: '日期' } })).date, '2026-03-08')
  for (const [text, row] of [
    ['时间,时间,场地\n01:00,01:10,A', 1],
    ['场次,时间,时长\n1,10:00,30', 1],
    ['日期,时间,场地,时长\n2026-02-29,10:00,A,30', 2],
    ['场次,时间,场地,时长,对阵\n001,9:00,A,30,"A\nB"\n\n001,9:00,B,35,C', 5],
    ['时间,时长,场地,队伍ID\n09:15,30,A,T1|T2\n10:70,20,B,T1|T3', 3],
  ] as const) {
    const result = await importSchedule(text, 'input.csv')
    assert.ok(!result.scenario && result.issues.some(i => i.row === row && i.severity === 'error'), text)
  }
})

test('Sports Connect columns distinguish local field numbers and never join TBD opponents', async () => {
  const s = await load('Order,Round,Away Team,Home Team,Date,Start Time,End Time,Location,Field\n' +
    '01,1,TBD,Blue,02/03/2026,8:00,9:30,North,Field 1\n' +
    '02,1,Green,Red,02/03/2026,8:00,9:30,South,Field 1\n' +
    '03,2,待定,Green,02/04/2026,1:00 PM,2:30 PM,North,Field 1')
  assert.equal(s.date, '2026-02-03')
  assert.equal(s.courts.length, 2)
  assert.equal(s.matches[0].courtId, s.matches[2].courtId)
  assert.notEqual(s.matches[0].courtId, s.matches[1].courtId)
  assert.equal(s.resources.length, 3)
  assert.equal(s.matches[2].start, 2220)
  assert.equal(s.issues.filter(i => i.code === 'pending-team').length, 2)
  assert.ok(!s.resources.some(r => /待定|TBD/.test(r.name)))
})

test('name-only players surface an identity decision, IDs explicitly join across events', async () => {
  const s = await load('场次,项目,时间,场地,时长,选手,裁判ID\n1,甲,9:00,A,25,小蓝,R\n2,乙,9:00,B,25,小蓝,S')
  assert.equal(s.resources.length, 4)
  const hint = s.issues.find(i => i.code === 'identity')!
  assert.equal(hint.resourceIds?.length, 2)
  const q = questions(s).find(q => q.options.some(o => o.id === 'same'))!
  assert.equal(checked(decide(s, q.id, 'same'), {}).verification.status, 'invalid')
  assert.equal(checked(decide(s, q.id, 'distinct'), {}).verification.status, 'provisional')
})

test('a literal XLSX template, independent recheck, team drafts and lossless project', async () => {
  const template = exportFile('template')
  const original = await load(template.content)
  original.closures = [{ courtId: 'A1', start: 540, end: 565 }]
  const move: Record<string, [number, string]> = { '001': [570, 'A2'] }
  const pending = checked(original, move)
  assert.equal(pending.verification.status, 'provisional')
  assert.deepEqual(drafts(original, pending), [])
  assert.throws(() => exportFile('changes', original, pending))
  const s = confirm(original)
  s.matches[0].label = '=1+1 & <测试> "_x005F_"'
  const plan = checked(s, move)
  assert.equal(plan.verification.status, 'verified')
  const messages = drafts(s, plan)
  assert.deepEqual(messages.map(m => m.resourceId), ['T01', 'T02'])
  assert.match(messages[0].text, /草稿.*未发送.*队伍/s)
  assert.match(messages[0].text, /09:00.*A1.*→.*09:30.*A2/s)
  const json = exportFile('project', s)
  assert.deepEqual(await load(json.content), s)
  const revised = exportFile('schedule', s, plan)
  const loaded = await load(revised.content)
  const match = loaded.matches.find(m => m.id === '001')!
  assert.deepEqual([match.start, match.courtId, match.label], [570, 'A2', s.matches[0].label])
  const raw = unzipSync(revised.content as Uint8Array)
  assert.doesNotMatch(strFromU8(raw['xl/worksheets/sheet1.xml']), /<f[\s>]/)
  for (const kind of ['changes', 'drafts'] as const) {
    const sheets = await workbook(exportFile(kind, s, plan).content as Uint8Array)
    assert.equal(sheets[0].rows.length, kind === 'changes' ? 2 : 3)
    assert.ok(sheets[1].rows.some(r => r.cells.join('').includes('未列裁判')))
  }
  for (const bad of [{ ...plan, placements: plan.placements.slice(1) }, { ...plan, placements: checked(s, {}).placements }]) {
    assert.deepEqual(drafts(s, bad), [])
    assert.throws(() => exportFile('schedule', s, bad))
  }
})

test('only explicitly unplayed games can move after now, including XLSX and JSON round trip', async () => {
  const header = '编号,开始时间,时长,场地,队伍ID,开放时段,待补赛,锁定,已开赛\n'
  const input = '01,09:00,30,中心场,A|B,09:00-12:00,'
  const s = confirm(await load(header + input + '是,否,否'))
  s.rules.now = 565
  s.rules.deadline = 720
  s.rules.step = 15
  s.courts[0].venue = '中心场'
  assert.equal(checked(s, { '01': [555, '中心场'] }).verification.status, 'invalid')
  const valid = checked(s, { '01': [570, '中心场'] })
  assert.equal(valid.verification.status, 'verified')
  assert.equal(drafts(s, valid)[0].text.match(/中心场/g)?.length, 2)
  for (const kind of ['schedule', 'project'] as const) {
    const t = await load(exportFile(kind, s, valid).content)
    assert.equal(t.matches[0].unplayed, true)
  }
  for (const unplayed of [false, undefined]) {
    s.matches[0].unplayed = unplayed
    assert.equal(checked(s, { '01': [570, '中心场'] }).verification.status, 'invalid')
    assert.equal(checked(s, {}).verification.status, 'verified')
  }
  for (const value of ['是,是,否', '是,否,是']) {
    const r = await importSchedule(header + input + value, 'x.csv')
    assert.ok(!r.scenario && r.issues.some(i => i.row === 2 && i.message.includes('未开赛')))
  }
})

test('two sheets merge on request, strike and formula cells cannot silently enter the schedule', async () => {
  const file = spreadsheet('sheet', ['甲','乙'].map((name, i) => ({
    name, columns: [['ID', 12], ['时间', 12], ['场地', 12], ['时长', 12]], rows: [[String(i), '09:00', 'A', '30']],
  }))).content as Uint8Array
  assert.equal((await load(file, { sheet: '乙' })).matches[0].id, '1')
  assert.equal((await load(file, { sheet: '合并全部工作表' })).matches.length, 2)
  const bad = unzipSync(file)
  const path = 'xl/worksheets/sheet1.xml'
  const xml = strFromU8(bad[path])
  bad[path] = strToU8(xml.replace('<c r="B2" s="0" t="inlineStr">', '<c r="B2"><f>1+1</f>'))
  const formula = await importSchedule(zipSync(bad), 'formula.xlsx')
  assert.ok(!formula.scenario && formula.issues.some(i => i.row === 2 && i.message.includes('公式')))
  bad[path] = strToU8(xml.replace('r="B2" s="0"', 'r="B2" s="2"'))
  bad['xl/styles.xml'] = strToU8(strFromU8(bad['xl/styles.xml'])
    .replace('<b/>', '<strike/>')
    .replace('fontId="1" fillId="2"', 'fontId="0" fillId="2"')
    .replace('fontId="0" fillId="3"', 'fontId="1" fillId="3"'))
  const struck = await importSchedule(zipSync(bad), 'strike.xlsx')
  assert.ok(!struck.scenario && struck.issues.some(i => i.message.includes('删除线') && i.row === 2))
})

test('a whole schedule moved to tomorrow preserves the original date anchor and zone', async () => {
  const s = confirm(await load('日期,开始时间,场地,时长,队伍ID,未开赛,时区\n2026-12-31,23:00,1,30,T1|T2,是,Asia/Shanghai'))
  s.rules.now = 1420
  s.rules.extension = 120
  s.courts[0].windows.push({ start: 1440, end: 1530 })
  const plan = checked(s, { M001: [1455, '1'] })
  const back = await load(exportFile('schedule', s, plan).content)
  assert.deepEqual([back.date, back.timezone, back.matches[0].start], [s.date, s.timezone, 1455])
  assert.match(drafts(s, plan)[0].text, /2026-12-31 23:00.*2027-01-01 00:15/)
})

test('project input rejects ambiguous or attached untrusted data', async () => {
  const json = JSON.stringify(await load(exportFile('template').content))
  for (const key of ['"version":7', '"vers\\u0069on":7', '"__proto__":{}', '"verification":{"status":"verified"}']) {
    const r = await importSchedule('{' + key + ',' + json.slice(1), 'project.json')
    assert.ok(!r.scenario && r.issues.some(i => i.severity === 'error'))
  }
})

test('second outage cannot send G4 to a forbidden court after XLSX re-import', async () => {
  const s = await load('场次ID,开始时间,时长,场地ID,场馆,选手ID,裁判ID,休息分钟,裁判休息分钟,可用场地ID,前置场次ID,锁定,已开赛,未开赛\n' +
    'G1,09:00,25,C1,东馆,P1|P2,J1,5,0,C1|C2,,,,\n' +
    'G2,09:30,25,C2,东馆,P3|P4,J2,5,0,C1|C2,,是,是,\n' +
    'G3,09:30,25,C1,东馆,P5|P6,J3,5,0,C1|C2,,,否,是\n' +
    'G4,10:00,25,C2,东馆,P7|P8,J4,5,0,C2,G2|G3,,,')
  s.closures = [{ courtId: 'C1', start: 540, end: 565 }]
  s.rules = { ...s.rules, maxDelay: 30, travel: 15, keepPlayerOrder: false, preference: 'time' }
  s.courts.push({ id: '备用', name: '备用场', venue: '西馆', windows: [{ start: 540, end: 570 }, { start: 600, end: 630 }] })
  s.matches[0].allowedCourtIds!.push('备用')
  s.resources[0].windows = [{ start: 540, end: 625 }]
  s.resources[1].rest = 8
  const original = confirm(s)
  const plan = checked(original, { G1: [540, 'C2'] })
  const download = exportFile('schedule', original, plan)
  const t = confirm(await load(download.content))
  for (const key of ['rules', 'closures', 'courts', 'resources'] as const) assert.deepEqual(t[key], s[key])
  for (const m of s.matches) {
    const revised = t.matches.find(other => other.id === m.id)!
    for (const key of ['after', 'allowedCourtIds', 'locked', 'started', 'unplayed'] as const) assert.deepEqual(revised[key], m[key])
  }
  assert.equal(checked(t, {}).verification.status, 'verified')
  t.closures.push({ courtId: 'C2', start: 600, end: 625 })
  assert.equal(checked(t, { G4: [600, 'C1'] }).verification.status, 'invalid')
  assert.equal((await solve(t, { budgetMs: 500 })).status, 'infeasible')
  const old = await importSchedule('场次ID,变更,原核验范围,场地ID,时间,时长,队伍ID\nG4,未变,队伍,C2,10:00,25,T1|T2', 'legacy.csv')
  assert.ok(!old.scenario && old.issues.some(i => i.code === 'limits'))
})
