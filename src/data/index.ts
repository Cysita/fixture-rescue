import type { Example, Scenario } from '../contract'
import project from './aberdeen-2024.json' with { type: 'json' }
import doubles from './doubles-96.json' with { type: 'json' }
import raleighProject from './raleigh-2023.json' with { type: 'json' }

// The JSON file is also a standalone import. See README.md for the separate
// CC BY-SA 4.0 data attribution and the official draw-by-draw cross-check.
function aberdeen(delay: 0 | 30): Example {
  const scenario = structuredClone(project) as Scenario
  scenario.rules.maxDelay = delay
  return {
    id: delay ? 'aberdeen-delay' : 'aberdeen-fixed',
    title: delay ? '冰壶世锦赛 · 可晚半小时' : '冰壶世锦赛 · 只准换道',
    description: delay
      ? '16:00 同时封 B、F 两道。A 道未排比赛，F 道半小时后恢复。能否保住晚场？'
      : '同一次封道，所有队伍必须按原时刻开赛。合并各组后，还缺几条冰道？',
    kind: 'real',
    expected: delay ? 'feasible' : 'infeasible',
    source: {
      title: '英文维基百科贡献者 · 2024 世界混合冰壶锦标赛（改编，CC BY-SA 4.0）',
      url: 'https://en.wikipedia.org/wiki/Special:PermanentLink/1288611693#Draw_5',
    },
    assumptions: [
      '2024 年 10 月 13 日阿伯丁当地时间，第 5–8 轮共 23 场已逐场对照世界冰壶联合会档案。场次号由原轮次和冰道组成。',
      '假设 15:30 前开赛的场次不动，A 道获准使用，每场占冰含周转 180 分钟，23:00 前结束。',
      '封道与调度权限均为假设。只试算队级安排，未核实人员、休息、开放时间及转播承诺。',
    ],
    scenario,
  }
}

const full: Example = {
  id: 'doubles-96',
  title: '双馆双打 · 96 场',
  description: '两片场地停用三小时。比较按时结束、少改场次和少影响人的安排，核对分人通知。',
  kind: 'synthetic',
  expected: 'feasible',
  assumptions: [
    '合成演练，共 64 对选手。112 名选手中有 16 人兼项，另有 16 名裁判。',
    '每场 25 分钟，选手休息 25 分钟，跨馆另加 15 分钟。裁判随场次走，只需留出通行时间。',
    '10:30 前开赛的 36 场和 M096 不动。目标 14:55 完赛，模拟批准最晚用到 16:25。',
  ],
  scenario: structuredClone(doubles) as Scenario,
}

// A short drill using two pools and two rounds. Isolate one possible
// crossover by giving T51 its own second player instead of P038.
function identityDrill(): Example {
  const s = structuredClone(full.scenario)
  const ids = new Set(['M025', 'M026', 'M027', 'M028', 'M073', 'M074', 'M075', 'M076'])
  s.title = '双打兼项 · 同名核对演练'
  s.matches = s.matches.filter(m => ids.has(m.id))
  for (const m of s.matches) {
    if (m.event === '双打乙') {
      m.resourceIds = m.resourceIds.map(id => id === 'P038' ? 'P102' : id === 'P034' ? 'P034-B' : id)
    }
  }
  const active = new Set(s.matches.flatMap(m => m.resourceIds))
  s.resources = s.resources.filter(r => active.has(r.id))
  s.resources.find(r => r.id === 'P034')!.name = '小北'
  s.resources.push(
    { id: 'P034-B', name: '小北', kind: 'player', rest: 25 },
    { id: 'P102', name: 'P102', kind: 'player', rest: 25 },
  )
  s.courts = s.courts.filter(c => ['A1', 'A2', 'B1', 'B2'].includes(c.id))
  for (const c of s.courts) c.windows = [{ start: 510, end: 745 }]
  for (const c of s.closures) c.end = 660
  s.rules = { ...s.rules, deadline: 715, extension: 30, maxDelay: 30, keepPlayerOrder: true }
  s.issues = [
    { code: 'identity', severity: 'gap', resourceIds: ['P034', 'P034-B'],
      message: '两张报名表都写了“小北”。请核对双打甲与双打乙的选手编号。' },
    { code: 'synthetic', severity: 'note', message: '合成演练。两馆和全部人员可用到 12:25，兼项须保持原顺序。' },
  ]
  return {
    id: 'doubles-identity',
    title: '双打兼项 · 两个小北',
    description: '09:55 在 A 馆打完，10:30 能赶去 B 馆吗？核对两个编号，看看另一场是否也要改。',
    kind: 'synthetic',
    expected: 'feasible',
    assumptions: [
      '合成演练，两个组共 8 场。10:30–11:00 封 A1 和 A2，B 馆有两片备用场。',
      '选手休息 25 分钟，跨馆再走 15 分钟。每场最多推迟 30 分钟，兼项保持原顺序。',
    ],
    scenario: s,
  }
}

const raleigh: Example = {
  id: 'raleigh-2023',
  title: '罗利垒球 · 跨日补赛',
  description: '周五 21:00，两场已过原开赛点。假设三场都确认未开赛，能否挪到周六？',
  kind: 'real',
  expected: 'feasible',
  source: {
    title: 'SSUSA · 2023 大西洋海岸锦标赛排期与修订公告',
    url: 'https://seniorsoftball.com/event/1826',
  },
  assumptions: [
    '公告把周五 3 号场的三场移至周六 1 号场，排在 11:00、12:30、14:00。实际起止未核实。',
    '假设现场逐场确认未开赛，周六只开放 11:00–15:30，每场预留 90 分钟。周五原时刻只作推迟基准。',
    '只复演这三场。试把 1 号场再封至周六 11:30（累计 35:00–35:30）。资料不全，不能生成通知。',
  ],
  scenario: structuredClone(raleighProject) as Scenario,
}

export const examples: Example[] = [aberdeen(30), aberdeen(0), identityDrill(), full, raleigh]
