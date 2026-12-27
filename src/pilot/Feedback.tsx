import { useEffect, useRef, useState, type RefObject } from 'react'
import { Copy, ExternalLink, ShieldCheck } from 'lucide-react'
import { summary } from './session'
import type { Assessment, Outcome, Translate } from './session'

const discussion = 'https://github.com/Cysita/fixture-rescue/issues/1'

export function Privacy({ t }: { t: Translate }) {
  return <p className="fp-privacy"><ShieldCheck size={19}/><span>{t(
    '只在本页处理，无须上传。反馈自愿，应用不会发送。若自行在 GitHub 公开回复，会显示账号。请勿附地点、队名、人员、联系方式、文件、截图或赛程。',
    'Runs on this page. No uploads. Sharing is optional and never automatic. A public GitHub comment shows your account. Omit locations, names, teams, contacts, files, screenshots and schedules.'
  )}</span></p>
}

// One status for both previews. Never read the system clipboard or write
// anything except the displayed text in direct response to a button click.
export function usePreviewCopy(page: string, en: boolean) {
  const [last, setLast] = useState<{ text: string; state: 'pending' | 'copied' | 'manual' }>()
  useEffect(() => setLast(undefined), [page, en])
  async function copy(text: string, field: HTMLTextAreaElement | null) {
    if (!field || field.value !== text || last?.state === 'pending') return
    const pending = { text, state: 'pending' as const }
    setLast(pending)
    let state: 'copied' | 'manual'
    try {
      await navigator.clipboard.writeText(text)
      state = 'copied'
    } catch {
      state = 'manual'
    }
    const current = field.isConnected && field.value === text
    if (current && state === 'manual') field.select()
    setLast(prev => prev !== pending ? prev : current ? { text, state } : undefined)
  }
  return { last, copy }
}

type Copies = ReturnType<typeof usePreviewCopy>

function CopyPreview({ text, t, copies, replay = false }: { text: string; t: Translate; copies: Copies; replay?: boolean }) {
  const preview = useRef<HTMLTextAreaElement>(null)
  const state = copies.last?.text === text ? copies.last.state : undefined
  return <>
    <textarea readOnly value={text} ref={preview} rows={Math.min(10, text.split('\n').length + 3)}
      aria-label={replay ? t('回放记录模板', 'Replay template') : t('反馈预览', 'Feedback preview')} spellCheck={false}/>
    <div className="fp-actions">
      <button className="btn primary" disabled={copies.last?.state === 'pending'}
        onClick={() => copies.copy(text, preview.current)}><Copy/>{state === 'copied' ? t('已复制', 'Copied') :
        replay ? t('复制回放模板', 'Copy replay template') : t('复制这段文字', 'Copy preview')}</button>
      <a className="link" href={discussion} target="_blank" rel="noreferrer">{t('前往 GitHub 自行回复', 'Reply on GitHub')}<ExternalLink size={15}/></a>
    </div>
    {state === 'manual' && <p role="status">{t('浏览器未允许复制，请手动复制上方文字。', 'Copy unavailable. Select and copy the text above.')}</p>}
  </>
}

export function Feedback({ titleRef, t, runs, assessment, practiced, copies }: {
  titleRef: RefObject<HTMLHeadingElement>
  t: Translate; runs: Outcome[]; assessment?: Assessment; practiced: boolean; copies: Copies
}) {
  const [role, setRole] = useState(0)
  const [usual, setUsual] = useState(0)
  const [friction, setFriction] = useState(0)
  const [reuse, setReuse] = useState(0)
  const fields = [
    { label: t('负责过临场改排吗？', 'Have you managed schedule changes at an event?'), value: role, set: setRole,
      options: [t('负责过', 'Yes'), t('没有', 'No')] },
    ...(role === 1 ? [{ label: t('平时怎么改排？', 'Usual method'), value: usual, set: setUsual,
      options: [t('表格', 'Spreadsheet'), t('纸笔或白板', 'Paper or whiteboard'), t('赛事软件', 'Event software'), t('其他', 'Other')] }] : []),
    { label: t('哪一步最费事？', 'Biggest difficulty'), value: friction, set: setFriction,
      options: [t('都顺手', 'None'), t('没时间', 'No time'), t('看懂规则', 'Rules'), t('调整场次', 'Moving games'),
        t('核对变更', 'Reviewing changes'), t('找齐通知对象', 'Recipients'), t('操作或报错', 'Controls or error'),
        t('不适合我的比赛', 'Not a fit'), t('其他', 'Other')] },
    { label: t('以后愿意用吗？', 'Would you use it again?'), value: reuse, set: setReuse,
      options: [t('愿意', 'Yes'), t('不确定', 'Unsure'), t('不愿意', 'No')] },
  ]
  const extras = fields.filter(f => f.value).map(f => f.label + ' ' + f.options[f.value - 1])
  const text = [summary(t, runs, assessment, practiced), ...extras].join('\n')
  return <section className="fp-card fp-feedback">
    <h2 ref={titleRef} tabIndex={-1}>{t('反馈预览（选填）', 'Feedback preview (optional)')}</h2>
    <p>{t('没有 GitHub 账号？可以只告诉发来链接的人哪一步最费事，请对方征得你同意再公开转述。',
      'No GitHub account? You can tell the sender what was hardest. Ask them to get your consent before posting it publicly.')}</p>
    <div className="fp-fields">
      {fields.map(({ label, options, value, set }, i) => <label key={i}>{label}
        <select value={value} onChange={e => set(e.target.selectedIndex)}>
          <option value={0}>{t('跳过', 'Skip')}</option>
          {options.map((option, j) => <option key={j} value={j + 1}>{option}</option>)}
        </select>
      </label>)}
    </div>
    <Privacy t={t}/>
    <CopyPreview text={text} t={t} copies={copies}/>
  </section>
}

export function Replay({ t, copies }: { t: Translate; copies: Copies }) {
  return <details className="fp-card fp-replay">
    <summary>{t('有过临场改排经历？如何用旧表在本地回放', 'Already handled a closure? Replay it locally')}</summary>
    <ol>
      <li>{t('选最近一次封场。用改排前的版本和当时已知的条件，在离线工作台操作，先给队伍和人员换代号。不要上传。', 'Choose a recent closure. Work offline with the original schedule and only the constraints known then. Replace names with codes. Do not upload anything.')}</li>
      <li>{t('从接到变更并开始处理算起。分别记录学习、整理原表和规则、改排、核对、修正、回填和准备通知。合计所有工作人员的人分钟，等待另记。', 'Start when work on the change begins. Sum staff minutes for learning, setup, rescheduling, checking, corrections, updating the master sheet and drafting notices. Record waits separately.')}</li>
      <li>{t('两边都以排期、变更单和通知草稿可核准为止，不含发送和等回复。核查场次、封场、锁定、休息转场、冲突、通知和表外承诺。', 'Stop when the new schedule, changes and notices are ready for approval, before sending or waiting for replies. Check completeness, closures, locks, rest, travel, conflicts, notices and off-sheet promises.')}</li>
      <li>{t('如实保留超时、失败和改回手工的投入。已知答案、条件或质量不同、只有回忆估时或缺少原始记录时，仅作描述，不算节省。', 'Include failures, overtime and manual fallback. Describe known answers, mismatched conditions or quality, estimates from memory and missing records separately. Do not infer savings in those cases.')}</li>
    </ol>
    <p><a className="link" href="https://github.com/Cysita/fixture-rescue/releases/latest/download/Fixture-Rescue.html" target="_blank" rel="noreferrer">{t('下载离线工作台（中文）', 'Get the offline workbench (Chinese)')}<ExternalLink size={15}/></a>{' · '}
      <a className="link" href={'https://github.com/Cysita/fixture-rescue/blob/main/' + t('README.md', 'README.en.md')} target="_blank" rel="noreferrer">{t('使用说明', 'English guide')}</a></p>
    <p>{t('只需自留记录。若愿意反馈，复制模板后在本地只填总数和类别。', 'You can keep your notes private. To share, copy this template and fill in totals and categories locally.')}</p>
    <Privacy t={t}/>
    <CopyPreview t={t} copies={copies} replay text={t(
      '历史回放（自报）\n原工时来源（记录 / 估计 / 未知）｜是否已知答案\n原方法 / 工具各自的人分钟（学习、整理、处理、总计）｜等待分钟另记\n条件和质量是否相同｜有无放弃、补救或未解决的问题',
      'Historical replay (self-report)\nBaseline: recorded / estimated / unknown. Answer already known?\nUsual / tool staff minutes: learning, setup, handling, total. Waits separately.\nSame conditions and quality? Stopped, fallback or unresolved problems?'
    )}/>
  </details>
}
