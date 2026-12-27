import type { CheckedPlan, Match, Placement, Scenario } from '../contract'
import { drafts } from '../io/export'
import { prepare } from '../project'
import { prepare as board } from '../ui/model'
import { verify } from '../verify'

export type Case = 'A' | 'B' | 'P'
type Fixture = [slot: number, court: number, teams: string, ref: string, locked?: boolean]

// Each letter stands for a team, each R number for a travelling referee.
// The single drill has its own fixtures. No imported project is accepted.
const fixtures: Record<Case, Fixture[]> = {
  P: [
    [0, 1, 'UV', 'R7', true], [0, 2, 'WX', 'R8'],
    [1, 1, 'WY', 'R9'], [1, 2, 'UZ', 'R7'],
    [2, 1, 'VZ', 'R7'],
  ],
  A: [
    [0, 2, 'CE', 'R3'],
    [1, 1, 'AB', 'R1'], [1, 2, 'CD', 'R2'],
    [2, 1, 'DE', 'R3', true], [2, 2, 'AC', 'R1'],
    [3, 2, 'DF', 'R2'],
  ],
  B: [
    [0, 1, 'MP', 'R6'],
    [1, 1, 'KJ', 'R4'], [1, 2, 'HL', 'R5'],
    [2, 1, 'ML', 'R5'], [2, 2, 'KP', 'R6', true],
    [3, 1, 'JP', 'R4'],
  ],
}

export function exercise(id: Case) {
  const start = { P: 11, A: 9, B: 14 }[id] * 60
  const closed = start + (id === 'P' ? 0 : 30)
  const end = start + (id === 'P' ? 85 : 115)
  const matches: Match[] = fixtures[id].map(([slot, court, teams, ref, locked], i) => ({
    id: id + (i + 1), label: [...teams].join(' vs '), event: '小组赛', group: id,
    courtId: 'C' + court, start: start + slot * 30, duration: 25,
    resourceIds: [...teams, ref], locked,
  }))
  const ids = [...new Set(matches.flatMap(m => m.resourceIds))].sort()
  const scenario: Scenario = {
    version: 1, title: '封场改排 · 合成演练 ' + id, date: '', timezone: 'local',
    courts: ['C1', 'C2'].map(id => ({ id, name: id, venue: '同馆', windows: [{ start, end }] })),
    resources: ids.map(id => ({ id, name: id, kind: id.startsWith('R') ? 'official' : 'team', rest: 5 })),
    matches, closures: [{ courtId: id === 'A' ? 'C1' : 'C2', start: closed, end: closed + 30 }],
    rules: { now: start, step: 30, maxDelay: 30, deadline: end, extension: 0,
      travel: 0, keepPlayerOrder: true, preference: 'games' },
    issues: [{ severity: 'note', code: 'synthetic', message: '合成演练。只核对队伍和随场裁判。空档均可用。' }],
    answers: [],
  }
  return prepare(scenario).scenario
}

export function slots(s: Scenario, m: Match): Placement[] {
  const original = { matchId: m.id, start: m.start, courtId: m.courtId }
  if (m.locked) return [original]
  const times = [m.start, m.start + s.rules.step].filter(t => t + m.duration <= s.rules.deadline)
  return times.flatMap(start => s.courts.map(c => ({ ...original, start, courtId: c.id })))
}

// Grade the submitted schedule itself, including unchanged matches. A legal
// alternative need not be identical to the solver's preferred arrangement.
export function check(s: Scenario, placements: Placement[], recipients: string[]) {
  const verification = verify(s, placements)
  const plan: CheckedPlan = { preference: 'games', placements, verification }
  const model = board(s, plan)
  const notices = drafts(s, plan)
  const verified = verification.status === 'verified'
  const expected = new Set(model.changes.flatMap(r => r.match.resourceIds))
  const missed = [...expected].filter(id => !recipients.includes(id))
  const extra = recipients.filter(id => !expected.has(id))
  return {
    plan, model, notices, missed, extra, verified,
    passed: verified && !missed.length && !extra.length,
  }
}
