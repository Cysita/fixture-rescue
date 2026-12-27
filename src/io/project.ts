import type { ImportResult, Scenario } from '../contract'
import { validate } from '../verify'
import { issue } from './columns'

// Reject duplicate keys (even when differently escaped), prototype keys,
// and extra fields rather than accepting an invisible overwrite or exporting
// arbitrary attached data. The independent validator checks values and refs.
function parse(text: string): unknown {
  const value: unknown = JSON.parse(text)
  const keys: Set<string>[] = []
  for (const part of text.matchAll(/"(?:\\.|[^"\\])*"(?:\s*:)?|[{}\[\]]/g)) {
    const token = part[0]
    if (token === '{' || token === '[') {
      if (keys.length > 12) throw new Error('项目层级异常。')
      keys.push(new Set())
    } else if (token === '}' || token === ']') keys.pop()
    else if (token.endsWith(':')) {
      const name = JSON.parse(token.slice(0, -1))
      const seen = keys.at(-1)!
      if (seen.has(name)) throw new Error('项目中有重复属性，请确认只保留一个值。')
      seen.add(name)
    }
  }
  return value
}

function only(obj: unknown, keys: string): void {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('项目记录格式有误。')
  const allowed = new Set(keys.split(' '))
  if (Object.keys(obj).some(key => !allowed.has(key))) throw new Error('项目含未支持的字段，请只导入版本 1 的赛程项目。')
}

function checkFields(s: Scenario) {
  only(s, 'version title date timezone courts resources matches closures rules issues answers')
  only(s.rules, 'now step deadline extension maxDelay travel keepPlayerOrder preference')
  for (const c of s.courts) only(c, 'id name venue windows')
  for (const r of s.resources) only(r, 'id name kind rest windows')
  for (const x of [...s.courts, ...s.resources]) for (const w of x.windows ?? []) only(w, 'start end')
  for (const m of s.matches) only(m, 'id event group label start duration courtId resourceIds locked started unplayed allowedCourtIds after')
  for (const c of s.closures) only(c, 'start end courtId reason')
  for (const a of s.answers) only(a, 'questionId optionId summary')
  for (const i of s.issues) only(i, 'code severity message matchIds resourceIds courtId row')
}

export function project(text: string): ImportResult {
  try {
    const scenario = parse(text) as Scenario
    checkFields(scenario)
    const issues = validate(scenario)
    if (issues.some(i => i.severity === 'error')) return { issues }
    return { scenario, issues }
  } catch (e) {
    const message = e instanceof Error && e.constructor === Error ? e.message : '无法读取项目 JSON，请选择完整的版本 1 赛程项目。'
    return { issues: [issue(message, undefined, '', 'json')] }
  }
}

export function serialize(scenario: Scenario) {
  const text = JSON.stringify(scenario, null, 2)
  checkFields(JSON.parse(text))
  return text
}
