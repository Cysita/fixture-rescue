import type {
  CheckedResult, ImportOptions, ImportResult, Scenario, SolveOptions, SolveResult,
} from '../contract'
import { solve } from '../engine'
import { importSchedule } from '../io'
import { prepare } from '../project'
import type { Project } from '../project'
import { verify } from '../verify'

export type Job =
  | { kind: 'import'; file: File | string; options?: ImportOptions }
  | { kind: 'solve'; scenario: Scenario; options: SolveOptions }

export type Reply =
  | { kind: 'import'; imported: ImportResult; project?: Project }
  | { kind: 'solve'; result: CheckedResult }
  | { kind: 'error'; message: string }

/** Never feed unchecked placements to the display, downloads or draft generator. */
export function checkResult(source: Scenario, raw: SolveResult): CheckedResult {
  const checked: CheckedResult = { ...raw, reasons: [...raw.reasons], plans: [] }
  if (raw.status !== 'found') return checked
  for (const plan of raw.plans) {
    const verification = verify(source, plan.placements)
    if (verification.status === 'invalid') {
      checked.reasons.push(...verification.issues.filter(i => i.severity === 'error'))
      continue
    }
    checked.plans.push({ ...plan, verification })
  }
  if (!checked.plans.length) {
    checked.status = 'invalid'
    checked.reasons.unshift({
      code: 'verification', severity: 'error',
      message: '未得到通过独立校验的完整排期，已停止交付。请检查下方冲突。',
    })
  }
  return checked
}

export async function runJob(job: Job): Promise<Reply> {
  if (job.kind === 'import') {
    const { file, options } = job
    const imported = typeof file === 'string'
      ? await importSchedule(file, '粘贴的排期.txt', options)
      : await importSchedule(new Uint8Array(await file.arrayBuffer()), file.name, options)
    if (!imported.scenario || imported.issues.some(i => i.severity === 'error')) {
      return { kind: 'import', imported }
    }
    const project = prepare(imported.scenario)
    const messages = new Set(imported.issues.map(i => i.message))
    const added = project.issues.filter(i => !messages.has(i.message))
    const issues = [...imported.issues, ...added]
    if (project.issues.some(i => i.severity === 'error')) {
      return { kind: 'import', imported: { ...imported, scenario: undefined, issues } }
    }
    return { kind: 'import', imported: { ...imported, scenario: project.scenario, issues }, project }
  }
  // The independent checker always sees the untouched input, even if the engine
  // uses a mutable internal search representation.
  const raw = await solve(structuredClone(job.scenario), job.options)
  return { kind: 'solve', result: checkResult(job.scenario, raw) }
}
