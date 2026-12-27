import type { ImportOptions, Window } from '../contract'

// Dates here represent calendar labels. UTC arithmetic avoids local DST changes
// and offsets from the viewer's computer. No conversion of competition times.
const DAY = 86_400_000
const pad = (n: number) => String(n).padStart(2, '0')
const iso = (d: Date) => d.toISOString().slice(0, 10)
const day = (date: string) => Date.parse(date + 'T00:00:00Z') / DAY
export const dayOffset = (date: string, base: string) => date ? (day(date) - day(base)) * 1440 : 0

export function at(base: string, minute: number) {
  const date = base ? iso(new Date((day(base) + Math.floor(minute / 1440)) * DAY)) : ''
  const offset = date ? 0 : Math.floor(minute / 1440)
  const prefix = offset === 0 ? '' : offset === 1 ? '次日 ' : 'D+' + offset + ' '
  const time = prefix + pad(Math.floor(minute % 1440 / 60)) + ':' + pad(minute % 60)
  return { date, time, stamp: date ? date + ' ' + time : time }
}

export function calendar(value: string, order?: 'mdy' | 'dmy'): string {
  if (value === '') return ''
  value = value.normalize('NFKC').replace(/[T ]00:00(?::00)?$/, '')
  const suffix = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(value)
  if (suffix) {
    const a = +suffix[1], b = +suffix[2]
    if (!order && a <= 12 && b <= 12 && a !== b) {
      throw new Error('日期有歧义，请手动匹配「日期(月/日/年)」或「日期(日/月/年)」，也可改成 YYYY-MM-DD。')
    }
    const monthFirst = order ? order === 'mdy' : b > 12
    value = suffix[3] + '-' + pad(monthFirst ? a : b) + '-' + pad(monthFirst ? b : a)
  }
  const parts = /^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?$/.exec(value) || /^(\d{4})(\d\d)(\d\d)$/.exec(value)
  if (parts) {
    const date = parts[1] + '-' + pad(+parts[2]) + '-' + pad(+parts[3])
    if (+parts[1] >= 1900 && Number.isFinite(day(date)) && iso(new Date(day(date) * DAY)) === date) return date
  }
  // General-formatted contemporary Excel date serial, including pasted CSV.
  if (/^\d{5}$/.test(value)) return iso(new Date((+value - 25569) * DAY))
  throw new Error('日期无效，请使用实际存在的年月日，如 2026-08-10。')
}

function text(value: string) {
  return value.normalize('NFKC').trim().replace(/(\d)点半$/, '$1:30')
    .replace(/(\d)[时点](?=\d)/, '$1:').replace(/(\d)[时点]$/, '$1:00').replace(/分$/, '')
}

function fractional(value: number) {
  const minutes = value * 1440
  if (Math.abs(minutes - Math.round(minutes)) > 0.0001) throw new Error('时刻须精确到整分钟，请检查秒数。')
  return Math.round(minutes)
}

function clock(input: string): { date: string; minute: number } {
  let value = text(input)
  if (/^(?:\d{5}|0)?\.\d+$/.test(value) || /^(?:0|\d{5})$/.test(value)) {
    const n = +value
    return { date: n >= 1 ? calendar(String(Math.floor(n))) : '', minute: fractional(n % 1) }
  }
  let date = ''
  const full = /^(\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?)(?:[T\s]+|(?<=日))/.exec(value)
  if (full) {
    date = calendar(full[1])
    value = value.slice(full[0].length)
  }
  const next = /^(?:次日|翌日|次天|D\+(\d{1,6})\s+)\s*/i.exec(value)
  if (next) value = value.slice(next[0].length)
  const pieces = /^(上午|下午|晚上|中午|凌晨|[ap]m)?\s*(\d{1,3})(?::([0-5]?\d)(?::00(?:\.0+)?)?)?\s*([ap]m)?$/i.exec(
    value.replace(/^(\d{1,2})(\d\d)$/, '$1:$2'))
  if (!pieces || (pieces[1] && pieces[4])) throw new Error('时间无效，请使用 09:30、次日00:15 或带年月日的整分钟时刻。')
  const period = (pieces[1] || pieces[4] || '').toLowerCase()
  let hour = +pieces[2]
  if (period) {
    if (hour < 1 || hour > 12) throw new Error('上午、下午或 AM/PM 时刻的小时应在 1 到 12 之间。')
    hour = hour % 12 + (/下午|晚上|中午|pm/.test(period) ? 12 : 0)
  }
  if (next && hour >= 24) throw new Error('次日请配合 00:00 至 23:59 使用。')
  return { date, minute: (next ? Number(next[1] ?? 1) * 1440 : 0) + hour * 60 + Number(pieces[3] || 0) }
}

export function minutes(value: string, label: string): number {
  const raw = value.normalize('NFKC').trim().replace(/\s*(?:分钟|分|min(?:ute)?s?|m)$/i, '')
  if (/^\d+(?:\.0+)?$/.test(raw) && Number.isSafeInteger(+raw)) return +raw
  if (/^0?\.\d+$/.test(raw)) return fractional(+raw)
  if (/^\d{1,3}:[0-5]\d(?::00)?$/.test(raw)) return clock(raw).minute
  throw new Error(label + '请填写非负整数分钟。')
}

function splitRange(raw: string) {
  return raw.normalize('NFKC').split(/\s*(?:[~–—至到]|(?<=:\d\d)-|-(?=\s*\d{1,2}:))\s*/)
}

export function timing(row: { date: string; start: string; end: string; duration: string }, options: ImportOptions) {
  const [first, second, extra] = splitRange(row.start)
  if (!first || extra !== undefined || (second !== undefined && (!second || row.end))) {
    throw new Error('开始时间缺失或有多个结束时间，请每场单独填写。')
  }
  const start = clock(first)
  const date = calendar(row.date)
  if (date && start.date && date !== start.date) throw new Error('日期列与开始时间中的日期不一致。')
  const base = date || start.date || options.date || ''
  const provided = row.duration ? minutes(row.duration, '比赛时长') : undefined
  const endText = row.end || second
  let duration = provided ?? options.duration
  let overnight = false
  if (endText) {
    const end = clock(endText)
    if (!base && end.date) throw new Error('结束时间含日期，请同时提供开始日期。')
    let finish = dayOffset(end.date, base) + end.minute
    if (!end.date && finish < start.minute && finish < 1440) {
      finish += 1440
      overnight = true
      if (finish - start.minute > 720) throw new Error('结束早于开始，请检查时刻或用完整日期标明跨日。')
    }
    duration = finish - start.minute
    if (provided !== undefined && duration !== provided) throw new Error('时长与起止时间不一致。')
  }
  if (!Number.isSafeInteger(duration) || !duration || duration < 0) {
    throw new Error('请填写正整数时长（分钟）、结束时间，或指定统一时长。')
  }
  return { date: base, start: start.minute, duration, overnight }
}

export function windows(text: string, base: string): Window[] {
  return text.split(/[|;；、]/).map(range => {
    const [start, end, extra] = splitRange(range.trim())
    if (!start || !end || extra !== undefined) throw new Error('开放时段请填写 08:00-12:00|13:00-18:00。')
    const t = timing({ date: '', start, end, duration: '' }, { date: base })
    const minute = t.start + dayOffset(t.date, base)
    if (!Number.isSafeInteger(minute) || minute < 0) throw new Error('请检查开放时段的日期。')
    return { start: minute, end: minute + t.duration }
  })
}
