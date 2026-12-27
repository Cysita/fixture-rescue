import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import type { CheckedPlan, Match, Scenario } from '../contract'
import { axis, calendarDay, clock, closureGroups, filterBoard, frozen, groupImportIssues, localTime, overdue, parseTime, prepare, unavailable } from './model.ts'

const past: Match = {
  id: 'A', courtId: '1', start: 570, duration: 30, event: '双打', group: '甲', label: '甲对乙', resourceIds: ['P1'],
}
const s: Scenario = {
  version: 1, title: '联赛', date: '', timezone: 'local',
  courts: ['1', '2'].map(id => ({ id, name: id+' 号场', venue: '场馆', windows: [{start: 540, end: 780}] })),
  matches: [past, { ...past, id: 'B', start: 600, group: '乙' }],
  resources: [{ kind: 'player', id: 'P1', name: '小北', rest: 0 }],
  closures: ['1','2'].map(courtId => ({ courtId, start: 600, end: 630 })),
  rules: { now: 600, step: 15, deadline: 750, extension: 0, travel: null, keepPlayerOrder: true, preference: 'time' },
  issues: [], answers: [],
}

test('only explicit unplayed lifts the time freeze, never a manual lock or a started game', () => {
  assert.ok(frozen(s, past))
  assert.ok(frozen(s, { ...past, unplayed: false }))
  assert.equal(frozen(s, s.matches[1]), false)
  const late = { ...past, unplayed: true }
  assert.ok(!frozen(s, late) && overdue(s, late))
  for (const flag of [{ locked: true }, { started: true }]) {
    assert.ok(frozen(s, { ...late, ...flag }))
    assert.equal(overdue(s, { ...late, ...flag }), false)
  }
  assert.equal(overdue({ ...s, rules: { ...s.rules, now: 550 } }, late), false)
  const model = prepare({ ...s, matches: [late, s.matches[1]] })
  assert.deepEqual(model.disrupted.map(r => r.match.id), ['A','B'])
  assert.deepEqual(model.affected.map(r => r.match.id), ['B'])
})

test('cross-group search and closure impacts are preserved when switching schedule layers', () => {
  const plan: CheckedPlan = {
    preference: 'time', verification: { status: 'provisional', issues: [] },
    placements: [{ matchId:'A', start: 570, courtId:'1' }, { matchId:'B', start: 630, courtId:'2' }],
  }
  const model = prepare(s, plan)
  assert.equal(filterBoard(model, 'before', '小北', 'all', '', '', '').matching.length, 2)
  assert.equal(filterBoard(model, 'after', 'p1', 'changed', '乙', '双打', '2').matching.length, 1)
  assert.equal(filterBoard(model, 'after', '小北', 'affected', '', '', '1').matching.length, 0)
  assert.equal(model.changes[0]?.match.id, 'B')
  assert.equal(model.affected.length, 1)
  assert.equal(closureGroups(s.closures).length, 1)
  assert.ok(axis(model).end >= 660)
  assert.equal(s.matches[1].courtId, '1')
})

test('missing-duration guidance groups only matching rows on the same sheet', () => {
  const issue = (row:number, sheet:string) => ({ severity: 'error' as const, row, code: 'row',
    message: '「'+sheet+'」第 '+row+' 行 请指定统一时长。' })
  const problem = groupImportIssues([issue(2,'甲'), issue(3,'甲'), issue(8,'甲'), issue(2,'乙')])
  assert.equal(problem.length, 2)
  assert.match(problem[0].message, /第 2–3、8 行（共 3 条）/)
  assert.equal(problem[1].row, 2)
})

test('cross-midnight times, adjacent windows and overlapping input rows stay visible', () => {
  assert.equal(clock(parseTime('24：25')), '24:25')
  assert.ok(Number.isNaN(parseTime('24:60')))
  assert.equal(localTime(2100), '次日 11:00')
  assert.equal(calendarDay('2023-05-19', 2100), '5月20日')
  assert.equal(calendarDay('2024-12-31', 1440), '1月1日')
  assert.equal(localTime(2885), '第3天 00:05')
  assert.deepEqual(unavailable([{ start: 570, end: 600 }, { start: 600, end: 615 }], 560, 640),
    [{ start: 560, end: 570 }, { start: 615, end: 640 }])
  const model = prepare({ ...s, matches: [past, { ...s.matches[1], start: 590 }] })
  const { lanes } = filterBoard(model, 'before', '', 'all', '', '', '')
  assert.equal(lanes[0].count, 2)
})
