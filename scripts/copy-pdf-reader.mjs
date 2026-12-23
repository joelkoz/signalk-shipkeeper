// Puts the thread that reads PDFs, and the parts of PDF.js it needs, beside the
// compiled plugin. Installing pdfjs-dist with the plugin would add 40 MB (D104).
import { cpSync, mkdirSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pdfjs = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'))
const to = join(root, 'dist', 'files', 'pdfjs')

rmSync(to, { recursive: true, force: true })
mkdirSync(to, { recursive: true })
for (const name of ['pdf.min.mjs', 'pdf.worker.min.mjs']) cpSync(join(pdfjs, 'legacy', 'build', name), join(to, name))
cpSync(join(pdfjs, 'LICENSE'), join(to, 'LICENSE'))
cpSync(join(pdfjs, 'cmaps'), join(to, 'cmaps'), { recursive: true })
cpSync(join(root, 'src', 'files', 'pdf-worker.mjs'), join(root, 'dist', 'files', 'pdf-worker.mjs'))
