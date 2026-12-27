import type { Case, check } from './task'

export type Translate = (zh: string, en: string) => string
export type Trial = { id: Case; method: 'manual' | 'tool' }
export type Review = ReturnType<typeof check>
export type Timing = { status: 'interrupted' | 'untimed' | 'timeout' | 'valid' | 'invalid'; seconds?: number }
export type Outcome = Trial & {
  time: Timing
  status: 'finished' | 'stopped' | 'solver-error'
  first?: Review
  last?: Review
  retried: boolean
}

export const limit = 240_000
export const now = () => ({ monotonic: performance.now(), wall: Date.now() })
export type Start = ReturnType<typeof now> | null

export function elapsed(start: Start, interrupted: boolean, paired: boolean, end = now()): Timing {
  if (!start) return { status: 'untimed' }
  const ms = end.monotonic - start.monotonic
  // Some monotonic clocks pause during device sleep. Never subtract hidden
  // time, silently resume or turn an abandoned session into a completion.
  if (interrupted || Math.abs(end.wall - start.wall - ms) > 1500) {
    return { status: 'interrupted' }
  }
  if (ms < 1000) return { status: 'invalid' }
  return { status: paired && ms > limit ? 'timeout' : 'valid', seconds: Math.round(ms / 1000) }
}

export function pair(draw = Math.random()): Trial[] {
  const manualFirst = draw < 0.5
  const aFirst = draw % 0.5 < 0.25
  return [
    { id: aFirst ? 'A' : 'B', method: manualFirst ? 'manual' : 'tool' },
    { id: aFirst ? 'B' : 'A', method: manualFirst ? 'tool' : 'manual' },
  ]
}

// The result and the copyable preview share the same eligibility decision.
// Keep zero and negative differences. A repeat is never a fresh attempt,
// even if a confirmation from a previous pair were accidentally retained.
export type Assessment = number | 'repeat' | 'incomplete' | 'timing' | 'quality' | 'unconfirmed'
export function assess(outcomes: Outcome[], independent: boolean, repeat: boolean): Assessment {
  if (repeat) return 'repeat'
  const [one, two] = outcomes
  if (outcomes.length !== 2 || one.id === two.id || one.method === two.method ||
    outcomes.some(r => r.id === 'P' || r.status !== 'finished')) return 'incomplete'
  if (outcomes.some(r => r.time.status !== 'valid' || r.time.seconds === undefined ||
    !Number.isInteger(r.time.seconds) || r.time.seconds <= 0 || r.time.seconds > limit / 1000)) return 'timing'
  if (outcomes.some(r => !r.last?.passed || r.last.model.changes.length !== 2)) return 'quality'
  if (!independent) return 'unconfirmed'
  return (one.time.seconds! - two.time.seconds!) * (one.method === 'manual' ? 1 : -1)
}

export function exclusion(t: Translate, reason: Exclude<Assessment, number>) {
  const why = {
    repeat: t('本页重复练习', 'Repeat on this page'),
    incomplete: t('对照未完成', 'Incomplete pair'),
    timing: t('超时或计时无效', 'Overtime or invalid timing'),
    quality: t('未同时满足最少改动和准确通知', 'Minimum changes or recipient check not met'),
    unconfirmed: t('未确认首次独立无中断', 'First independent pair without breaks unconfirmed'),
  }[reason]
  return why + t(' · 排除用时比较', ' · Excluded from time comparison')
}

// Deliberately exclude tables, draft text, match/resource IDs, URLs, error
// messages, clock timestamps and all free text from the shareable preview.
function grade(t: Translate, review?: Review) {
  if (!review) return t('未核对', 'unchecked')
  if (!review.verified) return t('排期冲突', 'conflict')
  const result = review.passed ? t('通过', 'OK') : t('漏选', 'missed ') + review.missed.length + t(' 多选', ' extra ') + review.extra.length
  return result + ' / ' + review.model.changes.length + t(' 场变更', ' moves')
}

export function summary(t: Translate, runs: Outcome[], assessment: Assessment | undefined, practiced: boolean) {
  const paired = assessment !== undefined
  const result = ['FR pilot 1 · ' + t('已整理合成题', 'Synthetic, prepared') + ' · ' +
    (paired ? t('双题', 'pair') : t('单题', 'single'))]
  const excluded = paired && typeof assessment !== 'number'
  if (paired) {
    result.push(excluded ? exclusion(t, assessment) : t('首次独立无中断', 'First independent pair, no breaks'))
    if (assessment !== 'repeat') result.push(practiced ? t('本页先练过单题', 'Prior single on this page') : t('本页直接对照', 'Direct pair on this page'))
  }
  for (const r of runs) {
    const time = { interrupted: t('计时中断', 'interrupted'), untimed: t('未计时', 'untimed'), invalid: t('计时过短', 'too brief'),
      timeout: t('超时', 'timeout'), valid: excluded ? t('用时不计', 'time excluded') : t('用时', 'elapsed') }[r.time.status]
    const seconds = excluded || r.time.seconds == null ? '' : ' ' + r.time.seconds + 's'
    const status = { finished: t('完成', 'finished'), stopped: t('中止', 'stopped'),
      'solver-error': t('计算失败', 'no plan') }[r.status]
    result.push([r.id, r.method === 'tool' ? t('工具', 'tool') : t('本页手排', 'manual on page'), status, time + seconds,
      t('首次核对 ', 'first ') + grade(t, r.first), t('最后核对 ', 'last ') + grade(t, r.last),
      ...(r.retried ? [t('出现过计算错误', 'compute error')] : [])].join(' · '))
  }
  if (paired && runs.length < 2) result.push(t('第二题未开始', 'Other trial not started'))
  if (!paired && !runs.length) result.push(t('未开始', 'Not started'))
  if (typeof assessment === 'number') result.push(t('本页手排减工具 ', 'Manual minus tool ') + assessment + 's')
  return result.join('\n')
}
