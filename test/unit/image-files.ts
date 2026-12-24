// Made-up pictures to look at, with lettering that a test can read back.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { crc32, deflateSync } from 'node:zlib'

export interface Pixels {
  data: Uint8ClampedArray
  width: number
  height: number
}
class PixelData implements Pixels {
  constructor(
    readonly data: Uint8ClampedArray,
    readonly width: number,
    readonly height: number
  ) {}
}
;(globalThis as any).ImageData ??= PixelData

const codec = async (name: string, script: string, wasm: string): Promise<(...args: any[]) => Promise<any>> => {
  const folder = dirname(createRequire(__filename).resolve(`@jsquash/${name}/package.json`))
  const module = await import(pathToFileURL(join(folder, script)).href)
  await module.init(await WebAssembly.compile(readFileSync(join(folder, wasm))))
  return module.default
}
/** Packed the quick way, as a camera does. The other way takes several times as long, and has other marks in the file. */
export const jpegOf = async (image: Pixels, { progressive = false } = {}): Promise<Buffer> =>
  Buffer.from(await (await codec('jpeg', 'encode.js', 'codec/enc/mozjpeg_enc.wasm'))(image, { quality: 92, progressive, optimize_coding: progressive }))
export const webpOf = async (image: Pixels): Promise<Buffer> => Buffer.from(await (await codec('webp', 'encode.js', 'codec/enc/webp_enc_simd.wasm'))(image, { quality: 92 }))
export const pixelsOf = async (jpeg: Buffer): Promise<Pixels> => (await codec('jpeg', 'decode.js', 'codec/dec/mozjpeg_dec.wasm'))(jpeg.buffer.slice(jpeg.byteOffset, jpeg.byteOffset + jpeg.byteLength))

const chunk = (type: string, body: Buffer) => {
  const named = Buffer.concat([Buffer.from(type), body])
  const [length, check] = [Buffer.alloc(4), Buffer.alloc(4)]
  length.writeUInt32BE(body.length)
  check.writeUInt32BE(crc32(named))
  return Buffer.concat([length, named, check])
}
/** A PNG that says it has this size, whatever is in it. */
export function pngClaiming(width: number, height: number, rows: Buffer, extra: Buffer[] = []): Buffer {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header.set([8, 6], 8)
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', header), ...extra, chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))])
}
export function pngOf({ data, width, height }: Pixels): Buffer {
  const rows = Buffer.alloc((width * 4 + 1) * height)
  for (let y = 0; y < height; y++) rows.set(data.subarray(y * width * 4, (y + 1) * width * 4), y * (width * 4 + 1) + 1)
  return pngClaiming(width, height, rows)
}

const exif = (orientation: number) => {
  const body = Buffer.alloc(26)
  body.write('MM\0*', 0, 'latin1')
  body.writeUInt32BE(8, 4)
  body.writeUInt16BE(1, 8)
  body.writeUInt16BE(0x0112, 10)
  body.writeUInt16BE(3, 12)
  body.writeUInt32BE(1, 14)
  body.writeUInt16BE(orientation, 18)
  return body
}
/** The same JPEG, marked as taken with the camera held another way. */
export function turned(jpeg: Buffer, orientation: number): Buffer {
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), exif(orientation)])
  const head = Buffer.from([0xff, 0xe1, 0, 0])
  head.writeUInt16BE(body.length + 2, 2)
  return Buffer.concat([jpeg.subarray(0, 2), head, body, jpeg.subarray(2)])
}
/** A JPEG that says it has this size, where the frame header has it. */
export function jpegClaiming(jpeg: Buffer, width: number, height: number): Buffer {
  const forged = Buffer.from(jpeg)
  for (let at = 2; at < forged.length; at += 2 + forged.readUInt16BE(at + 2)) {
    if (forged[at + 1]! >= 0xc0 && forged[at + 1]! <= 0xc2) {
      forged.writeUInt16BE(height, at + 5)
      forged.writeUInt16BE(width, at + 7)
      return forged
    }
  }
  throw new Error('No frame header')
}

/** Letters of five by seven dots, a number for each row. */
const FONT: Record<string, number[]> = {
  '0': [14, 17, 19, 21, 25, 17, 14], '1': [4, 12, 4, 4, 4, 4, 14], '2': [14, 17, 1, 2, 4, 8, 31], '3': [31, 2, 4, 2, 1, 17, 14], '4': [2, 6, 10, 18, 31, 2, 2],
  '5': [31, 16, 30, 1, 1, 17, 14], '6': [6, 8, 16, 30, 17, 17, 14], '7': [31, 1, 2, 4, 8, 8, 8], '8': [14, 17, 17, 14, 17, 17, 14], '9': [14, 17, 17, 15, 1, 2, 12],
  A: [14, 17, 17, 31, 17, 17, 17], C: [14, 17, 16, 16, 16, 17, 14], E: [31, 16, 16, 30, 16, 16, 31], K: [17, 18, 20, 24, 20, 18, 17], M: [17, 27, 21, 21, 17, 17, 17],
  N: [17, 17, 25, 21, 19, 17, 17], P: [30, 17, 17, 30, 16, 16, 16], S: [15, 16, 16, 14, 1, 1, 30], X: [17, 17, 10, 4, 10, 17, 17], '-': [0, 0, 0, 31, 0, 0, 0]
}
const COLUMNS = 6
/** How wide a text is, and how high, with dots of this size. */
const sizeOf = (text: string, dot: number) => ({ w: text.length * COLUMNS * dot, h: 7 * dot })

/** A gray, uneven background, as in a photo of an engine room. */
export function scene(width: number, height: number): Pixels {
  const data = new Uint8ClampedArray(width * height * 4)
  let noise = 1
  const waves = Float32Array.from({ length: width }, (_, x) => 60 * Math.sin(x / 90))
  for (let y = 0, at = 0; y < height; y++) {
    const fade = Math.cos(y / 120)
    for (let x = 0; x < width; x++, at += 4) {
      noise = (noise * 1103515245 + 12345) & 0x7fffffff
      const value = 130 + waves[x]! * fade + ((noise >> 20) % 20)
      data[at] = value
      data[at + 1] = value * 0.95
      data[at + 2] = value * 0.85
      data[at + 3] = 255
    }
  }
  return new PixelData(data, width, height)
}
/** Writes dark letters on a light plate, with the first letter at this place. */
export function write(image: Pixels, text: string, x: number, y: number, dot: number): Pixels {
  const { w, h } = sizeOf(text, dot)
  for (let j = -2 * dot; j < h + 2 * dot; j++) {
    for (let i = -2 * dot; i < w + 2 * dot; i++) {
      const [column, line] = [Math.floor(i / dot), Math.floor(j / dot)]
      const letter = column >= 0 && line >= 0 && line < 7 ? FONT[text[Math.floor(column / COLUMNS)]!] : undefined
      const ink = letter && column % COLUMNS < 5 && (letter[line]! >> (4 - (column % COLUMNS))) & 1
      const at = ((y + j) * image.width + x + i) * 4
      image.data.fill(ink ? 40 : 215, at, at + 3)
      image.data[at + 3] = 255
    }
  }
  return image
}
/**
 * Reads letters back from where they should be, by the shape that fits best. It
 * knows the place and the size, so it reads what a person could, and not more.
 */
export function letters(image: Pixels, count: number, x: number, y: number, dot: number): string {
  const at = (cx: number, cy: number) => {
    // The middle half of a dot, to stay clear of its neighbors.
    let [sum, n] = [0, 0]
    for (let j = Math.floor(cy - dot / 4); j <= Math.floor(cy + dot / 4); j++) for (let i = Math.floor(cx - dot / 4); i <= Math.floor(cx + dot / 4); i++, n++) sum += image.data[(j * image.width + i) * 4]!
    return sum / n
  }
  return Array.from({ length: count }, (_, letter) => {
    const dots = Array.from({ length: 35 }, (_, d) => at(x + (letter * COLUMNS + (d % 5) + 0.5) * dot, y + (Math.floor(d / 5) + 0.5) * dot))
    const middle = (Math.min(...dots) + Math.max(...dots)) / 2
    const misses = (rows: number[]) => dots.filter((value, d) => value < middle !== Boolean((rows[Math.floor(d / 5)]! >> (4 - (d % 5))) & 1)).length
    return Object.entries(FONT).sort(([, a], [, b]) => misses(a) - misses(b))[0]![0]
  }).join('')
}
