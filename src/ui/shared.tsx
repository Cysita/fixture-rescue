import { useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowRight, Check, CircleAlert, Info, TriangleAlert, X } from 'lucide-react'
import type { Id, Issue, Placement, Window } from '../contract'
import type { Model, Row } from './model'
import { clock, localTime, parseTime, range } from './model'

export type Close = () => void
export type OpenMatch = (id: Id) => void
export type Outage = { ids: Id[]; start: number; end: number; reason?: string; index?: number }

export function Dialog({ title, close, children, wide, footer }: {
  title: string; close: Close; children: ReactNode; wide?: boolean; footer?: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const label = useId()
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return <dialog ref={ref} className={'dialog' + (wide ? ' wide' : '')} aria-labelledby={label}
    onCancel={e => { e.preventDefault(); close() }}
    onClick={e => {
      if (e.target !== e.currentTarget) return
      const rect = e.currentTarget.getBoundingClientRect()
      if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) close()
    }}>
    <header className="dialog-head">
      <h2 id={label}>{title}</h2>
      <button type="button" className="icon" aria-label="关闭" onClick={close}><X /></button>
    </header>
    <div className="dialog-body">{children}</div>
    {footer && <footer className="dialog-foot">{footer}</footer>}
  </dialog>
}

export function Notice({ children, kind = 'note' }: { children: ReactNode; kind?: 'ok' | Issue['severity'] }) {
  const Icon = { ok: Check, error: CircleAlert, gap: TriangleAlert, note: Info }[kind]
  return <div className={'notice ' + kind} role={kind === 'error' ? 'alert' : undefined}><Icon size={16}/><div>{children}</div></div>
}

export function Issues({ items, open }: { items: Issue[]; open?: OpenMatch }) {
  const [limit, setLimit] = useState(12)
  if (!items.length) return null
  return <div className="issues">
    {items.slice(0, limit).map((item, i) =>
      <Notice key={i} kind={item.severity}>
        {item.row != null && !item.message.includes("第 "+item.row+" 行") && <strong>第 {item.row} 行 · </strong>}{item.message}
        {open && item.matchIds?.slice(0, 5).map(id => <button className="link id" key={id} onClick={() => open(id)}>{id}</button>)}
      </Notice>)}
    {limit < items.length && <button className="link" onClick={() => setLimit(limit + 24)}>还有 {items.length - limit} 条，继续查看</button>}
  </div>
}

export function TimeField({ value, change, label }: { value: number; change: (n: number) => void; label: string }) {
  // Keep partial input for typing, but never let an invalid time be saved.
  const [text, setText] = useState(Number.isFinite(value) ? clock(value) : '')
  const [blur, setBlur] = useState(false)
  useEffect(() => {
    if (!Object.is(parseTime(text), value)) setText(Number.isFinite(value) ? clock(value) : '')
  }, [value])
  const bad = blur && !Number.isFinite(parseTime(text))
  return <label className="field">
    <span>{label}</span>
    <input type="text" value={text} autoComplete="off" placeholder="HH:mm" aria-invalid={bad}
      onChange={e => { setText(e.target.value); change(parseTime(e.target.value)) }}
      onBlur={() => { setBlur(true); if (Number.isFinite(value)) setText(clock(value)) }}/>
    {value >= 1440 && <small className="muted">{localTime(value)}</small>}
    {bad && <small className="warning">请填写时:分</small>}
  </label>
}

export function NumberField({ label, value, change, min = 0, placeholder, optional }: {
  label: string; value?: number | null; change: (n: number | null) => void; min?: number; placeholder?: string; optional?: boolean
}) {
  return <label className="field"><span>{label}</span>
    <input type="number" min={min} step="1" required={!optional} placeholder={placeholder} value={value ?? ''}
      onChange={e => change(e.target.value === '' ? null : e.target.valueAsNumber)} />
  </label>
}

export function TimePair({ when, change, from = '开始', to = '结束' }: {
  when: Window; change: (w: Window) => void; from?: string; to?: string
}) {
  return <div className="pair">
    <TimeField label={from} value={when.start} change={start => change({ start, end: when.end })} />
    <TimeField label={to} value={when.end} change={end => change({ start: when.start, end })} />
  </div>
}

export function Slot({ model, p }: { model: Model; p: Placement }) {
  return <span className="slot"><b>{localTime(p.start)}</b> {model.court(p.courtId)}</span>
}

export function Route({ model, row }: { model: Model; row: Row }) {
  return <span className="route"><Slot model={model} p={row.before}/>{row.changed && <>
    <ArrowRight size={14} aria-label="改至"/><Slot model={model} p={row.after}/>
  </>}</span>
}

export function Pairing({ model, row, open }: { model: Model; row: Row; open?: OpenMatch }) {
  const m = row.match
  const content = <><span><strong>{m.id}</strong> {m.label}</span>
    <span>{range({start: m.start, end: m.start + m.duration})} · {model.court(m.courtId)} {[m.event, m.group].filter(Boolean).join(' / ')}</span></>
  return open
    ? <button className="pairing" onClick={() => open(m.id)}>{content}</button>
    : <div className="pairing">{content}</div>
}

export function Answers({ model }: { model: Model }) {
  if (!model.s.answers.length) return null
  return <details className="summary"><summary>核对记录 · {model.s.answers.length} 项</summary>
    <ul>{model.s.answers.map((a, i) => <li key={i}>{a.summary}</li>)}</ul>
  </details>
}
