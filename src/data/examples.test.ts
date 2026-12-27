import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import type { Scenario } from '../contract'
import { decide, prepareDecisions, questions } from '../decisions'
import { solve } from '../engine'
import { drafts, exportFile, importSchedule } from '../io'
import { verify } from '../verify'
import { examples } from './index'

const sample = (id: string) => prepareDecisions(structuredClone(examples.find(e => e.id === id)!.scenario))

async function candidate(s: Scenario) {
  const result = await solve(s, { budgetMs: 1000 })
  assert.equal(result.status, 'found')
  const plan = result.plans[0]
  return { ...plan, verification: verify(s, plan.placements) }
}

test('Aberdeen CSV and project agree on all five groups, including the single unlisted sheet', async () => {
  const s = sample('aberdeen-delay')
  for (const ext of ['csv', 'json']) {
    const file = 'aberdeen-2024.' + ext
    const { scenario } = await importSchedule(readFileSync(new URL(file, import.meta.url)), file)
    assert.deepEqual(scenario?.matches, s.matches)
    assert.ok(scenario?.issues.some(i => i.message.includes('CC BY-SA 4.0')))
  }
  assert.equal(s.resources.length, 38)
  assert.ok(s.resources.every(r => r.kind === 'team' && r.rest === null))
  assert.equal(new Set(s.matches.map(m => m.group)).size, 5)
  const sheets = [480, 720, 960, 1200].map(t =>
    s.matches.filter(m => m.start === t).map(m => m.courtId).sort().join(''))
  assert.deepEqual(sheets, ['ABCDEF', 'ABCDEF', 'BCDEF', 'ABCDEF'])
})

test('A half-hour delay fits the model only. A commitment or a zero delay blocks repair', async () => {
  const s = sample('aberdeen-delay')
  const q = questions(s).find(q => q.matchIds.includes('R07-B') && q.options.some(o => o.id === 'locked'))!
  const moved = decide(s, q.id, 'movable')
  const p = await candidate(moved)
  assert.equal(p.verification.status, 'provisional')
  assert.equal(p.verification.metrics?.moved, 2)
  assert.equal(p.verification.metrics?.teams, 4)
  assert.equal(p.verification.metrics?.totalDelay, 30)
  assert.deepEqual(drafts(moved, p), [])
  for (const blocked of [decide(s, q.id, 'locked'), sample('aberdeen-fixed')]) {
    assert.equal(verify(blocked, p.placements).status, 'invalid')
    assert.equal((await solve(blocked, { budgetMs: 1000 })).status, 'infeasible')
  }
})

test('The same two rows trigger an identity question and disprove the split-ID plan after merging', async () => {
  const s = sample('doubles-identity')
  const [q] = questions(s)
  assert.deepEqual([...q.matchIds].sort(), ['M027', 'M073'])
  const separate = decide(s, q.id, 'distinct')
  const merged = decide(s, q.id, 'same')
  const direct = await candidate(separate)
  const linked = await candidate(merged)
  assert.equal(direct.verification.status, 'verified')
  assert.equal(direct.verification.metrics?.moved, 2)
  assert.equal(linked.verification.status, 'verified')
  assert.equal(linked.verification.metrics?.moved, 3)
  assert.equal(verify(merged, direct.placements).status, 'invalid')
  const own = drafts(merged, linked).filter(d => d.resourceId === 'P034')
  assert.deepEqual(own.map(d => d.matchIds), [['M027', 'M075']])
})

test('The 96-game synthetic schedule is complete before the simulated closures', () => {
  const s = sample('doubles-96')
  assert.equal(s.matches.length, 96)
  assert.equal(s.resources.filter(r => r.kind === 'player').length, 112)
  assert.equal(s.resources.filter(r => r.kind === 'official').length, 16)
  const original = s.matches.map(({ id, start, courtId }) => ({ matchId: id, start, courtId }))
  assert.equal(verify({ ...s, closures: [] }, original).status, 'verified')
  assert.equal(verify(s, original).status, 'invalid')
})

test('Raleigh replay moves overdue games only by explicit confirmation and never authorizes notices', async () => {
  const s = sample('raleigh-2023')
  const file = 'raleigh-2023.json'
  const read = await importSchedule(readFileSync(new URL(file, import.meta.url)), file)
  assert.deepEqual(read.scenario, s)
  const actual = await candidate(s)
  const revised = [
    { matchId: 'RAL-AB', courtId: 'F1', start: 2100 },
    { matchId: 'RAL-BC', courtId: 'F1', start: 2190 },
    { matchId: 'RAL-CA', courtId: 'F1', start: 2280 },
  ]
  assert.deepEqual([...actual.placements].sort((a, b) => a.start - b.start), revised)
  assert.equal(actual.verification.metrics?.totalDelay, 2970)
  assert.equal(actual.verification.status, 'provisional')
  assert.ok(actual.verification.issues.some(i => i.code === 'historical-replay' && i.severity === 'gap'))
  assert.deepEqual(drafts(s, actual), [])
  for (const kind of ['schedule', 'changes', 'drafts'] as const) {
    assert.throws(() => exportFile(kind, s, actual))
  }

  const unchanged = structuredClone(s)
  delete unchanged.matches[0].unplayed
  assert.equal(verify(unchanged, revised).status, 'invalid')
  const kept = (await candidate(unchanged)).placements.find(p => p.matchId === 'RAL-AB')
  assert.deepEqual(kept, { matchId: 'RAL-AB', courtId: 'F3', start: 1140 })

  const less = { ...s, closures: [...s.closures, { courtId: 'F1', start: 2100, end: 2130 }] }
  assert.equal((await solve(less, { budgetMs: 1000 })).status, 'infeasible')
})
