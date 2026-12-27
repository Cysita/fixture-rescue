import assert from 'node:assert/strict'
import test from 'node:test'
import type { Scenario } from '../contract'
import { decide, prepareDecisions, questions } from '../decisions'
import { drafts, exportFile } from '../io'
import { checkResult, runJob } from './jobs'

const table = [
  '场次ID\t开始时间\t时长(分钟)\t场地ID\t组别\t队伍ID',
  '001\t09:00\t25\tA\t甲\tT1|T2',
  '002\t09:00\t25\tB\t乙\tT3|T4',
  '003\t09:30\t25\tA\t乙\tT4|T5',
].join('\n')

async function run(scenario: Scenario) {
  const reply = await runJob({ kind: 'solve', scenario, options: { budgetMs: 1000 } })
  assert.equal(reply.kind, 'solve')
  return reply.result
}

test('pasted schedule stays provisional until scope and the repeated team’s rest are resolved', async () => {
  const reply = await runJob({ kind: 'import', file: table })
  assert.equal(reply.kind, 'import')
  assert.ok(reply.imported.scenario)
  let s = prepareDecisions({
    ...reply.imported.scenario,
    closures: [{ courtId: 'A', start: 540, end: 565 }],
  })
  assert.deepEqual(s.matches.map(m => m.id), ['001', '002', '003'])
  const preview = (await run(s)).plans[0]
  assert.equal(preview.verification.status, 'provisional')
  assert.throws(() => exportFile('schedule', s, preview))
  for (const option of ['teams', 'external', 'listed']) {
    const q = questions(s).find(q => q.options.some(o => o.id === option))
    assert.ok(q, option)
    s = prepareDecisions(decide(s, q.id, option))
  }
  assert.equal((await run(s)).plans[0].verification.status, 'provisional')
  s = prepareDecisions({ ...s, resources: s.resources.map(r => ({ ...r, rest: 5 })) })
  const checked = await run(s)
  assert.equal(checked.plans[0].verification.status, 'verified')
  assert.equal(checked.plans[0].verification.metrics?.moved, 1)
  assert.equal(checked.plans[0].verification.metrics?.teams, 2)
  assert.deepEqual(s.answers.map(a => a.optionId), ['teams', 'external', 'listed'])
  const first = checked.plans[0]
  const notices = drafts(s, first)
  assert.deepEqual(notices.map(d => d.resourceId).sort(), ['T1', 'T2'])
  const saved = exportFile('project', s)
  assert.ok(typeof saved.content === 'string')
  const project = await runJob({ kind: 'import', file: saved.content })
  assert.equal(project.kind, 'import')
  assert.deepEqual(project.imported.scenario, s)
  const next = exportFile('schedule', s, first)
  assert.ok(next.content instanceof Uint8Array)
  const file = new File([new Uint8Array(next.content)], next.filename)
  const reopened = await runJob({ kind: 'import', file })
  assert.equal(reopened.kind, 'import')
  assert.ok(reopened.imported.scenario)
  const rows = reopened.imported.scenario.matches
  assert.equal(rows.length, s.matches.length)
  for (const p of first.placements) {
    const row = rows.find(m => m.id === p.matchId)
    assert.equal(row?.start, p.start)
    assert.equal(row?.courtId, p.courtId)
  }

  // A missing unchanged match must also prevent delivery, even if the engine
  // advertised it as a complete candidate.
  const rejected = checkResult(s, { ...checked, plans: [{ ...first, placements: first.placements.slice(1) }] })
  assert.equal(rejected.status, 'invalid')
  assert.equal(rejected.plans.length, 0)
  assert.ok(rejected.reasons.some(i => i.code === 'missing-match'))
})

test('only explicitly unplayed fixtures may leave the past, including after reopening a project', async () => {
  const s: Scenario = {
    version: 1, title: '补赛演练', date: '', timezone: 'local', issues: [], answers: [], closures: [],
    rules: { now: 557, step: 15, deadline: 660, extension: 0, travel: null, keepPlayerOrder: true, preference: 'time' },
    courts: [{ id: 'A', name: 'A', venue: '一馆', windows: [{ start: 480, end: 660 }] }],
    resources: ['T1', 'T2'].map(id => ({ id, name: id, kind: 'team', rest: 0 })),
    matches: [{
      id: '001', event: '单项', group: '甲', label: 'T1 vs T2', start: 540,
      duration: 20, courtId: 'A', resourceIds: ['T1', 'T2'],
    }],
  }
  for (const [unplayed, now, expected] of [
    [undefined, 557, 540], [false, 557, 540], [true, 557, 570], [true, 530, 540],
  ] as const) {
    s.rules.now = now
    s.matches[0].unplayed = unplayed
    const content = exportFile('project', s).content
    assert.ok(typeof content === 'string')
    const reply = await runJob({ kind: 'import', file: content })
    assert.equal(reply.kind, 'import')
    assert.ok(reply.project)
    assert.equal(reply.project.scenario.matches[0].unplayed, unplayed)
    const checked = await run(reply.project.scenario)
    assert.equal(checked.status, 'found')
    assert.equal(checked.plans[0].placements[0].start, expected)
    assert.equal(checked.plans[0].verification.metrics?.maxDelay, expected - 540)
  }
  for (const conflict of ['started', 'locked'] as const) {
    const match = { ...s.matches[0], [conflict]: true, unplayed: true }
    assert.equal((await run({ ...s, matches: [match] })).status, 'invalid')
  }
})
