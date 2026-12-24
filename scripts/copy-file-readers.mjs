// Puts the threads that read PDFs and show pictures, and the parts of PDF.js and of
// the picture decoders that they need, beside the compiled plugin. Installing
// pdfjs-dist with the plugin would add 40 MB (D104).
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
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

// Unpacking JPEG, PNG and WebP, and packing the JPEG that is sent (D109).
const PICTURES = {
  jpeg: ['decode.js', 'encode.js', 'meta.js', 'utils.js', 'codec/dec/mozjpeg_dec.js', 'codec/dec/mozjpeg_dec.wasm', 'codec/enc/mozjpeg_enc.js', 'codec/enc/mozjpeg_enc.wasm'],
  png: ['decode.js', 'codec/pkg/squoosh_png.js', 'codec/pkg/squoosh_png_bg.wasm'],
  webp: ['decode.js', 'utils.js', 'codec/dec/webp_dec.js', 'codec/dec/webp_dec.wasm']
}
const jsquash = join(root, 'dist', 'files', 'jsquash')
rmSync(jsquash, { recursive: true, force: true })
for (const [name, files] of Object.entries(PICTURES)) {
  const from = dirname(createRequire(import.meta.url).resolve(`@jsquash/${name}/package.json`))
  for (const file of [...files, 'LICENSE', 'codec/LICENSE.codec.md']) cpSync(join(from, file), join(jsquash, name, file), { recursive: true })
}
// The plugin is CommonJS, and these are not.
writeFileSync(join(jsquash, 'package.json'), '{ "type": "module" }\n')
cpSync(join(root, 'src', 'files', 'image-worker.mjs'), join(root, 'dist', 'files', 'image-worker.mjs'))
