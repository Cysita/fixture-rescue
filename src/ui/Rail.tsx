import { useState } from 'react'
import { ArrowRight, Ban, Check, ChevronRight, CircleAlert, Clock3, Download, FileCheck2, LoaderCircle, LockKeyhole, Play, RefreshCw, Search, ShieldCheck, Square, TriangleAlert } from 'lucide-react'
import type { Id, WorkbenchProps } from '../contract'
import type { Model } from './model'
import { durationText, localTime, goals } from './model'
import type { Close, OpenMatch } from './shared'
import { Issues, Notice, Route } from './shared'

type RailProps = {
  model: Model
  app: WorkbenchProps
  seal: Close
  venues: Close
  settings: Close
  review: Close
  open: OpenMatch
  hover: Id | null
  highlight: (id: Id | null) => void
  deliver: Close
  solve: Close
}

function Comparison({ app, model, review }: Pick<RailProps, 'app' | 'model' | 'review'>) {
  const { plan, s } = model
  const verified = plan?.verification.status === 'verified'
  const metrics = plan?.verification.metrics
  const hasPeople = s.resources.some(p => p.kind !== 'team')
  const many = (app.result?.plans.length ?? 0) > 1
  return <>
    <div className="comparison" role="group" aria-label="选择改排方案">
      <div className="compare-head"><span>优先目标</span><span>改动</span><span>{hasPeople ? '已知人员' : '队伍'}</span><span>完赛</span></div>
      {app.result?.plans.map((p, i) => {
        const m = p.verification.metrics
        return <button key={i} className="compare-row" aria-pressed={app.selected === i} onClick={() => app.actions.select(i)}>
          <span><span className="radio">{app.selected === i && <Check size={12}/>}</span>{goals[p.preference]}</span>
          {m ? <><span>{m.moved} 场</span><span>{hasPeople ? m.people+' 人' : m.teams+' 队'}</span><span>{localTime(m.finish)}</span></> :
            <span className="bad-plan">复核未通过</span>}
        </button>
      })}
    </div>
    {metrics && <div className="metric-line">
      <span>单场最多推迟 <b>{durationText(metrics.maxDelay)}</b></span>
      <span>{metrics.overtime ? '超时 '+durationText(metrics.overtime) : '按时完赛'}</span>
      {hasPeople && metrics.teams > 0 && <span>{metrics.teams} 队</span>}
    </div>}
    <button className={'verification ' + (verified ? 'pass' : 'check-again')} onClick={review}>
      {verified ? <ShieldCheck size={17}/> : <TriangleAlert size={17}/>}
      <span>{verified ? '已通过所列约束的独立校验' : plan?.verification.status === 'provisional' ? '仅供试排 · 补齐资料后重新计算' : '独立校验失败 · 查看原因'}</span>
      <ChevronRight size={15}/>
    </button>
    {!many && !app.questions.length && <p className="rail-help">本次找到 1 种排法，重复方案已合并。</p>}
    {!verified && app.questions.length > 0 && <button className="review-prompt" onClick={review}>
      <span>先核对</span>{app.questions[0].prompt}
    </button>}
    {!hasPeople && <p className="rail-help">仅统计队伍，未核对个人行程。</p>}
  </>
}

function Before({ model, settings, seal }: Pick<RailProps, 'model' | 'settings' | 'seal'>) {
  const { s, rows, disrupted: affected, fixed } = model
  const locked = affected.filter(r => r.fixed)
  const known = new Set(affected.flatMap(r => r.match.resourceIds))
  const teams = [...known].filter(id => model.resources.get(id)?.kind === 'team').length
  const people = known.size - teams
  return <>
    <div className="impact-figures">
      <div><b>{affected.length}</b><span>{affected.some(r => r.makeup) ? '待调整' : '直接波及'} / {rows.length} 场</span></div>
      <div><b>{teams}</b><span>涉及队伍</span></div>
      {people > 0 ? <div><b>{people}</b><span>已知人员</span></div> :
        <div><b>{fixed.length}</b><span>已锁定场次</span></div>}
    </div>
    {locked.length > 0 && <Notice kind="gap">其中 {locked.length} 场已锁定，与封场冲突。</Notice>}
    <button className="conditions" onClick={settings}>
      <span><Clock3 size={15}/>目标 {localTime(s.rules.deadline)} 完赛</span>
      <span>{s.rules.extension ? '最多延长 '+durationText(s.rules.extension) : '不延长'}<ChevronRight size={14}/></span>
    </button>
    {!s.closures.length && <button className="callout" onClick={seal}><Ban size={16}/>选择临时停用的场地与时间<ArrowRight size={16}/></button>}
  </>
}

export function Primary({ app, model, solve, review, deliver }: Pick<RailProps, 'app' | 'model' | 'solve' | 'review' | 'deliver'>) {
  const { busy, result, actions, issues } = app
  const check = model.plan?.verification.status
  const invalid = issues.some(i => i.severity === 'error')
  if (busy) return <button className="btn wide-btn" onClick={actions.cancel}><Square/>停止{busy === 'solve' ? '计算' : '导入'}</button>
  if (check === 'verified') return <button className="btn primary wide-btn" onClick={deliver}><Download/>导出与通知草稿</button>
  if (invalid || check === 'invalid' || check === 'provisional') return <button className="btn primary wide-btn" onClick={review}><FileCheck2/>核对范围与规则</button>
  return <button className="btn primary wide-btn" onClick={solve}>{result ? <RefreshCw/> : <Play fill="currentColor"/>}
    {result ? '重新计算' : issues.some(i => i.severity === 'gap') ? '按已知条件试排' : '计算改排方案'}
  </button>
}

function Changes({ model, open, hover, highlight }: Pick<RailProps, 'model'|'open'|'hover'|'highlight'>) {
  const [query, setQuery] = useState('')
  const items = model.plan ? model.changes : model.disrupted
  const visible = query ? items.filter(item => item.search.includes(query.toLowerCase())) : items
  return <div className="changes">
    <div className="change-title">
      <h3>{model.plan ? '变更明细' : '受影响场次'}<span>{items.length}</span></h3>
      {items.length > 6 && <div className="search"><Search size={14}/><input type="search" value={query} placeholder="查场次或队伍" aria-label="筛选明细" onChange={e => setQuery(e.target.value)}/></div>}
    </div>
    {!visible.length && <p className="empty">{query ? '没有匹配的记录' : model.plan ? '当前排期无需调整' : '当前封场没有覆盖比赛'}</p>}
    {visible.map(r => <button key={r.match.id} className={'change-row' + (hover === r.match.id ? ' lit' : '')}
      onClick={() => { highlight(null); open(r.match.id) }}
      onMouseEnter={() => highlight(r.match.id)} onMouseLeave={() => highlight(null)}>
      <span className="change-info">
        <span className="change-label"><b>{r.match.id}</b> {r.match.label === r.match.id ? r.match.group : r.match.label}</span>
        <Route model={model} row={r}/>
        {r.changed && <span className="change-kind">{r.before.start === r.after.start ? '原时换场' :
          (r.before.courtId === r.after.courtId ? '原场推迟 ' : '换场并推迟 ') + durationText(r.after.start - r.before.start)}</span>}
      </span>
      {r.fixed && <LockKeyhole size={14}/>}{!model.plan && r.makeup && <small className="other">补排</small>}
      {model.plan && <small className={r.affected ? 'direct' : 'other'}>{r.match.unplayed ? '补排' : r.affected ? '封场' : '联动'}</small>}
      <ChevronRight size={15}/>
    </button>)}
  </div>
}

export function Rail(props: RailProps) {
  const { app, model, settings, seal, review, solve, open, venues } = props
  const { result, issues, busy, questions } = app
  const { plan } = model
  const pending = issues.filter(i => i.severity !== 'note')
  const searching = busy === 'solve'
  const failed = result && !plan
  const state = failed && result.status !== 'found' ? result.status : 'invalid'
  const reason = { limit: '计算预算内未找到完整方案', infeasible: '已证明当前条件下无解', invalid: '排期未通过校验' }[state]
  return <aside className="rail panel" aria-label="改排与复核">
    <div className="rail-head">
      <h2>{plan ? '改排方案' : failed ? '计算结果' : '现场影响'}</h2>
      {plan && <button className="link" onClick={solve}><RefreshCw size={14}/>重算</button>}
      {!plan && !failed && <button className="link" onClick={seal}>调整封场<ChevronRight size={14}/></button>}
    </div>
    <div className="rail-body">
      {searching ? <div className="calculating" role="status"><LoaderCircle className="spin"/><span>正在本机计算并复核…</span></div> :
        failed ? <>
          <Notice kind={state === 'limit' ? 'gap' : 'error'}><strong>{reason}</strong>
            {state === 'limit' && <p>尚不能断定无解，可以重试或调整条件。</p>}</Notice>
          <Issues items={result.reasons} open={open}/>
          <div className="actions"><button className="btn" onClick={settings}>检查规则</button><button className="btn" onClick={seal}>编辑封场</button></div>
          <button className="link venues-link" onClick={venues}>调整开放时段或新增备用场地<ChevronRight size={14}/></button>
        </> : plan ? <Comparison app={app} model={model} review={review}/> :
          <Before model={model} settings={settings} seal={seal}/>}
      {!plan && !searching && !!(pending.length || questions.length) && <button className="question-link" onClick={review}>
        <span><CircleAlert size={15}/>待核对 {Math.max(questions.length, pending.length)} 项<ChevronRight size={15}/></span>
        <span>{questions[0]?.prompt || pending[0]?.message}</span>
      </button>}
      {!searching && (!failed || model.disrupted.length > 0) && <Changes {...props}/>}
      {plan && plan.verification.status === 'invalid' && <Issues items={plan.verification.issues} open={open}/>}
      {result && <small className="elapsed">本机计算 {Math.round(result.elapsedMs).toLocaleString()} ms</small>}
    </div>
    <div className="rail-bottom"><Primary {...props}/></div>
  </aside>
}
