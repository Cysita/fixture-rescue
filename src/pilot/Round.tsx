import { useEffect, useRef, useState } from 'react'
import { ArrowRight, LockKeyhole, Timer, TriangleAlert } from 'lucide-react'
import type { Placement } from '../contract'
import { clock, range } from '../ui/model'
import type { Job, Reply } from '../workers/jobs'
import TaskWorker from '../workers/worker?worker&inline'
import { check, exercise, slots } from './task'
import { elapsed, limit } from './session'
import type { Outcome, Review, Start, Translate, Trial } from './session'

const place = (p: Pick<Placement, 'start' | 'courtId'>) => clock(p.start) + ' ' + p.courtId

export function Notices({ review, t }: { review: Review; t: Translate }) {
  return <details className="fp-notices">
    <summary>{t('查看合并后的通知草稿', 'Review grouped drafts')} ({review.notices.length})</summary>
    {review.notices.map(d => <div key={d.resourceId}>
      <strong>{d.resourceId}</strong> · {d.matchIds.join(' + ')}
      <p>{t(d.text, 'Practice draft · Not sent\nPlease confirm these changes (local time).\n' +
        d.matchIds.map(id => {
          const row = review.model.byMatch.get(id)!
          return id + ' · ' + place(row.before) + ' → ' + place(row.after)
        }).join('\n'))}</p>
    </div>)}
  </details>
}

export function Changes({ review, t }: { review: Review; t: Translate }) {
  return <div className="fp-changes">
    {review.model.changes.map(r => <div key={r.match.id}>
      <b>{r.match.id}</b> {place(r.before)} <ArrowRight size={15}/> <strong>{place(r.after)}</strong>
    </div>)}
    <p>{t('保持锁定', 'Locked')} · {review.model.fixed.map(r => r.match.id + ' ' + place(r.before)).join(', ')}</p>
    <p>{t('通知', 'Notify')} · {review.notices.map(n => n.resourceId).join(' · ')}</p>
    <Notices review={review} t={t}/>
  </div>
}

function problem(review: Review, t: Translate) {
  if (review.verified) return t('请再核对通知对象。漏选 ' + review.missed.length + '，多选 ' + review.extra.length + '。',
    'Check recipients again. Missed ' + review.missed.length + ', extra ' + review.extra.length + '.')
  const issue = review.plan.verification.issues.find(i => i.severity === 'error')
  const why = issue?.code === 'closed' ? t('仍在封场时段', 'Court closed')
    : issue?.code === 'court-overlap' ? t('同一场地有两场比赛', 'Double-booked court')
    : t('请检查队伍和裁判是否撞时，以及出场顺序', 'Check team order and team or referee overlaps')
  return why + ' · ' + issue?.matchIds?.join(' / ')
}

function useTiming(start: Start, paired: boolean) {
  const interrupted = useRef(false)
  const [warning, setWarning] = useState<'interrupted' | 'timeout'>()
  useEffect(() => {
    if (!start) return
    function stop() {
      interrupted.current = true
      setWarning('interrupted')
    }
    function visibility() { if (document.hidden) stop() }
    visibility()
    window.addEventListener('blur', stop)
    window.addEventListener('pagehide', stop)
    document.addEventListener('visibilitychange', visibility)
    const timeout = paired ? window.setTimeout(() => {
      if (!interrupted.current) setWarning('timeout')
    }, Math.max(0, limit - (performance.now() - start.monotonic))) : undefined
    return () => {
      window.removeEventListener('blur', stop)
      window.removeEventListener('pagehide', stop)
      document.removeEventListener('visibilitychange', visibility)
      window.clearTimeout(timeout)
    }
  }, [start, paired])
  return { warning, read: () => elapsed(start, interrupted.current || document.hidden, paired) }
}

export function Round({ trial, index, start, finish, t }: {
  trial: Trial; index: number; start: Start; finish: (outcome: Outcome) => void; t: Translate
}) {
  const [s] = useState(() => exercise(trial.id))
  const [closure] = s.closures
  const tool = trial.method === 'tool'
  const paired = trial.id !== 'P'
  const timer = useTiming(start, paired)
  const [placements, setPlacements] = useState<Placement[]>(() =>
    s.matches.map(({ id, start, courtId }) => ({ matchId: id, start, courtId })))
  const [selected, setSelected] = useState<string[]>([])
  const [proposal, setProposal] = useState<Review>()
  const [first, setFirst] = useState<Review>()
  const [last, setLast] = useState<Review>()
  const [showProblem, setShowProblem] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const active = useRef<Worker>()
  useEffect(() => () => { active.current?.terminate(); active.current = undefined }, [])

  function calculate() {
    if (active.current) return
    setBusy(true)
    function reply(plan?: Placement[]) {
      active.current?.terminate()
      active.current = undefined
      setBusy(false)
      if (plan) {
        const result = check(s, plan, [])
        if (result.verified && result.notices.length) {
          setProposal(result)
          setPlacements(s.matches.map(m => result.model.byMatch.get(m.id)!.after))
          return
        }
      }
      setFailed(true)
    }
    try {
      const worker = new TaskWorker()
      active.current = worker
      worker.onmessage = (event: MessageEvent<Reply>) => {
        if (worker !== active.current) return
        const data = event.data
        reply(data.kind === 'solve' ? data.result.plans[0]?.placements : undefined)
      }
      worker.onmessageerror = worker.onerror = () => { if (active.current === worker) reply() }
      worker.postMessage({ kind: 'solve', scenario: s, options: { budgetMs: 4000 } } satisfies Job)
    } catch { reply() }
  }

  function submit() {
    const result = check(s, placements, selected)
    if (result.passed) {
      finish({ ...trial, time: timer.read(), status: 'finished', first: first ?? result, last: result, retried: failed })
    } else {
      setFirst(first ?? result)
      setLast(result)
      setShowProblem(true)
    }
  }
  function stop() {
    finish({ ...trial, time: timer.read(), first, last, retried: failed,
      status: failed && !proposal ? 'solver-error' : 'stopped' })
  }

  return <>
    <div className="fp-meta">
      <b>{paired ? t('对照', 'Pair') + ' ' + (index + 1) + '/2' : t('单题演练', 'Single drill')}
        {' · '}{tool ? t('工具改排', 'With tool') : t('本页手排', 'Manual')}</b>
      {start && !timer.warning && <span><Timer size={16}/> {paired
        ? t('本机计时中 · 限 4 分钟', 'Timing locally · 4 min limit') : t('本机计时中', 'Timing locally')}</span>}
      <button className="link" onClick={stop}>{t('卡住了，结束这题', 'Stop this task')}</button>
    </div>
    {timer.warning && <p className="fp-warning" role="status">{timer.warning === 'timeout'
      ? t('已超时，可继续练习。用时不参与比较。', 'Time limit reached. Continue for practice only.')
      : t('计时已中断，可继续练习。用时作废。', 'Timing interrupted. Continue for practice only.')}</p>}
    <h1>{t(closure.courtId + ' 场地临时停用', 'Court ' + closure.courtId + ' closed')} · {range(closure)}</h1>
    <p className="fp-rules">{t('每场 25 分钟，队伍和随场裁判至少休息 5 分钟。保持队伍出场顺序和锁定场次，其他比赛可换场或推迟 30 分钟。尽量少改，最晚 ',
      'Each game takes 25 min. Teams and referees need 5 min between games. Keep team order and locked bookings. Switch courts or delay by 30 min. Change as few games as possible and finish by ')}
      <strong>{clock(s.rules.deadline)}{t(' 完赛。', '.')}</strong></p>

    <div className="fp-columns">
      <section className="fp-card">
        <h2>{t('1　核对变更单', '1　Check the changes')}</h2>
        <p>{tool ? t('计算后，对照原表查看哪些场次要连带调整。', 'Compare the proposal with the published schedule.')
          : t('只改需要调整的行。可用空档都能借用。', 'Edit only the rows that need to move. All open slots are available.')}</p>
        {tool && !proposal && <button className="btn primary fp-calculate" onClick={calculate} disabled={busy}>
          {busy ? t('计算中…', 'Calculating…') : failed ? t('重新计算', 'Try again') : t('生成改排和通知草稿', 'Reschedule and draft notices')}
        </button>}
        {failed && !proposal && !busy && <p className="fp-warning" role="alert">{t('未得到可核验的方案，可重试或结束。', 'No verified plan. Retry or stop.')}</p>}
        <table>
          <thead><tr><th>{t('对阵 · 裁判', 'Teams · Ref')}</th><th>{t('原排期', 'Original')}</th><th>{t('调整后', 'New slot')}</th></tr></thead>
          <tbody>{s.matches.map((m, i) => {
            const p = placements[i]
            const options = slots(s, m)
            const changed = p.start !== m.start || p.courtId !== m.courtId
            const closed = m.courtId === closure.courtId && m.start === closure.start
            return <tr key={m.id} className={changed ? 'fp-moved' : ''}>
              <th scope="row"><b>{m.id}</b> {m.label}<small>{m.resourceIds[2]}</small></th>
              <td>{place(m)}{closed && <small className="warning">{t('封场', 'Closed')}</small>}</td>
              <td>{m.locked ? <span className="fp-lock"><LockKeyhole size={14}/>{t('锁定', 'Locked')}</span>
                : tool ? !proposal ? '—' : changed ? <strong>{place(p)}</strong> : t('不变', 'Same')
                : <select aria-label={m.id + t(' 调整后', ' new slot')} value={options.findIndex(o => o.start === p.start && o.courtId === p.courtId)}
                    onChange={e => {
                      const next = options[e.target.selectedIndex]
                      setPlacements(placements.map((old, j) => i === j ? next : old))
                      setShowProblem(false)
                    }}>
                    {options.map((o, j) => <option key={j} value={j}>
                      {o.start === m.start && o.courtId === m.courtId ? t('不变', 'Same') : place(o)}
                    </option>)}
                  </select>}
              </td>
            </tr>
          })}</tbody>
        </table>
        {proposal && <p role="status"><strong>{t('已通过独立校验', 'Verified')} · {proposal.model.changes.length}{t(' 场变更', ' games moved')}</strong></p>}
      </section>

      <section className="fp-card">
        <h2>{t('2　谁需要收到通知？', '2　Who needs a notice?')}</h2>
        <p>{t('只勾选时间或场地有变的队伍和裁判。每个对象选一次，涉及多场会合成一份草稿。',
          'Select every team and referee with a time or court change, once each. Changes are grouped by recipient.')}</p>
        {proposal && <Notices review={proposal} t={t}/>}
        {(['team', 'official'] as const).map(kind => <fieldset key={kind} disabled={tool && !proposal}>
          <legend>{kind === 'team' ? t('队伍', 'Teams') : t('随场裁判', 'Referees')}</legend>
          <div className="fp-choices">{s.resources.filter(r => r.kind === kind).map(r =>
            <label key={r.id}>
              <input type="checkbox" checked={selected.includes(r.id)} onChange={e => {
                setSelected(e.target.checked ? [...selected, r.id] : selected.filter(id => id !== r.id))
                setShowProblem(false)
              }}/>{r.id}
            </label>)}</div>
        </fieldset>)}
        {showProblem && last && <p role="alert" className="fp-warning"><TriangleAlert size={16}/> {problem(last, t)}
          {start && !timer.warning && t(' 修正期间继续计时。', ' Clock still running.')}</p>}
        <button className="btn primary fp-submit" disabled={tool && !proposal} onClick={submit}>
          {t('核对无误，完成交接', 'Check and finish')}<ArrowRight/>
        </button>
        <p className="fp-small">{t('只在本机核对，不会发出通知。', 'Local check only. No messages sent.')}</p>
      </section>
    </div>
  </>
}
