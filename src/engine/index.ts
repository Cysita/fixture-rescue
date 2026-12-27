import type { Issue, Scenario, SolveOptions, SolveResult } from '../contract'
import { validate } from '../verify'
import { limit, prepare, tooLarge } from './model'
import { Search } from './search'
import { swaps } from './swaps'

export function solve(s: Scenario, options: SolveOptions): SolveResult {
  const start = performance.now()
  const { budgetMs } = options
  const maxNodes = Math.floor(options.maxNodes ?? Math.min(160_000, Math.max(128, budgetMs * 32)))
  let nodes = 0
  let search: Search | undefined
  function result(status: SolveResult['status'], ...reasons: Issue[]): SolveResult {
    return { status, plans: search?.plans() ?? [], reasons, nodes, elapsedMs: performance.now() - start }
  }
  function check() {
    if (performance.now() - start >= budgetMs) throw limit
  }
  const errors = validate(s).filter(i => i.severity === 'error')
  if (errors.length) return result('invalid', ...errors)
  try {
    if (!(budgetMs > 0 && maxNodes >= 1)) throw limit
    const rows = prepare(s, check)
    check()
    if (!Array.isArray(rows)) return result('infeasible', rows)
    const solver = new Search(s, rows, check)
    search = solver
    const { deadline, extension, step, maxDelay = Infinity, preference } = s.rules
    const end = deadline + extension
    const forced = rows.filter(r => r.required).length
    const allowance = (fraction: number, count = maxNodes) => {
      const cutoff = Math.min(maxNodes, nodes + count, nodes + Math.ceil(maxNodes * fraction))
      return () => {
        check()
        if (nodes >= cutoff) return false
        nodes++
        return true
      }
    }

    // Explore low-disruption and on-time neighborhoods before opening the full
    // tree. A failed restricted run or a timeout is never an infeasibility proof.
    if (forced >= 4 && maxNodes >= 500) {
      for (const delay of new Set([Math.min(maxDelay, 2 * step), maxDelay])) {
        swaps(rows, step, s.rules.travel ?? 0, deadline, delay, allowance(0.15, 4096), cells => solver.offer(cells))
      }
      if (extension) solver.run(end, maxDelay, forced + 2, 'games', allowance(0.12))
      for (let extra = 2; extra <= forced; extra += 2) {
        if (nodes >= 0.45 * maxNodes) break
        solver.run(deadline, maxDelay, forced + extra, 'people', allowance(0.15))
      }
      if (extension) solver.run(end, maxDelay, forced + Math.ceil(forced / 2), 'people', allowance(0.16))
    }
    if (solver.run(end, maxDelay, rows.length, preference, allowance(1))) {
      if (search.plans().length) return result('found')
      return result('infeasible', { code: 'exhausted', severity: 'error',
        message: `已走完允许的连带改排分支（${nodes} 个搜索节点），无法同时保留所有场次。请核对人员间隔、锁定要求或开放更多时段。` })
    }
  } catch (err) {
    if (err === tooLarge && !search?.plans().length) {
      return result('limit', { code: 'size', severity: 'note',
        message: '候选位置或冲突组合超出本地计算容量，尚不能判定可行性。请核实允许的场地、开放窗口和单场推迟上限。' })
    }
    if (err !== limit && err !== tooLarge) throw err
  }
  if (search?.plans().length) return result('found', { code: 'limited', severity: 'note',
    message: '已在搜索预算内找到完整候选，可能还有更好的排法。' })
  return result('limit', { code: 'limit', severity: 'note',
    message: '在搜索预算内尚未排齐，仍可能有解。可增加搜索预算，或核实是否有更多可用场地和时段。' })
}
