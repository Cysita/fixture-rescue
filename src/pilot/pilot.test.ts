import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement, createRef } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Placement } from '../contract'
import { exportFile } from '../io/export'
import { verify } from '../verify'
import { runJob } from '../workers/jobs'
import { Feedback } from './Feedback'
import { check, exercise, slots, type Case } from './task'
import { assess, elapsed, pair, summary, type Outcome } from './session'

const recipients = { P: ['W', 'X', 'Y', 'R8', 'R9'], A: ['A', 'B', 'C', 'R1'], B: ['H', 'L', 'M', 'R5'] }

test('optional feedback keeps the jump target focusable, relay consent visible and answers out of links', () => {
  const runs: Outcome[] = [{ id: 'P', method: 'tool', status: 'stopped', time: { status: 'untimed' }, retried: false }]
  for (const en of [false, true]) {
    const html = renderToStaticMarkup(createElement(Feedback, {
      titleRef: createRef<HTMLHeadingElement>(), runs, assessment: undefined, practiced: true,
      t: (zh, english) => en ? english : zh, copies: { last: undefined, copy: async () => {} },
    }))
    assert.match(html, /<h2 tabindex="-1">/i)
    assert.match(html, en ? /No GitHub account.*consent.*publicly/ : /没有 GitHub 账号.*同意.*公开转述/)
    assert.match(html, en ? /never automatic.*shows your account/ : /应用不会发送.*会显示账号/)
    assert.match(html, en ? /<textarea[^>]*readonly[^>]*>[^<]*stopped/i : /<textarea[^>]*readonly[^>]*>[^<]*中止/i)
    assert.deepEqual([...html.matchAll(/href="([^"]+)"/g)].map(m => m[1]), ['https://github.com/Cysita/fixture-rescue/issues/1'])
    assert.doesNotMatch(html, /<form|<input/)
  }
})

async function solved(id: Case) {
  const s = exercise(id)
  const reply = await runJob({ kind: 'solve', scenario: s, options: { budgetMs: 1000 } })
  assert.equal(reply.kind, 'solve')
  const plan = reply.result.plans[0]
  const review = check(s, plan.placements, recipients[id])
  assert.ok(review.passed)
  return review
}

test('independent fixtures, locked bookings, knock-on moves and complete grouped drafts', async () => {
  for (const id of ['P', 'A', 'B'] as const) {
    const { model, plan, notices } = await solved(id)
    assert.equal(model.fixed.length, 1)
    assert.ok(!model.fixed[0].changed)
    assert.equal(model.affected.length, 1)
    assert.equal(model.changes.length, 2)
    assert.deepEqual(notices.map(n => n.resourceId).sort(), [...recipients[id]].sort())
    for (const n of notices) {
      const affected = model.changes.filter(r => r.match.resourceIds.includes(n.resourceId))
      assert.deepEqual(n.matchIds, affected.map(r => r.match.id))
      assert.match(n.text, /演练·非实际通知/)
    }
    const mistaken = check(model.s, plan.placements, [...recipients[id].slice(1), 'other'])
    assert.ok(!mistaken.passed)
    assert.deepEqual(mistaken.missed, recipients[id].slice(0, 1))
    assert.deepEqual(mistaken.extra, ['other'])
    const invalid = check(model.s, model.rows.map(r => r.before), [])
    assert.equal(invalid.verified, false)
    assert.deepEqual(invalid.notices, [])
    assert.throws(() => exportFile('drafts', model.s, invalid.plan))
  }
})

test('both paired tasks admit the same move counts. Accept legal alternatives regardless of court', () => {
  for (const id of ['A', 'B'] as const) {
    const s = exercise(id)
    let all: Placement[][] = [[]]
    for (const m of s.matches) all = all.flatMap(p => slots(s, m).map(o => [...p, o]))
    const valid = all.filter(p => verify(s, p).status === 'verified')
    const counts = valid.map(p => {
      const preliminary = check(s, p, [])
      const review = check(s, p, preliminary.notices.map(r => r.resourceId))
      assert.ok(review.passed)
      return review.model.changes.length
    })
    assert.equal(all.length, 512)
    assert.deepEqual(counts.sort(), [2, 3, 3, 4])
  }
})

test('independent case and method order. No timing credit for hidden tabs, sleep or excess time', () => {
  assert.deepEqual([0, .25, .5, .75].map(n => pair(n).map(r => r.id + r.method)), [
    ['Amanual', 'Btool'], ['Bmanual', 'Atool'], ['Atool', 'Bmanual'], ['Btool', 'Amanual'],
  ])
  const start = { monotonic: 200, wall: 1000 }
  const end = { monotonic: 240200, wall: 241000 }
  assert.deepEqual(elapsed(start, false, true, end), { status: 'valid', seconds: 240 })
  assert.equal(elapsed(start, false, true, { ...end, monotonic: 240201 }).status, 'timeout')
  assert.deepEqual(elapsed(start, true, true, end), { status: 'interrupted' })
  assert.deepEqual(elapsed(start, false, false, { ...end, wall: 300000 }), { status: 'interrupted' })
  assert.equal(elapsed(start, false, true, start).status, 'invalid')
  assert.equal(elapsed(null, false, false).status, 'untimed')
})

test('signed differences require comparable completions. Never copy raw selections or schedule data', async () => {
  const a = await solved('A'), b = await solved('B')
  const first = check(a.model.s, a.plan.placements, ['private-marker'])
  const manual: Outcome = { id: 'A', method: 'manual', first, last: a, status: 'finished', time: { status: 'valid', seconds: 59 }, retried: false }
  const tool: Outcome = { ...manual, id: 'B', method: 'tool', first: b, last: b, time: { status: 'valid', seconds: 80 } }
  assert.equal(assess([tool, manual], true, false), -21)
  assert.equal(assess([manual, { ...tool, time: manual.time }], true, false), 0)
  assert.equal(assess([manual, tool], false, false), 'unconfirmed')
  assert.equal(assess([manual, { ...tool, status: 'stopped' }], true, false), 'incomplete')
  assert.equal(assess([manual, { ...tool, time: { status: 'interrupted' } }], true, false), 'timing')
  assert.equal(assess([manual, { ...tool, time: { status: 'timeout', seconds: 241 } }], true, false), 'timing')
  assert.equal(assess([manual, manual], true, false), 'incomplete')
  const text = summary((_, en) => en, [manual, tool], assess([manual, tool], true, false), false)
  assert.match(text, /missed 4 extra 1/)
  assert.match(text, /-21s/)
  assert.doesNotMatch(text, /private-marker|[ABCR]\d|\d\d:\d\d|https|vs |合成演练/)
})

test('repeat, unconfirmed, invalid and incomplete previews are explicitly excluded in both languages', async () => {
  const a: Outcome = { id: 'A', method: 'tool', last: await solved('A'), status: 'finished',
    time: { status: 'valid', seconds: 108 }, retried: false }
  const b: Outcome = { ...a, id: 'B', method: 'manual', last: await solved('B'), time: { status: 'valid', seconds: 82 } }
  const repeated = assess([a, b], true, true)
  assert.equal(repeated, 'repeat')
  for (const reason of [repeated, 'unconfirmed', 'timing', 'incomplete', 'quality'] as const) {
    const zh = summary(zh => zh, [a, b], reason, false)
    const en = summary((_, en) => en, [a, b], reason, false)
    assert.match(zh, /排除用时比较/)
    assert.match(en, /Excluded from time comparison/)
    assert.doesNotMatch(zh + en, /\d+s|手排减工具|Manual minus tool/)
    if (reason === 'repeat') {
      assert.match(zh, /本页重复练习/)
      assert.match(en, /Repeat on this page/)
      assert.doesNotMatch(zh + en, /本页直接对照|Direct pair|unconfirmed|未确认/)
    }
  }
})
