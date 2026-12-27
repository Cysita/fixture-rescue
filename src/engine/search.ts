import type { Metrics, Plan, Preference, Scenario } from '../contract'
import { incompatible, overlaps, tooLarge, type Cell, type Choice, type Row } from './model'

const order: Record<Preference, (keyof Metrics)[]> = {
  games: ['moved', 'overtime', 'maxDelay', 'people', 'teams', 'totalDelay', 'finish'],
  people: ['people', 'teams', 'moved', 'overtime', 'maxDelay', 'totalDelay', 'finish'],
  time: ['overtime', 'totalDelay', 'moved', 'maxDelay', 'people', 'teams', 'finish'],
}

function better(a: Metrics, b: Metrics, p: Preference) {
  for (const key of order[p]) if (a[key] !== b[key]) return a[key] < b[key]
  return false
}

interface Branch {
  choice: Choice
  extra: number
  impact: number
}

/** Ejection search: leave the published schedule in place except where it
 * actually collides. Each decision is final within that branch. It can evict
 * any number of still-original games by court, itinerary or order. Those
 * games join the repair queue and may in turn displace later games. */
export class Search {
  private readonly live: boolean[]
  private readonly pending: number[] = []
  private readonly assigned: (Choice | undefined)[]
  private readonly booked: Choice[][]
  private readonly touches: number[]
  private readonly score: Metrics
  private readonly best = new Map<Preference, { score: Metrics, placements: Plan['placements'] }>()
  private readonly priorities: Preference[]
  private readonly symmetric: boolean
  private readonly travel: number

  constructor(private s: Scenario, private rows: Row[], private check: () => void) {
    this.live = rows.map(r => !r.pending && !r.fixed)
    this.assigned = Array(rows.length)
    this.booked = s.courts.map(() => [])
    this.touches = s.resources.map(() => 0)
    this.travel = s.rules.travel ?? 0
    this.priorities = [...new Set<Preference>([s.rules.preference, 'games', 'people', 'time'])]
    const finish = rows.reduce((t, r) => Math.max(t, r.home.end), 0)
    this.score = { finish, overtime: Math.max(0, finish - s.rules.deadline),
      moved: 0, people: 0, teams: 0, maxDelay: 0, totalDelay: 0 }
    for (const [i, r] of rows.entries()) {
      if (r.pending) this.pending.push(i)
      if (r.required) this.touch(i, 1)
    }
    // Only on a single non-overlapping grid can we freely swap two open
    // same-venue courts. Mixed durations and court restrictions stay exact.
    const { step } = s.rules, first = rows[0].match
    this.symmetric = first.duration <= step && rows.every(({ match: m, pending, required }) =>
      !m.allowedCourtIds && m.duration === first.duration && (m.start - first.start) % step === 0 &&
      (!pending || required))
  }

  plans(): Plan[] {
    const plans: Plan[] = []
    for (const preference of this.priorities) {
      const winner = this.best.get(preference)
      if (winner && !plans.some(p => p.placements === winner.placements)) {
        plans.push({ preference, placements: winner.placements })
      }
    }
    return plans
  }

  // Costs are monotone down a branch. Count everyone forced to move now,
  // even before their new assignment is known. Undo by reference count.
  private touch(i: number, delta: 1 | -1) {
    this.score.moved += delta
    for (const id of this.rows[i].resources) {
      this.touches[id] += delta
      if (this.touches[id] === (delta === 1 ? 1 : 0)) {
        this.score[this.s.resources[id].kind === 'team' ? 'teams' : 'people'] += delta
      }
    }
  }

  private promising(score: Metrics) {
    return this.priorities.some(p => {
      const found = this.best.get(p)
      return !found || better(score, found.score, p)
    })
  }

  // Recompute full costs for candidates from either strategy. Only a
  // lexicographic winner can appear in the result, never a dominated backup.
  offer(cells: Cell[]) {
    const score: Metrics = { finish: 0, overtime: 0, moved: 0, people: 0, teams: 0, maxDelay: 0, totalDelay: 0 }
    const touched = new Set<number>()
    for (const [i, c] of cells.entries()) {
      const { home, resources } = this.rows[i]
      score.finish = Math.max(score.finish, c.end)
      if (c.start === home.start && c.court === home.court) continue
      score.moved++
      score.totalDelay += c.start - home.start
      score.maxDelay = Math.max(score.maxDelay, c.start - home.start)
      for (const id of resources) touched.add(id)
    }
    for (const id of touched) score[this.s.resources[id].kind === 'team' ? 'teams' : 'people']++
    score.overtime = Math.max(0, score.finish - this.s.rules.deadline)
    if (!this.promising(score)) return
    const placements = cells.map((c, i) => ({
      matchId: this.rows[i].match.id, start: c.start, courtId: this.s.courts[c.court].id,
    }))
    for (const p of this.priorities) {
      const previous = this.best.get(p)
      if (!previous || better(score, previous.score, p)) this.best.set(p, { score, placements })
    }
  }

  private fits(row: Row, c: Choice) {
    for (const b of this.booked[c.court]) if (overlaps(c, b)) return false
    for (const link of row.links) {
      const b = this.assigned[link.other]
      if (b && incompatible(c, b, link, this.travel)) return false
    }
    return true
  }

  // First fail: prefer a game that cannot fit without further displacements,
  // then the one with the fewest low-disruption alternatives.
  private pivot(end: number, delay: number, remaining: number) {
    let selected = -1, hardest = -1, fewest = Infinity
    let total = 0, worst = this.score.maxDelay, finish = this.score.finish
    let scanned = 0
    for (const i of this.pending) {
      const row = this.rows[i]
      let least = Infinity, count = 0, earliest = Infinity
      for (const c of row.choices) {
        if (c.end > end || c.start - row.home.start > delay) break
        if (++scanned % 2048 === 0) this.check()
        if (!this.fits(row, c)) continue
        let cost = 0
        for (const j of c.bumps) if (this.live[j]) cost++
        if (cost > remaining) continue
        if (cost < least) { least = cost; count = 0 }
        if (cost === least) count++
        if (c.start < earliest) earliest = c.start
      }
      if (!count) return -1
      if (least > hardest || (least === hardest && count < fewest)) {
        selected = i
        hardest = least
        fewest = count
      }
      total += earliest - row.home.start
      worst = Math.max(worst, earliest - row.home.start)
      finish = Math.max(finish, earliest + row.match.duration)
    }
    // Several waiting games could displace the same original game, so the
    // extra movement lower bound is a maximum, never a sum.
    if (this.best.size && !this.promising({ ...this.score, moved: this.score.moved + hardest,
      totalDelay: this.score.totalDelay + total, maxDelay: worst, finish,
      overtime: Math.max(0, finish - this.s.rules.deadline) })) return -1
    return selected
  }

  private alternatives(i: number, end: number, delay: number, remaining: number, style: Preference) {
    const row = this.rows[i], choices: Branch[] = []
    const seen = new Set<string>()
    let scanned = 0
    for (const c of row.choices) {
      if (c.end > end || c.start - row.home.start > delay) break
      if (++scanned % 2048 === 0) this.check()
      if (!this.fits(row, c)) continue
      const bumps = c.bumps.filter(j => this.live[j])
      if (bumps.length > remaining) continue
      if (this.symmetric) {
        const key = JSON.stringify([c.start, c.venue, bumps])
        if (seen.has(key)) continue
        seen.add(key)
      }
      let impact = 0
      for (const j of bumps) for (const id of this.rows[j].resources) {
        if (!this.touches[id]) impact += this.s.resources[id].kind === 'team' ? 1 : 2
      }
      choices.push({ choice: c, extra: bumps.length, impact })
    }
    const home = row.home
    return choices.sort((a, b) =>
      (style === 'people' ? a.impact - b.impact : 0) || a.extra - b.extra ||
      (style === 'time' ? a.choice.start - b.choice.start : 0) ||
      a.impact - b.impact || a.choice.start - b.choice.start ||
      Number(b.choice.court === home.court) - Number(a.choice.court === home.court) ||
      Number(b.choice.venue === home.venue) - Number(a.choice.venue === home.venue))
  }

  /** Return true only after the complete bounded tree has been visited. */
  run(end: number, delay: number, maxMoves: number, style: Preference, visit: () => boolean): boolean {
    const score = this.score
    const dfs = (depth: number): boolean => {
      if (!visit()) return false
      if (score.moved > maxMoves || score.finish > end || !this.promising(score)) return true
      if (this.pending.length === 0) {
        this.offer(this.rows.map((row, i) => this.assigned[i] ?? row.home))
        return true
      }
      // Stop a very long displacement chain before overflowing a worker stack.
      if (depth >= 768) throw tooLarge
      const remaining = maxMoves - score.moved
      const i = this.pivot(end, delay, remaining)
      if (i < 0) return true
      const row = this.rows[i], home = row.home
      const index = this.pending.indexOf(i)
      this.pending.splice(index, 1)
      const length = this.pending.length
      const { maxDelay, totalDelay, finish, overtime } = score
      let complete = true
      for (const { choice: c } of this.alternatives(i, end, delay, remaining, style)) {
        const shift = c.start - home.start
        const optionalMove = row.pending && !row.required && (shift > 0 || c.court !== home.court)
        if (optionalMove) this.touch(i, 1)
        this.assigned[i] = c
        this.booked[c.court].push(c)
        for (const j of c.bumps) if (this.live[j]) {
          this.live[j] = false
          this.pending.push(j)
          this.touch(j, 1)
        }
        score.maxDelay = Math.max(maxDelay, shift)
        score.totalDelay = totalDelay + shift
        score.finish = Math.max(finish, c.end)
        score.overtime = Math.max(0, score.finish - this.s.rules.deadline)
        complete = dfs(depth + 1)
        while (this.pending.length > length) {
          const j = this.pending.pop()!
          this.live[j] = true
          this.touch(j, -1)
        }
        this.assigned[i] = undefined
        this.booked[c.court].pop()
        if (optionalMove) this.touch(i, -1)
        if (!complete) break
      }
      Object.assign(score, { maxDelay, totalDelay, finish, overtime })
      this.pending.splice(index, 0, i)
      return complete
    }
    return dfs(0)
  }
}
