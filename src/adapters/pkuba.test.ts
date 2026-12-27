import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { solve } from '../engine'
import { importSchedule } from '../io'
import { spreadsheet, type Sheet } from '../io/xlsx'
import { verify } from '../verify'
import { importPkuba } from './pkuba'

// Small, original in-memory workbook. No upstream asset or roster required.
function sample(edit?: (sheets: string[][][]) => void) {
  const sheets = [
    [['PKUBA 赛程编排 V3.3'], [], [], ['格式版本', '3.3.0'], ['赛季名称', '虚构示例']],
    [['分组'], [], [], [], ['组别', '场次信息', '轮次', '签位代码'],
      ...['男青', '女青'].flatMap(g => ['J1', 'J2', 'J3'].map(id => [g, '循环赛', '1', id])),
      ['女乙', '决赛', '1', 'j1'], ['女乙', '决赛', '1', 'j2']],
    [['本地练习'], [], [], [], ['日期', '星期', '10:10', '10:10', '11:40', '11:40', '13:30'],
      ['', '', '北场', '南场', '北场', '南场', '中场（仅决赛）'],
      ['2026-05-02', '周六', 'J1 vs J2', 'J1VSJ2(女)', 'J1vsJ3', '', 'j1vsj2（女）'],
      ['2026-05-03', '周日', '', '', '', '', ''],
      ['2026-05-04', '周一', '', 'J2vsJ3（女）', '', '', '']],
  ]
  edit?.(sheets)
  const spec: Sheet[] = sheets.map(([first, ...rows], i) => ({
    name: ['填写说明', '签位定义', '赛程网格'][i],
    columns: Array.from({ length: Math.max(...rows.map(r => r.length)) }, (_, j) => [first[j] || '', 18]),
    rows,
  }))
  return spreadsheet('local', spec).content as Uint8Array
}

test('only claim labelled PKUBA workbooks, require the dated 3.3.0 grid and duration', async () => {
  assert.equal(await importPkuba(sample(t => { t[0][0][0] = '普通联赛' })), null)
  const unsupported = await importPkuba(sample(t => { t[0][3][1] = '3.1.0' }))
  assert.match(unsupported!.issues[0].message, /3\.3\.0/)
  const first = await importSchedule(sample(), 'local.xlsx')
  assert.deepEqual(first?.sheets, ['2026-05-02', '2026-05-04'])
  assert.ok(!first?.scenario && first?.issues.some(i => i.message.includes('时长')))
  const empty = await importPkuba(sample(), { date: '2026-05-03', duration: 45 })
  assert.ok(!empty?.scenario && empty?.issues.some(i => i.message.includes('没有比赛')))
})

test('each day preserves scoped identities, seat order and empty intervals', async () => {
  const options = { sheet: '2026-05-02', duration: 45 }
  const s = (await importSchedule(sample(), 'local.xlsx', options)).scenario!
  assert.equal(s.matches.length, 4)
  assert.equal(s.resources.length, 7)
  assert.equal(s.rules.travel, null)
  assert.ok(s.resources.every(r => r.rest === null))
  assert.deepEqual(s.matches[0].resourceIds, ['男青-J1', '男青-J2'])
  assert.deepEqual(s.matches[1].resourceIds, ['女青-J1', '女青-J2'])
  assert.deepEqual(s.matches[3].resourceIds, ['女乙-j1', '女乙-j2'])
  assert.ok(s.matches[3].locked && !s.matches[0].allowedCourtIds?.includes('中场'))
  assert.deepEqual(s.courts.find(c => c.id === '南场')!.windows, [{ start: 610, end: 655 }])
  const shifted = await importPkuba(sample(t => { t[2][6][2] = t[2][6][3]; t[2][6][3] = 'J2vsJ1' }), options)
  assert.ok(shifted?.scenario?.matches.some(m => m.id === s.matches[0].id && m.courtId === '南场'))
  const other = (await importPkuba(sample(), { date: '2026-05-04', duration: 45 }))!.scenario!
  assert.equal(other.matches.length, 1)
  assert.equal(other.matches[0].resourceIds[0], s.matches[1].resourceIds[1])
})

test('unknown, duplicate, restricted or ambiguous entries are never dropped', async () => {
  for (const [row, col, value, reason] of [
    [6, 3, 'J1vsJ8（女）', /签位/], [6, 5, 'J2vsJ1', /重复/], [6, 6, 'J2vsJ3', /仅决赛/],
    [6, 3, '待定', /无法识别/], [5, 3, '北场', /重复/], [8, 0, '2026-05-02', /日期/], [6, 5, 'J2vsJ3', /撞队/],
    [8, 3, 'J2vsJ1（女）', /比赛日重复/], [6, 1, '周三', /应为周六/],
  ] as const) {
    const result = await importPkuba(sample(t => { t[2][row][col] = value }), { date: '2026-05-02', duration: 45 })
    assert.ok(!result?.scenario)
    assert.match(result!.issues[0].message, reason)
  }
})

test('an unused grid cell becomes a candidate only after the organizer opens it', async () => {
  const s = (await importPkuba(sample(), { date: '2026-05-02', duration: 45 }))!.scenario!
  s.closures.push({ courtId: '北场', start: 610, end: 655 })
  assert.equal((await solve(s, { budgetMs: 1000 })).status, 'infeasible')
  s.courts.find(c => c.id === '南场')!.windows.push({ start: 700, end: 745 })
  const plan = (await solve(s, { budgetMs: 1000 })).plans[0]
  const checked = verify(s, plan.placements)
  assert.equal(checked.status, 'provisional')
  assert.equal(checked.metrics?.moved, 2)
  s.matches[1].locked = true
  assert.equal((await solve(s, { budgetMs: 1000 })).status, 'infeasible')
})
