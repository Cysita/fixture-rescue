import { useEffect, useMemo, useState } from 'react'
import { ArrowRightLeft, Ban, BookOpen, CalendarDays, ChevronDown, CircleHelp, ClipboardCheck, Download, ExternalLink,
  FileDown, FileUp, Github, Info, LayoutGrid, ListChecks, MonitorCheck, RotateCcw, SlidersHorizontal, Undo2 } from 'lucide-react'
import type { Example, Id, Scenario, WorkbenchProps } from '../contract'
import { Board } from './Board'
import { Closures, Detail, Settings } from './Editors'
import { About, Examples, ExportPanel, ImportPanel } from './Files'
import { Primary, Rail } from './Rail'
import { Review } from './Review'
import { prepare } from './model'
import { Dialog } from './shared'
import type { Outage } from './shared'
import './style.css'

type Panel = { type: 'examples' | 'import' | 'export' | 'about' | 'help' | 'review' }
  | { type: 'seal'; draft?: Outage }
  | { type: 'match'; id: Id }
  | { type: 'rules'; resource?: Id; venues?: boolean }

const repository = 'https://github.com/Cysita/fixture-rescue'

export function Mark() {
  return <svg className="mark" viewBox="0 0 40 40" aria-hidden="true" fill="none">
    <rect width="40" height="40" rx="11" fill="#b4f481"/>
    <path d="M9 11H30L25 16H9ZM9 19H22L17 24H9ZM9 27H15L9 33Z" fill="#103e38"/>
    <path d="M21 30L31 20M23 20H31V28" stroke="#103e38" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
}

export function Workbench(app: WorkbenchProps) {
  const { scenario, exampleId, examples, result, selected, actions, canUndo, error } = app
  const [revision, setRevision] = useState(0)
  useEffect(() => { if (app.imported?.scenario) setRevision(n => n + 1) }, [app.imported])
  const [panel, setPanel] = useState<Panel | null>(null)
  const [mobileRail, setMobileRail] = useState(false)
  const [hover, highlight] = useState<Id | null>(null)
  const example = examples.find(e => e.id === exampleId)
  const plan = result?.plans[selected]
  const model = useMemo(() => scenario ? prepare(scenario, plan) : null, [scenario, plan])
  const match = panel?.type === 'match' && model ? model.byMatch.get(panel.id) : undefined
  const waiting = app.issues.filter(i => i.severity !== 'note').length
  const close = () => setPanel(null)
  const review = () => setPanel({ type: 'review' })
  const seal = (draft?: Outage) => setPanel({ type: 'seal', draft })
  const open = (id: Id) => { if (model?.byMatch.has(id)) setPanel({ type: 'match', id }) }
  const settings = (resource?: Id) => setPanel({ type: 'rules', resource })
  const deliver = () => setPanel({ type: 'export' })
  const solve = () => { actions.solve(); setMobileRail(true) }
  const save = (s: Scenario) => { actions.update(s); setMobileRail(false); close() }
  const load = (e: Example) => { actions.loadExample(e.id); setRevision(n => n + 1); setMobileRail(false); close() }
  const choose = () => setPanel({ type: 'examples' })
  const showImport = () => { setMobileRail(false); setPanel({ type: 'import' }) }
  const top = { app, close }
  const common = { app, solve, review, deliver }
  const body = { app, open, hover, highlight }
  const edited = app.canUndo

  return <div className="shell">
    <header className="mast">
      <div className="wrap mast-inner">
        <div className="brand"><Mark/><span>赛程应变台</span><small>Fixture Rescue</small></div>
        <nav className="mast-nav" aria-label="文件和演练">
          <span className="local"><MonitorCheck size={16}/>仅本机处理</span>
          <button className="nav-link" aria-label="切换演练" onClick={choose}><ArrowRightLeft/><span>切换演练</span></button>
          <button className="nav-link" onClick={() => setPanel({ type: 'help' })} aria-label="使用说明"><CircleHelp/><span>帮助</span></button>
          <button className="nav-action" aria-label="导入排期" onClick={showImport}><FileUp/>导入<span>排期</span></button>
          {scenario && <button className="nav-action" onClick={deliver}><FileDown/>导出</button>}
        </nav>
      </div>
    </header>

    <main className="wrap work">
      {error && !panel && <div className="error-strip" role="alert">{error}<button className="link" onClick={actions.cancel}>关闭</button></div>}
      {scenario && model ? <>
        <section className="heading">
          <div className="project">
            <button className="project-title" onClick={choose} title={scenario.title || '切换演练'}>
              <h1>{scenario.title || '导入的排期'}</h1><ChevronDown size={18}/>
            </button>
            <div className="metadata">
              {scenario.date && <span><CalendarDays size={14}/>{scenario.date}</span>}
              <span>{scenario.matches.length} 场 · {scenario.courts.length} 片场地</span>
              <button className="link" onClick={() => setPanel({ type: 'about' })}>
                <Info size={14}/>{example ? example.kind === 'real' ? '真实赛程 · 假设故障' : '合成演练' : '排期说明'}
              </button>
            </div>
          </div>
          <div className="commands">
            <button className="icon" disabled={!canUndo} onClick={actions.undo} title="撤销上次编辑或确认 (Ctrl+Z)" aria-label="撤销上次编辑"><Undo2/></button>
            <button className="btn" onClick={review} aria-label="核对范围"><ClipboardCheck/>核对范围{!!waiting && <b className="count">{Math.max(app.questions.length,waiting)}</b>}</button>
            <button className="btn" onClick={() => settings()} title="改排规则、开放时段和备用场地"><SlidersHorizontal/>规则</button>
            <button className="btn seal" onClick={() => seal()}><Ban/>设置封场</button>
          </div>
        </section>
        <div className={'workspace' + (mobileRail ? ' show-rail' : '')}>
          <Board key={revision}
            model={model} plans={result?.plans || []} seal={seal} open={open} hover={hover} highlight={highlight}/>
          <Rail key={(exampleId || scenario.title) + '-' + (result?.status || 'idle')} model={model} {...common} {...body}
            seal={() => seal()} settings={() => settings()} venues={() => setPanel({ type: 'rules', venues: true })}/>
        </div>
        <footer className="work-foot">
          <span>点击场次查看详情或锁定 · 点空白时段设置封场</span>
          <div className="actions">
            {edited && <button className="link" onClick={() => actions.download('project')}><Download size={14}/>保存项目</button>}
            <button className="link" onClick={() => setPanel({ type: 'help' })}><BookOpen size={14}/>使用说明</button>
            <a href={repository} target="_blank" rel="noreferrer" className="link"><Github size={14}/>GitHub</a>
            <a href={repository+'/releases/latest'} target="_blank" rel="noreferrer" className="link">离线版<ExternalLink size={13}/></a>
          </div>
        </footer>
        <nav className="mobile-foot" aria-label="切换工作区">
          <button className="icon-label" onClick={() => setMobileRail(!mobileRail)}>
            {mobileRail ? <LayoutGrid/> : <ListChecks/>}{mobileRail ? '看排期' : plan ? '看方案' : '看影响'}
          </button>
          <Primary {...common} model={model}/>
        </nav>
      </> : <section className="empty-start">
        <Mark/><h1>载入已有排期</h1><p>从 Excel、CSV 或项目文件开始，也可以用演练熟悉改排流程。</p>
        <div className="actions"><button className="btn primary" onClick={showImport}><FileUp/>导入排期</button><button className="btn" onClick={choose}>选择演练</button></div>
      </section>}
    </main>
    {panel?.type === 'help' && <Dialog title="使用说明" close={close}>
      <h3>从已发布的表开始</h3>
      <p>载入同一比赛日所有组别，保留稳定的场次、场地、队伍和人员编号。只在本机运算，刷新前请导出项目文件。</p>
      <h3>确认需要遵守的承诺</h3>
      <p>点击「核对范围」查看会改变排法的具体例子。选项会更新约束，点撤销可回改。未知休息或跨馆时间可在「规则」补充。</p>
      <h3>封场并比较方案</h3>
      <p>点击比赛锁定原安排，或明确标记因故未开赛以补排。点击左侧场地或空白时段设置封场。可同时选择多个场地，不同起止时间分别添加。要开放空档或加入备用场地，请进「规则」中的「开放场地」。只允许原时换场或推迟。</p>
      <p>点击「计算改排方案」或「按已知条件试排」，在原排期和调整后之间切换。按 / 搜索，按 Esc 关闭弹窗。未核实的试排不能导出交付文件。</p>
      <h3>文件与版本</h3>
      <div className="actions">
        <a className="link" href={repository+'#readme'} target="_blank" rel="noreferrer">使用说明<ExternalLink size={14}/></a>
        <a className="link" href={repository} target="_blank" rel="noreferrer">GitHub<ExternalLink size={14}/></a>
        <a className="link" href={repository+'/releases/latest'} target="_blank" rel="noreferrer">下载离线版<ExternalLink size={14}/></a>
      </div>
      {scenario && <details className="summary">
        <summary>清空当前工作区</summary>
        <p>将移除本次排期及未保存的修改，不能撤销。</p>
        <button className="btn" onClick={() => { actions.reset(); close() }}><RotateCcw/>确认清空</button>
      </details>}
    </Dialog>}
    {panel?.type === 'examples' && <Examples {...top} load={load}/>}
    {panel?.type === 'import' && <ImportPanel {...top} review={review}/>}
    {model && <>
      {panel?.type === 'about' && <About example={example} model={model} close={close}/>}
      {panel?.type === 'export' && <ExportPanel {...top} model={model} review={review}/>}
      {panel?.type === 'review' && <Review {...top} model={model} settings={() => settings()} open={open}/>}
      {panel?.type === 'seal' && <Closures model={model} save={save} close={close} initial={panel.draft}/>}
      {panel?.type === 'rules' && <Settings model={model} save={save} close={close} resource={panel.resource} venues={panel.venues}/>}
      {panel?.type === 'match' && match && <Detail key={match.match.id} model={model} row={match} save={save} close={close} seal={seal} open={open} edit={settings}/>}
    </>}
  </div>
}
