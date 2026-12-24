// A ZIP with the report, the chosen uploads and an index of what supports what
// (D75, D76). Nothing is fetched from outside the server.
import { type ReadStream, createReadStream } from 'node:fs'
import { Readable } from 'node:stream'
import { ZipFile } from 'yazl'
import { toCsv } from './csv.js'
import { type Report, type ReportDocument, namesParties } from './report.js'

/** A name that is safe on every system and never leaves the documents folder. */
function safeName(name: string): string {
  const clean = name
    .toWellFormed()
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, '_')
    .replace(/^[. ]+|[. ]+$/g, '')
  const dot = clean.lastIndexOf('.')
  const [stem, extension] = dot > 0 && clean.length - dot <= 12 ? [clean.slice(0, dot), clean.slice(dot)] : [clean, '']
  // By character, because half an emoji is not valid text.
  return (Array.from(stem).slice(0, 80).join('').trim() || 'document') + extension
}

const escape = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

const STATUS = { included: 'Included', external: 'Reference only', missing: 'File missing from the server' } as const

export function archive(
  report: Report,
  reportFile: { name: string; content: Buffer },
  contentOf: (documentId: string) => { path: string } | { text: string }
): Readable {
  const zip = new ZipFile()
  const output = zip.outputStream as unknown as Readable
  let open: ReadStream | null = null
  zip.on('error', (error: Error) => output.destroy(error))
  // yazl neither watches a file for errors nor closes it when the client leaves.
  output.on('close', () => open?.destroy())
  const width = String(report.documents.length).length
  const entries = report.documents.map((d, i) => {
    const status = d.sourceKind === 'external' ? ('external' as const) : d.available ? ('included' as const) : ('missing' as const)
    // Numbering keeps files with the same name apart.
    const path = status === 'included' ? `documents/${String(i + 1).padStart(width, '0')}-${safeName(d.originalFilename!)}` : null
    return { d, status, path }
  })
  const named = namesParties(report)
  const titles = new Map(report.rows.map((r) => [r.taskId, r]))

  zip.addBuffer(reportFile.content, reportFile.name)
  zip.addBuffer(Buffer.from(indexHtml(entries, titles, reportFile.name)), 'index.html')
  zip.addBuffer(
    Buffer.from(
      toCsv(
        ['Service ID', 'Service date', 'Task', 'Target', 'Document ID', 'Document', 'Type', ...(named ? ['From or with'] : []), 'Status', 'File', 'Location'],
        entries.flatMap(({ d, status, path }) =>
          d.serviceIds.map((id) => {
            const r = titles.get(id)!
            return [id, r.serviceDate, r.title, r.target, d.documentId, d.title, d.type, ...(named ? [d.party ?? null] : []), STATUS[status], path, d.locator]
          })
        )
      )
    ),
    'index.csv'
  )
  for (const { d, path } of entries) {
    // Photos and PDFs are already compressed.
    if (path) {
      zip.addReadStreamLazy(path, { compress: false }, (callback) => {
        if (output.destroyed) return
        let content: ReturnType<typeof contentOf>
        try {
          content = contentOf(d.documentId)
        } catch (error) {
          return void output.destroy(error as Error)
        }
        if ('text' in content) return callback(null, Readable.from([Buffer.from(content.text)]))
        open = createReadStream(content.path)
        open.on('error', (error) => output.destroy(error))
        callback(null, open)
      })
    }
  }
  zip.end()
  return output
}

function indexHtml(
  entries: Array<{ d: ReportDocument; status: keyof typeof STATUS; path: string | null }>,
  rows: Map<string, { title: string; target: string; serviceDate: string | null }>,
  reportName: string
): string {
  const link = (path: string, text: string) =>
    `<a href="${escape(path.split('/').map(encodeURIComponent).join('/'))}">${escape(text)}</a>`
  const items = entries.map(
    ({ d, status, path }) => `<tr><td>${path ? link(path, d.title) : escape(d.title)}<br><small>${escape(d.type)}${d.party ? `<br>From or with ${escape(d.party)}` : ''}</small></td>
<td>${STATUS[status]}${d.locator ? `<br><small>${escape(d.locator)}</small>` : ''}</td>
<td><ul>${d.serviceIds
      .map((id) => {
        const r = rows.get(id)!
        return `<li>${escape(r.serviceDate ?? 'Date unknown')}, ${escape(r.target)}: ${escape(r.title)}<br><small>${id}</small></li>`
      })
      .join('')}</ul></td></tr>`
  )
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Supporting documents</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:60rem;margin:2rem auto;padding:0 1rem;color:#1b2a33}
table{border-collapse:collapse;width:100%}td,th{border-top:1px solid #c5ced3;padding:.5rem;text-align:left;vertical-align:top}
ul{margin:0;padding-left:1rem}small{color:#5a6a73}</style></head><body>
<h1>Supporting documents</h1>
<p>${link(reportName, 'Open the maintenance log')}</p>
${
  items.length
    ? `<p>A document can describe more than the services listed beside it.</p>
<table><thead><tr><th>Document</th><th>Status</th><th>Services</th></tr></thead><tbody>${items.join('\n')}</tbody></table>`
    : '<p>No documents are included.</p>'
}
</body></html>
`
}
