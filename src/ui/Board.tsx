import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, MouseEvent as ReactMouseEvent } from 'react'
import {
  ArrowUpRight, Ban, CalendarRange, ChevronDown, Crosshair, Filter, List, LockKeyhole,
  Maximize, Minus, MoveRight, Plus, Search, Undo2, X,
} from 'lucide-react'
import type { CheckedPlan, Id } from '../contract'
import type { Layer, Model, Row, Status } from './model'
import { axis, calendarDay, localTime, closureGroups, courtName, filterBoard, range, unavailable } from './model'
import type { OpenMatch, Outage } from './shared'
import { Route } from './shared'

type Props = {
  model: Model
  plans: CheckedPlan[]
  open: OpenMatch
  seal: (o?: Outage) => void
  hover: Id | null
  highlight: (id: Id | null) => void
}

const initial = { query: '', group: '', event: '', courtId: '', status: 'all' as Status }
const statuses = { all: '全部', changed: '有变更', affected: '受封场影响', fixed: '已锁定', makeup: '待补排' }

function useWidth(ref: React.RefObject<HTMLElement>) {
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const el = ref.current!
    const observer = new ResizeObserver(() => setWidth(el.clientWidth))
    observer.observe(el)
    setWidth(el.clientWidth)
    return () => observer.disconnect()
  }, [ref])
  return width
}

export function Board({ model, plans, open, seal, hover, highlight }: Props) {
  const { s, plan, court } = model
  const [layer, setLayer] = useState<Layer>('after')
  const current = plan ? layer : 'before'
  const [filters, setFilters] = useState(initial)
  const [filtering, setFiltering] = useState(false)
  const [list, setList] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [tip, setTip] = useState<{row: Row; x: number; y: number; above: boolean} | null>(null)
  const search = useRef<HTMLInputElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const labels = useRef<HTMLDivElement>(null)
  const panelWidth = useWidth(scroll)
  const left = useWidth(labels)
  const { query, group, event } = filters
  const courtId = model.courts.has(filters.courtId) ? filters.courtId : ''
  const status = !plan && filters.status === 'changed' ? 'all' : filters.status
  const active = !!(query || group || event || courtId || status !== 'all')
  const { lanes, matching } = useMemo(() => filterBoard(model, current, query, status, group, event, courtId),
    [model, current, query, status, group, event, courtId])
  const { start, end, typical, step } = useMemo(() => axis(model, plans.flatMap(p => p.placements)), [model, plans])
  const sharedVenue = useMemo(() => new Set(s.courts.map(c => c.venue)).size === 1, [s.courts])
  const daySlots = useMemo(() => {
    const days = new Map<number, { day: number; before?: Row; after?: Row }>()
    for (const row of model.rows) for (const side of ['before', 'after'] as const) {
      const day = Math.floor(row[side].start / 1440) * 1440
      const item = days.get(day) ?? { day }
      if (!item[side] || item[side][side].start > row[side].start) item[side] = row
      days.set(day, item)
    }
    return [...days.values()].sort((a, b) => a.day - b.day)
  }, [model])
  const groups = useMemo(() => closureGroups(s.closures), [s.closures])
  const outage = groups[0]?.[0]
  const span = end - start
  const viewport = Math.max(1, panelWidth - left)
  // Bound the canvas and tick count even for a very sparse, multi-day project.
  const daySpan = end > 1440
  const targetWidth = daySpan ? (viewport > 460 ? 180 : 142) : 115
  const visibleSteps = Math.round(viewport * typical / (targetWidth * step))
  const pxPerMinute = zoom === 1 && visibleSteps >= 3 && visibleSteps * step < span
    ? viewport / (visibleSteps * step) : targetWidth * zoom / typical
  const scale = Math.min(500000 / span, Math.max(viewport / span, pxPerMinute))
  const width = Math.round(span * scale)
  const stride = step * Math.max(1, Math.ceil(65 / (step * scale)))
  const ticks = Array.from({ length: Math.ceil(span / stride) }, (_, i) => start + i * stride)
  const minHeight = lanes.length > 5 ? 66 : 80
  const hideTip = () => { setTip(null); highlight(null) }
  const matchTip = (row: Row, el: HTMLElement) => {
    highlight(row.match.id)
    const rect = el.getBoundingClientRect()
    const above = rect.bottom + 200 > window.innerHeight && rect.top > 200
    setTip({ row, x: Math.max(10, Math.min(rect.left, window.innerWidth - 314)), y: above ? rect.top - 6 : rect.bottom + 6, above })
  }
  function go(time: number, id?: Id) {
    const pane = scroll.current
    if (!pane) return
    const target = [...pane.querySelectorAll<HTMLElement>('[data-court]')].find(el => el.dataset.court === id)
    const context = viewport > stride * scale * 5 ? stride : 0
    pane.scrollLeft = Math.max(0, Math.floor((time - start) / stride) * stride - context) * scale
    if (target) pane.scrollTop = target.offsetTop + target.offsetHeight <= pane.clientHeight ? 0 : Math.max(0, target.offsetTop - 96)
  }
  useLayoutEffect(() => {
    if (!panelWidth || !left || list) return
    const changed = model.changes.find(r => r.affected || r.makeup) ?? model.changes[0]
    const target = changed?.[current]
    const focus = active && matching.length ? matching[0][current] : target && (daySlots.length > 1 || !outage) ? target : outage
    go(focus?.start ?? start, focus?.courtId)
  }, [start, end, panelWidth, left, list, zoom, outage?.start, outage?.courtId, current, plan, filters, matching])
  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.altKey || e.metaKey || document.querySelector('dialog[open]') ||
        (e.target instanceof Element && e.target.closest('input, select, textarea, [contenteditable]'))) return
      e.preventDefault()
      search.current?.focus()
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [])
  useEffect(() => {
    if (plan) setLayer('after')
    setTip(null)
  }, [plan])
  function slot(e: ReactMouseEvent<HTMLDivElement>, id: Id) {
    if ((e.target as HTMLElement).closest('button')) return
    const minutes = (e.clientX - e.currentTarget.getBoundingClientRect().left) / scale
    const at = start + Math.floor(minutes / s.rules.step) * s.rules.step
    seal({ ids: [id], start: at, end: at + Math.max(step, s.rules.step) })
  }

  function focusOutage() {
    setFilters(initial)
    setList(false)
    requestAnimationFrame(() => go(outage?.start ?? start, outage?.courtId))
  }
  function locate(row: Row, target: Layer) {
    setLayer(target)
    setFilters(initial)
    setList(false)
    requestAnimationFrame(() => go(row[target].start, row[target].courtId))
  }

  return <section className="board panel" aria-label="赛程排期">
    <div className="tools">
      <div className="seg" role="group" aria-label="对照排期">
        <button onClick={() => setLayer('before')} aria-pressed={current === 'before'}>原排期</button>
        <button onClick={() => setLayer('after')} disabled={!plan} aria-pressed={current === 'after'}
          title={!plan ? '计算出方案后可用' : undefined}>调整后</button>
      </div>
      <div className="search">
        <Search size={16}/>
        <input ref={search} type="search" aria-label="搜索场次、对阵、场地或人员" value={query}
          placeholder="场次、对阵、人员" onKeyDown={e => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && matching.length === 1) {
              e.preventDefault()
              open(matching[0].match.id)
            }
          }} onChange={e => setFilters({ ...filters, query: e.target.value })}/>
        {!query && <kbd>/</kbd>}
      </div>
      <button className={'btn compact' + (filtering || active ? ' tint' : '')} aria-expanded={filtering}
        onClick={() => setFiltering(!filtering)} aria-label="筛选"><Filter size={15}/><span className="aux-label">筛选</span>{active && <b>{matching.length}</b>}</button>
      <button className="icon" aria-label={list ? '切换场地图' : '切换列表'} title={list ? '场地图' : '场次列表'} onClick={() => setList(!list)}>
        {list ? <CalendarRange/> : <List/>}
      </button>
    </div>
    {filtering && <div className="filters">
      <select aria-label="按状态筛选" value={status} onChange={e => setFilters({ ...filters, status: e.target.value as Status })}>
        {Object.entries(statuses).map(([id, label]) => <option key={id} value={id} disabled={!plan && id === 'changed'}>{label} {id === 'all' ? model.rows.length : id === 'changed' ? model.changes.length : id === 'fixed' ? model.fixed.length : id === 'makeup' ? model.rows.filter(r => r.makeup).length : model.affected.length}</option>)}
      </select>
      <select aria-label="按场地筛选" value={courtId} onChange={e => setFilters({ ...filters, courtId: e.target.value })}>
        <option value="">全部场地</option>
        {s.courts.map(c => <option key={c.id} value={c.id}>{courtName(c)} · {c.venue}</option>)}
      </select>
      {model.events.length > 0 && <select aria-label="按项目筛选" value={event} onChange={e => setFilters({ ...filters, event: e.target.value })}>
        <option value="">全部项目</option>
        {model.events.map(g => <option key={g}>{g}</option>)}
      </select>}
      {model.groups.length > 0 && <select aria-label="按组别筛选" value={group} onChange={e => setFilters({ ...filters, group: e.target.value })}>
        <option value="">全部组别</option>
        {model.groups.map(g => <option key={g}>{g}</option>)}
      </select>}
      <button className="link" onClick={() => setFilters(initial)}>清空</button>
    </div>}
    <div className="incident">
      {outage ? <>
        <button className="incident-time" onClick={() => seal({ ids: groups[0].map(c => c.courtId), ...outage, index: 0 })}>
          <Ban size={15}/><b>封场</b>
          <span className="ellipsis">{groups.slice(0, 2).map(g => g.slice(0, 3).map(c => court(c.courtId)).join("、")+(g.length > 3 ? "等" : "")+" "+range(g[0])).join("　")}{groups.length > 2 && " 等 "+groups.length+" 段"}</span><ChevronDown size={14}/>
        </button>
        <button className="impact" onClick={() => {
          setFilters({ ...initial, status: status === 'affected' ? 'all' : 'affected' })
        }} aria-pressed={status === 'affected'}>{status === 'affected' ? '显示全部' : '波及 ' + model.affected.length + ' 场'}</button>
      </> : <button className="link" onClick={() => seal()}><Plus size={16}/>添加封场，或在下方点选时段</button>}
    </div>
    {daySlots.length > 1 && <div className="day-jump" aria-label="按比赛日定位">
      {daySlots.map(d => {
        const target = d[current] ? current : current === 'before' ? 'after' : 'before'
        const row = d[target]!
        const context = !d.before ? '调整后' : !d.after ? '原排期' : ''
        return <button key={d.day} className="link" onClick={() => locate(row, target)}>
          {calendarDay(s.date,d.day)}{context && ' · '+context}
        </button>
      })}
    </div>}
    {active && !filtering && <div className="filter-state">显示 {matching.length} / {model.rows.length} 场
      {status !== 'all' && ' · ' + statuses[status]}
      <button className="link" onClick={() => setFilters(initial)}>清除筛选<X size={14}/></button></div>}
    <div className="table-body" ref={scroll} onScroll={tip ? hideTip : undefined} tabIndex={0}
      aria-label={list ? '场次清单' : '场地时间表，可横向滚动，点击比赛查看详情'}>
      <div className="left-ruler" ref={labels}/>
      {list ? <div className="match-list">
        {matching.map(row => <div className="match-entry" key={row.match.id}>
          <button onClick={() => open(row.match.id)}><span><strong>{row.match.id}</strong> {row.match.label}</span>
            <span className="muted">{[row.match.event, row.match.group, row.fixed ? '已锁定' : '', row.affected ? '受封场影响' : ''].filter(Boolean).join(' · ')}</span>
          </button>
          <button onClick={() => locate(row, current)} title="在场地图中定位"><Route model={model} row={row}/><Crosshair size={15}/></button>
        </div>)}
      </div> :
      <div className="timeline" style={{ '--lane-width': width+'px', '--interval': stride*scale+'px', '--row': minHeight+'px' } as CSSProperties}>
        <div className="times">
          <div className="court corner">场地 <MoveRight size={15}/> 时间</div>
          <div className="axis">
            {ticks.map(t => <span key={t} title={calendarDay(s.date,t)} style={{ left: (t - start) * scale }}>{localTime(t)}</span>)}
          </div>
        </div>
        {lanes.map(({court: c, blocks, count}) => {
          const closed = model.closures.get(c.id) || []
          const windows = unavailable(c.windows, start, end)
          return <div key={c.id} data-court={c.id} className="track" style={{ flexGrow: count, minHeight: count * minHeight }}>
            <button className={'court' + (closed.length ? ' stopped' : '')}
              title={courtName(c) + ' · ' + c.venue + ' · 设置封场'}
              aria-label={'设置封场 ' + courtName(c)}
              onClick={() => seal({ ids: [c.id], start: outage?.start ?? start, end: outage?.end ?? start + step })}>
              <span className="ellipsis">{courtName(c)}</span>
              {sharedVenue ? <small>{blocks.length} 场</small> :
                c.venue && c.venue !== c.name && <small className="ellipsis">{c.venue}</small>}
            </button>
            <div className="lane" onClick={e => slot(e, c.id)}>
              {windows.map(w => <div key={w.start} className="off" title={'未开放 ' + range(w)}
                style={{ left: (w.start-start)*scale, width: (w.end-w.start)*scale }}/>)}
              {closed.map((w,i) => <button key={i} className="closed"
                aria-label={court(c.id)+' 封场 '+range(w)} title={'封场 '+range(w)+' '+(w.reason || '')}
                style={{ left: (w.start-start)*scale, width: (w.end-w.start)*scale }}
                onClick={() => {
                  const index = groups.findIndex(g => g.includes(w))
                  seal({ ...w, ids: groups[index].map(o => o.courtId), index })
                }}>
                <Ban size={14}/><span>封场</span>
              </button>)}
              {blocks.map(({row, lane, start: time}) => {
                const m = row.match
                const size = m.duration * scale
                const impacted = current === 'before' && row.affected
                const state = impacted ? 'impacted' : row.changed ? 'moved' : row.fixed ? 'fixed' : row.makeup ? 'makeup' : 'normal'
                const alt = row[current === 'before' ? 'after' : 'before']
                const details = row.changed ? (current === 'before' ? '改至 ' : '原 ') + model.place(alt) : ''
                const [title, ...subtitle] = m.label.split(' · ')
                const sides = title.split(/\s+vs\.?\s+/i)
                const stacked = size >= 80 && size < 146 && sides.length === 2 && /[^\x00-\x7f]/.test(title)
                const name = [m.id, m.label, model.place(row[current]), details, m.group, m.event,
                  row.fixed && '锁定', row.affected && '受封场影响', row.makeup && '待补排'].filter(Boolean).join(' · ')
                return <button key={m.id} aria-label={name} data-match={m.id}
                  className={'game ' + state + (hover === m.id ? ' lit' : '') + (size < 68 ? ' tiny' : '')}
                  style={{ left: (time-start)*scale, width: size, top: (lane/count)*100+'%', height: (100/count)+'%' }}
                  onClick={() => { hideTip(); open(m.id) }}
                  onMouseEnter={e => matchTip(row, e.currentTarget)} onMouseLeave={hideTip}
                  onFocus={e => { if (e.currentTarget.matches(':focus-visible')) matchTip(row, e.currentTarget) }} onBlur={hideTip}>
                  <span className="block-inner">
                    <span className="block-meta"><span className="ellipsis">{m.id}</span><time title={calendarDay(s.date,time)}>{localTime(time)}</time>
                      {row.fixed && <LockKeyhole size={12}/>}{row.makeup && !row.changed && <Undo2 size={12}/>}
                      {row.changed ? <ArrowUpRight size={14}/> : impacted && <Ban size={12}/>}
                    </span>
                    {stacked ? <strong className="sides">
                      <span className="ellipsis">{sides[0]}</span><span className="ellipsis">{sides[1]}</span>
                    </strong> : <strong className="ellipsis">{title === m.id ? m.resourceIds.slice(0, 2).map(id => model.resources.get(id)?.name || id).join(' · ') || m.group || m.event : title || m.group || m.event}</strong>}
                    <span className="block-note ellipsis">{details || (row.makeup && '待补排') || [m.group, subtitle.join(' · ') || m.event].filter(Boolean).join(' · ')}</span>
                  </span>
                </button>
              })}
            </div>
          </div>
        })}
      </div>}
    </div>
    {!matching.length && <div className="empty">没有符合条件的场次 <button className="link" onClick={() => setFilters(initial)}>清空筛选</button></div>}
    {!list && <div className="board-foot">
      <div className="legend">
        <span><i/>原定</span><span><LockKeyhole size={12}/>锁定</span>
        <span><i className="red"/>封场</span>{plan && <span><i className="teal"/>变更</span>}
      </div>
      <div className="zoom">
        {outage && <button className="icon" onClick={focusOutage} title="定位封场并清除筛选" aria-label="定位封场"><Crosshair/></button>}
        <button className="icon" disabled={width <= viewport + 1} onClick={() => setZoom(Math.max(0, zoom - .25))} aria-label="缩小"><Minus/></button>
        <button className="icon" onClick={() => setZoom(zoom === 0 ? 1 : 0)} aria-label={zoom === 0 ? '还原比例' : '适应全宽'} title={zoom === 0 ? '还原比例' : '适应全宽'}>{zoom === 0 ? <Undo2/> : <Maximize/>}</button>
        <button className="icon" disabled={zoom >= 4} onClick={() => setZoom(Math.min(4, Math.max(zoom, viewport * typical / span / targetWidth) + .25))} aria-label="放大"><Plus/></button>
      </div>
    </div>}
    {tip && <div className="tooltip" aria-hidden="true" style={{ left: tip.x, top: tip.y, transform: tip.above ? 'translateY(-100%)' : undefined }}>
      <b>{tip.row.match.id} · {tip.row.match.label}</b>
      <span>{[tip.row.match.event, tip.row.match.group, tip.row.match.duration+' 分钟'].filter(Boolean).join(' · ')}</span>
      <Route model={model} row={tip.row}/>
      <span>{tip.row.match.resourceIds.slice(0, 8).map(id => model.resources.get(id)?.name || id).join('、')}</span>
      {(tip.row.affected || tip.row.fixed) && <b>{[tip.row.affected && '受封场影响', tip.row.fixed && '已锁定'].filter(Boolean).join(' · ')}</b>}
    </div>}
  </section>
}
