import assert from 'node:assert/strict'
import test from 'node:test'
import type { Placement, Scenario } from '../contract'
import { validate, verify } from './index'

// 23:43–00:08 and 00:23–00:39. P plays for two teams. R officiates both.
function day(): Scenario {
  return {
    version: 1, title: '跨日演练', date: '2024-02-29', timezone: '+08:00',
    courts: ['A', 'B'].map(id => ({ id, name: id, venue: id, windows: [{ start: 1400, end: 1600 }] })),
    resources: [
      { id: 'T', name: '甲', kind: 'team', rest: 0 },
      { id: 'U', name: '乙', kind: 'team', rest: 0 },
      { id: 'P', name: '兼项', kind: 'player', rest: 10 },
      { id: 'R', name: '裁判', kind: 'official', rest: 0 },
    ],
    matches: [
      { id: 'a', event: '甲项', group: '1', label: '甲组赛', start: 1423, duration: 25, courtId: 'A', resourceIds: ['T', 'P', 'R'] },
      { id: 'b', event: '乙项', group: '2', label: '乙组赛', start: 1463, duration: 16, courtId: 'B', resourceIds: ['U', 'P', 'R'] },
    ],
    rules: { now: 1423, step: 10, deadline: 1479, extension: 100, travel: 5, keepPlayerOrder: false, preference: 'time' },
    closures: [], issues: [], answers: [],
  }
}
const original = (s: Scenario) => s.matches.map(({ id: matchId, start, courtId }) => ({ matchId, start, courtId }))
function rejected(s: Scenario, plan: Placement[], code: string) {
  const v = verify(s, plan)
  assert.equal(v.status, 'invalid', code)
  assert.equal(v.metrics, undefined)
  assert.ok(v.issues.some(i => i.code === code && i.severity === 'error'), JSON.stringify(v.issues))
}

test('封场仅覆盖比赛最后一分钟也须修复，原时换场和推迟分别手算成本', () => {
  const s = day()
  s.closures = [{ courtId: 'A', start: 1447, end: 1448 }, { courtId: 'B', start: 1400, end: 1423 }]
  const [a, b] = original(s)
  assert.deepEqual(validate(s), [])
  rejected(s, [a, b], 'closed')
  const swap = { ...a, courtId: 'B' }
  assert.deepEqual(verify(s, [b, swap]).metrics,
    { moved: 1, people: 2, teams: 1, finish: 1479, overtime: 0, totalDelay: 0, maxDelay: 0 })
  assert.deepEqual(verify(s, [{ ...swap, start: 1443 }, { ...b, start: 1483, courtId: 'A' }]).metrics,
    { moved: 2, people: 2, teams: 2, finish: 1499, overtime: 20, totalDelay: 40, maxDelay: 20 })
  s.matches[0].locked = true
  assert.deepEqual(validate(s), [])
  rejected(s, [swap, b], 'locked')
})

test('拒绝等长的漏排加重复、幽灵场次、换人、缩时和非整数分钟', () => {
  const s = day()
  const [a, b] = original(s)
  rejected(s, [b, b], 'duplicate-match')
  rejected(s, [b, b], 'missing-match')
  rejected(s, [a, { ...b, matchId: 'c' }], 'unknown-match')
  rejected(s, [a, { ...b, courtId: 'C' }], 'unknown-court')
  for (const fields of [{ resourceIds: ['T'] }, { duration: 1 }, { locked: false }, { unplayed: true }]) {
    const fake = { ...a, ...fields }
    rejected(s, [fake, b], 'placement-fields')
  }
  for (const start of [NaN, 1423.5, Infinity, -1]) rejected(s, [{ ...a, start }, b], 'time')
})

test('场地、可用与封场边界逐一相接可用，跨两个窗口不可用，延期不能扩窗', () => {
  const s = day()
  const [a, b] = original(s)
  s.matches[1].after = ['a']
  s.closures.push({ courtId: 'A', start: 1448, end: 1500 })
  s.courts[0].windows = [{ start: 1423, end: 1448 }]
  s.resources[2].windows = [{ start: 1423, end: 1479 }]
  assert.equal(verify(s, [a, b]).status, 'verified')
  rejected(s, [a, { ...b, start: 1473 }], 'resource-window')
  s.courts[0].windows = [{ start: 1423, end: 1440 }, { start: 1440, end: 1448 }]
  rejected(s, [a, b], 'court-window')
  rejected(s, [{ ...a, start: 1443, courtId: 'B' }, b], 'after')
  rejected(s, [{ ...a, start: 1443, courtId: 'B' }, b], 'court-overlap')
})

test('锁定依据原时刻，步长相对原场次，完赛上限约束结束时刻', () => {
  const s = day()
  const [a, b] = original(s)
  const delayed = { ...b, start: 1473 }
  rejected(s, [a, { ...b, start: 1453 }], 'earlier')
  rejected(s, [a, { ...b, start: 1470 }], 'step')
  s.matches[1].started = true
  rejected(s, [a, delayed], 'locked')
  s.matches[1].started = false
  s.rules.now = 1464
  rejected(s, [a, delayed], 'locked')
  s.rules.now = 1463
  s.rules.maxDelay = 10
  s.rules.extension = 10
  assert.equal(verify(s, [a, delayed]).status, 'verified')
  s.rules.maxDelay = 0
  s.rules.extension = 9
  rejected(s, [a, delayed], 'deadline')
  rejected(s, [a, delayed], 'max-delay')
  s.matches[1].allowedCourtIds = ['A']
  rejected(s, [a, b], 'allowed-court')
})

test('过时场次默认冻结，明确未开赛后须从原时刻按步长补排至当前或以后', () => {
  const s = day()
  const [a, b] = original(s)
  const replay = { ...b, start: 1483 }
  s.rules.now = 1474
  for (const flags of [{}, { unplayed: false }]) {
    Object.assign(s.matches[1], flags)
    assert.equal(verify(s, [a, b]).metrics?.totalDelay, 0)
    rejected(s, [a, replay], 'locked')
  }
  s.matches[1].unplayed = true
  assert.deepEqual(validate(s), [])
  rejected(s, [a, b], 'before-now')
  rejected(s, [a, { ...b, start: 1473 }], 'before-now')
  rejected(s, [a, { ...b, start: 1474 }], 'step')
  assert.equal(verify(s, [a, replay]).metrics?.totalDelay, 20)
  s.rules.now = 1483
  assert.equal(verify(s, [a, replay]).status, 'verified')
  s.rules.maxDelay = 19
  rejected(s, [a, replay], 'max-delay')
  s.rules.now = 1423
  assert.equal(verify(s, [a, b]).metrics?.moved, 0)
  rejected(s, [a, { ...b, start: 1453 }], 'earlier')
})

test('补赛标记与锁定、已开赛互斥，跨午夜不重置改排时刻', () => {
  const s = day()
  const [a, b] = original(s)
  for (const key of ['locked', 'started'] as const) {
    s.matches[0][key] = true
    s.matches[0].unplayed = true
    rejected(s, [a, b], 'unplayed-conflict')
    s.matches[0].unplayed = false
    assert.equal(verify(s, [a, b]).status, 'verified')
    s.matches[0][key] = false
  }
  Object.assign(s.matches[0], { unplayed: 'true' })
  rejected(s, [a, b], 'match')
  s.matches[0].unplayed = true
  s.rules.now = 1441
  rejected(s, [{ ...a, start: 1433 }, b], 'before-now')
  assert.equal(verify(s, [{ ...a, start: 1443 }, { ...b, start: 1483 }]).metrics?.totalDelay, 40)
})

test('跨组通行须另加休息，不同身份共用裁判仍会冲突', () => {
  const s = day()
  const [a, b] = original(s)
  s.matches[0].duration = 30
  const v = verify(s, [a, b])
  assert.deepEqual(v.issues.find(i => i.code === 'travel-conflict')?.resourceIds, ['P'])
  rejected(s, [{ ...a, start: 1433 }, b], 'rest-conflict')
  s.matches[1].resourceIds = ['U', 'R']
  assert.equal(verify(s, [a, b]).status, 'verified')
  const conflict = verify(s, [{ ...a, start: 1443 }, b])
  assert.equal(conflict.status, 'invalid')
  assert.deepEqual(conflict.issues[0].matchIds, ['a', 'b'])
  assert.deepEqual(conflict.issues[0].resourceIds, ['R'])
})

test('同一对场次换序，选手的决定改变验收，队伍固定顺序，裁判可换序', () => {
  const s = day()
  const [a, b] = original(s)
  const inverted = [{ ...a, start: 1503 }, b]
  assert.equal(verify(s, inverted).status, 'verified')
  s.rules.keepPlayerOrder = true
  rejected(s, inverted, 'order')
  s.matches[1].resourceIds = ['U', 'R']
  assert.equal(verify(s, inverted).status, 'verified')
  s.matches[1].resourceIds = ['T', 'R']
  rejected(s, inverted, 'order')
})

test('结构错误阻断，缺口只能试排，明确的队级范围保留说明', () => {
  const s = day()
  const plan = original(s)
  for (const ids of [['P', 'P'], ['?']]) {
    s.matches[0].resourceIds = ids
    rejected(s, plan, 'references')
  }
  s.matches[0].resourceIds = ['T', 'P', 'R']
  s.resources[2].rest = null
  s.rules.travel = null
  const v = verify(s, plan)
  assert.equal(v.status, 'provisional')
  assert.deepEqual(v.issues.map(i => i.code).sort(), ['rest', 'travel'])
  assert.ok(v.metrics)
  s.matches[0].resourceIds = ['T']
  s.matches[1].resourceIds = ['U']
  s.issues.push({ code: 'roster', severity: 'gap', message: '名单未确认' })
  assert.equal(verify(s, plan).status, 'provisional')
  s.issues = [{ code: 'roster', severity: 'note', message: '本次只核验队伍，裁判另排。' }]
  const scoped = verify(s, plan)
  assert.equal(scoped.status, 'verified')
  assert.deepEqual(scoped.issues, s.issues)
  assert.equal(scoped.metrics?.people, 0)
  s.matches[0].resourceIds = []
  const blank = verify(s, plan)
  assert.equal(blank.status, 'provisional')
  assert.deepEqual(blank.issues.find(i => i.code === 'participants')?.matchIds, ['a'])
})

test('导入项目不能用无效的日期、时长、标志、引用或重复编号绕过规则', () => {
  const s = day()
  const plan = original(s)
  rejected({ ...s, date: '2023-02-29' }, plan, 'scenario')
  rejected({ ...s, resources: [...s.resources, s.resources[0]] }, plan, 'id')
  rejected({ ...s, closures: [{ courtId: 'A', start: 1439, end: 15 }] }, plan, 'closure')
  rejected({ ...s, rules: { ...s.rules, step: 0 } }, plan, 'rules')
  for (const [change, code] of [
    [{ duration: 0 }, 'duration'], [{ after: ['?'] }, 'references'], [{ locked: '否' }, 'match'],
  ] as const) {
    const input = structuredClone(s)
    Object.assign(input.matches[0], change)
    rejected(input, plan, code)
  }
})
