// Shared by the tests of history, documents, people and settings.
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { crc32, deflateSync } from 'node:zlib'
import PDFDocument from 'pdfkit'
import { fromBuffer } from 'yauzl'
import { PLUGIN_BASE } from '../../src/api/openapi.js'
import type { App, Size } from './app.js'
import type { Page } from './playwright.js'

export const ALL: Size[] = ['phone', 'tablet', 'desktop']

/** The bar that stays in the history while services are picked. */
export const picks = (page: Page) => page.getByRole('group', { name: 'Selected services' })
/** Starts picking services for an export, which shows the check boxes in the history (D99). */
export async function startPicking(page: Page) {
  await page.getByRole('button', { name: 'Export', exact: true }).click()
  await page.getByRole('dialog', { name: 'Export service history' }).getByRole('button', { name: /^Select services in the list/ }).click()
  await picks(page).waitFor()
}

/** Stores a file through the API, as another client would. */
export async function upload(app: App, title: string, filename: string, content: Uint8Array | string, type = 'invoice', mediaType = 'text/plain') {
  const id = randomUUID()
  const query = new URLSearchParams({ title, type, originalFilename: filename, mediaType })
  const response = await fetch(`${app.signalk.origin}${PLUGIN_BASE}/documents/${id}/content?${query}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${app.signalk.token('writer')}`, 'content-type': 'application/octet-stream' },
    body: Buffer.from(content as string)
  })
  if (!response.ok) throw new Error(await response.text())
  return id
}

/** A picture made of stripes, in grey with the given number of bits for each pixel. */
export function png(width: number, height: number, bits: 1 | 8 = 8): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)]
    length.writeUInt32BE(data.length)
    sum.writeUInt32BE(crc32(body))
    return Buffer.concat([length, body, sum])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = bits
  const row = Buffer.alloc(1 + Math.ceil((width * bits) / 8))
  if (bits === 8) for (let x = 0; x < width; x++) row[x + 1] = Math.floor((x * 8) / width) % 2 ? 60 : 200
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.concat(Array(height).fill(row)))), chunk('IEND', Buffer.alloc(0))])
}

/** A PDF of numbered pages with a colored edge. The first has a link to `link`, in the middle of the page. */
export async function pdf(pages: number, link?: string): Promise<Buffer> {
  const doc = new PDFDocument({ size: 'LETTER' })
  for (let i = 1; i <= pages; i++) {
    if (i > 1) doc.addPage()
    doc.rect(0, 0, 612, 792).lineWidth(24).stroke('#007a5a')
    doc.fontSize(48).fillColor('#222').text(`Page ${i} of ${pages}`, 100, 120)
    if (i === 1 && link) doc.rect(106, 296, 400, 200).fill('#cde').link(106, 296, 400, 200, link)
  }
  doc.end()
  const parts: Buffer[] = []
  for await (const part of doc) parts.push(part as Buffer)
  return Buffer.concat(parts)
}

export const region = (page: Page, name: string | RegExp) => page.getByRole('region', { name })
/** The dialog that asks before something hard to take back. Its title is a question. */
export const question = (page: Page) => page.getByRole('dialog', { name: /\?$/ })
/** Runs an action that downloads, and returns the file. */
export async function downloaded(page: Page, act: () => Promise<unknown>) {
  const [download] = await Promise.all([page.waitForEvent('download'), act()])
  return { name: download.suggestedFilename(), content: await readFile(await download.path()) }
}

export function unzip(content: Buffer): Promise<Map<string, Buffer>> {
  return new Promise((resolve, reject) => {
    fromBuffer(content, { lazyEntries: true }, (error, zip) => {
      if (error) return reject(error)
      const files = new Map<string, Buffer>()
      zip.on('error', reject)
      zip.on('end', () => resolve(files))
      zip.on('entry', (entry) => {
        zip.openReadStream(entry, (problem, stream) => {
          if (problem) return reject(problem)
          const parts: Buffer[] = []
          stream.on('data', (part: Buffer) => parts.push(part))
          stream.on('error', reject)
          stream.on('end', () => {
            files.set(entry.fileName, Buffer.concat(parts))
            zip.readEntry()
          })
        })
      })
      zip.readEntry()
    })
  })
}

/** Rows of an RFC 4180 file as objects keyed by heading. */
export function csv(content: Buffer | string): Record<string, string>[] {
  const text = content.toString().replace(/^\ufeff/, '')
  const rows: string[][] = [[]]
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (quoted) {
      if (c !== '"') cell += c
      else if (text[i + 1] === '"') cell += text[++i]
      else quoted = false
    } else if (c === '"') quoted = true
    else if (c === ',' || c === '\n') {
      rows.at(-1)!.push(cell.replace(/\r$/, ''))
      cell = ''
      if (c === '\n') rows.push([])
    } else cell += c
  }
  const [header, ...body] = rows.filter((r) => r.length > 1)
  return body.map((r) => Object.fromEntries(header!.map((name, i) => [name, r[i]!])))
}

export async function pdfText(content: Buffer): Promise<string> {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const loading = getDocument({ data: new Uint8Array(content), useSystemFonts: false, verbosity: 0 })
  const pdf = await loading.promise
  const pages = await Promise.all(
    Array.from({ length: pdf.numPages }, async (_, i) => {
      const { items } = await (await pdf.getPage(i + 1)).getTextContent()
      return items.map((item) => ('str' in item ? item.str : '')).join(' ')
    })
  )
  await loading.destroy()
  return pages.join('\n').replace(/\s+/g, ' ')
}
