// Reads the text of one PDF, page by page, in a worker thread (D104). It has no
// access to anything but the file it is given, and PdfReader in pdf.ts stops it
// when it takes too long or too much memory. Every page is sent as soon as it is
// read, so that what was read before that is kept.
//
// This file is JavaScript and is copied as it is, because a worker starts from a
// file and not from what the tests compile.
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parentPort, workerData } from 'node:worker_threads'

const { file, library, cMaps } = workerData
const send = (message) => parentPort.postMessage(message)

// PDF.js reaches for a canvas when it loads, to draw pages. Reading text never draws.
globalThis.DOMMatrix ??= class DOMMatrix {}
globalThis.ImageData ??= class ImageData {}
globalThis.Path2D ??= class Path2D {}
// It says on the console what it does not find.
console.log = console.warn = console.error = () => {}

/** The text of one page, with the line ends that PDF.js found. */
const textOf = ({ items }) => {
  let text = ''
  for (const { str, hasEOL } of items) text += (str ?? '') + (hasEOL ? '\n' : '')
  return text
    .replace(/[\u0000\u00ad]/g, '')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

try {
  const pdfjs = await import(pathToFileURL(join(library, 'pdf.min.mjs')).href)
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(join(library, 'pdf.worker.min.mjs')).href
  const task = pdfjs.getDocument({
    data: new Uint8Array(await readFile(file)),
    verbosity: 0,
    cMapUrl: `${cMaps}/`,
    cMapPacked: true,
    // None of these are needed to read text, and each is one more thing that a strange file could upset.
    disableFontFace: true,
    useSystemFonts: false,
    useWasm: false,
    enableXfa: false,
    isEvalSupported: false
  })
  const document = await task.promise
  const labels = await document.getPageLabels().catch(() => null)
  const answer = once(parentPort, 'message')
  send({ kind: 'open', pageCount: document.numPages, labels })
  // Only now can anyone say which pages they want.
  const [pages] = await answer
  for (const number of pages) {
    // Named before it is read, so that a page that never ends is known.
    send({ kind: 'reading', page: number })
    let text = null
    try {
      const page = await document.getPage(number)
      text = textOf(await page.getTextContent({ includeMarkedContent: false }))
      page.cleanup()
    } catch {
      // One damaged page is no reason to give up on the others.
    }
    send({ kind: 'page', page: number, text })
  }
  send({ kind: 'done' })
} catch (error) {
  send({ kind: 'refused', reason: error?.name === 'PasswordException' ? 'password' : 'damaged' })
}
parentPort.close()
