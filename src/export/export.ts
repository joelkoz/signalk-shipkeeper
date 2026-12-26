import type { Readable } from 'node:stream'
import type { Services } from '../service/services.js'
import { archive } from './archive.js'
import { reportCsv } from './csv.js'
import { reportPdf } from './pdf.js'
import { type ExportRequest, buildReport } from './report.js'

export interface Download {
  filename: string
  mediaType: string
  content: Buffer | Readable
  /** Only for a picture that is there to be looked at: what it shows, in words. MCP sends both (D109). */
  picture?: Record<string, unknown>
}

/** What an export would contain, so the owner can choose documents first. */
export function previewExport(services: Services, request: ExportRequest) {
  const report = buildReport(services, request)
  return {
    total: report.rows.length,
    servicesVersion: report.servicesVersion,
    ...(report.costs ? { costs: report.costs.totals, missingCosts: report.costs.missing, sharedJobs: report.costs.sharedJobs } : {}),
    documents: report.documents
  }
}

/** Exports run one at a time, so several at once can't crowd out the server. */
let queue: Promise<unknown> = Promise.resolve()
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const result = queue.then(work)
  queue = result.catch(() => {})
  return result
}

export async function exportHistory(services: Services, request: ExportRequest): Promise<Download> {
  const report = buildReport(services, request)
  const day = services.core.vesselDate()
  const name = `maintenance-log-${day}`
  const content =
    request.format === 'csv'
      ? Buffer.from(reportCsv(report))
      : await inTurn(() => reportPdf(report, { vessel: services.vesselName(), generatedOn: day }))
  const filename = `${name}.${request.format}`
  if (!request.archive) {
    return { filename, mediaType: request.format === 'csv' ? 'text/csv; charset=utf-8' : 'application/pdf', content }
  }
  return {
    filename: `${name}.zip`,
    mediaType: 'application/zip',
    content: archive(report, { name: filename, content }, (id) => services.contentOf(id))
  }
}
