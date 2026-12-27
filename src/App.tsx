import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  CheckedResult, Download, ImportResult, Scenario, WorkbenchProps,
} from './contract'
import { examples } from './data'
import { decide } from './decisions'
import { drafts, exportFile } from './io'
import { openingExample, prepare } from './project'
import type { Project } from './project'
import { Workbench } from './ui'
import type { Job, Reply } from './workers/jobs'
import TaskWorker from './workers/worker?worker&inline'

export function save(file: Download) {
  const content = typeof file.content === 'string' ? file.content : new Uint8Array(file.content)
  const url = URL.createObjectURL(new Blob([content], { type: file.mime }))
  const link = document.createElement('a')
  link.href = url
  link.download = file.filename
  document.body.append(link)
  try {
    link.click()
  } finally {
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000)
  }
}

const message = (error: unknown) => error instanceof Error ? error.message : '操作未完成，请重试。'

// Read once. Hash changes, including browser history navigation, must not
// replace the schedule in memory or copy any edits back into the address.
const introductory = openingExample(examples, window.location.hash)

export function App() {
  const [project, setProject] = useState<Project | null>(() =>
    introductory ? prepare(structuredClone(introductory.scenario)) : null)
  const [exampleId, setExampleId] = useState<string | null>(introductory?.id ?? null)
  const [history, setHistory] = useState<Project[]>([])
  const [imported, setImported] = useState<ImportResult | null>(null)
  const [busy, setBusy] = useState<WorkbenchProps['busy']>(null)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<CheckedResult | null>(null)
  const [selected, setSelected] = useState(0)
  const active = useRef<Worker | null>(null)
  const scenario = project?.scenario ?? null
  const plan = result?.plans[selected]
  const recipients = useMemo(() => {
    if (!scenario || plan?.verification.status !== 'verified') return { drafts: [] }
    try {
      return { drafts: drafts(scenario, plan) }
    } catch (cause) {
      return { drafts: [], error: message(cause) }
    }
  }, [scenario, plan])

  const stop = useCallback(() => {
    active.current?.terminate()
    active.current = null
  }, [])
  useEffect(() => stop, [stop])

  const invalidate = useCallback(() => {
    stop()
    setBusy(null)
    setResult(null)
    setSelected(0)
    setError(null)
  }, [stop])

  function replace(next: Project | null, id: string | null) {
    invalidate()
    setHistory([])
    setImported(null)
    setExampleId(id)
    setProject(next)
  }

  function edit(change: (source: Scenario) => Scenario) {
    if (!project) return
    try {
      const next = prepare(change(project.scenario))
      invalidate()
      setImported(null)
      setHistory(previous => [...previous.slice(-19), project])
      setProject(next)
    } catch (cause) {
      setError(message(cause))
    }
  }

  const undo = useCallback(() => {
    const previous = history.at(-1)
    if (!previous) return
    invalidate()
    setProject(previous)
    setImported(null)
    setHistory(history.slice(0, -1))
  }, [history, invalidate])

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.defaultPrevented || !(event.ctrlKey || event.metaKey) || event.shiftKey ||
        event.altKey || event.key.toLowerCase() !== 'z' || !history.length) return
      if (event.target instanceof HTMLElement &&
        (event.target.isContentEditable || event.target.closest('input,textarea,select'))) return
      event.preventDefault()
      undo()
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [history, undo])

  function receive(reply: Reply) {
    if (reply.kind === 'error') return setError(reply.message)
    if (reply.kind === 'solve') return setResult(reply.result)
    const data = reply.imported
    if (reply.project) {
      replace(reply.project, null)
    } else {
      setError(data.issues.find(i => i.severity === 'error')?.message ?? '请核对表头、工作表和导入选项。')
    }
    setImported(data)
  }

  // One isolated worker per request. An old posted message may arrive even after
  // terminate(), so ownership is checked before it can replace the current project.
  function run(job: Job) {
    invalidate()
    if (job.kind === 'import') setImported(null)
    setBusy(job.kind)
    try {
      const worker = new TaskWorker()
      active.current = worker
      function finish(reply: Reply) {
        if (active.current !== worker) return
        stop()
        setBusy(null)
        try { receive(reply) } catch (cause) { setError(message(cause)) }
      }
      worker.onmessage = (event: MessageEvent<Reply>) => finish(event.data)
      worker.onmessageerror = () => finish({ kind: 'error', message: '无法读取计算结果，请重新计算。' })
      worker.onerror = () => finish({ kind: 'error', message: '本地计算意外中断，请重试或使用新版浏览器。' })
      worker.postMessage(job)
    } catch (cause) {
      stop()
      setBusy(null)
      setError(message(cause))
    }
  }

  function solve(target: Project | null) {
    if (!target) return setError('请先导入排期或选择一个演练。')
    const blocker = target.issues.find(i => i.severity === 'error')
    if (blocker) return setError(blocker.message)
    // A requested retry after a limit should search farther than the first run.
    const retry = target === project && result?.status === 'limit'
    const options = retry ? { budgetMs: 12_000, maxNodes: 384_000 } : { budgetMs: 4_000 }
    run({ kind: 'solve', scenario: target.scenario, options })
  }

  const actions: WorkbenchProps['actions'] = {
    loadExample(id, runNow) {
      const example = examples.find(item => item.id === id)
      if (!example) return setError('找不到这个演练。')
      try {
        const next = prepare(structuredClone(example.scenario))
        replace(next, id)
        if (runNow) solve(next)
      } catch (cause) {
        setError(message(cause))
      }
    },
    importFile(file, options) { run({ kind: 'import', file, options }) },
    update(next) { edit(() => next) },
    decide(question, option) { edit(source => decide(source, question, option)) },
    undo,
    solve() { solve(project) },
    cancel: invalidate,
    select(index) {
      if (result?.plans[index]) {
        setError(null)
        setSelected(index)
      }
    },
    download(kind) {
      try {
        if (kind === 'template') return save(exportFile(kind))
        if (!scenario) return setError('请先载入排期。')
        if (kind === 'project') return save(exportFile(kind, scenario))
        if (busy || plan?.verification.status !== 'verified') {
          return setError('请先补齐核验所需资料，重新改排并通过独立校验。')
        }
        save(exportFile(kind, scenario, plan))
        setError(null)
      } catch (cause) {
        setError(message(cause))
      }
    },
    reset() { replace(null, null) },
  }

  return <Workbench
    examples={examples} scenario={scenario} exampleId={exampleId}
    issues={project?.issues ?? []} questions={project?.questions ?? []}
    busy={busy} error={error ?? recipients.error ?? null} imported={imported}
    result={result} selected={selected} drafts={recipients.drafts}
    canUndo={history.length > 0} actions={actions}
  />
}
