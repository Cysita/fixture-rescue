import { useRef, useState } from 'react'
import { ChevronRight, ClipboardList, Download, FileJson, FileSpreadsheet, FileUp, FolderOpen, ListChecks, MessagesSquare } from 'lucide-react'
import type { Example, ImportOptions, WorkbenchProps } from '../contract'
import type { Model } from './model'
import { goals, groupImportIssues, localTime } from './model'
import type { Close } from './shared'
import { Answers, Dialog, Issues, Notice } from './shared'

type Common = { app: WorkbenchProps; close: Close }

export function Examples({ app, close, load }: Common & { load: (example: Example) => void }) {
  return <Dialog title="选择演练" close={close}>
    <a className="link" href="#pilot" target="_blank" rel="noreferrer">封场改排小练习 · 中文 / English（新窗口）↗</a>
    <p className="help">切换会替换当前排期。需要保留修改时，请先保存项目。</p>
    {app.scenario && <button className="link" onClick={() => app.actions.download('project')}><Download size={15}/>保存当前项目</button>}
    {app.examples.map(e => <button className="example" key={e.id} onClick={() => load(e)}>
      <strong>{e.title}</strong><ChevronRight/>
      <span>{e.description}</span>
      <small>{e.kind === 'real' ? '真实赛程 · 假设故障' : '合成演练'}　{e.scenario.matches.length} 场 · {e.scenario.courts.length} 片场地</small>
    </button>)}
  </Dialog>
}

export function About({ example, model, close }: { example?: Example; model: Model; close: Close }) {
  const { s } = model
  return <Dialog title="排期来源与核对范围" close={close}>
    <h3>{s.title}</h3>
    <p>{[s.date, s.timezone === 'local' ? '当地时间' : s.timezone, s.matches.length+' 场', s.courts.length+' 片场地'].filter(Boolean).join(' · ')}</p>
    {example ? <>
      <Notice>{example.kind === 'real' ? '采用公开赛程。封场、改排及下列假设仅用于演练，不代表实际发生。' : '合成演练，比赛、人员和故障均为模拟。'}</Notice>
      <p>{example.description}</p>
      {example.source && /^https?:\/\//i.test(example.source.url) && <a className="link" target="_blank" rel="noopener noreferrer" href={example.source.url}>{example.source.title} ↗</a>}
      <h3>演练初始假设</h3>
      <ul>{example.assumptions.map((a, i) => <li key={i}>{a}</li>)}</ul>
    </> : <Notice>以本次导入的文件或粘贴表格为准。请核对当前版本与现场最近一次指令是否一致。</Notice>}
    <h3>当前核对对象</h3>
    <p>队伍 {s.resources.filter(r => r.kind === 'team').length} 支 · 选手 {s.resources.filter(r => r.kind === 'player').length} 名 · 裁判 {s.resources.filter(r => r.kind === 'official').length} 名</p>
    <Answers model={model}/>
    <Issues items={s.issues}/>
  </Dialog>
}

export function ImportPanel({ app, close, review }: Common & { review: Close }) {
  const { actions, imported, busy, error } = app
  const [tab, setTab] = useState<'file'|'paste'>('file')
  const [file, setFile] = useState<File>()
  const [paste, setPaste] = useState('')
  const [options, setOptions] = useState<ImportOptions>({})
  const [drag, setDrag] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const previous = useRef(imported)
  const lastOptions = useRef(options)
  const loading = busy === 'import'
  const response = submitted && previous.current !== imported ? imported : null
  const remap = submitted && options !== lastOptions.current
  const success = !remap && !!response?.scenario && !response.issues.some(i => i.severity === 'error') && !error
  const missingDuration = response?.issues.some(i => i.severity === 'error' && /统一时长|时长（分钟）/.test(i.message))
  const duration = <label className="field"><span>缺失时长（分）</span>
    <input min="1" type="number" placeholder="统一占场分钟数" value={options.duration ?? ''}
      onChange={e => setOptions({ ...options, duration: e.target.value ? Number(e.target.value) : undefined })}/>
  </label>
  const content = tab === 'file' ? file : paste.trim() && paste
  const bad = [options.step, options.duration].some(n => n !== undefined && (!Number.isSafeInteger(n) || n < 1))
  function send() {
    if (!content || loading || bad) return
    lastOptions.current = options
    setSubmitted(true)
    actions.importFile(content, options)
  }
  function pick(next?: File) {
    setSubmitted(false)
    setFile(next)
    if (file) setOptions({})
  }
  function leave() {
    if (loading) actions.cancel()
    close()
  }
  return <Dialog title="导入排期" close={leave} wide footer={<>
    <button className="link" onClick={() => actions.download('template')}><Download size={15}/>下载模板</button>
    <div className="actions">
      {loading ? <button className="btn" onClick={actions.cancel}>取消读取</button> :
        <button className={'btn' + (success ? '' : ' primary')} disabled={!content || bad} onClick={send}>{submitted ? '重新导入' : '导入排期'}</button>}
      {success && <button className="btn primary" onClick={review}>核对范围<ChevronRight/></button>}
    </div>
  </>}>
    <div className="seg grow">
      <button disabled={loading} aria-pressed={tab === 'file'} onClick={() => { setTab('file'); setSubmitted(false); setOptions({}) }}><FolderOpen size={16}/>本地文件</button>
      <button disabled={loading} aria-pressed={tab === 'paste'} onClick={() => { setTab('paste'); setSubmitted(false); setOptions({}) }}><ClipboardList size={16}/>粘贴表格</button>
    </div>
    {tab === 'file' ? <label className={'drop' + (drag ? ' on' : '')}
      onDragOver={e => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)}
      onDrop={e => { e.preventDefault(); setDrag(false); if (!loading) pick(e.dataTransfer.files[0]) }}>
      <FileUp size={28}/>
      <strong>{file ? file.name : '选择文件或拖到此处'}</strong>
      <span>Excel (.xlsx) · CSV · TSV · 项目 JSON</span>
      <input type="file" disabled={loading} aria-label="选择排期文件" accept=".xlsx,.csv,.tsv,.txt,.json" onChange={e => pick(e.target.files?.[0])}/>
    </label> :
    <label className="field">
      <span>从表格复制，含表头，每场一行</span>
      <textarea value={paste} disabled={loading} rows={6}
        placeholder={'场次ID\t开始时间\t时长(分钟)\t场地ID\t队伍ID\n001\t09:00\t25\tA1\tT01|T02'}
        onChange={e => { setPaste(e.target.value); setSubmitted(false) }}/>
    </label>}
    {loading ? <Notice>正在本机读取并检查表格…</Notice> : remap ? <Notice>导入选项已更改。请点「重新导入」使新设置生效。</Notice> : success ?
      <Notice kind="ok">已载入 {response.scenario!.matches.length} 场、{response.scenario!.courts.length} 片场地。核对范围后可设置封场。</Notice> :
      submitted && error && !response?.issues.length ? <Notice kind="error">{error}</Notice> : null}
    {missingDuration && <div className="missing time-missing">
      {duration}
      <p className="help">{bad ? '时长与推迟步长都要填正整数。' : '时长相同的场次可统一补填，再点「重新导入」。'}</p>
    </div>}
    {response && !loading && <Issues items={groupImportIssues(response.issues)}/>}
    {!!response?.sheets?.length && <label className="field"><span>工作表</span>
      <select value={options.sheet ?? ''} onChange={e => setOptions({ ...options, sheet: e.target.value || undefined, mapping: {} })}>
        <option value="">自动识别</option>
        {response.sheets.map(name => <option key={name}>{name}</option>)}
      </select>
    </label>}
    {!!response?.headers?.length && !!response.fields?.length &&
      <details className="summary" open={!success && !missingDuration}>
        <summary>手动匹配表头 · {response.headers.length} 列</summary>
        <div className="pair mapping">{response.fields.map(f => <label className="field" key={f.key}>
          <span>{f.label}{f.required ? ' *' : ''}</span>
          <select value={options.mapping?.[f.key] || ''}
            onChange={e => setOptions({ ...options, mapping: { ...options.mapping, [f.key]: e.target.value } })}>
            <option value="">自动识别</option>
            {response.headers!.filter(Boolean).map((name, i) => <option key={i}>{name}</option>)}
          </select>
        </label>)}</div>
      </details>}
    <details className="summary">
      <summary>补充日期、时区、时长或推迟步长</summary>
      <div className="pair">
        <label className="field"><span>比赛日期</span><input type="date" value={options.date ?? ''} onChange={e => setOptions({ ...options, date: e.target.value || undefined })}/></label>
        <label className="field"><span>时区</span><input placeholder="当地时间" value={options.timezone || ''} onChange={e => setOptions({ ...options, timezone: e.target.value || undefined })}/></label>
        {!missingDuration && duration}
        <label className="field"><span>推迟步长（分）</span><input min="1" type="number" value={options.step ?? ''} onChange={e => setOptions({ ...options, step: e.target.value ? Number(e.target.value) : undefined })}/></label>
      </div>
      {bad && !missingDuration && <p className="warning">分钟数须为正整数。</p>}
    </details>
    <p className="help">表格需有开始时间、场地和时长或结束时间。跨组同一队或同一人请用相同编号，多个编号以 | 分隔。请用代号，勿填联系方式。</p>
    {!success && <p className="help">导入成功后会替换当前排期。{app.scenario && <button className="link" onClick={() => actions.download('project')}>先保存当前项目</button>}</p>}
  </Dialog>
}

export function ExportPanel({ app, model, close, review }: Common & { model: Model; review: Close }) {
  const { plan, s } = model
  const { actions, drafts, error } = app
  const [find, setFind] = useState('')
  const ok = plan?.verification.status === 'verified'
  const metrics = plan?.verification.metrics
  const matches = drafts.filter(d => [d.resourceId, d.text].join(' ').toLowerCase().includes(find.trim().toLowerCase()))
  const [shown, setShown] = useState(15)
  return <Dialog title="导出与通知草稿" close={close} footer={<button className="btn" onClick={close}>完成</button>}>
    {error && <Notice kind="error">{error}</Notice>}
    {ok && metrics ? <>
      <Notice kind="ok"><strong>{goals[plan.preference]} · 已通过独立校验</strong><br/>{metrics.moved} 场变更，{localTime(metrics.finish)} 完赛。仅核对已提供及已确认的约束。</Notice>
      {app.exampleId && <Notice>当前为演练，下载内容仅供演练使用。</Notice>}
      <Answers model={model}/>
      <p className="help">已提供 {s.resources.filter(r => r.kind === 'team').length} 支队伍、{s.resources.filter(r => r.kind === 'player').length} 名选手、{s.resources.filter(r => r.kind === 'official').length} 名裁判的信息。未列人员不在核对范围内。</p>
      <button className="download" onClick={() => actions.download('schedule')}><FileSpreadsheet/><span>新排期<small>全部 {s.matches.length} 场</small></span><Download/></button>
      <button className="download" onClick={() => actions.download('changes')}><ListChecks/><span>变更单<small>原安排与新安排逐场对照</small></span><Download/></button>
      <button className="download" disabled={!drafts.length} onClick={() => actions.download('drafts')}><MessagesSquare/><span>通知草稿<small>{drafts.length} 份 · 仅下载，不会发送</small></span><Download/></button>
      {!!drafts.length && <details className="summary">
        <summary>预览通知草稿 · {drafts.length} 份</summary>
        <input type="search" value={find} aria-label="搜索通知草稿" placeholder="搜索对象或场次" onChange={e => setFind(e.target.value)}/>
        {matches.slice(0, shown).map(d => <div className="draft" key={d.resourceId}><strong>{model.resources.get(d.resourceId)?.name || d.resourceId}</strong><p>{d.text}</p></div>)}
        {!matches.length && <p>无匹配草稿</p>}
        {matches.length > shown && <button className="link" onClick={() => setShown(shown + 25)}>继续查看</button>}
      </details>}
    </> : <Notice kind="gap">
      {plan ? '此方案尚未通过完整核验。' : '请先计算出通过独立校验的方案。'}新排期、变更单和草稿暂不可下载。
      <button className="link" onClick={review}>核对资料<ChevronRight size={14}/></button>
    </Notice>}
    <button className="download" onClick={() => actions.download('project')}><FileJson/><span>保存项目 JSON<small>保留原排期、封场、规则及确认记录，重新导入后再计算</small></span><Download/></button>
  </Dialog>
}
