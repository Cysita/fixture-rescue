import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowRight, ArrowUpRight, CheckCircle2, Download, Timer } from 'lucide-react'
import { save } from '../App'
import { exportFile } from '../io/export'
import { Mark } from '../ui'
import { Feedback, Privacy, Replay, usePreviewCopy } from './Feedback'
import { Changes, Round } from './Round'
import { assess, exclusion, now, pair } from './session'
import type { Assessment, Outcome, Review, Start, Translate, Trial } from './session'
import './pilot.css'

const single: Trial[] = [{ id: 'P', method: 'tool' }]

function Delivery({ review, t }: { review: Review; t: Translate }) {
  const [error, setError] = useState(false)
  return <>
    <Changes review={review} t={t}/>
    <details className="fp-download">
      <summary><Download size={15}/> {t('下载演练文件（中文 Excel）', 'Download sample files (Excel, Chinese)')}</summary>
      <div className="fp-actions">{(['schedule', 'changes', 'drafts'] as const).map((kind, i) =>
        <button className="link" key={kind} onClick={() => {
          try {
            save(exportFile(kind, review.model.s, review.plan))
            setError(false)
          } catch { setError(true) }
        }}>{[t('新排期', 'Schedule'), t('变更单', 'Changes'), t('通知草稿', 'Drafts')][i]}</button>)}</div>
      {error && <p className="warning" role="alert">{t('下载未完成，请重试。', 'Download failed. Try again.')}</p>}
    </details>
  </>
}

function Result({ t, run }: { t: Translate; run: Outcome }) {
  const complete = run.status === 'finished'
  const timing = { valid: '', interrupted: t('计时中断', 'Interrupted'), timeout: t('超时', 'Time limit exceeded'),
    untimed: t('不计时', 'Untimed'), invalid: t('不足一秒，用时不比较', 'Under 1s, excluded') }[run.time.status]
  return <section className="fp-card">
    <h2>{run.id} · {run.method === 'manual' ? t('本页手排', 'Manual') : t('工具改排', 'With tool')}
      {' · '}{complete ? t('已通过', 'Passed') : run.status === 'solver-error' ? t('计算失败', 'No plan') : t('中止', 'Stopped')}</h2>
    <p>{timing} {run.time.seconds != null && run.time.seconds + t(' 秒', ' s')}
      {run.first && !run.first.passed && (run.first.verified
        ? t(' · 首次漏选 ', ' · First check missed ') + (run.first.missed.join(', ') || '0') +
          t('，多选 ', ', extra ') + (run.first.extra.join(', ') || '0')
        : t(' · 首次排期有冲突', ' · First schedule had a conflict'))}</p>
    {complete && run.last?.passed && <>
      <p><CheckCircle2 size={16}/> {run.last.model.changes.length}{t(' 场有变，', ' games moved, ')}
        {run.last.notices.length}{t(' 份草稿，未发送。', ' drafts. Nothing sent.')}</p>
      <Delivery review={run.last} t={t}/>
    </>}
  </section>
}

function Comparison({ t, assessment, set }: {
  t: Translate; assessment: Assessment; set: (value: boolean) => void
}) {
  const confirmed = typeof assessment === 'number'
  return <section className="fp-card fp-comparison">
    {(confirmed || assessment === 'unconfirmed') && <label><input type="checkbox" checked={confirmed}
      onChange={e => set(e.target.checked)}/>{t('我首次接触这两题，没看过答案，独立完成且中途未被打断。',
        'These were my first attempts at both tasks. I had not seen the answers and worked independently without interruptions.')}</label>}
    <p role="status">{confirmed
      ? <strong>{t('本次手排用时 − 工具用时 = ', 'Manual time − tool time = ') + assessment + t(' 秒', ' s')}</strong>
      : exclusion(t, assessment)}</p>
    <p>{t('这里只测已整理好赛表后的单人操作。题目和先后顺序会影响用时，不能据此推算真实赛事工时。',
      'One person working from prepared fixtures. Task and order can affect times. This does not measure staffing time at real events.')}</p>
  </section>
}

export function Pilot({ english }: { english: boolean }) {
  const [en, setEn] = useState(english)
  const t: Translate = (zh, eng) => en ? eng : zh
  const [page, setPage] = useState<'welcome' | 'ready' | 'round' | 'between' | 'results'>('welcome')
  const [trials, setTrials] = useState<Trial[]>(single)
  const [start, setStart] = useState<Start>(null)
  const [runs, setRuns] = useState<Outcome[]>([])
  const [practiced, setPracticed] = useState(false)
  const [pairsStarted, setPairsStarted] = useState(0)
  const [independent, setIndependent] = useState(false)
  const main = useRef<HTMLElement>(null)
  const feedbackTitle = useRef<HTMLHeadingElement>(null)
  const paired = trials.length === 2
  const assessment = paired ? assess(runs, independent, pairsStarted > 1) : undefined
  const copies = usePreviewCopy(page, en)
  const next = trials[runs.length]

  function language(value: boolean) {
    const hash = value ? '#pilot-en' : '#pilot'
    if (window.location.hash !== hash) {
      try { window.history.replaceState(null, '', hash) }
      catch { window.location.hash = hash }
    }
    setEn(value)
  }

  useEffect(() => {
    document.title = en ? 'Court closure drill · Fixture Rescue' : '封场改排试用 · 赛程应变台'
    document.documentElement.lang = en ? 'en' : 'zh-CN'
  }, [en])
  useEffect(() => {
    window.scrollTo(0, 0)
    main.current?.focus({ preventScroll: true })
  }, [page])
  function begin(sequence: Trial[], timed = true) {
    setTrials(sequence)
    if (page !== 'between') setRuns([])
    if (sequence === single) setPracticed(true)
    else if (page === 'ready') setPairsStarted(n => n + 1)
    setStart(timed ? now() : null)
    setPage('round')
  }
  function finish(run: Outcome) {
    setRuns([...runs, run])
    setPage(runs.length + 1 < trials.length ? 'between' : 'results')
  }
  function home() {
    setTrials(single)
    setRuns([])
    setIndependent(false)
    setPage('welcome')
  }
  function showFeedback() {
    // Keep the language-specific trial URL when jumping within results.
    feedbackTitle.current?.focus({ preventScroll: true })
    feedbackTitle.current?.scrollIntoView({ block: 'start' })
  }
  return <div className="fp">
    <header className="mast"><div className="fp-wrap">
      <div className="brand"><Mark/><span>{t('赛程应变台', 'Fixture Rescue')}</span></div>
      <div className="seg" role="group" aria-label="语言 / Language">
        <button lang="zh-CN" aria-pressed={!en} onClick={() => language(false)}>中文</button>
        <button lang="en" aria-pressed={en} onClick={() => language(true)}>English</button>
      </div>
    </div></header>
    <main ref={main} className="fp-wrap" tabIndex={-1}>
      {page === 'welcome' && <>
        <div className="fp-lead">
          <div className="fp-kicker">{t('赛务试用　/　虚构小组赛', 'Organizer trial　/　Fictional group stage')}</div>
          <h1>{t('临时封场，谁得改行程？', 'One court closes. Who needs to move?')}</h1>
          <p>{t('赛表已发，开赛前场地积水。试着保住已锁定的比赛，核对改排，再找齐需要通知的队伍和裁判。',
            'The schedule is out, but a court is flooded. Protect locked games, review the changes and identify every team and referee who needs an update.')}</p>
          <Privacy t={t}/>
        </div>
        <div className="fp-columns fp-options">
          <section className="fp-card">
            <div className="fp-kicker">{t('先试一题　·　约 3 分钟', 'One task　·　About 3 min')}</div>
            <h2>{t('五场比赛，试一次完整交接', 'Try a five-game schedule')}</h2>
            <p>{t('自带赛表，点一下生成方案和草稿。计时只在本页进行。可以改错，随时能结束。', 'Generate a plan and drafts from a prepared schedule. Timing stays on this page. Correct mistakes or stop at any time.')}</p>
            <div className="fp-actions">
              <button className="btn primary" onClick={() => begin(single)}>{t('开始单题并计时', 'Start timed task')}<ArrowRight/></button>
              <button className="link" onClick={() => begin(single, false)}>{t('不计时试试', 'Try without timing')}</button>
            </div>
          </section>
          <section className="fp-card">
            <div className="fp-kicker">{t('自愿对照　·　约 6–10 分钟', 'Optional comparison　·　6–10 min')}</div>
            <h2>{t('手排和工具，哪种更顺手？', 'Manual or assisted?')}</h2>
            <p>{t('另有两份赛表，随机决定用哪种方法先做哪一题。只比较这一步的用时。', 'Two different prepared schedules, in random order. Compare only the rescheduling and review step.')}</p>
            <button className="btn" onClick={() => setPage('ready')}><Timer/>{t('查看对照说明', 'How the comparison works')}</button>
          </section>
        </div>
        <div className="fp-links">
          <button className="link" onClick={() => setPage('results')}>{t('暂不试用，留下原因', 'Skip the task and share why')}</button>
          <a className="link" target="_blank" rel="noreferrer" href="#demo=aberdeen-delay">{t('打开完整工作台', 'Full workbench (Chinese)')}<ArrowUpRight size={16}/></a>
        </div>
      </>}

      {page === 'ready' && <section className="fp-card fp-focus">
        <h1>{t('两题独立计时，每题 4 分钟', 'Two tasks, 4 minutes each')}</h1>
        <p>{t('两边都从看到赛表开始，到改排和通知对象核对通过为止，修正也计时。手排题直接在表内选新时段，工具题用生成的方案和草稿。两题都要自己勾选通知对象。',
          'Each clock runs from seeing the fixtures through a successful schedule and recipient check, including corrections. Edit slots by hand for one task. Use generated changes and drafts for the other. Choose recipients yourself in both.')}</p>
        <p>{t('请独立在本页完成，不查答案。两题间可以休息。切走页面、计时中断或超时后仍可练习，用时不比较。第二题结束前不展示第一题的答案。',
          'Work independently on this page without looking up solutions. Rest between tasks. Leaving the page, interruptions or overtime exclude a comparison. Results stay hidden until you finish or stop.')}</p>
        {!!runs.length && <p>{t('开始第一题会清空单题结果和反馈预览。', 'Starting the first task clears your earlier result and feedback preview.')}</p>}
        <div className="fp-actions">
          <button className="btn primary" onClick={() => begin(pair())}>{t('开始第一题并计时', 'Start first timed task')}</button>
          <button className="link" onClick={() => setPage(runs.length ? 'results' : 'welcome')}>
            {runs.length ? t('返回单题结果', 'Back to results') : t('返回', 'Back')}
          </button>
        </div>
      </section>}
      {page === 'round' && <Round trial={next} index={runs.length} start={start} finish={finish} t={t}/>}
      {page === 'between' && <section className="fp-card fp-focus">
        <h1>{t('第一题已结束，休息一下', 'First task over. Take a break.')}</h1>
        <p>{t('现在不计时。下一题是另一份赛表，', 'The clock is off. The next task uses fresh fixtures. ')}
          {next.method === 'tool' ? t('请用工具生成方案。', 'Generate a proposal with the tool.') : t('请在表内手工改排。', 'Reschedule by hand on the page.')}</p>
        <div className="fp-actions">
          <button className="btn primary" onClick={() => begin(trials)}>{t('开始第二题并计时', 'Start second timed task')}</button>
          <button className="link" onClick={() => setPage('results')}>{t('到此结束', 'Finish here')}</button>
        </div>
      </section>}
      {/* Keep the preview and optional answers while reading the comparison instructions. */}
      {(page === 'results' || (page === 'ready' && runs.length > 0)) && <div hidden={page === 'ready'}>
        <div className="fp-actions fp-result-heading">
          <h1>{runs.every(r => r.status === 'finished') && runs.length === trials.length
            ? t('改排和通知对象都已核对', 'Schedule and recipients checked')
            : t('已结束，可以直接离开', 'All done. You can leave now.')}</h1>
          <button className="btn tint" onClick={showFeedback}>{t('自愿反馈', 'Optional feedback')}<ArrowDown aria-hidden="true"/></button>
        </div>
        <div className="fp-columns">{runs.map(r => <Result key={r.id} t={t} run={r}/>)}</div>
        {assessment !== undefined && <Comparison assessment={assessment} set={setIndependent} t={t}/>}
        <div className="fp-links">
          {!paired && !!runs.length && <button className="link" onClick={() => setPage('ready')}>{t('再试两题，对照手排与工具', 'Compare manual and assisted tasks')}<ArrowRight size={16}/></button>}
          <button className="link" onClick={home}>{t('清空本次结果并返回首页', 'Clear results and return to start')}</button>
        </div>
        <Feedback titleRef={feedbackTitle} runs={runs} assessment={assessment} practiced={practiced} t={t} copies={copies}/>
      </div>}
      {(page === 'welcome' || page === 'results') && <Replay key={page} t={t} copies={copies}/>}
    </main>
  </div>
}
