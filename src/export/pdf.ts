// A printable maintenance log.
import { join } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import PDFDocument from 'pdfkit'
import type { Report, ReportRow } from './report.js'

// The built-in PDF fonts cover Western European text only. These cover far more.
const FONTS = join(__dirname, '..', '..', 'fonts')
const INK = '#1b2a33'
const QUIET = '#5a6a73'
const MARGIN = 54

const quality = (q: string | null) => (q === 'estimated' ? ' (estimated)' : '')
const number = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })

/**
 * Lets a word wider than the line break. pdfkit's own search for a break point
 * takes memory that grows with the square of the word, enough to end the server.
 */
const breakable = (text: string) => text.toWellFormed().replace(/\S{60}/gu, '$&\u200b')

/** Entries drawn before other work in the server gets a turn. */
const BATCH = 25

export async function reportPdf(report: Report, about: { vessel: string | null; generatedOn: string }): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'LETTER',
    margin: MARGIN,
    bufferPages: true,
    info: { Title: 'Maintenance log', Author: about.vessel ?? 'ShipKeeper' }
  })
  const done = new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = []
    doc.on('data', (c: Buffer) => chunks.push(c))
    doc.on('end', () => resolve(Buffer.concat(chunks)))
    doc.on('error', reject)
  })
  doc.registerFont('body', join(FONTS, 'DejaVuSans.ttf')).registerFont('bold', join(FONTS, 'DejaVuSans-Bold.ttf'))
  const width = doc.page.width - 2 * MARGIN
  const line = (text: string, font: 'body' | 'bold', size: number, color = INK) =>
    doc.font(font).fontSize(size).fillColor(color).text(breakable(text), MARGIN, doc.y, { width })
  /** Starts a new page unless this much fits below the current line. */
  const keep = (height: number) => {
    if (doc.y + height > doc.page.height - MARGIN - 16) doc.addPage()
  }

  line(about.vessel ?? 'Maintenance log', 'bold', 18)
  if (about.vessel) line('Maintenance log', 'body', 12, QUIET)
  doc.moveDown(0.3)
  line(`${report.rows.length} ${report.rows.length === 1 ? 'service' : 'services'}. Printed ${about.generatedOn}.`, 'body', 9, QUIET)

  const entry = (r: ReportRow) => {
    const facts: string[] = []
    const measured = (meter: string | null, physical: number | null, cumulative: number | null, unit: string | null, of: string | null) => {
      if (!meter) return
      // A reading under review, or discarded, has no total.
      const total = cumulative === null ? ', total unknown' : cumulative !== physical ? `, ${number.format(cumulative)} ${unit} in total` : ''
      facts.push(`${meter}: ${physical === null ? 'reading unknown' : `${number.format(physical)} ${unit}${quality(of)}${total}`}`)
    }
    measured(r.meter, r.physicalReading, r.cumulativeReading, r.readingUnit, r.readingQuality)
    measured(r.secondMeter, r.secondPhysicalReading, r.secondCumulativeReading, r.secondReadingUnit, null)
    if (r.performer) facts.push(`Performed by ${r.performer}`)
    if (r.assignee) facts.push(`Assigned to ${r.assignee}`)
    if (r.cost != null) facts.push(`Cost ${r.cost} ${r.currency}`)
    const notes = [r.description, r.serviceNotes, r.notes].filter((n): n is string => Boolean(n))
    const documents = r.documents.map((d) => d.title).join(', ')
    keep(Math.min(260, 34 + 12 * facts.length + notes.reduce((h, n) => h + doc.font('body').fontSize(9).heightOfString(breakable(n), { width }), 0)))
    const date = r.serviceDate === null ? 'Date unknown' : r.serviceDate + quality(r.dateQuality)
    line(`${date}   ${r.target}`, 'body', 9, QUIET)
    line(r.title, 'bold', 10.5)
    if (facts.length) line(facts.join('.  '), 'body', 9)
    for (const note of notes) line(note, 'body', 9)
    if (documents) line(`Documents: ${documents}`, 'body', 8.5, QUIET)
    line(r.taskId, 'body', 6.5, QUIET)
    doc.moveDown(0.8)
  }
  const heading = (text: string) => {
    keep(90)
    doc.moveDown(0.8)
    line(text, 'bold', 13)
    doc
      .moveTo(MARGIN, doc.y + 2)
      .lineTo(MARGIN + width, doc.y + 2)
      .lineWidth(0.5)
      .strokeColor(QUIET)
      .stroke()
    doc.y += 8
  }

  let year: string | undefined
  for (const [i, r] of report.rows.entries()) {
    if (i % BATCH === BATCH - 1) await setImmediate()
    const group = r.serviceDate?.slice(0, 4) ?? 'Undated'
    if (group !== year) heading((year = group))
    entry(r)
  }
  if (report.costs) {
    const { totals, missing, sharedJobs } = report.costs
    heading('Recorded costs')
    for (const [currency, amount] of Object.entries(totals)) line(`${amount} ${currency}`, 'bold', 10.5)
    if (missing) line(`${missing} ${missing === 1 ? 'service has' : 'services have'} no recorded cost.`, 'body', 9, QUIET)
    if (sharedJobs.total) {
      const { total, services, costs } = sharedJobs
      const amounts = Object.entries(costs).map(([currency, amount]) => `${amount} ${currency}`).join(' and ')
      const jobs = total === 1 ? ['1 job', 'it', 'it is'] : [`${total} jobs`, 'them', 'they are']
      line(`Not included: ${amounts} for ${jobs[0]}. ${services} of these services ${services === 1 ? 'is' : 'are'} part of ${jobs[1]}, but ${jobs[2]} not in this report.`, 'body', 9, QUIET)
    }
    if (!missing && !Object.keys(totals).length) line('None.', 'body', 9, QUIET)
  }

  const { count } = doc.bufferedPageRange()
  for (let i = 0; i < count; i++) {
    doc.switchToPage(i)
    // Writing below the bottom margin would otherwise start another page.
    doc.page.margins.bottom = 0
    doc
      .font('body')
      .fontSize(8)
      .fillColor(QUIET)
      .text(`Page ${i + 1} of ${count}`, MARGIN, doc.page.height - MARGIN + 12, { width, align: 'right', lineBreak: false })
  }
  doc.end()
  return done
}
