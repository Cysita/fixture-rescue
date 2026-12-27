import { useState } from 'react'
import { ArrowRight, Check, ChevronRight, SlidersHorizontal, Split, Undo2 } from 'lucide-react'
import type { Issue, Question, Resource, WorkbenchProps } from '../contract'
import type { Model } from './model'
import { uniqueIssues, roles } from './model'
import type { Close, OpenMatch } from './shared'
import { Answers, Dialog, Issues, Notice, NumberField, Pairing } from './shared'

// Fill only the missing, explicitly requested values. No preset, no synthetic
// decision records. The caller recomputes questions and validates after each edit.
function MissingTimes({ app, model, gaps }: { app: WorkbenchProps; model: Model; gaps: Issue[] }) {
  const { s } = model
  const [value, setValue] = useState<number | null>(null)
  const rest = gaps.filter(i => i.code === 'rest')
  const targets = new Set(rest.flatMap(i => i.resourceIds?.length ? i.resourceIds : s.resources.map(r => r.id)))
  const pending = s.resources.filter(r => r.rest == null && targets.has(r.id))
  const kind: Resource['kind'] | undefined = pending[0]?.kind
  const same = pending.filter(r => r.kind === kind)
  const travel = !same.length && s.rules.travel == null && gaps.some(i => i.code === 'travel')
  if (!same.length && !travel) return null
  function commit() {
    if (value == null || !Number.isSafeInteger(value) || value < 0) return
    app.actions.update(travel ? { ...s, rules: { ...s.rules, travel: value } } :
      { ...s, resources: s.resources.map(r => r.kind === kind && targets.has(r.id) && r.rest == null ? { ...r, rest: value } : r) })
    setValue(null)
  }
  return <section className="missing">
    <h3>{travel ? '补充跨馆通行时间' : '补充 '+same.length+(kind === 'team' ? ' 支' : ' 名')+roles[kind]+'的最少休息时间'}</h3>
    {!travel && <p className="help">{same.slice(0, 8).map(r => r.name).join('、')}{same.length > 8 && '等'}。若各自要求不同，请在「编辑约束」中逐项填写。</p>}
    <div className="time-missing"><NumberField label={travel ? '每次跨馆另加（分）' : '统一最少休息（分）'} value={value} change={setValue} placeholder="仅填写已确认的值"/>
      <button className="btn" onClick={commit} disabled={value == null || !Number.isSafeInteger(value) || value < 0}>应用数值</button>
    </div>
    <p className="help">0 分表示明确无需间隔。填写后，原有方案会失效。</p>
  </section>
}

// Reflow the generated witness without recomputing times or inventing slots.
function Witness({ question }: { question: Question }) {
  const rows = question.witness.replace(/^仅看这两场，/, '').split('、')
  if (question.matchIds.length !== 2 || rows.length !== 2 || !rows.every((r, i) => r.startsWith(question.matchIds[i]+' '))) {
    return <div className="witness">{question.witness}</div>
  }
  return <div className="witness lines">{rows.map((line, i) =>
    <div key={i}>{line.split(/(\d+:\d\d(?:–\d+:\d\d)?)/).map((part, index) =>
      index % 2 ? <b key={index}>{part}</b> : part)}</div>
  )}</div>
}

export function Review({ app, model, close, settings, open }: {
  app: WorkbenchProps; model: Model; close: Close; settings: Close; open: OpenMatch
}) {
  const { questions, actions, error } = app
  const [active, setActive] = useState('')
  const [answering, setAnswering] = useState(false)
  const selected = questions.findIndex(q => q.id === active)
  const i = Math.max(0, selected)
  const q = questions[i]
  const issues = uniqueIssues(app.issues, model.plan?.verification.issues || [])
  const pending = issues.filter(a => a.severity !== 'note')
  const notes = issues.filter(a => a.severity === 'note')
  const latest = model.s.answers.at(-1)
  return <Dialog title="核对范围与规则" wide close={close} footer={<>
    <button className="link" onClick={settings}><SlidersHorizontal size={16}/>编辑约束</button>
    <div className="actions">
      {app.canUndo && actions.undo && <button className="btn" onClick={() => { actions.undo?.(); setAnswering(false) }}><Undo2/>撤销</button>}
      <button className="btn primary" onClick={close}>{q ? '稍后核对' : '返回排期'}</button>
    </div>
  </>}>
    {error && <Notice kind="error">{error}</Notice>}
    {q ? <>
      <div className="row-title">
        <span className="subtle"><Split size={16}/>待确认 {Math.max(questions.length, pending.length)} 项</span>
        {questions.length > 1 && <button className="link" onClick={() => setActive(questions[(i+1)%questions.length].id)}>先看下一项<ChevronRight size={15}/></button>}
      </div>
      <section key={q.id} className="question">
        <h2>{q.prompt}</h2>
        <Witness question={q}/>
        <div className="options">
          {q.options.map((option, j) => <button key={option.id} onClick={() => {
            actions.decide(q.id, option.id)
            setAnswering(true)
            setActive('')
          }}>
            <strong><span>{String.fromCharCode(65+j)}</span>{option.label}</strong>
            <span>{option.effect.split(/(\d+ 分钟)/).map((part, k) => k % 2 ? <b key={k}>{part}</b> : part)}</span>
            <span className="link">按此核对<ArrowRight size={15}/></span>
          </button>)}
        </div>
        {q.matchIds.length > 0 && <details className="summary"><summary>查看涉及的原排期</summary>
          {q.matchIds.map(id => {
            const row = model.byMatch.get(id)
            return row && <Pairing key={id} model={model} row={row} open={open}/>
          })}
        </details>}
      </section>
      <p className="help">选择将更改排期规则并清除旧方案。若选项都不符合现场情况，可保留待核项或直接编辑约束。</p>
    </> : pending.length ? <Notice kind="gap">仍有资料需要补充。请编辑相关约束，或更正原表后重新导入。</Notice> :
      <Notice kind="ok">当前没有待核项。下一步可设置封场并计算方案，完成后还需通过独立校验。</Notice>}
    {!q && <MissingTimes app={app} model={model} gaps={pending}/>}
    {answering && latest && <div className="answer-feedback" role="status"><Check size={16}/><span>{latest.summary}</span></div>}
    <Answers model={model}/>
    {!!pending.length && <details className="summary" open={!q}>
      <summary>待补资料与错误 · {pending.length} 条</summary><Issues items={pending} open={open}/>
    </details>}
    {!!notes.length && <details className="summary"><summary>来源说明 · {notes.length} 条</summary><Issues items={notes} open={open}/></details>}
  </Dialog>
}
