import assert from 'node:assert/strict'
import test from 'node:test'
import type { Scenario } from '../contract'
import { solve } from '../engine'
import { importSchedule } from '../io'
import { verify } from '../verify'
import { decide, prepareDecisions, questions, replayDecisions } from './index'

function timetable(): Scenario {
  return {
    version: 1, title: '跨项', date: '', timezone: 'local',
    courts: ['A', 'B'].map(id => ({ id, name: id, venue: '一馆', windows: [{ start: 540, end: 720 }] })),
    resources: [
      { id: 'T1', name: '红队', kind: 'team', rest: 0 }, { id: 'T2', name: '蓝队', kind: 'team', rest: 0 },
      { id: 'p', name: 'R07', kind: 'official', rest: 5 }, { id: 'q', name: 'R07', kind: 'official', rest: 5 },
    ],
    matches: [
      { id: 'M1', group: '甲', event: '单打', label: '', start: 600, duration: 20, courtId: 'A', resourceIds: ['T1', 'p'] },
      { id: 'M2', group: '乙', event: '双打', label: '', start: 600, duration: 20, courtId: 'B', resourceIds: ['T2', 'q'] },
    ],
    rules: { now: 600, deadline: 645, extension: 0, step: 5, keepPlayerOrder: false, travel: 10, preference: 'games' },
    closures: [], answers: [], issues: [],
  }
}

function choose(s: Scenario, id: string) {
  const q = questions(s).find(q => q.options.some(o => o.id === id))
  assert.ok(q, '找不到选项 ' + id)
  return decide(s, q.id, id)
}

const run = (s: Scenario) => solve(s, { budgetMs: 1000 })
const original = (s: Scenario) => s.matches.map(({ id, start, courtId }) => ({ matchId: id, start, courtId }))

test('cross-event IDs: the same concrete counterexample passes one interpretation and fails the other', () => {
  const base = timetable()
  const s = prepareDecisions(base)
  assert.deepEqual(prepareDecisions(s), s)
  assert.equal(verify(s, original(s)).status, 'provisional')
  const [q] = questions(s)
  assert.deepEqual(q.matchIds, ['M1', 'M2'])
  assert.match(q.witness, /M1.*10:00–10:20 A.*M2.*10:00–10:20 B/)
  assert.match(q.prompt, /R07.*裁判/)
  const same = choose(s, 'same'), different = choose(s, 'distinct')
  assert.equal(verify(same, original(s)).status, 'invalid')
  assert.equal(verify(different, original(s)).status, 'verified')
  assert.equal(questions(different).length, 0)
  const checked = verify(same, run(same).plans[0].placements)
  assert.equal(checked.status, 'verified')
  assert.equal(checked.metrics?.totalDelay, 25)
  assert.deepEqual(base, timetable())
  assert.match(same.answers[0].summary, /M1.*M2.*重叠 20 分钟/)
  assert.deepEqual(replayDecisions(JSON.parse(JSON.stringify(base)), same.answers), same)
  assert.throws(() => decide(s, q.id, 'arbitrary'), /选项/)
  assert.throws(() => replayDecisions({ ...base, closures: [{ courtId: 'A', start: 600, end: 610 }] }, same.answers), /失效/)
})

test('a known 5 minute rest is only a lower bound when the already-started alias has unknown rest', () => {
  const s = timetable()
  s.matches[1].started = true
  s.resources[3].rest = null
  s.issues = [{ code: 'identity', severity: 'gap', resourceIds: ['q', 'p'], message: '待核身份' }]
  const merged = choose(s, 'same')
  assert.equal(merged.resources.find(r => r.kind === 'official')!.rest, 5)
  assert.ok(merged.issues.some(i => i.code === 'rest' && i.severity === 'gap'))
  const plan = run(merged).plans[0].placements
  assert.equal(plan.find(p => p.matchId === 'M1')!.start, 625)
  assert.equal(verify(merged, plan).status, 'provisional')
  const confirmed = choose(merged, 'confirm')
  assert.equal(verify(confirmed, plan).status, 'verified')
  const stricter = { ...merged, resources: merged.resources.map(r => r.kind === 'official' ? { ...r, rest: 15 } : r) }
  assert.equal(run(choose(stricter, 'confirm')).status, 'infeasible')
})

test('three homonyms from CSV: p ≠ q and q = r supersede the stale source hint p ? r', async () => {
  const csv = '场次ID,开始时间,时长,场地ID,队伍ID,裁判ID,裁判,裁判休息分钟\n' +
    '1,10:00,20,A,T1,p,R7,5\n2,10:00,20,B,T2,q,R7,5\n3,10:00,20,C,T3,r,R7,5'
  const { scenario: s } = await importSchedule(csv, 'homonyms.csv')
  assert.ok(s)
  assert.equal(questions(s).filter(q => q.options.some(o => o.id === 'same')).length, 2)
  function answer(base: Scenario, left: string, right: string, option: string) {
    const item = questions(base).find(q => q.prompt.includes('（' + left + '）') && q.prompt.includes('（' + right + '）'))
    assert.ok(item)
    return decide(base, item.id, option)
  }
  for (const last of ['p', 'q']) {
    const separate = answer(s, 'p', 'q', 'distinct')
    const result = answer(separate, last, 'r', 'same')
    assert.deepEqual(result.resources.filter(r => r.kind === 'official').map(r => r.id), ['p', 'q'])
    assert.ok(!questions(result).some(q => q.options.some(o => o.id === 'same')))
    assert.ok(!result.issues.some(i => i.code === 'identity' || i.code === 'decision-pending'))
    assert.ok(result.issues.some(i => i.code === 'availability'))
    assert.deepEqual(replayDecisions(s, result.answers), result)
  }
})

test('a one-court name-only import offers itinerary review without asserting a time conflict', async () => {
  const csv = '场次ID,开始时间,时长,场地ID,队伍ID,裁判,裁判休息分钟\n' +
    '1,10:00,20,A,T1,R7,0\n2,10:25,20,A,T2,R7,0'
  const { scenario: s } = await importSchedule(csv, 'one-court.csv')
  assert.ok(s)
  const q = questions(s).find(q => q.options.some(o => o.id === 'same'))
  assert.match(q!.options[0].effect, /两场相隔 5 分钟.*满足/)
  assert.ok(!choose(s, 'same').issues.some(i => i.code === 'identity'))
})

test('a second shared resource already blocks both readings, so do not attribute the clash to R07', () => {
  const s = timetable()
  s.rules.maxDelay = 0
  s.matches[1].resourceIds.push('T1')
  assert.deepEqual(questions(s), [])
  s.matches[1].resourceIds = ['T2', 'p']
  assert.deepEqual(questions(s), []) // stable identity is authoritative
  s.matches[1].resourceIds = ['T2', 'q']
  s.matches[1].start = 625
  assert.deepEqual(questions(s), []) // exactly enough rest
  s.courts[1].venue = '二馆'
  assert.match(questions(s)[0].options[0].effect, /仅 5 分钟.*15 分钟.*转场 10/)
})

test('a single-game window conflict beats a two-game collision, and narrower commitments survive merging', () => {
  const s = timetable()
  s.resources[2].windows = [{ start: 540, end: 620 }]
  s.resources[3].windows = [{ start: 600, end: 670 }]
  s.resources[3].rest = 15
  s.issues.push({ code: 'duty', severity: 'gap', resourceIds: ['q'], message: '执勤表待核' })
  assert.deepEqual(questions(s)[0].matchIds, ['M2'])
  const merged = choose(s, 'same')
  assert.deepEqual(merged.resources[2].windows, [{ start: 600, end: 620 }])
  assert.equal(merged.resources[2].rest, 15)
  assert.deepEqual(merged.issues, [{ code: 'duty', severity: 'gap', resourceIds: ['p'], message: '执勤表待核' }])
  assert.equal(run(merged).status, 'infeasible')
})

test('two compulsory moves can differ in notification cost even if no time conflict is possible', () => {
  const s = timetable()
  s.matches[1].start = 625
  s.rules.maxDelay = 0
  s.closures = [{ courtId: 'A', start: 600, end: 620 }, { courtId: 'B', start: 625, end: 645 }]
  const same = choose(s, 'same')
  const separate = choose(s, 'distinct')
  const plan = run(same).plans[0].placements
  assert.equal(verify(separate, plan).metrics?.people, 2)
  assert.equal(verify(same, plan).metrics?.people, 1)
})

test('an unfinished local search never certifies two similar IDs as independent', () => {
  const s = timetable()
  s.rules.step = 1
  s.rules.deadline = 1220
  s.matches[1].start = 1200
  for (const court of s.courts) court.windows[0].end = 1220
  const guarded = prepareDecisions(s)
  assert.ok(guarded.issues.some(i => i.severity === 'gap' && i.message.includes('已达上限')))
  assert.equal(verify(guarded, original(guarded)).status, 'provisional')
})

test('court aliases share capacity, all closures, intersected openings and remapped allowlists', () => {
  const s = timetable()
  s.resources[3].name = 'R08'
  s.courts[0].name = 'A-01'
  s.courts[1].name = 'Ａ1号场'
  s.courts[1].windows = [{ start: 570, end: 680 }]
  assert.equal(questions(s)[0].matchIds.length, 2)
  s.matches[0].allowedCourtIds = ['A', 'B']
  s.closures = [{ courtId: 'B', start: 600, end: 625 }, { courtId: 'A', start: 645, end: 660 }]
  const q = questions(s)[0]
  assert.deepEqual(q.matchIds, ['M1'])
  assert.match(q.options[0].effect, /10:00–10:25/)
  const one = choose(s, 'same')
  assert.deepEqual(one.courts[0].windows, [{ start: 570, end: 680 }])
  assert.deepEqual(one.matches[0].allowedCourtIds, ['A'])
  assert.ok(one.closures.every(c => c.courtId === 'A'))
  assert.equal(run(one).status, 'infeasible')
  assert.equal(run(choose(s, 'distinct')).status, 'found')
  s.courts[1].venue = '二馆'
  assert.deepEqual(questions(s), [])
})

test('CSV: a third court sends z into an apparently free alias of the court holding locked x', async () => {
  const csv = [
    '场次ID,项目,开始时间,时长,场地ID,场地,场馆,选手ID,裁判ID,锁定,开放时段',
    'x,项目甲,10:00,20,A,1号场,主馆,p,o1,是,10:00-10:40',
    'y,项目乙,10:20,20,B,第01场,主馆,q,o2,否,10:00-10:40',
    'z,项目丙,10:00,20,C,备用场,主馆,r,o3,否,10:00-10:40',
  ].join('\n')
  const { scenario: input } = await importSchedule(csv, 'third.csv', { step: 20 })
  assert.ok(input)
  input.rules.now = 600
  input.rules.maxDelay = 0
  input.closures = [{ courtId: 'C', start: 600, end: 620 }]
  for (const explicit of [false, true]) {
    const base = structuredClone(input)
    if (explicit) base.issues.push({
      code: 'court-alias', severity: 'gap', courtId: 'A', matchIds: ['x', 'y'], message: 'A/B 待核',
    })
    const s = choose(choose(prepareDecisions(base), 'available'), 'listed')
    const [q] = questions(s)
    assert.deepEqual(q.matchIds, ['x', 'z'])
    assert.match(q.witness, /z.*10:00 C → 10:00–10:20 第01场/)
    const plan = run(s).plans[0].placements
    assert.equal(verify(s, plan).status, 'provisional')
    assert.equal(run(choose(s, 'same')).status, 'infeasible')
    assert.equal(verify(choose(s, 'distinct'), plan).status, 'verified')
  }
})

test('requiring player order makes a forced reversal impossible, a hard dependency is never relaxed', () => {
  const s = timetable()
  s.resources[2].kind = 'player'
  s.matches[1].resourceIds = ['T2', 'p']
  s.matches[1].start = 625
  s.matches[0].allowedCourtIds = ['A']
  s.rules.deadline = 670
  s.closures = [{ courtId: 'A', start: 600, end: 650 }]
  s.issues = [{ code: 'order', severity: 'gap', message: '兼项次序待核' }]
  assert.deepEqual(questions(s)[0].matchIds, ['M2', 'M1'])
  assert.equal(run(choose(s, 'keep')).status, 'infeasible')
  assert.equal(run(choose(s, 'free')).status, 'found')
  s.matches[1].after = ['M1']
  assert.deepEqual(questions(s), [])
})

test('a spare court is a concrete decision independent of locking the game or approving other windows', () => {
  const s = timetable()
  s.matches.pop()
  s.closures = [{ courtId: 'A', start: 600, end: 645 }]
  s.rules.maxDelay = 0
  s.issues = [
    { code: 'lock', severity: 'gap', matchIds: ['M1'], message: '已承诺？' },
    { code: 'availability', severity: 'gap', message: '开放承诺待核' },
  ]
  assert.equal(run(choose(s, 'locked')).status, 'infeasible')
  const movable = choose(s, 'movable')
  assert.equal(run(choose(movable, 'reserve')).status, 'infeasible')
  const allowed = choose(movable, 'available')
  const plan = run(allowed).plans[0].placements
  assert.equal(verify(allowed, plan).status, 'provisional')
  assert.equal(verify(choose(allowed, 'listed'), plan).status, 'verified')
  s.matches[0].started = true
  assert.ok(!questions(s).some(q => q.options.some(o => o.id === 'movable')))
})

test('only an explicit unplayed match moves past now on its original grid, without a lock option', () => {
  const s = timetable()
  s.rules.now = 623
  s.matches[1].start = 625
  assert.deepEqual(questions(s), [])
  s.matches[0].unplayed = false
  assert.deepEqual(questions(s), [])
  s.matches[0].unplayed = true
  const [q] = questions(s)
  assert.match(q.witness, /10:00 A → 10:25–10:45/)
  assert.equal(run(choose(s, 'same')).status, 'infeasible')
  const separate = choose(s, 'distinct')
  assert.equal(run(separate).plans[0].placements.find(p => p.matchId === 'M1')?.start, 625)
  s.issues.push({ code: 'lock', severity: 'gap', matchIds: ['M1'], message: '待核' })
  assert.ok(!questions(s).some(q => q.options.some(o => o.id === 'locked')))
  s.rules.now = 590
  s.matches[1].start = 600
  assert.doesNotMatch(questions(s)[0].witness, /→/)
  for (const flag of ['locked', 'started'] as const) {
    s.matches[0][flag] = true
    assert.deepEqual(questions(s), [])
    s.matches[0][flag] = false
  }
})

test('pasted team timetable: approve each scope, then close A and verify the moved game', async () => {
  const text = '场次ID,开始时间,时长,场地ID,场馆,队伍ID,休息分钟\n' +
    '001,09:00,25,A,一馆,T1|T2,5\n002,09:00,25,B,一馆,T3|T4,5\n003,09:30,25,A,一馆,T5|T6,5'
  const { scenario: base } = await importSchedule(text, 'demo.csv')
  assert.ok(base)
  const scoped = ['teams', 'external', 'listed'].reduce(choose, prepareDecisions(base))
  assert.equal(questions(scoped).length, 0)
  assert.match(scoped.answers.map(a => a.summary).join(''), /队级.*未列裁判.*表外可用性/)
  const s = prepareDecisions({ ...scoped, closures: [{ courtId: 'A', start: 540, end: 565 }] })
  const plan = run(s).plans[0].placements
  assert.equal(verify(s, plan).status, 'verified')
  assert.equal(verify({ ...s, issues: base.issues }, plan).status, 'provisional')
  const empty = { ...base, matches: base.matches.map(m => ({ ...m, resourceIds: [] })) }
  assert.ok(!questions(empty).some(q => q.options.some(o => o.id === 'teams')))
  assert.equal(verify(empty, original(empty)).status, 'provisional')
})

test('one availability decision names the other court’s unused first and last slots and skips closures', async () => {
  const csv = [
    '场次ID,开始时间,时长,场地ID,场馆,队伍ID,裁判ID',
    '001,09:00,20,A,主馆,T1,o1',
    '002,09:20,20,B,主馆,T2,o2',
    '003,09:40,20,A,主馆,T3,o3',
  ].join('\n')
  const { scenario: input } = await importSchedule(csv, 'edges.csv', { step: 20 })
  assert.ok(input)
  const base = choose(input, 'teams')
  assert.match(questions(base)[0].witness, /B 09:00–09:20（首场前）/)
  const closed = { ...base, closures: [{ courtId: 'A', start: 540, end: 560 }, { courtId: 'B', start: 540, end: 580 }] }
  const after = choose(closed, 'available')
  const [card, ...others] = questions(after)
  assert.equal(others.length, 0)
  assert.match(card.witness, /A、B 09:00–10:00/)
  assert.match(card.witness, /A 09:20–09:40/)
  assert.match(card.witness, /B 09:40–10:00（末场后）/)
  assert.doesNotMatch(card.witness, /B 09:00–09:20/)
  const approved = choose(after, 'listed')
  assert.match(approved.answers.at(-1)!.summary, /B 09:40–10:00/)
  assert.equal(verify(approved, run(approved).plans[0].placements).status, 'verified')
  const blocked = { ...after, closures: [...after.closures, { courtId: 'B', start: 580, end: 600 }] }
  assert.doesNotMatch(questions(blocked)[0].witness, /B 09:40–10:00/)
  assert.throws(() => decide(blocked, card.id, 'listed'), /失效/)
  assert.equal(run(blocked).status, 'infeasible')
})
