import { incompatible, type Cell, type Row } from './model'

/** On a packed, common grid there may be no spare position to move into.
 * Match games to distinct open cells, then swap games to repair itineraries.
 * Intermediate assignments can conflict and must never leave this function.
 * This is a warm start only. Failure says nothing about feasibility. */
export function swaps(rows: Row[], step: number, travel: number, end: number, delay: number,
  visit: () => boolean, offer: (plan: Cell[]) => void) {
  const first = rows[0].match
  if (first.duration > step || rows.some(({ match: m }) =>
    m.duration !== first.duration || (m.start - first.start) % step !== 0)) return

  const active = rows.map((_, i) => i).filter(i => !rows[i].fixed)
  if (active.length > 256 || rows.some(r => r.fixed && r.home.end > end)) return
  const cells: Cell[] = [], index = new Map<string, number>()
  const allowed = rows.map(() => new Set<number>())
  const home = rows.map(() => -1)
  for (const i of active) {
    const row = rows[i]
    for (const c of row.choices) {
      if (c.end > end || c.start - row.home.start > delay) break
      const key = c.start + '/' + c.court
      if (!index.has(key)) index.set(key, cells.push(c) - 1)
      const k = index.get(key)!
      allowed[i].add(k)
      if (row.home.start === c.start && row.home.court === c.court) home[i] = k
    }
  }
  if (cells.length < active.length || cells.length > active.length * 2) return
  const at = rows.map(() => -1), owner = cells.map(() => -1)
  function place(i: number, k: number) {
    at[i] = k
    owner[k] = i
  }

  // Breadth first: when many augmenting paths are possible, take a shortest
  // one so the starting matching dislodges fewer published games.
  function insert(root: number): boolean {
    const parent = new Map([[root, -1]])
    for (const i of parent.keys()) for (const k of allowed[i]) {
      const j = owner[k]
      if (j >= 0) {
        if (!parent.has(j)) parent.set(j, i)
        continue
      }
      let hole = k
      for (let a = i; a !== -1; a = parent.get(a)!) {
        const old = at[a]
        place(a, hole)
        hole = old
      }
      return true
    }
    return false
  }
  for (const i of active) if (home[i] >= 0 && owner[home[i]] < 0) place(i, home[i])
  for (const i of active) if (at[i] < 0 && !insert(i)) return

  // On this uniform grid the identity of an open court in the same venue
  // cannot affect an itinerary. When court permissions are unrestricted and
  // original positions are unique, defer assigning those courts until output.
  const exchangeable = active.every(i => !rows[i].match.allowedCourtIds &&
    (!rows[i].pending || rows[i].required))
  function moved(i: number, k: number) {
    if (!exchangeable) return Number(k !== home[i])
    return Number(home[i] < 0 || cells[k].start !== rows[i].home.start || cells[k].venue !== rows[i].home.venue)
  }
  function materialize() {
    const pick = at.slice(), occupant = owner.slice()
    if (exchangeable) for (const i of active) {
      const k = pick[i]
      if (moved(i, k) || k === home[i]) continue
      const j = occupant[home[i]]
      if (j >= 0) pick[j] = k
      occupant[k] = j
      pick[i] = home[i]
      occupant[home[i]] = i
    }
    return rows.map((r, i) => cells[pick[i]] ?? r.home)
  }

  const links = rows.map(row => row.links.filter(l => !rows[l.other].fixed))
  function conflicts(i: number, k: number, other = -1, swapTo = -1) {
    let n = 0
    for (const link of links[i]) {
      const b = link.other === other ? swapTo : at[link.other]
      if (incompatible(cells[k], cells[b], link, travel)) n++
    }
    return n
  }

  // Tabu tenure and tie breaking use a fixed local seed, never Math.random().
  let seed = 33
  const next = () => ((seed = Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  const tabu = rows.map(() => 0), bad = rows.map(() => 0)
  for (let turn = 0; visit(); turn++) {
    const broken: number[] = []
    for (const i of active) {
      bad[i] = conflicts(i, at[i])
      if (bad[i]) broken.push(i)
    }
    if (!broken.length) {
      offer(materialize())
      if (active.every(i => !moved(i, at[i]) ||
        (rows[i].required && cells[at[i]].start === rows[i].home.start))) return
      for (const i of active) if (moved(i, at[i])) broken.push(i)
      if (!broken.length) return
    }
    const i = broken[Math.floor(next() * broken.length)], from = at[i]
    let to = -1, best = Infinity
    for (const k of allowed[i]) {
      const j = owner[k]
      if (k === from || (j >= 0 && (!allowed[j].has(from) || tabu[j] > turn))) continue
      let hard = conflicts(i, k, j, from) - bad[i]
      let soft = moved(i, k) - moved(i, from)
      if (j >= 0) {
        hard += conflicts(j, from, i, k) - bad[j]
        soft += moved(j, from) - moved(j, k)
      }
      // A conflict between the two swapped games has weight two.
      // Break ties only. Randomness must never override a saved change.
      const penalty = 10 * hard + soft + next()
      if (penalty < best) { best = penalty; to = k }
    }
    if (to < 0) continue
    const j = owner[to]
    tabu[i] = turn + 3 + Math.floor(next() * 7)
    if (j >= 0) { place(j, from); tabu[j] = tabu[i] }
    else owner[from] = -1
    place(i, to)
  }
}
