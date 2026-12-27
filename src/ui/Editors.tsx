import { useState } from 'react'
import { ArrowRight, Check, ChevronRight, LockKeyhole, LockKeyholeOpen, Pencil, Plus, Trash2, X } from 'lucide-react'
import type { Id, Preference, Resource, Scenario, Window } from '../contract'
import type { Model, Row } from './model'
import { durationText, localTime, closureGroups, courtName, goals, overlap, range, roles } from './model'
import type { Close, OpenMatch, Outage } from './shared'
import { Dialog, Notice, NumberField, Route, TimeField, TimePair } from './shared'

type Editor = { model: Model; close: Close; save: (s: Scenario) => void }
const minute = (value: number) => Number.isSafeInteger(value) && value >= 0
const valid = (w: Window) => minute(w.start) && minute(w.end) && w.end > w.start

export function Closures({ model, close, save, initial }: Editor & { initial?: Outage }) {
  const { s, court, rows } = model
  const groups = closureGroups(s.closures)
  const sample = groups[0]?.[0]
  const start = sample?.start ?? Math.max(s.rules.now, rows[0]?.match.start || 0)
  const empty = { ids: [], start, end: sample?.end ?? start + Math.max(s.rules.step, 30) }
  const [draft, setDraft] = useState<Outage>(initial ?? empty)
  const [query, setQuery] = useState('')
  const { ids, index, reason } = draft
  const courts = s.courts.filter(c => [c.id, c.name, c.venue].join(' ').toLowerCase().includes(query.toLowerCase()))
  const affected = rows.filter(r => ids.includes(r.before.courtId)
    && overlap(draft, { start: r.before.start, end: r.before.start + r.match.duration }))
  const locked = affected.filter(r => r.fixed)
  function commit(remove?: number) {
    const closures = groups.filter((_, i) => i !== (remove ?? index)).flat()
    if (remove == null) {
      for (const courtId of ids) closures.push({ courtId, start: draft.start, end: draft.end, reason: reason?.trim() || undefined })
    }
    save({ ...s, closures })
  }
  return <Dialog close={close} title="封场设置" footer={<>
    <button className="btn" onClick={close}>取消</button>
    <button className="btn primary" disabled={!ids.length || !valid(draft)} onClick={() => commit()}>
      <Check/>{index == null ? '添加封场' : '保存修改'}</button>
  </>}>
    {groups.length > 0 && <div className="existing">
      <h3>已设封场 · {groups.length} 段</h3>
      {groups.map(([c, ...rest], i) => <div key={i} className={'closure-row' + (index === i ? ' on' : '')}>
        <button onClick={() => { setQuery(''); setDraft({ ...c, ids: groups[i].map(o => o.courtId), index: i }) }}>
          <b>{range(c)}</b><span>{[c, ...rest].map(w => court(w.courtId)).join('、')}{c.reason && ' · '+c.reason}</span><Pencil size={14}/>
        </button>
        <button className="icon" title="移除本段封场" aria-label={'移除封场 '+range(c)} onClick={() => commit(i)}><Trash2/></button>
      </div>)}
    </div>}
    <div className="row-title">
      <h3>{index == null ? '新增封场' : '编辑第 '+(index + 1)+' 段'}</h3>
      {index != null && <button className="link" onClick={() => { setDraft(empty); setQuery('') }}><Plus size={14}/>改为新增</button>}
    </div>
    <TimePair key={index ?? 'new'} when={draft} change={w => setDraft({ ...draft, ...w })} from="停用时间" to="恢复时间"/>
    <p className="help">可在恢复时刻开赛。跨日请用累计小时，例如次日 00:30 填 24:30。</p>
    <div className="row-title">
      <strong>停用场地 · 已选 {ids.length} 片</strong>
      <div className="actions">
        <button className="link" onClick={() => setDraft({ ...draft, ids: [...new Set([...ids, ...courts.map(c => c.id)])] })}>全选{query && '筛选结果'}</button>
        <button className="link" onClick={() => setDraft({ ...draft, ids: [] })}>清空</button>
      </div>
    </div>
    {s.courts.length > 10 && <input type="search" placeholder="查找场地或场馆" aria-label="查找场地或场馆" value={query} onChange={e => setQuery(e.target.value)}/>}
    <div className="court-choices">
      {courts.map(c => <button key={c.id} aria-pressed={ids.includes(c.id)} onClick={() => setDraft({ ...draft,
        ids: ids.includes(c.id) ? ids.filter(id => id !== c.id) : [...ids, c.id] })}>
        <strong>{courtName(c)}</strong>{c.venue !== c.name && <small>{c.venue}</small>}{ids.includes(c.id) && <Check size={14}/>}
      </button>)}
      {!courts.length && <p>没有匹配的场地</p>}
    </div>
    <label className="field"><span>封场原因（选填）</span><input value={reason ?? ''} onChange={e => setDraft({ ...draft, reason: e.target.value })}/></label>
    {!valid(draft) ? <Notice kind="error">请检查时间，恢复须晚于停用。</Notice> :
      !!ids.length && <Notice kind={locked.length ? 'gap' : 'note'}>
        本段覆盖原排期 {affected.length} 场。{locked.length > 0
          ? '其中 '+locked.map(r => r.match.id).join('、')+' 已锁定，按当前规则无法移走。'
          : '保存后需重新计算。'}
      </Notice>}
  </Dialog>
}

function Windows({ windows, change }: { windows: Window[]; change: (ws: Window[]) => void }) {
  return <div className="windows">
    {windows.map((w, i) => <div className="window" key={i}>
      <TimePair when={w} change={patch => change(windows.map((v, j) => j === i ? patch : v))}/>
      <button className="icon" aria-label={'删除第 '+(i+1)+' 段'} onClick={() => change(windows.filter((_, j) => i !== j))}><X/></button>
    </div>)}
    {!windows.length && <p className="warning">没有可用时段，全天不可用。</p>}
    <button className="link" onClick={() => change([...windows, { start: NaN, end: NaN }])}><Plus size={15}/>增加时段</button>
  </div>
}

export function Settings({ model, save, close, resource, venues }: Editor & { resource?: Id; venues?: boolean }) {
  const { s, rows } = model
  const [tab, setTab] = useState(resource ? '队伍与人员' : venues ? '开放场地' : '改排规则')
  const [rules, setRules] = useState(s.rules)
  const [courts, setCourts] = useState(s.courts)
  const [spare, setSpare] = useState<{id:string; name:string; venue:string; when:Window} | null>(null)
  const [resources, setResources] = useState(s.resources)
  const [person, setPerson] = useState(resource ?? resources.find(p => p.rest == null)?.id ?? resources[0]?.id)
  const [courtId, setCourt] = useState(courts[0]?.id)
  const [batch, setBatch] = useState<number | null>(null)
  const [kind, setKind] = useState<Resource['kind']>(resources.find(p => p.rest == null)?.kind ?? 'team')
  const p = resources.find(r => r.id === person)
  const court = courts.find(c => c.id === courtId)
  const base = { start: rows[0]?.before.start || 0, end: s.rules.deadline + s.rules.extension }
  const unknowns = resources.filter(r => r.kind === kind && r.rest == null)
  const validRules = minute(rules.now) && minute(rules.deadline) && minute(rules.extension)
    && minute(rules.step) && rules.step > 0 && (rules.travel == null || minute(rules.travel))
    && (rules.maxDelay == null || minute(rules.maxDelay))
  const validCourts = courts.every(c => c.windows.every(valid) && !!c.venue.trim())
  const validPeople = resources.every(r => (r.rest == null || minute(r.rest)) && (!r.windows || r.windows.every(valid)))
  const duplicate = spare && courts.some(c => c.id === spare.id.trim())
  const ok = validRules && validPeople && validCourts && (!spare || (valid(spare.when) && !!spare.id.trim() && !!spare.venue.trim() && !duplicate))
  const patch = (values: Partial<Resource>) => setResources(resources.map(r => r.id === person ? { ...r, ...values } : r))
  function commit() {
    const next = courts.map(c => ({ ...c, venue: c.venue.trim() }))
    if (spare) next.push({ id: spare.id.trim(), name: spare.name.trim() || spare.id.trim(), venue: spare.venue.trim(), windows: [spare.when] })
    save({ ...s, courts: next, resources, rules })
  }
  return <Dialog close={close} title="规则与可用时段" footer={<>
    <button className="btn" onClick={close}>取消</button>
    <button className="btn primary" disabled={!ok} onClick={commit}>{spare ? '保存并加入备用场地' : '保存规则'}</button>
  </>}>
    <div className="seg grow">
      {['改排规则', '开放场地', '队伍与人员'].map(t => <button key={t} disabled={!!spare && t !== '开放场地'} aria-pressed={tab === t} onClick={() => setTab(t)}>{t}</button>)}
    </div>
    {tab === '改排规则' && <>
      <div className="pair">
        <TimeField label="当前时间（此前场次锁定）" value={rules.now} change={now => setRules({ ...rules, now })}/>
        <TimeField label="完赛目标" value={rules.deadline} change={deadline => setRules({ ...rules, deadline })}/>
        <NumberField label="可延长（分）" value={Number.isFinite(rules.extension) ? rules.extension : null} change={n => setRules({ ...rules, extension: n ?? NaN })}/>
        <NumberField label="单场最多推迟（分）" optional value={rules.maxDelay} placeholder="不限" change={n => setRules({ ...rules, maxDelay: n ?? undefined })}/>
        <NumberField label="推迟步长（分）" value={Number.isFinite(rules.step) ? rules.step : null} min={1} change={n => setRules({ ...rules, step: n ?? NaN })}/>
        <NumberField label="跨馆通行（分）" value={rules.travel} optional placeholder="待确认" change={travel => setRules({ ...rules, travel })}/>
      </div>
      <p className="help">每场只能原时开赛或按步长推迟。跨馆通行另加在休息之后，留空表示未知。跨日时间可填 24:30。</p>
      <label className="check"><input type="checkbox" checked={rules.keepPlayerOrder}
        onChange={e => setRules({ ...rules, keepPlayerOrder: e.target.checked })}/>兼项选手保持原出场顺序</label>
      <p className="help">队伍始终保持原序。此前场次需明确标记未开赛才可补排，已开赛和锁定场次不能动。</p>
      <h3>优先计算</h3>
      <div className="seg grow">{(Object.keys(goals) as Preference[]).map(pref =>
        <button key={pref} aria-pressed={rules.preference === pref} onClick={() => setRules({ ...rules, preference: pref })}>{goals[pref]}</button>)}</div>
      {validRules && <Notice>最晚 {localTime(rules.deadline + rules.extension)} 完赛。延长上限不会自动延长场地、队伍或人员的可用时段。</Notice>}
    </>}
    {tab === '开放场地' && !spare && court && <>
      <button className="link" onClick={() => setSpare({ id: '', name: '', venue: '', when: base })}><Plus size={16}/>新增备用场地</button>
      <label className="field"><span>场地</span><select value={courtId} onChange={e => setCourt(e.target.value)}>
        {courts.map(c => <option key={c.id} value={c.id}>{courtName(c)} · {c.venue} · {c.windows.map(range).join(' / ') || '不可用'}</option>)}
      </select></label>
      <label className="field"><span>所属场馆</span><input type="text" value={court.venue}
        onChange={e => setCourts(courts.map(c => c.id === courtId ? { ...c, venue: e.target.value } : c))}/></label>
      <h3>开放时段</h3>
      <Windows key={courtId} windows={court.windows} change={windows => setCourts(courts.map(c => c.id === courtId ? { ...c, windows } : c))}/>
      <p className="help">每场比赛须完整落在一个开放时段内。临时封场另行扣除。</p>
    </>}
    {tab === '开放场地' && spare && <>
      <div className="row-title"><h3>新增备用场地</h3><button className="link" onClick={() => setSpare(null)}>取消新增</button></div>
      <div className="pair">
        <label className="field"><span>场地编号</span><input value={spare.id} onChange={e => setSpare({ ...spare, id: e.target.value })}/></label>
        <label className="field"><span>名称（选填）</span><input placeholder="默认使用编号" value={spare.name} onChange={e => setSpare({ ...spare, name: e.target.value })}/></label>
      </div>
      {duplicate && <p className="warning">此编号已存在，请选择原场地编辑时段。</p>}
      <label className="field"><span>所属场馆（可选已有场馆或输入新名称）</span>
        <input list="venue-options" value={spare.venue} onChange={e => setSpare({ ...spare, venue: e.target.value })}/>
        <datalist id="venue-options">{[...new Set(courts.map(c => c.venue))].map(name => <option key={name} value={name}/>)}</datalist>
      </label>
      <TimePair when={spare.when} from="获准开放时间" to="开放截止时间" change={when => setSpare({ ...spare, when })}/>
      <Notice>请确认这片场地及上述开放时段已获准使用。已有场地限制的比赛不会自动获准移入。跨馆通行时间需另行核对。</Notice>
    </>}
    {tab === '队伍与人员' && (p ? <>
      <label className="field"><span>队伍或人员</span><select value={person} onChange={e => setPerson(e.target.value)}>
        {resources.map(r => <option key={r.id} value={r.id}>{roles[r.kind]} · {r.name}（{r.id}）· {r.rest == null ? '休息待核对' : '休息 '+r.rest+' 分'}</option>)}
      </select></label>
      <NumberField label="最少休息（分）" optional placeholder="待确认" value={p.rest} change={rest => patch({ rest })}/>
      <label className="check"><input type="checkbox" checked={!!p.windows}
        onChange={e => patch({ windows: e.target.checked ? [base] : undefined })}/>仅限指定时段出场</label>
      {p.windows && <Windows key={person} windows={p.windows} change={windows => patch({ windows })}/>}
      <hr/>
      <h3>批量补充缺失的休息时间</h3>
      <div className="pair">
        <label className="field"><span>适用对象</span>
          <select value={kind} onChange={e => setKind(e.target.value as Resource['kind'])}>
            {Object.entries(roles).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <NumberField label="最少休息（分）" optional placeholder="待确认" value={batch} change={setBatch}/>
      </div>
      <button className="btn" disabled={batch == null || !minute(batch) || !unknowns.length}
        onClick={() => setResources(resources.map(r => r.kind === kind && r.rest == null ? { ...r, rest: batch } : r))}>
        填入 {unknowns.length} 个{roles[kind]}的空缺
      </button>
      <p className="help">已有数值不变。0 分表示明确无需休息。</p>
    </> : <Notice>暂无队伍或人员记录，请在原表补充稳定编号后重新导入。</Notice>)}
    {(!validRules || !validCourts || !validPeople || (spare && !valid(spare.when))) && <Notice kind="error">{!validRules ? '请检查改排规则中的时间与分钟数。' : !validCourts ? '请检查所有场馆名称及开放时段。' : spare ? '请检查备用场地时段。' : '请检查人员的休息时间和可用时段。'}结束须晚于开始。</Notice>}
  </Dialog>
}

export function Detail({ model, close, save, row, seal, open, edit }: Editor & {
  row: Row; seal: (o: Outage) => void; open: OpenMatch; edit: (id: Id) => void
}) {
  const { s, resources } = model
  const m = row.match
  const canLock = !m.started && !m.unplayed && (m.locked || m.start >= s.rules.now)
  const updateMatch = (fields: Partial<typeof m>) => save({ ...s,
    matches: s.matches.map(item => item.id === m.id ? { ...item, ...fields } : item) })
  const diff = row.after.start - m.start
  const linked = model.rows.filter(r => r.match !== m && r.match.resourceIds.some(id => m.resourceIds.includes(id)))
    .sort((a,b) => a.after.start - b.after.start)
  return <Dialog title={'场次 '+m.id} close={close} footer={<>
    <button className="btn" onClick={() => seal({ ids: [m.courtId], start: m.start, end: m.start + m.duration })}>封原场时段</button>
    {canLock && <button className="btn primary" onClick={() => updateMatch({ locked: !m.locked })}>
      {m.locked ? <LockKeyholeOpen/> : <LockKeyhole/>}{m.locked ? '解除锁定' : '锁定原排期'}
    </button>}
  </>}>
    <h2>{m.label}</h2>
    <p className="muted">{[m.event, m.group, m.duration+' 分钟'].filter(Boolean).join(' · ')}</p>
    <div className="detail-route"><Route model={model} row={row}/>
      <span>{row.changed ? (diff ? '推迟 '+durationText(diff) : '原时换场') : '原排期'}</span>
    </div>
    {row.affected && <Notice kind="gap">原安排与封场重叠。{row.changed && model.plan?.verification.status !== 'invalid' && '此场已在当前方案中移出。'}</Notice>}
    {row.fixed && <Notice>{m.started ? '已开赛' : m.locked ? '已手动锁定' : '原定开赛时间早于 '+localTime(s.rules.now)}，须保留原时间和原场地。</Notice>}
    {m.unplayed || (!m.started && !m.locked) ? <div className="makeup-entry">
      <button className="btn" onClick={() => updateMatch({ unplayed: !m.unplayed })}>
        {m.unplayed ? '撤销未开赛标记' : '因故未开赛，允许补排'}
      </button>
      <p className="help">{m.unplayed ? '已标记未开赛。' : '仅限确认尚未开赛的比赛。'}补排不得早于 {localTime(Math.max(m.start, s.rules.now))}，仍按原开赛时间和 {s.rules.step} 分钟步长计算。</p>
    </div> : <p className="help">{m.started ? '已开赛的场次不能标记为未开赛。' : '如需补排，请先解除手动锁定，再明确标记未开赛。'}</p>}
    {m.allowedCourtIds && <p>可用场地　{m.allowedCourtIds.map(model.court).join('、') || '无'}</p>}
    {m.after?.length ? <p>前置场次　{m.after.map(id => <button className="link id" key={id} onClick={() => open(id)}>{id}</button>)}</p> : null}
    <h3>参赛与执裁</h3>
    {m.resourceIds.map(id => {
      const r = resources.get(id)
      return r && <button key={id} className="person" onClick={() => edit(id)}>
        <span>{roles[r.kind]} · {r.name}{r.name === id ? '' : '（'+id+'）'}</span>
        <small>{r.rest == null ? '休息待确认' : '休息 '+r.rest+' 分'}</small><ChevronRight size={14}/>
      </button>
    })}
    {!m.resourceIds.length && <Notice kind="gap">缺少人员或队伍编号。</Notice>}
    {linked.length > 0 && <>
      <h3>共享队伍或人员的场次</h3>
      {linked.map(r => <button className="person" key={r.match.id} onClick={() => open(r.match.id)}>
        <span>{r.match.id} · {model.place(r.after)}</span>
        <small>{r.match.resourceIds.filter(id => m.resourceIds.includes(id)).map(id => resources.get(id)?.name || id).join('、')}</small><ArrowRight size={14}/>
      </button>)}
    </>}
  </Dialog>
}
