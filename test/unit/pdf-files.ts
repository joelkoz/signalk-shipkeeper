// Made-up PDFs to read back.
import { deflateSync } from 'node:zlib'
import PDFDocument from 'pdfkit'

/** One page for each text. Null draws a picture and writes nothing, as on a scan. */
export async function pdfOf(pages: Array<string | null>, options: PDFKit.PDFDocumentOptions = {}): Promise<Buffer> {
  const pdf = new PDFDocument({ autoFirstPage: false, ...options })
  const chunks: Buffer[] = []
  pdf.on('data', (chunk: Buffer) => chunks.push(chunk))
  const done = new Promise((resolve) => pdf.on('end', resolve))
  for (const text of pages) {
    pdf.addPage()
    if (text === null) pdf.rect(50, 50, 400, 600).fill('#777')
    else pdf.fontSize(10).text(text)
  }
  pdf.end()
  await done
  return Buffer.concat(chunks)
}

/** The bytes of a file with these objects, the first of which is the catalog. */
function assemble(objects: Buffer[]): Buffer {
  const parts = [Buffer.from('%PDF-1.4\n')]
  const offsets: number[] = []
  let at = parts[0]!.length
  objects.forEach((body, i) => {
    offsets.push(at)
    const part = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), body, Buffer.from('\nendobj\n')])
    parts.push(part)
    at += part.length
  })
  const table = offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
  parts.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${table}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${at}\n%%EOF\n`))
  return Buffer.concat(parts)
}
const FONT = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'

const packs = new Map<number, Buffer>()
/** This many megabytes of drawing instructions, packed. Kept, because packing takes seconds on a slow computer. */
function packed(megabytes: number): Buffer {
  const known = packs.get(megabytes) ?? deflateSync(Buffer.alloc(megabytes * 1024 * 1024, 'BT /F1 9 Tf 10 10 Td (x) Tj ET\n'), { level: 9 })
  packs.set(megabytes, known)
  return known
}

/** A small file with one page that unpacks to this many megabytes of drawing instructions. */
export function bombPdf(megabytes: number): Buffer {
  const bomb = packed(megabytes)
  return assemble([
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
    Buffer.from('<< /Type /Pages /Kids [3 0 R] /Count 1 >>'),
    Buffer.from('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>'),
    Buffer.concat([Buffer.from(`<< /Length ${bomb.length} /Filter /FlateDecode >>\nstream\n`), bomb, Buffer.from('\nendstream')]),
    Buffer.from(FONT)
  ])
}

/** Pages with a line of text each, and in place of null one that takes seconds to read, however fast the computer is. */
export function slowPdf(texts: Array<string | null>, megabytes = 100): Buffer {
  const bomb = packed(megabytes)
  const contents = texts.map((text) =>
    text === null
      ? Buffer.concat([Buffer.from(`<< /Length ${bomb.length} /Filter /FlateDecode >>\nstream\n`), bomb, Buffer.from('\nendstream')])
      : Buffer.from(`<< /Length ${text.length + 33} >>\nstream\nBT /F1 9 Tf 10 700 Td (${text}) Tj ET\nendstream`)
  )
  const at = (i: number) => 4 + i * 2
  return assemble([
    Buffer.from('<< /Type /Catalog /Pages 2 0 R >>'),
    Buffer.from(`<< /Type /Pages /Kids [${texts.map((_, i) => `${at(i)} 0 R`).join(' ')}] /Count ${texts.length} >>`),
    Buffer.from(FONT),
    ...contents.flatMap((content, i) => [
      Buffer.from(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents ${at(i) + 1} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`),
      content
    ])
  ])
}

/** A file of a few hundred bytes that says it has this many pages. PDF.js believes it, since the pages are nested. */
export const forgedPdf = (pages: number): Buffer =>
  assemble(
    [
      '<< /Type /Catalog /Pages 2 0 R >>',
      `<< /Type /Pages /Kids [6 0 R 3 0 R] /Count ${pages} >>`,
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
      '<< /Length 0 >>\nstream\n\nendstream',
      FONT,
      `<< /Type /Pages /Parent 2 0 R /Kids [3 0 R] /Count ${pages - 1} >>`
    ].map((object) => Buffer.from(object))
  )
