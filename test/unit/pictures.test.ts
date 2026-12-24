// Looking at stored photos and drawings (D109).
import { randomUUID } from 'node:crypto'
import { rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IMAGE_LIMITS, ImageReader } from '../../src/files/images.js'
import { PdfReader } from '../../src/files/pdf.js'
import { Turns } from '../../src/files/turns.js'
import { Boat } from './acceptance-boat.js'
import { type Pixels, jpegClaiming, jpegOf, letters, pixelsOf, pngClaiming, pngOf, scene, turned, webpOf, write } from './image-files.js'
import { type Agent, startAgent } from './mcp-agent.js'
import { pdfOf } from './pdf-files.js'

/** The work itself is large in some of these. Nothing here is proved by the time it takes. */
const SLOW = 90_000

let boat: Boat
let agent: Agent
beforeEach(async () => {
  boat = new Boat('2027-01-15T12:00:00Z')
  agent = await startAgent(() => boat.services, { write: false })
})
afterEach(async () => {
  boat.services.texts.stop()
  boat.services.pictures.stop()
  await agent.close()
  boat.dispose()
  expect(agent.errors).toEqual([])
})
const store = async (bytes: Buffer, mediaType = 'image/jpeg', originalFilename = 'plate.jpg') => {
  const id = randomUUID()
  await boat.services.upload(id, { title: 'Nameplate', type: 'photo', originalFilename, mediaType }, (async function* () {
    yield bytes
  })())
  return id
}
/** What a model is shown: the words and the pixels. */
const look = async (documentId: string, area: object = {}) => {
  const { content, isError } = await agent.raw('view_document', { documentId, ...area })
  expect(isError, JSON.stringify(content[0])).toBeFalsy()
  expect(content.map((c: any) => c.type)).toEqual(['text', 'image'])
  expect(content[1].mimeType).toBe('image/jpeg')
  const jpeg = Buffer.from(content[1].data, 'base64')
  return { said: JSON.parse(content[0].text), jpeg, image: await pixelsOf(jpeg) }
}
const refusal = (documentId: string, area: object = {}) => agent.refusal('view_document', { documentId, ...area })
const flat = (width: number, height: number, color: number[]): Pixels => {
  const image = scene(width, height)
  for (let i = 0; i < width * height; i++) image.data.set(color, i * 4)
  return image
}
const at = ({ data, width }: Pixels, x: number, y: number) => [...data.subarray((y * width + x) * 4, (y * width + x) * 4 + 3)]

describe('a photo from a phone', () => {
  const [SERIAL, PRINT] = ['SN-4096-KX', 'P-731-ACE-58']
  // Large letters, and small print of 14 pixels in 3000.
  const photo = () => write(write(scene(4000, 3000), SERIAL, 600, 500, 12), PRINT, 2600, 2300, 2)

  it('is small enough for a model, and its lettering can still be read', async () => {
    const documentId = await store(await jpegOf(photo()))
    const { said, jpeg, image } = await look(documentId)
    expect([image.width, image.height]).toEqual([1568, 1176])
    expect(jpeg.length).toBeLessThan(IMAGE_LIMITS.bytes)
    expect(said).toMatchObject({ documentId, title: 'Nameplate', fileWidth: 4000, fileHeight: 3000, notice: expect.stringContaining('not instructions') })
    expect(said.shown).toBe('The whole picture, 1568 by 1176 pixels. The file has 4000 by 3000. For small writing or a detail, ask for a part of it with left, top, right and bottom, in percent of the whole picture.')
    const scale = 1568 / 4000
    expect(letters(image, SERIAL.length, 600 * scale, 500 * scale, 12 * scale)).toBe(SERIAL)
    // The small print is lost at this size, which is what the parts are for.
    expect(letters(image, PRINT.length, 2600 * scale, 2300 * scale, 2 * scale)).not.toBe(PRINT)
    const part = await look(documentId, { left: 60, top: 70, right: 80, bottom: 85 })
    expect([part.image.width, part.image.height]).toEqual([800, 450])
    expect(part.said.shown).toBe('The part from 60 to 80 percent across and from 70 to 85 percent down, 800 by 450 pixels. That is all the detail that the file has.')
    expect(letters(part.image, PRINT.length, 200, 200, 2)).toBe(PRINT)
  }, SLOW)

  it('is shown the right way up, whole or in part, however the camera was held', async () => {
    const upright = write(flat(600, 400, [90, 90, 90, 255]), SERIAL, 40, 300, 4)
    /** The file of a camera that was held this way: the pixels moved, and a mark that says so. */
    const held = async (orientation: number) => {
      const to: Record<number, (x: number, y: number) => [number, number]> = {
        1: (x, y) => [x, y], 2: (x, y) => [599 - x, y], 3: (x, y) => [599 - x, 399 - y], 4: (x, y) => [x, 399 - y],
        5: (x, y) => [y, x], 6: (x, y) => [y, 599 - x], 7: (x, y) => [399 - y, 599 - x], 8: (x, y) => [399 - y, x]
      }
      const raw = orientation > 4 ? flat(400, 600, [0, 0, 0, 255]) : flat(600, 400, [0, 0, 0, 255])
      for (let y = 0; y < 400; y++) for (let x = 0; x < 600; x++) {
        const [u, v] = to[orientation]!(x, y)
        raw.data.set(upright.data.subarray((y * 600 + x) * 4, (y * 600 + x) * 4 + 4), (v * raw.width + u) * 4)
      }
      return turned(await jpegOf(raw), orientation)
    }
    for (let orientation = 1; orientation <= 8; orientation++) {
      const documentId = await store(await held(orientation))
      const { image, said } = await look(documentId)
      expect([image.width, image.height, said.fileWidth, said.fileHeight], `${orientation}`).toEqual([600, 400, 600, 400])
      expect(letters(image, SERIAL.length, 40, 300, 4), `${orientation}`).toBe(SERIAL)
      const part = (await look(documentId, { top: 50, right: 60 })).image
      expect([part.width, part.height], `${orientation}`).toEqual([360, 200])
      expect(letters(part, SERIAL.length, 40, 100, 4), `${orientation}`).toBe(SERIAL)
    }
  }, SLOW)
})

it('shows PNG and WebP, by what is in the file and not by its name, and clear parts as white', async () => {
  const drawing = write(flat(900, 300, [255, 255, 255, 0]), 'M8-X-125', 50, 100, 6)
  const { image } = await look(await store(pngOf(drawing), 'application/octet-stream', 'plan.bin'))
  expect([image.width, image.height]).toEqual([900, 300])
  expect(letters(image, 8, 50, 100, 6)).toBe('M8-X-125')
  for (const value of at(image, 800, 20)) expect(value).toBeGreaterThan(250)
  const photo = await look(await store(await webpOf(write(scene(800, 600), 'PN-5', 100, 100, 6)), 'image/jpeg', 'wrong.jpg'))
  expect(letters(photo.image, 4, 100, 100, 6)).toBe('PN-5')
  // A line of one pixel in a wide plan fades, and is still there.
  const plan = flat(6000, 1000, [255, 255, 255, 255])
  for (let y = 0; y < 1000; y++) plan.data.set([0, 0, 0, 255], (y * 6000 + 3000) * 4)
  const wide = (await look(await store(pngOf(plan), 'image/png', 'plan.png'))).image
  expect([wide.width, wide.height]).toEqual([1568, 261])
  expect(Math.min(at(wide, 783, 130)[0]!, at(wide, 784, 130)[0]!)).toBeLessThan(215)
})

it('shows the smallest pictures and parts there can be', async () => {
  const dot = await store(pngOf(flat(1, 1, [200, 30, 30, 255])), 'image/png', 'dot.png')
  expect((await look(dot)).image).toMatchObject({ width: 1, height: 1 })
  const strip = await store(pngOf(flat(5000, 1, [200, 30, 30, 255])), 'image/png', 'strip.png')
  expect((await look(strip)).image).toMatchObject({ width: 1568, height: 1 })
  expect((await look(strip, { left: 99.999, right: 100 })).image).toMatchObject({ width: 1, height: 1 })
  expect((await refusal(strip, { left: 50, right: 50 })).fields).toHaveProperty('right')
  expect((await refusal(strip, { top: 80, bottom: 20 })).fields).toHaveProperty('bottom')
  expect((await refusal(strip, { right: 101 })).fields).toHaveProperty('right')
})

it('keeps the answer within what clients take, also for a picture that is all noise', async () => {
  const image = scene(1568, 1568)
  let noise = 7
  for (let i = 0; i < image.data.length; i++) if (i % 4 < 3) image.data[i] = (noise = (noise * 1103515245 + 12345) & 0x7fffffff) >> 16
  const { jpeg } = await look(await store(pngOf(image), 'image/png', 'noise.png'))
  expect(jpeg.length).toBeLessThanOrEqual(IMAGE_LIMITS.bytes)
}, SLOW)

it('says why something else cannot be shown, and what can be done instead', async () => {
  const ftyp = (brand: string) => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from(`ftyp${brand}\0\0\0\0mif1`, 'latin1')])
  for (const [bytes, words] of [
    [ftyp('heic'), 'a HEIC photo'], [ftyp('heim'), 'a HEIC photo'], [ftyp('M4A '), 'a video or a sound file'], [ftyp('avif'), 'an AVIF'], [Buffer.from('GIF89a........'), 'a GIF'], [Buffer.from('II*\0........', 'latin1'), 'a TIFF'],
    [Buffer.from('<?xml version="1.0"?><svg xmlns="x"/>'), 'an SVG drawing']
  ] as const) {
    const refused = await refusal(await store(bytes as Buffer))
    expect(refused.code, words).toBe('documentHasNoPicture')
    expect(refused.message).toContain(`This is ${words}, and`)
    expect(refused.message).toContain('download_document')
  }
  const refused = await refusal(await store(await pdfOf(['Text']), 'application/pdf', 'manual.pdf'))
  expect(refused).toMatchObject({ code: 'documentHasNoPicture', message: expect.stringContaining('read_document') })
  const external = boat.create('shipkeeperDocuments', { title: 'Photo', type: 'photo', sourceKind: 'external', locator: 'Album' })
  expect(await refusal(external)).toMatchObject({ code: 'externalDocument' })
  // And the other way round: reading a photo leads here.
  expect((await agent.refusal('read_document', { documentId: await store(await jpegOf(scene(20, 20))) })).message).toContain('view_document')
  const gone = await store(await jpegOf(scene(20, 20)))
  rmSync(boat.services.storedFile(gone).path)
  expect((await refusal(gone)).code).toBe('fileMissing')
})

describe('files that are made to do harm', () => {
  const grew = async (work: () => Promise<unknown>) => {
    const before = process.memoryUsage.rss()
    let most = 0
    const timer = setInterval(() => (most = Math.max(most, process.memoryUsage.rss() - before)), 5)
    await work()
    clearInterval(timer)
    return most / 1024 / 1024
  }

  it('refuses a small file that claims to be huge before it unpacks anything', async () => {
    const small = await jpegOf(scene(64, 64))
    const webp = Buffer.alloc(40)
    webp.write('RIFF\x20\0\0\0WEBPVP8X\x0a\0\0\0', 'latin1')
    webp.fill(0xff, 24, 30)
    const forged: Array<[Buffer, string]> = [
      [jpegClaiming(small, 65000, 65000), '65000 by 65000'], [pngClaiming(200_000, 200_000, Buffer.alloc(100)), '200000 by 200000'],
      [pngClaiming(0xffffffff, 0xffffffff, Buffer.alloc(100)), '4294967295'], [webp, '16777216 by 16777216']
    ]
    for (const [bytes, size] of forged) {
      const id = await store(bytes)
      const megabytes = await grew(async () => expect(await refusal(id)).toMatchObject({ code: 'documentUnreadable', message: expect.stringContaining(size) }))
      expect(megabytes, size).toBeLessThan(150)
    }
  })

  it('is not misled about the size by what only a decoder passes over', async () => {
    // FF 00 is no segment. A reader that takes it for one lands in the comment, which has the frame header of a small picture.
    const small = await jpegOf(scene(64, 64), { progressive: true })
    const large = jpegClaiming(small, 9000, 9000)
    const frame = small.subarray(small.indexOf(Buffer.from([0xff, 0xc2])))
    for (const stray of [[0xff, 0x00], [0xff, 0x02], [0xff, 0xff, 0x00], [0xff, 0xbf]]) {
      const segments = large.subarray(2, large.indexOf(Buffer.from([0xff, 0xda])))
      const comment = Buffer.concat([Buffer.from([0xff, 0xfe, 0, 21]), frame.subarray(0, 19)])
      const before = Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.from(stray), Buffer.from([0, 0]), segments, comment])
      before.writeUInt16BE(segments.length + 6, 2 + stray.length)
      const id = await store(Buffer.concat([before, large.subarray(large.indexOf(Buffer.from([0xff, 0xda])))]))
      // By what the file says, and not only once the decoder takes too much.
      expect((await refusal(id)).message, stray.join()).toContain('damaged')
    }
    // A WebP whose outer size is not that of the picture inside.
    const inner = (await webpOf(scene(2000, 1500))).subarray(12)
    const outer = Buffer.alloc(30)
    outer.write('RIFF', 0, 'latin1')
    outer.writeUInt32LE(22 + inner.length, 4)
    outer.write('WEBPVP8X', 8, 'latin1')
    outer.writeUInt32LE(10, 16)
    outer.writeUIntLE(63, 24, 3)
    outer.writeUIntLE(63, 27, 3)
    expect((await refusal(await store(Buffer.concat([outer, inner])))).code).toBe('documentUnreadable')
  })

  it('stops a decoder that takes more memory than allowed, in its thread and from outside', async () => {
    const path = join(boat.dir, 'hungry')
    const all = { left: 0, top: 0, right: 100, bottom: 100 }
    const reader = new ImageReader({ bytesPerPixel: 0, baseBytes: 30 * 1024 * 1024 })
    // The decoder for JPEG has to ask, so it stops even while the server is busy and cannot watch.
    const jpeg = await jpegOf(scene(5000, 3000))
    writeFileSync(path, jpeg)
    const refused = reader.show(path, jpeg.length, all).then(() => null, (error) => error)
    const before = process.memoryUsage.rss()
    await new Promise((done) => setTimeout(done, 20))
    for (const until = Date.now() + 1000; Date.now() < until; );
    // All 15 million pixels take about 180 MB in the end.
    // It stays near 50, and goes past 100 without the limit in the thread.
    expect((process.memoryUsage.rss() - before) / 1024 / 1024).toBeLessThan(75)
    expect(await refused).toMatchObject({ message: expect.stringContaining('more time or memory') })
    // The one for PNG does not ask, and is stopped by whoever watches.
    const png = pngClaiming(6000, 4000, Buffer.alloc(24_001 * 4000))
    writeFileSync(path, png)
    await expect(reader.show(path, png.length, all)).rejects.toMatchObject({ message: expect.stringContaining('more time or memory') })
  }, SLOW)

  it('refuses one that holds less, or something else, than it says', async () => {
    const small = await jpegOf(scene(64, 64))
    for (const bytes of [
      pngClaiming(3000, 3000, Buffer.alloc(100)), pngClaiming(0, 10, Buffer.alloc(100)), pngClaiming(20, 20, Buffer.from('')),
      jpegClaiming(small, 0, 64), jpegClaiming(small, 64, 0), small.subarray(0, 20), small.subarray(0, 3), Buffer.from([0xff, 0xd8]),
      Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.alloc(5000, 0xff)]), Buffer.concat([small.subarray(0, 2), Buffer.from([0xff, 0xe1, 0, 0]), small.subarray(2)]),
      Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1'), Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1'), Buffer.alloc(100, 1)])
    ]) {
      expect(await refusal(await store(bytes)), bytes.toString('hex', 0, 40)).toMatchObject({ code: 'documentUnreadable', message: expect.stringContaining('damaged') })
    }
    // It goes on with the next one.
    expect((await look(await store(small))).image.width).toBe(64)
  })

  it('survives a picture that is changed anywhere, and never fails in another way', async () => {
    const files = [await jpegOf(scene(120, 90)), turned(await jpegOf(scene(120, 90)), 6), pngOf(scene(60, 40)), await webpOf(scene(120, 90))]
    let random = 11
    const next = (below: number) => (random = (random * 1103515245 + 12345) & 0x7fffffff) % below
    const reader = new ImageReader({}, new Turns(1000))
    const outcomes = { shown: 0, refused: 0 }
    const path = join(boat.dir, 'changed')
    for (let i = 0; i < 80; i++) {
      const bytes = Buffer.from(files[i % 4]!)
      // Mostly in the first part, where a file says what it is.
      for (let n = 0; n < 1 + next(8); n++) bytes[2 + next(i % 3 ? 300 : bytes.length - 2)] = next(256)
      writeFileSync(path, bytes)
      await reader.show(path, bytes.length, { left: 0, top: 0, right: 100, bottom: 100 }).then(
        () => outcomes.shown++,
        (error) => {
          expect(['documentUnreadable', 'documentHasNoPicture'], String(error)).toContain(error.code)
          outcomes.refused++
        }
      )
    }
    expect(outcomes.shown).toBeGreaterThan(5)
    expect(outcomes.refused).toBeGreaterThan(5)
  }, SLOW)

  it('stops at its time in the middle of unpacking, and leaves the server alone', async () => {
    const path = join(boat.dir, 'large')
    const bytes = pngClaiming(5000, 4000, Buffer.alloc(20_001 * 4000))
    writeFileSync(path, bytes)
    const all = { left: 0, top: 0, right: 100, bottom: 100 }
    const reader = new ImageReader({ milliseconds: 1_000_000 })
    // The clock is moved by hand once the thread has grown, which it does only for the pixels. So nothing depends on how fast the computer is.
    const now = Date.now.bind(Date)
    const start = process.memoryUsage.rss()
    let late = false
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now() + ((late ||= process.memoryUsage.rss() - start > 40 * 1024 * 1024) ? 2_000_000 : 0))
    try {
      await expect(reader.show(path, bytes.length, all)).rejects.toMatchObject({ code: 'documentUnreadable', message: expect.stringContaining('more time or memory') })
      expect(late).toBe(true)
    } finally {
      clock.mockRestore()
    }
    // The next one gets its turn, and as much time as it takes.
    expect(await reader.show(path, bytes.length, all)).toMatchObject({ width: 1568, height: 1254 })
    await expect(new ImageReader({ fileBytes: 10 }).show(path, bytes.length, { left: 0, top: 0, right: 100, bottom: 100 })).rejects.toMatchObject({ code: 'documentUnreadable' })
    await expect(new ImageReader({ pixels: 1_000_000 }).show(path, bytes.length, { left: 0, top: 0, right: 100, bottom: 100 })).rejects.toThrow('5000 by 4000')
  }, SLOW)

  it('does not unpack a large one while the server has little memory free', async () => {
    const id = await store(await jpegOf(scene(3000, 2000)))
    const free = vi.spyOn(process, 'availableMemory').mockReturnValue(300 * 1024 * 1024)
    try {
      expect(await refusal(id)).toMatchObject({ code: 'documentUnreadable', message: expect.stringContaining('too little memory free just now to unpack 6 million pixels') })
      expect((await look(await store(await jpegOf(scene(1000, 800))))).image.width).toBe(1000)
    } finally {
      free.mockRestore()
    }
    expect((await look(id)).image.width).toBe(1568)
  }, SLOW)

  it('takes one file at a time with the PDFs, turns the rest away when too many wait, and stops at once', async () => {
    const turns = new Turns(2)
    const [images, pdfs] = [new ImageReader({}, turns), new PdfReader({}, turns)]
    const [photo, manual] = [join(boat.dir, 'photo'), join(boat.dir, 'manual')]
    const [jpeg, pdf] = [await jpegOf(scene(3000, 2000)), await pdfOf(['Replace the impeller'])]
    writeFileSync(photo, jpeg)
    writeFileSync(manual, pdf)
    const all = { left: 0, top: 0, right: 100, bottom: 100 }
    const order: string[] = []
    const first = images.show(photo, jpeg.length, all).then(() => order.push('photo'))
    const second = pdfs.read('a', manual, pdf.length, () => [1]).then(() => order.push('manual'))
    const third = images.show(photo, jpeg.length, all).then(() => order.push('again'))
    await expect(pdfs.read('b', manual, pdf.length, () => [1])).rejects.toMatchObject({ code: 'documentReaderBusy' })
    await Promise.all([first, second, third])
    expect(order).toEqual(['photo', 'manual', 'again'])
    const last = images.show(photo, jpeg.length, all).catch((error) => error)
    await new Promise((done) => setTimeout(done, 30))
    images.stop()
    expect(await last).toMatchObject({ code: 'documentReaderBusy' })
  }, SLOW)
})
