import { strToU8, zipSync } from 'fflate'
import type { Download } from '../contract'

export type Sheet = {
  name: string
  columns: [string, number][] // label and width in Excel character units
  rows: string[][]
  highlight?: number
}

// Narrow writer for plain, filterable tables. Every cell (including an ID
// such as 0001, +1 or =1+1) is a literal string. No formula, URL or macro
// is ever emitted. All sheet and ZIP part names are internal constants.
const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const packageRel = 'http://schemas.openxmlformats.org/package/2006/relationships'
const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.'
const xml = (body: string) => strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + body)

function escape(text: string) {
  if (text.length > 32767) throw new Error('单元格超过 Excel 的 32767 字符限制，请缩短说明后再下载。')
  return text.replace(/_(?=x[0-9A-Fa-f]{4}_)/g, '_x005F_')
    .replace(/[\u0000-\u0008\u000b-\u001f\ufffe\uffff]/g, c => '_x' + c.charCodeAt(0).toString(16).padStart(4, '0') + '_')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

const styles = xml('<styleSheet xmlns="' + main + '">' +
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>' +
  '<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
  ['FF164B49', 'FFFFF2CE'].map(color => '<fill><patternFill patternType="solid"><fgColor rgb="' + color + '"/><bgColor indexed="64"/></patternFill></fill>').join('') +
  '</fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="3">' + [0, 2, 3].map(fill =>
    '<xf numFmtId="49" fontId="' + Number(fill === 2) + '" fillId="' + fill + '" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1">' +
    '<alignment vertical="center" wrapText="1"/></xf>').join('') +
  '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>')

function letter(index: number): string {
  return (index < 26 ? '' : letter(Math.floor(index / 26) - 1)) + String.fromCharCode(65 + index % 26)
}

function sheetData(sheet: Sheet) {
  const { rows, columns, highlight } = sheet
  const range = 'A1:' + letter(columns.length - 1) + (rows.length + 1)
  const content = [columns.map(c => c[0]), ...rows].map((row, i) => {
    let lines = 1
    const data = row.map((v, j) => {
      const width = columns[j][1] - 2
      lines = Math.max(lines, v.split('\n').reduce((n, s) => n + Math.max(1, Math.ceil(s.replace(/[^\x00-\x7f]/gu, 'xx').length / width)), 0))
      const style = i === 0 ? 1 : j === highlight ? 2 : 0
      return '<c r="' + letter(j) + (i + 1) + '" s="' + style + '" t="inlineStr"><is><t xml:space="preserve">' + escape(v) + '</t></is></c>'
    }).join('')
    const height = Math.min(405, 7 + lines * 18)
    return '<row r="' + (i + 1) + '" ht="' + height + '" customHeight="1">' + data + '</row>'
  }).join('')
  const widths = columns.map(([, w], j) => '<col min="' + (j + 1) + '" max="' + (j + 1) + '" width="' + w + '" style="0" customWidth="1"/>').join('')
  return xml('<worksheet xmlns="' + main + '"><dimension ref="' + range + '"/>' +
    '<sheetViews><sheetView workbookViewId="0"><pane xSplit="1" ySplit="1" topLeftCell="B2" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>' +
    '<cols>' + widths + '</cols><sheetData>' + content + '</sheetData><autoFilter ref="' + range + '"/></worksheet>')
}

export function spreadsheet(filename: string, sheets: Sheet[]): Download {
  const files: Record<string, Uint8Array> = {}
  let list = '', relationships = '', overrides = ''
  for (const [i, sheet] of sheets.entries()) {
    const id = i + 1
    const part = 'worksheets/sheet' + id + '.xml'
    files['xl/' + part] = sheetData(sheet)
    list += '<sheet name="' + escape(sheet.name) + '" sheetId="' + id + '" r:id="rId' + id + '"/>'
    relationships += '<Relationship Id="rId' + id + '" Type="' + rel + '/worksheet" Target="' + part + '"/>'
    overrides += '<Override PartName="/xl/' + part + '" ContentType="' + type + 'worksheet+xml"/>'
  }
  files['xl/styles.xml'] = styles
  files['xl/workbook.xml'] = xml('<workbook xmlns="' + main + '" xmlns:r="' + rel + '"><sheets>' + list + '</sheets></workbook>')
  files['_rels/.rels'] = xml('<Relationships xmlns="' + packageRel + '"><Relationship Id="rId1" Type="' + rel + '/officeDocument" Target="xl/workbook.xml"/></Relationships>')
  files['xl/_rels/workbook.xml.rels'] = xml('<Relationships xmlns="' + packageRel + '">' + relationships +
    '<Relationship Id="styles" Type="' + rel + '/styles" Target="styles.xml"/></Relationships>')
  files['[Content_Types].xml'] = xml('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="' + type + 'sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="' + type + 'styles+xml"/>' +
    overrides + '</Types>')
  return { filename: filename + '.xlsx', mime: type + 'sheet', content: zipSync(files, { level: 5 }) }
}
