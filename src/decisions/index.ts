import type {
  Answer, Decide, Issue, PrepareDecisions, Question, Questions, Scenario,
} from '../contract'
import { alternatives } from './alternatives'
import type { Card } from './alternatives'
import { availabilityScope, describe, LocalSchedule, overlaps, range, tag } from './local'

// Ephemeral issues are regenerated after edits. Source gaps (including
// identities that have no useful counterexample yet) are not discarded.
const pending = 'decision-pending'

function source(s: Scenario): Scenario {
  const issues = s.issues.filter(i => i.code !== pending || i.severity !== 'gap')
  return issues.length === s.issues.length ? s : { ...s, issues }
}

// A deterministic, non-security revision tag. Every proposed answer and
// replay is tied to the exact input, including rules, closures and earlier
// decisions. Reordered object keys after a JSON round trip do not matter.
function revision(s: Scenario) {
  const data = JSON.stringify(s, (_, v) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v)
  let a = 0x811c9dc5, b = 5381
  for (let i = 0; i < data.length; i++) {
    a = Math.imul(a ^ data.charCodeAt(i), 16777619)
    b = Math.imul(b, 33) ^ data.charCodeAt(i)
  }
  return (a >>> 0).toString(36) + '-' + (b >>> 0).toString(36)
}

function separatePairs(s: Scenario) {
  // A != B and B = C must not prompt a later accidental A = C.
  let pairs: string[][] = []
  for (const a of s.answers) {
    if (!a.questionId.startsWith('fr1.')) continue
    const start = a.questionId.indexOf('.[')
    if (start < 0) continue
    let key: string[]
    try { key = JSON.parse(a.questionId.slice(start + 1)) } catch { continue }
    if (!Array.isArray(key) || key.length !== 3 || !key.every(x => typeof x === 'string')) continue
    const [kind, left, right] = key
    if (kind !== 'identity' && kind !== 'court') continue
    if (a.optionId === 'distinct') pairs.push(key)
    if (a.optionId === 'same') pairs = pairs.map(([k, x, y]) =>
      kind === k ? [k, ...[x, y].map(id => id === right ? left : id).sort()] : [k, x, y])
  }
  return new Set(pairs.map(p => JSON.stringify(p)))
}

// After a union, a source hint about the old ID may now refer to a pair
// already confirmed distinct. Retire only those exact duplicate hints.
function retireResolved(s: Scenario): Scenario {
  const separate = separatePairs(s)
  if (!separate.size) return s
  const courts = new Map(s.matches.map(m => [m.id, m.courtId]))
  const issues = s.issues.filter(i => {
    if (i.severity !== 'gap') return true
    if (i.code === 'identity' && i.resourceIds?.length === 2) {
      return !separate.has(JSON.stringify(['identity', ...[...i.resourceIds].sort()]))
    }
    if (i.code === 'court-alias' && i.courtId) {
      const ids = new Set([i.courtId, ...(i.matchIds ?? []).map(id => courts.get(id))])
      if (ids.size === 2) return !separate.has(JSON.stringify(['court', ...[...ids].sort()]))
    }
    return true
  })
  return { ...s, issues }
}

// Before accepting a blanket availability assumption, test one consequential
// blank in the published table. A "reserved" answer creates an actual closure,
// and neither answer signs off the remaining availability assumptions.
function spare(local: LocalSchedule): Card | undefined {
  const s = local.s
  if (s.answers.some(a => a.questionId.includes('.["spare",') && a.questionId.startsWith('fr1.'))) return
  for (const m of s.matches) {
    const original = local.original(m)
    if (!original || local.fixed(m) || !local.closed(original, m.courtId)) continue
    for (const p of local.slots(m)) {
      if (p.start !== m.start) break
      const id = p.court.id
      if (s.matches.some(other => other.courtId === id &&
        overlaps(p, { start: other.start, end: other.start + other.duration }))) continue
      const slot = `${tag(p.court)} ${range(p)}`
      return {
        key: ['spare', id, String(p.start), String(p.end)], sources: [], priority: 1,
        prompt: `${slot} 的空档能用于改排吗？`,
        witness: `${describe(p)}。原表这段时间没排比赛，不能据此认定场地可用。`,
        matchIds: [m.id],
        options: [
          { id: 'available', label: '可以借用', effect: `允许使用 ${slot}，${m.id} 可原时换场，仍须核对整表。` },
          { id: 'reserve', label: '保留空档', effect: `新增 ${slot} 停用记录，所有组都不能使用该时段。` },
        ],
        apply: (base, choice) => choice === 'available' ? base : { ...base, closures: [
          ...base.closures, { courtId: id, start: p.start, end: p.end, reason: '确认保留原表空档' },
        ] },
      }
    }
  }
}

function scope(local: LocalSchedule): Card[] {
  const s = local.s
  const cards: Card[] = []
  for (const code of ['roster', 'officials', 'availability', 'duration']) {
    const sources = s.issues.filter(i => i.severity === 'gap' && i.code === code)
    if (!sources.length) continue
    const listed = new Set(sources.flatMap(i => i.matchIds ?? []))
    const rows = s.matches.filter(m => !listed.size || listed.has(m.id))
    const role = code === 'officials' ? 'official' : 'player'
    const affected = rows.filter(m => {
      const p = local.original(m)
      return p && local.closed(p, m.courtId)
    })
    const row = [...affected, ...rows].find(m => !m.resourceIds.some(id => local.resources.get(id)?.kind === role)) ?? rows[0]
    const p = row && local.original(row)
    if (!p) continue
    const add = (prompt: string, detail: string, id: string, label: string, effect: string) => {
      cards.push({
        key: ['scope', code], priority: 4, sources, prompt,
        witness: code === 'availability' ? detail : `${describe(p)}。${detail}`,
        matchIds: code === 'availability' ? [] : [row.id], options: [{ id, label, effect }],
        apply: s => s, // The selected scope resolves only these source gaps.
      })
    }
    if (code === 'roster') {
      // A title is not a roster. Do not offer a way to waive missing team IDs.
      if (!s.matches.every(m => m.resourceIds.some(id => {
        const r = local.resources.get(id)
        return r && r.kind !== 'official'
      }))) continue
      const players = s.resources.some(r => r.kind === 'player')
      const teams = row.resourceIds.map(id => local.resources.get(id)).filter(r => r?.kind === 'team')
      const who = teams.length ? teams.map(r => tag(r!)).join('、') : row.label
      add('这次需要逐人核对参赛冲突吗？',
        `已列 ${who}。若有人跨队参赛，缺少的个人编号无法用于检查撞时或休息。`,
        'teams', players ? '只核对已列队伍与选手' : '只核对到队伍',
        `${players ? '保留已列选手约束' : '仅核对队级排期'}，未列个人的兼项、休息与通知由现场另核。`)
    } else if (code === 'officials') {
      add('未列裁判由现场另行安排吗？', '若与另一场共用未列裁判，系统无法发现冲突。',
        'external', '未列裁判另行安排', '已列裁判照常检查，未列裁判的占用、通行与通知不在本次核验范围。')
    } else if (code === 'availability') {
      const blank = spare(local)
      if (blank) {
        cards.push(blank)
        continue
      }
      const unspecified = s.courts.filter(c => c.venue === '未注明场馆')
      const same = unspecified.length > 1
      add('这些场地时段能用于改排吗？',
        availabilityScope(s)
        + sources.map(i => i.message).join('') + (same ? '若实际跨馆，请先在开放场地中改正。' : ''),
        'listed', same ? '确认所列时段及未标场地同馆' : '确认所列时段适用',
        (same ? `${unspecified.length} 片未标场馆的场地按同馆处理。` : '')
        + '确认未封的原表空档也可使用。不能借用的时段请先设置封场。保留人员时段限制，表外可用性与其他承诺由现场另核。')
    } else if (code === 'duration' && rows.every(m => m.duration > 0)) {
      const durations = [...new Set(rows.map(m => m.duration))]
      add('是否采用表内的计划占用时长？', `本场按 ${row.duration} 分钟占场，实际超时须重新改排。`,
        'planned', '确认采用计划时长', `所涉 ${rows.length} 场采用表中 ${durations.join('、')} 分钟的计划占用，不代表实际完赛时间。`)
    }
  }
  // Explicit source gaps survive the presence of a numeric lower bound.
  // Computed gaps for ordinary empty cells are owned by validate() instead.
  for (const [index, i] of s.issues.entries()) {
    if (i.severity !== 'gap' || (i.code !== 'rest' && i.code !== 'travel')) continue
    const rest = i.code === 'rest'
    const ids = i.resourceIds?.length ? i.resourceIds : s.resources.map(r => r.id)
    const rows = ids.map(id => local.resources.get(id))
    if (rest ? !rows.length || rows.some(r => r?.rest == null) : s.rules.travel == null) continue
    const values = rest ? [...new Set(rows.map(r => r!.rest))].join('、') : s.rules.travel
    const title = rest ? (rows.length === 1 ? tag(rows[0]!) : `所涉 ${rows.length} 个编号`) + '的最少休息' : '全表的跨馆通行'
    const matchIds = uniqueMatches(local, ids)
    cards.push({
      key: [i.code, String(index)], priority: 2, sources: [i], matchIds,
      prompt: `${title}按当前值 ${values} 分钟执行吗？`,
      witness: i.message + '若要求不同，请先编辑约束。',
      options: [{ id: 'confirm', label: '确认当前数值', effect: `${title}按表中 ${values} 分钟核对，休息与转场相加。` }],
      apply: base => base,
    })
  }
  return cards
}

function uniqueMatches(local: LocalSchedule, ids: string[]) {
  return [...new Set(ids.flatMap(id => local.assignments.get(id)?.map(m => m.id) ?? []))].slice(0, 2)
}

export const prepareDecisions: PrepareDecisions = input => {
  const s = source(input)
  const gaps: Issue[] = []
  const cards = alternatives(new LocalSchedule(s), separatePairs(s), (kind, a, b) => {
    gaps.push({
      code: pending, severity: 'gap',
      message: `${a} 和 ${b} 的局部试排已达上限。请在原表统一同一对象的编号，或区分不同对象的名称后重新导入。`,
      ...(kind === 'identity' ? { resourceIds: [a, b] } : { courtId: a }),
    })
  })
  for (const c of cards) {
    if (c.sources.length) continue
    gaps.push({
      code: pending, severity: 'gap', message: c.prompt, matchIds: c.matchIds,
      ...(c.key[0] === 'identity' ? { resourceIds: c.key.slice(1) } : { courtId: c.key[1] }),
    })
  }
  return gaps.length ? { ...s, issues: [...s.issues, ...gaps] } : s
}

function build(s: Scenario) {
  const local = new LocalSchedule(s)
  const cards = [...alternatives(local, separatePairs(s)), ...scope(local)].sort((a, b) => a.priority - b.priority)
  if (!cards.length) return []
  const rev = revision(s)
  return cards.map(({ key, prompt, witness, matchIds, options, sources, apply }) => {
    const question: Question = { id: `fr1.${rev}.${JSON.stringify(key)}`, prompt, witness, matchIds, options }
    return { question, key, sources, apply }
  })
}

export const questions: Questions = input => build(source(input)).map(item => item.question)

export const decide: Decide = (input, questionId, optionId) => {
  const s = source(input)
  const card = build(s).find(c => c.question.id === questionId)
  if (!card) throw new Error('原表、规则或封场已变化，此问题已失效。请按当前示例重新核对。')
  const { question, key, sources, apply } = card
  const answer = question.options.find(o => o.id === optionId)
  if (!answer) throw new Error('该选项不属于当前问题。')
  const issues = s.issues.flatMap(i => {
    if (!sources.includes(i)) return [i]
    if (key[0] === 'lock') {
      const matchIds = i.matchIds?.filter(id => id !== key[1])
      if (matchIds?.length) return [{ ...i, matchIds }]
    }
    return []
  })
  const next = apply({ ...s, issues }, optionId)
  const summary = key[0] === 'scope' ? `${answer.label}。${key[1] === 'availability' ? availabilityScope(s) : ''}${answer.effect}`
    : `${question.prompt}${answer.label}。${question.witness}${answer.effect}`
  const logged = { ...next, answers: [...s.answers, { questionId, optionId, summary }] }
  return prepareDecisions(optionId === 'same' ? retireResolved(logged) : logged)
}

/** Recreate the decisions, including their current explanations, from the
 * same input. Never trust stored answer text as instructions or as approval
 * for a different import. A changed timetable requires fresh confirmation. */
export function replayDecisions(base: Scenario, answers: Answer[]): Scenario {
  return answers.reduce((s, a) => decide(s, a.questionId, a.optionId), prepareDecisions(base))
}
