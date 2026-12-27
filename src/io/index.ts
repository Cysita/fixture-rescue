import type { ImportSchedule } from '../contract'
import { importPkubaTables } from '../adapters/pkuba'
import { issue } from './columns'
import { project } from './project'
import { schedule } from './schedule'
import { TableError, decode, delimited, workbook } from './tables'

export { drafts, exportFile } from './export'

export const importSchedule: ImportSchedule = async (content, filename, options = {}) => {
  try {
    if (content.length > 8 * 1024 * 1024) throw new TableError('文件过大，请只保留排期相关内容（最多 8 MB）。')
    if (/\.(?:xls|xlsm|xlsb|ods)$/i.test(filename)) throw new TableError('请将工作簿另存为无宏 XLSX 或 CSV 后再导入。')
    if (/\.xlsx$/i.test(filename) || (content[0] === 80 && content[1] === 75 && content[2] === 3 && content[3] === 4)) {
      if (typeof content === 'string') throw new TableError('请选择原始 XLSX 文件，或粘贴单元格内容。')
      // The adapter exposes the same recognition on parsed rows. Parse the
      // bounded workbook once and fall back to ordinary tabular import.
      const tables = await workbook(content)
      return importPkubaTables(tables, options) ?? schedule(tables, options)
    }
    const text = (typeof content === 'string' ? content : decode(content)).replace(/^\uFEFF/, '')
    if (/\.json$/i.test(filename) || /^\s*\{/.test(text)) return project(text)
    return schedule([delimited(text)], options)
  } catch (e) {
    const message = e instanceof TableError || (e instanceof Error && e.constructor === Error)
      ? e.message : '不能识别文件内容，请另存为 UTF-8 CSV 或 XLSX。'
    return { issues: [issue(message, e instanceof TableError ? e.row : undefined, '', 'import')] }
  }
}
