import type { Report, ReportRow } from './report.js'

/**
 * RFC 4180. The byte order mark makes Excel read the text as UTF-8. Text that a
 * spreadsheet would run as a formula gets an apostrophe, because titles and file
 * names can come from documents other people wrote.
 */
export function toCsv(header: string[], rows: Array<Array<string | number | null | undefined>>): string {
  const cell = (value: string | number | null | undefined) => {
    const raw = value == null ? '' : String(value)
    const text = typeof value === 'string' && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw
    return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
  }
  return `\ufeff${[header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`
}

export function reportCsv(report: Report): string {
  const columns: Array<[string, (r: ReportRow) => string | number | null | undefined]> = [
    ['Service ID', (r) => r.taskId],
    ['Service date', (r) => r.serviceDate],
    ['Date quality', (r) => r.dateQuality],
    ['Task', (r) => r.title],
    ['Description', (r) => r.description],
    ['Category', (r) => r.category],
    ['Target', (r) => r.target],
    ['Target type', (r) => r.targetKind],
    ['Meter', (r) => r.meter],
    ['Meter reading', (r) => r.physicalReading],
    ['Cumulative usage', (r) => r.cumulativeReading],
    ['Meter unit', (r) => r.readingUnit],
    ['Reading quality', (r) => r.readingQuality],
    ['Second meter', (r) => r.secondMeter],
    ['Second meter reading', (r) => r.secondPhysicalReading],
    ['Second cumulative usage', (r) => r.secondCumulativeReading],
    ['Second meter unit', (r) => r.secondReadingUnit]
  ]
  if (report.has('assignees')) columns.push(['Assignee', (r) => r.assignee])
  if (report.has('performers')) columns.push(['Performed by', (r) => r.performer])
  if (report.has('costs')) columns.push(['Cost', (r) => r.cost], ['Currency', (r) => r.currency])
  if (report.has('notes')) columns.push(['Task notes', (r) => r.notes], ['Service notes', (r) => r.serviceNotes])
  columns.push(
    ['Documents', (r) => r.documents.map((d) => d.title).join('; ')],
    ['Document IDs', (r) => r.documents.map((d) => d.documentId).join('; ')],
    ['Recorded at', (r) => r.recordedAt]
  )
  // Without the amount, so that nobody adds it up once for each step (D121).
  if (report.has('costs')) columns.push(['Part of a job with a cost', (r) => (r.costedJob === 'notIncluded' ? 'yes, not in this file' : r.costedJob ? 'yes' : null)])
  return toCsv(
    columns.map(([name]) => name),
    report.rows.map((r) => columns.map(([, value]) => value(r)))
  )
}
