// Shows one stored picture, or a part of it, in a worker thread (D109): upright,
// no larger than asked for, and as a JPEG. ImageReader in images.ts stops it when
// it takes too long or too much memory.
//
// The file can be made to do harm. What it says about its size is checked before
// anything is unpacked, because a few hundred bytes can claim to be a picture that
// fills the memory. The decoders are WebAssembly, which reaches nothing outside its
// own memory, and that memory has a limit here as well: the server's thread, which
// watches how much is taken, can be busy at just the wrong moment.
//
// This file is JavaScript and is copied as it is, because a worker starts from a
// file and not from what the tests compile.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parentPort, workerData } from 'node:worker_threads'

const { file, library, area, maxEdge, maxPixels, maxBytesNow, maxBytes, baseBytes, bytesPerPixel } = workerData
const send = (message, transfer) => parentPort.postMessage(message, transfer)
/** Of the file itself, in here and in the memory of the decoder. */
const COPIES = 3
class Refused extends Error {}
const refuse = (reason, details = {}) => {
  throw Object.assign(new Refused(reason), { reason, details })
}

// What a browser has, and the decoders give their result in.
globalThis.ImageData ??= class ImageData {
  constructor(data, width, height) {
    Object.assign(this, { data, width, height })
  }
}
console.log = console.warn = console.error = () => {}

/** The decoders for JPEG and WebP ask for memory here. The one for PNG does not, but takes its size from the one place that is checked. */
let allowed = baseBytes
let overLimit = false
const grow = WebAssembly.Memory.prototype.grow
WebAssembly.Memory.prototype.grow = function (pages) {
  if (this.buffer.byteLength + pages * 65536 > allowed) {
    overLimit = true
    throw new RangeError('Too much memory')
  }
  return grow.call(this, pages)
}

// What the file says about itself

/** Which way up a camera was held, from 1 to 8, as EXIF counts it. 1 is upright. */
function orientationIn(exif) {
  if (exif.length < 8) return 1
  const little = exif.toString('latin1', 0, 2) === 'II'
  const short = (at) => (at + 2 > exif.length ? 0 : little ? exif.readUInt16LE(at) : exif.readUInt16BE(at))
  const long = (at) => (at + 4 > exif.length ? 0 : little ? exif.readUInt32LE(at) : exif.readUInt32BE(at))
  const start = long(4)
  for (let i = 0, count = Math.min(short(start), 200); i < count; i++) {
    const entry = start + 2 + i * 12
    if (short(entry) === 0x0112) {
      const value = short(entry + 8)
      return value >= 1 && value <= 8 ? value : 1
    }
  }
  return 1
}

function jpegHeader(bytes) {
  let orientation = null
  for (let at = 2; at + 4 <= bytes.length; ) {
    if (bytes[at] !== 0xff) refuse('damaged')
    const marker = bytes[at + 1]
    if (marker === 0xff) at++
    else if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) at += 2
    // What a decoder does not take for a segment must not be passed over like one. The real size of the picture could be hidden in it.
    else if (marker < 0xc0) refuse('damaged')
    else {
      const length = bytes.readUInt16BE(at + 2)
      if (length < 2 || marker === 0xd9 || marker === 0xda) refuse('damaged')
      // The frame header. C4, C8 and CC are something else.
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        if (at + 9 > bytes.length) refuse('damaged')
        return { height: bytes.readUInt16BE(at + 5), width: bytes.readUInt16BE(at + 7), orientation: orientation ?? 1 }
      }
      if (marker === 0xe1 && bytes.toString('latin1', at + 4, at + 10) === 'Exif\0\0') orientation ??= orientationIn(bytes.subarray(at + 10, at + 2 + length))
      at += 2 + length
    }
  }
  return refuse('damaged')
}

function pngHeader(bytes) {
  if (bytes.length < 33 || bytes.toString('latin1', 12, 16) !== 'IHDR') refuse('damaged')
  let orientation = 1
  for (let at = 33; at + 8 <= bytes.length; ) {
    const [length, type] = [bytes.readUInt32BE(at), bytes.toString('latin1', at + 4, at + 8)]
    if (type === 'IDAT') break
    if (type === 'eXIf') orientation = orientationIn(bytes.subarray(at + 8, at + 8 + length))
    at += 12 + length
  }
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), orientation }
}

function webpHeader(bytes) {
  if (bytes.length < 30) refuse('damaged')
  switch (bytes.toString('latin1', 12, 16)) {
    case 'VP8 ':
      return { width: bytes.readUInt16LE(26) & 0x3fff, height: bytes.readUInt16LE(28) & 0x3fff, orientation: 1 }
    case 'VP8L': {
      const bits = bytes.readUInt32LE(21)
      return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1, orientation: 1 }
    }
    case 'VP8X': {
      // Animated, which the decoder does not take.
      if (bytes[20] & 0x02) refuse('kind', { kind: 'an animated WebP' })
      let orientation = 1
      for (let at = 30; at + 8 <= bytes.length; ) {
        const length = bytes.readUInt32LE(at + 4)
        if (bytes.toString('latin1', at, at + 4) === 'EXIF') {
          const exif = bytes.subarray(at + 8, at + 8 + length)
          orientation = orientationIn(exif.toString('latin1', 0, 6) === 'Exif\0\0' ? exif.subarray(6) : exif)
        }
        at += 8 + length + (length % 2)
      }
      return { width: bytes.readUIntLE(24, 3) + 1, height: bytes.readUIntLE(27, 3) + 1, orientation }
    }
    default:
      return refuse('damaged')
  }
}

/** By what is in the file. Its name and type are what someone typed. */
function kindOf(bytes) {
  const text = (from, to) => bytes.toString('latin1', from, to)
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return 'jpeg'
  if (text(0, 8) === '\x89PNG\r\n\x1a\n') return 'png'
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'webp'
  if (text(0, 4) === 'GIF8') return refuse('kind', { kind: 'a GIF' })
  if (text(4, 8) === 'ftyp') return refuse('kind', { kind: /^(hei[cxms]|hev[cxms]|mif1|msf1)/.test(text(8, 12)) ? 'a HEIC photo' : /^avi[fs]/.test(text(8, 12)) ? 'an AVIF' : 'a video or a sound file' })
  if (text(0, 4) === 'II*\0' || text(0, 4) === 'MM\0*') return refuse('kind', { kind: 'a TIFF' })
  if (/<svg[\s>]/i.test(bytes.toString('utf8', 0, 2000))) return refuse('kind', { kind: 'an SVG drawing' })
  return refuse('unknown')
}
const HEADERS = { jpeg: jpegHeader, png: pngHeader, webp: webpHeader }

// The decoders

const parts = (...names) => join(library, ...names)
const load = async (name, script, wasm) => {
  const [module, code] = await Promise.all([import(pathToFileURL(parts(name, script)).href), readFile(parts(name, 'codec', ...wasm)).then((bytes) => WebAssembly.compile(bytes))])
  await module.init(code)
  return module.default
}
const DECODERS = {
  jpeg: () => load('jpeg', 'decode.js', ['dec', 'mozjpeg_dec.wasm']),
  png: () => load('png', 'decode.js', ['pkg', 'squoosh_png_bg.wasm']),
  webp: () => load('webp', 'decode.js', ['dec', 'webp_dec.wasm'])
}

// From the pixels of the file to what is sent

/** Where a point of the upright picture is in the file. All are fractions of width and height. */
const TURNS = {
  1: (x, y) => [x, y],
  2: (x, y) => [1 - x, y],
  3: (x, y) => [1 - x, 1 - y],
  4: (x, y) => [x, 1 - y],
  5: (x, y) => [y, x],
  6: (x, y) => [y, 1 - x],
  7: (x, y) => [1 - y, 1 - x],
  8: (x, y) => [1 - y, x]
}

/**
 * A part of the picture in fewer pixels. Each new one is the average of all those it
 * covers, so thin lines and small letters fade but never vanish. Clear pixels are
 * shown on white, as on paper.
 */
function shrink({ data, width }, { x, y, w, h }, outW, outH) {
  const out = new Uint8ClampedArray(outW * outH * 4)
  // Which new column each old one goes to, and how much of it belongs to the next.
  const column = new Int32Array(w)
  const share = new Float32Array(w)
  for (let i = 0; i < w; i++) {
    const [from, to] = [(i * outW) / w, ((i + 1) * outW) / w]
    column[i] = Math.min(outW - 1, Math.floor(from))
    share[i] = Math.max(0, to - (column[i] + 1)) / (to - from)
  }
  let sums = new Float32Array((outW + 1) * 3)
  let next = new Float32Array((outW + 1) * 3)
  const row = new Float32Array((outW + 1) * 3)
  const scale = (outW / w) * (outH / h)
  for (let j = 0; j < h; j++) {
    row.fill(0)
    let at = ((y + j) * width + x) * 4
    for (let i = 0; i < w; i++, at += 4) {
      const alpha = data[at + 3]
      const to = column[i] * 3
      const right = share[i]
      const left = 1 - right
      for (let c = 0; c < 3; c++) {
        const value = alpha === 255 ? data[at + c] : (data[at + c] * alpha) / 255 + 255 - alpha
        row[to + c] += value * left
        row[to + 3 + c] += value * right
      }
    }
    const [from, to] = [(j * outH) / h, ((j + 1) * outH) / h]
    const line = Math.min(outH - 1, Math.floor(from))
    const below = Math.max(0, to - (line + 1)) / (to - from)
    for (let i = 0; i < outW * 3; i++) {
      sums[i] += row[i] * (1 - below)
      next[i] += row[i] * below
    }
    // The last old line of this new one.
    if (j === h - 1 || Math.floor(((j + 1) * outH) / h) > line) {
      for (let i = 0; i < outW; i++) {
        const target = (line * outW + i) * 4
        for (let c = 0; c < 3; c++) out[target + c] = sums[i * 3 + c] * scale
        out[target + 3] = 255
      }
      ;[sums, next] = [next, sums]
      next.fill(0)
    }
  }
  return new ImageData(out, outW, outH)
}

/** Turns the picture the right way up. */
function upright(image, orientation) {
  if (orientation === 1) return image
  const swapped = orientation > 4
  const [width, height] = swapped ? [image.height, image.width] : [image.width, image.height]
  const [from, to] = [new Uint32Array(image.data.buffer), new Uint32Array(width * height)]
  const turn = TURNS[orientation]
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [u, v] = turn((x + 0.5) / width, (y + 0.5) / height)
      to[y * width + x] = from[Math.floor(v * image.height) * image.width + Math.floor(u * image.width)]
    }
  }
  return new ImageData(new Uint8ClampedArray(to.buffer), width, height)
}

/** The rectangle of pixels in the file that a part of the upright picture is in. */
function rectangle({ width, height, orientation }) {
  const turn = TURNS[orientation]
  const [a, b] = [turn(area.left / 100, area.top / 100), turn(area.right / 100, area.bottom / 100)]
  const span = (from, to, size) => {
    const start = Math.min(size - 1, Math.floor(Math.min(from, to) * size + 1e-6))
    return [start, Math.max(1, Math.min(size, Math.ceil(Math.max(from, to) * size - 1e-6)) - start)]
  }
  const [x, w] = span(a[0], b[0], width)
  const [y, h] = span(a[1], b[1], height)
  return { x, y, w, h }
}

async function show() {
  const bytes = await readFile(file)
  const kind = kindOf(bytes)
  const header = HEADERS[kind](bytes)
  const { width, height, orientation } = header
  if (!width || !height) refuse('damaged')
  if (width * height > maxPixels) refuse('pixels', { width, height })
  const needed = width * height * bytesPerPixel + bytes.length * COPIES
  if (needed > maxBytesNow) refuse('memory', { width, height })
  allowed = baseBytes + needed
  send({ kind: 'open', allowed })

  const decode = await DECODERS[kind]()
  let image
  try {
    image = await decode(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
  } catch {
    refuse(overLimit ? 'limit' : 'damaged')
  }
  // Whatever unpacks to another size than it said is no picture that anyone made.
  if (image.width !== width || image.height !== height || image.data.length !== width * height * 4) refuse('damaged')
  const part = rectangle(header)
  const scale = Math.min(1, maxEdge / Math.max(part.w, part.h))
  const small = upright(shrink(image, part, Math.max(1, Math.round(part.w * scale)), Math.max(1, Math.round(part.h * scale))), orientation)
  image = null

  const encode = await load('jpeg', 'encode.js', ['enc', 'mozjpeg_enc.wasm'])
  let jpeg
  for (const quality of [85, 70, 55, 40, 25, 10]) {
    jpeg = new Uint8Array(await encode(small, { quality }))
    if (jpeg.length <= maxBytes) break
  }
  const swapped = orientation > 4
  send({
    kind: 'done',
    jpeg,
    width: small.width,
    height: small.height,
    of: swapped ? { width: height, height: width } : { width, height },
    part: swapped ? { width: part.h, height: part.w } : { width: part.w, height: part.h }
  })
}

show().catch((error) => {
  if (error instanceof Refused) send({ kind: 'refused', reason: error.reason, details: error.details })
  else send({ kind: 'failed', code: error?.code ?? null, message: String(error?.message ?? error) })
})
