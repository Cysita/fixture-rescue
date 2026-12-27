import assert from 'node:assert/strict'
import test from 'node:test'
import type { Match, Metrics, Placement, Scenario } from '../contract'
import { examples } from '../data'
import { verify } from '../verify'
import { solve } from './index'

const budget = { budgetMs: 4_000, maxNodes: 24_000 }
const court = (id: string) => ({ id, name: id, venue: id, windows: [{ start: 0, end: 180 }] })
function match(id: string, start: number, courtId: string, ...resourceIds: string[]): Match {
  return { id, label: id, event: '赛', group: id, start, duration: 25, courtId, resourceIds }
}

function squeeze(): Scenario {
  return {
    version: 1, title: '换场接力', date: '', timezone: 'local', answers: [], issues: [],
    courts: [court('A'), court('B')],
    resources: ['x', 'y'].map(id => ({ id, name: id, kind: 'team', rest: 5 })),
    matches: [match('1', 0, 'A', 'x'), match('2', 0, 'B', 'y'),
      { ...match('3', 30, 'B', 'x'), locked: true }],
    closures: [{ courtId: 'A', start: 10, end: 30 }, { courtId: 'A', start: 0, end: 20 }],
    rules: { now: 0, deadline: 55, extension: 0, step: 30, travel: 0, keepPlayerOrder: true, preference: 'time' },
  }
}

test('a displaced match must take an occupied court and its neighbor must move', () => {
  const s = squeeze()
  const input = structuredClone(s)
  const result = solve(s, budget)
  assert.deepEqual(s, input)
  assert.equal(result.status, 'found')
  assert.equal(result.plans.length, 1)
  assert.deepEqual(result.plans[0].placements, [
    { matchId: '1', start: 0, courtId: 'B' }, { matchId: '2', start: 30, courtId: 'A' },
    { matchId: '3', start: 30, courtId: 'B' },
  ])
  assert.equal(verify(s, result.plans[0].placements).status, 'verified')
  s.matches[1].started = true
  assert.equal(solve(s, budget).status, 'infeasible')
})

test('input errors, a budget stop and a locked closure have separate outcomes', () => {
  const s = squeeze()
  const stopped = solve(s, { ...budget, maxNodes: 1 })
  assert.equal(stopped.status, 'limit')
  assert.equal(stopped.nodes, 1)
  assert.deepEqual(stopped.plans, [])
  assert.equal(solve(s, { budgetMs: 0 }).status, 'limit')
  s.rules.now = 1
  const locked = solve(s, budget)
  assert.equal(locked.status, 'infeasible')
  assert.equal(locked.reasons[0].code, 'locked-closure')
  assert.deepEqual(locked.reasons[0].matchIds, ['1'])
  s.rules.step = 0
  assert.equal(solve(s, budget).status, 'invalid')
})

test('only confirmed unplayed games can escape the time freeze, on their own grid', () => {
  const s = squeeze()
  const late = match('late', 7, 'A', 'x')
  s.matches = [late]
  s.rules.now = 38
  s.rules.deadline = 92
  for (const flag of [undefined, false]) {
    late.unplayed = flag
    assert.equal(solve(s, budget).reasons[0].code, 'locked-closure')
  }
  late.unplayed = true
  const p = solve(s, budget).plans[0]
  assert.equal(p.placements[0].start, 67)
  assert.equal(verify(s, p.placements).metrics?.totalDelay, 60)
  s.rules.maxDelay = 59
  assert.equal(solve(s, budget).reasons[0].code, 'missed-window')
  s.rules.now = 37
  assert.equal(solve(s, budget).plans[0].placements[0].start, 37)
  s.rules.now = 0
  s.closures = []
  const restored = solve(s, budget).plans[0]
  assert.equal(verify(s, restored.placements).metrics?.totalDelay, 0)
  for (const conflict of ['locked', 'started'] as const) {
    late[conflict] = true
    assert.equal(solve(s, budget).status, 'invalid')
    late[conflict] = false
  }
})

test('missed games compete for remaining positions even if the original day had spare capacity', () => {
  const s = squeeze()
  s.courts = [court('A')]
  s.closures = []
  s.matches = [match('1', 0, 'A', 'x'), match('2', 30, 'A', 'y')].map(m => ({ ...m, unplayed: true }))
  Object.assign(s.rules, { now: 46, deadline: 85 })
  const r = solve(s, budget)
  assert.equal(r.status, 'infeasible')
  assert.equal(r.reasons[0].code, 'capacity')
  assert.match(r.reasons[0].message, /01:00 .*2 .*1 /)
  s.rules.extension = 30
  const p = solve(s, budget).plans[0]
  assert.equal(verify(s, p.placements).status, 'verified')
  assert.deepEqual(p.placements.map(x => x.start).sort(), [60, 90])
})

// Exhaust all courts and starts, including illegal ones. Only the separate
// checker decides which complete schedules are admissible in this oracle.
function bruteForce(s: Scenario) {
  const valid: Metrics[] = [], placements: Placement[] = []
  function enumerate(i: number) {
    if (i === s.matches.length) {
      const v = verify(s, placements)
      if (v.metrics) valid.push(v.metrics)
      return
    }
    const m = s.matches[i], end = s.rules.deadline + s.rules.extension
    for (let start = m.start; start + m.duration <= end; start += s.rules.step) {
      for (const { id: courtId } of s.courts) {
        placements[i] = { matchId: m.id, start, courtId }
        enumerate(i + 1)
      }
    }
  }
  enumerate(0)
  return valid
}

test('all three priorities agree with enumeration on mixed start grids, merged identities and venue changes', () => {
  for (const order of [false, true]) for (const travel of [0, 10]) for (const extra of [0, 30]) {
    const s = squeeze()
    s.resources.push({ id: 'p', name: 'P', kind: 'player', rest: 5 },
      { id: 'r', name: 'R', kind: 'official', rest: 0, windows: [{ start: 0, end: 99 }] })
    s.matches = [
      match('1', 0, 'A', 'x', 'p'), { ...match('2', 2, 'B', 'y', 'r'), duration: 20 },
      { ...match('3', 30, 'B', 'y', 'p'), allowedCourtIds: ['B'] },
      { ...match('4', 60, 'A', 'x', 'r'), after: ['1'] },
    ]
    Object.assign(s.rules, { keepPlayerOrder: order, travel, deadline: 85, extension: extra })
    const all = bruteForce(s)
    const result = solve(s, budget)
    assert.equal(result.status, all.length ? 'found' : 'infeasible')
    const candidates = result.plans.map(p => {
      const v = verify(s, p.placements)
      assert.equal(v.status, 'verified')
      return v.metrics!
    })
    for (const key of ['people', 'moved', 'overtime'] as const) {
      assert.equal(Math.min(...candidates.map(m => m[key])), Math.min(...all.map(m => m[key])))
    }
  }
})

test('72-game synthetic capacity check counts every group and excludes overlapping closures once', () => {
  const s = squeeze()
  s.courts = Array.from({ length: 18 }, (_, c) => court(String(c + 1)))
  s.matches = Array.from({ length: 72 }, (_, i) =>
    match(String(i), 30 * Math.floor(i / 18), s.courts[i % 18].id))
  s.closures = ['5', '15', '15'].map(courtId => ({ courtId, start: 30, end: 120 }))
  Object.assign(s.rules, { now: 30, deadline: 115 })
  const blocked = solve(s, budget)
  assert.equal(blocked.status, 'infeasible')
  assert.equal(blocked.reasons[0].code, 'capacity')
  assert.match(blocked.reasons[0].message, /54 .*48 .*6 /)
  assert.match(blocked.reasons[0].message, /占场 25 分钟/)
  s.courts.push(court('19'), court('20'))
  const feasible = solve(s, budget)
  const checked = verify(s, feasible.plans[0].placements)
  assert.equal(checked.status, 'provisional')
  assert.equal(checked.metrics?.moved, 6)
})

test('capacity lost to rest requirements is not attributed to the courts alone', () => {
  const s = squeeze()
  s.matches = [match('1', 0, 'A', 'x'), match('2', 0, 'B', 'y'),
    match('3', 60, 'A', 'x'), match('4', 60, 'B', 'y')]
  s.closures = [{ courtId: 'A', start: 0, end: 10 }]
  Object.assign(s.rules, { step: 5, maxDelay: 10, deadline: 85 })
  for (const r of s.resources) r.rest = 25
  assert.equal(solve(s, budget).status, 'found')
  for (const r of s.resources) r.rest = 26
  const blocked = solve(s, budget)
  assert.equal(blocked.status, 'infeasible')
  const reason = blocked.reasons[0]
  assert.equal(reason.code, 'capacity')
  assert.match(reason.message, /26 分钟休息.*00:05/)
  assert.deepEqual(reason.matchIds, ['1', '3'])
  assert.deepEqual(reason.resourceIds, ['x'])
})

test('96-game drill offers distinct complete tradeoffs within a deterministic node budget', () => {
  const s = structuredClone(examples.find(e => e.id === 'doubles-96')!.scenario)
  s.rules.preference = 'people'
  const result = solve(s, budget)
  assert.equal(result.status, 'found')
  assert.equal(result.plans[0].preference, 'people')
  const metrics = result.plans.map(plan => {
    const checked = verify(s, plan.placements)
    assert.equal(checked.status, 'verified')
    return checked.metrics!
  })
  assert.ok(metrics.some(m => m.overtime === 0 && m.moved <= 16))
  assert.ok(metrics.some(m => m.moved <= 12 && m.overtime <= 30))
  assert.ok(metrics.some(m => m.people <= 38))
})

test('a tight delay cap still permits a local on-time repair on the packed grid', () => {
  const s = structuredClone(examples.find(e => e.id === 'doubles-96')!.scenario)
  Object.assign(s.rules, { extension: 0, maxDelay: 60 })
  const result = solve(s, { ...budget, maxNodes: 32_000 })
  assert.equal(result.status, 'found')
  const checked = result.plans.map(p => verify(s, p.placements))
  assert.ok(checked.every(v => v.status === 'verified'))
  assert.ok(checked.some(({ metrics: m }) => m && !m.overtime &&
    m.maxDelay <= 60 && m.moved <= 24 && m.people <= 67))
})
