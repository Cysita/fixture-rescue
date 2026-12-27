import Papa from 'papaparse'
import { unzipSync } from 'fflate'
import type { Cell } from 'read-excel-file/universal-single-thread'

// Bounds are applied before the spreadsheet reader expands sparse cells.
const maxRows = 10000
const maxColumns = 256
const maxCells = 500000

export class TableError extends Error {
  constructor(message: string, readonly row?: number) {
    super(message)
  }
}

export type Row = { number: number; cells: string[]; merged?: Map<number, string> }
export type Table = { sheet: string; rows: Row[] }

export function decode(data: Uint8Array) {
  const bom = data[0] * 256 + data[1]
  const encoding = bom === 0xfffe ? 'utf-16le' : bom === 0xfeff ? 'utf-16be' : 'utf-8'
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(data)
  } catch {
    // Windows Excel's legacy simplified Chinese CSV often has no BOM.
    return new TextDecoder('gb18030', { fatal: true }).decode(data)
  }
}

export function delimited(input: string): Table {
  const text = input.replace(/\r\n?/g, '\n')
  if (text.includes('\0')) throw new TableError('文本编码无法识别，请另存为 UTF-8 CSV 或 XLSX。')
  const hint = /^sep=([,;\t])\n/i.exec(text)
  const source = text.slice(hint?.[0].length ?? 0)
  const rows: Row[] = []
  let line = hint ? 2 : 1
  let previous = 0
  let count = 0
  Papa.parse<string[]>(source, {
    delimiter: hint?.[1],
    delimitersToGuess: ['\t', ',', ';', '|'],
    newline: '\n',
    dynamicTyping: false,
    step(result) {
      const { data, errors, meta } = result
      if (errors.some(e => e.type === 'Quotes')) throw new TableError('引号未闭合或位置不正确，请检查该行的双引号。', line)
      count += data.length
      if (rows.length >= maxRows || data.length > maxColumns || count > maxCells) {
        throw new TableError('表格过大，请只保留排期相关行列。', line)
      }
      rows.push({ number: line, cells: data.map(c => c.trim()) })
      for (let i = previous; i < meta.cursor; i++) if (source[i] === '\n') line++
      previous = meta.cursor
    },
  })
  return { sheet: '', rows }
}

// Excel direct formatting links c@s -> cellXfs/xf@fontId -> fonts/font.
// A value-only reader otherwise makes an obsolete game look current.
// This checks ordinary static formatting, not conditional or rich-text styles.
function struckStyles(part?: Uint8Array): Set<number> {
  const ids = new Set<number>()
  if (!part) return ids
  const xml = new TextDecoder().decode(part).replace(/(<\/?)[\w.-]+:/g, '$1')
  const fontBlock = /<fonts\b[^>]*>([\s\S]*?)<\/fonts>/.exec(xml)?.[1] ?? ''
  const formatBlock = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml)?.[1] ?? ''
  const struck = [...fontBlock.matchAll(/<font\b[^>]*?(?:\/>|>[\s\S]*?<\/font>)/g)].map(([font]) => {
    const strike = /<strike\b[^>]*>/.exec(font)?.[0]
    return strike && !/\bval\s*=\s*["'](?:0|false|off)["']/i.test(strike)
  })
  let index = 0
  for (const [xf] of formatBlock.matchAll(/<xf\b[^>]*>/g)) {
    const font = /\bfontId\s*=\s*["'](\d+)["']/.exec(xf)
    if (struck[font ? +font[1] : 0]) ids.add(index)
    index++
  }
  return ids
}

function checkWorkbook(input: Uint8Array) {
  let size = 0
  let entries = 0
  let cells = 0
  const names = new Set<string>()
  const parts = unzipSync(input, {
    filter(file) {
      if (++entries > 1000 || names.has(file.name)) throw new TableError('工作簿条目重复或过多。')
      names.add(file.name)
      if (!/\.xml(?:\.rels)?$/.test(file.name)) return false
      if ((size += file.originalSize) > 24 * 1024 * 1024) throw new TableError('工作簿内容过大，请只保留排期工作表。')
      return true
    },
  })
  const struck = struckStyles(parts['xl/styles.xml'])
  const obsolete: string[] = []
  let firstStrike: number | undefined
  for (const [name, data] of Object.entries(parts)) {
    const xml = new TextDecoder('utf-8', { fatal: true }).decode(data)
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new TableError('不支持带自定义实体的工作簿。')
    if (!xml.includes('sheetData')) continue
    let height = 0
    let width = 0
    let col = 0
    let row = 0
    let rowStyle = 0
    const affected = new Set<number>()
    // Guard both explicit cell addresses and implicit, sequential coordinates.
    for (const tag of xml.matchAll(/<(?:[\w.-]+:)?(row|c)(?=[\s/>])([^>]*)>/g)) {
      const coord = /(?:^|\s)r\s*=\s*["']([^'"]*)["']/.exec(tag[2])?.[1]
      const isRow = tag[1] === 'row'
      const style = /(?:^|\s)s\s*=\s*["'](\d+)["']/.exec(tag[2])?.[1]
      if (coord != null && !(isRow ? /^\d+$/ : /^[A-Z]+\d+$/).test(coord)) {
        throw new TableError('工作表行列编号异常，请重新另存为 XLSX。')
      }
      if (isRow) {
        rowStyle = Number(style || 0)
        row = coord ? +coord : row + 1
        col = 0
      } else if (coord) {
        col = 0
        for (const letter of coord.match(/^[A-Z]+/)![0]) col = 26 * col + letter.charCodeAt(0) - 64
        row = +coord.slice(coord.search(/\d/))
      } else col++
      if (!isRow && struck.has(style ? +style : rowStyle) && !tag[2].endsWith('/')) {
        affected.add(row)
        firstStrike ??= row
      }
      height = Math.max(height, row)
      width = Math.max(width, col)
      if (width > maxColumns || height > maxRows || cells + width * height > maxCells) {
        throw new TableError('工作表范围过大，请复制实际排期区域到新工作簿后重试。')
      }
    }
    cells += height * width
    if (affected.size) obsolete.push(name.split('/').pop() + ' 第 ' + [...affected].join('、') + ' 行')
    // A cell without a cached result can be dropped by a values-only reader.
    // Never silently substitute a stale result or a blank for a formula.
    const formula = /<(?:[\w.-]+:)?f(?=[\s/>])/.exec(xml)
    if (formula) {
      const address = xml.slice(0, formula.index).match(/<c\b[^>]*\br="([A-Z]+(\d+))"[^>]*>\s*$/)
      const where = address ? '（' + name.split('/').pop() + '，' + address[1] + '）' : ''
      throw new TableError('工作簿含公式' + where + '。请把排期区域复制到空白表并选择「粘贴为值」。', address ? +address[2] : undefined)
    }
  }
  if (obsolete.length) {
    throw new TableError('检测到删除线（' + obsolete.join('，') +
      '）。旧排期可能仍有单元格值。请核对原件，仅将现行场次复制到新工作簿后再导入。', firstStrike)
  }
}

function formatCell(cell: Cell, row: number): string {
  const { value, format } = cell
  if (cell.formula != null) throw new TableError('含公式，请先粘贴为值。', row)
  if (value == null) return ''
  if (value instanceof Date) {
    const iso = value.toISOString()
    const date = iso.slice(0, 10)
    const time = iso.slice(11, 19)
    if (value.getUTCMilliseconds()) throw new TableError('时刻包含小数秒，请使用整分钟。', row)
    return (date === '1899-12-31' || date === '1904-01-01' ? '' : date + ' ') + time
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || Math.abs(value) >= 1e15) throw new TableError('数字可能已丢失精度，请将长编号在源表中改为文本。', row)
    // Example: Excel's number 7 displayed with format "0000" is ID 0007.
    const zeroMask = format?.split(';')[0]
    if (zeroMask && /^0{2,100}$/.test(zeroMask) && Number.isInteger(value)) return String(value).padStart(zeroMask.length, '0')
  }
  return String(value).trim()
}

export async function workbook(input: Uint8Array): Promise<Table[]> {
  try {
    checkWorkbook(input)
    const { default: readExcel } = await import('read-excel-file/universal-single-thread')
    const detail = await readExcel(input, { detailed: true })
    if (!detail.length) throw new TableError('工作簿中没有工作表。')
    return detail.map(({ sheet, cells, mergedCells }) => {
      const rows: Row[] = cells.map((r, i) => ({ number: i + 1, cells: r.map(c => formatCell(c, i + 1)) }))
      // Only date, venue, start and grouping columns may inherit a vertical merge.
      for (const [[top, left], [bottom, right]] of mergedCells) {
        const value = rows[top - 1]?.cells[left - 1]
        if (!value || left !== right) continue
        for (let i = top; i < Math.min(bottom, rows.length); i++) {
          const row = rows[i]
          row.merged ??= new Map()
          row.merged.set(left - 1, value)
        }
      }
      return { sheet, rows }
    })
  } catch (e) {
    if (e instanceof TableError) throw e
    throw new TableError('无法读取 XLSX，请检查文件是否完整、未加密，或将排期另存为 CSV。')
  }
}
