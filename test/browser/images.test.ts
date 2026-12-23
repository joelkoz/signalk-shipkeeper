import { crc32, deflateSync } from 'node:zlib'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { type App, expectNoSideScroll, startApp } from './app.js'
import { settles, shot } from './helpers.js'
import type { Page } from './playwright.js'
import { ALL, downloaded, upload } from './records.js'

/** A picture made of stripes, in grey with the given number of bits for each pixel. */
function png(width: number, height: number, bits: 1 | 8 = 8): Buffer {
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
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100" onload="parent.hit=1;window.hit=1"><script>parent.hit=1;fetch('https://evil.example/script')</script>
<image href="https://evil.example/picture.png" width="10" height="10"/><style>@import url(https://evil.example/style.css);</style>
<foreignObject width="50" height="50"><iframe xmlns="http://www.w3.org/1999/xhtml" src="https://evil.example/frame"/></foreignObject><rect x="50" width="100" height="100" fill="teal"/></svg>`

let app: App
const ids: Record<string, string> = {}
beforeAll(async () => {
  app = await startApp()
  ids.photo = await upload(app, 'Engine room', 'engine.png', png(2400, 1600), 'photo', 'image/png')
  ids.typeless = await upload(app, 'Shaft seal', 'SEAL.PNG', png(40, 30), 'photo', 'application/octet-stream')
  ids.heic = await upload(app, 'Bilge', 'IMG_0001.HEIC', 'not really', 'photo', 'image/heic')
  ids.link = await app.api.create('shipkeeperDocuments', { title: 'Yard photo', type: 'photo', sourceKind: 'external', locator: 'https://yard.example/photo.jpg' })
  ids.service = (await app.api.ok('recordService', { title: 'Haul out', target: { kind: 'vessel' }, completion: { dateQuality: 'unknown', documentIds: [ids.photo, ids.typeless, ids.heic, ids.link] } })).task.id
})
afterAll(() => app?.close())

const viewer = (page: Page, title = 'Engine room') => page.getByRole('dialog', { name: title })
const view = (page: Page, title = 'Engine room') => page.getByRole('button', { name: `View Document: ${title}` })
const frame = (page: Page) => page.getByRole('group', { name: 'Image' })
const content = (id: string) => `**/documents/${id}/content`
async function show(title: string, filename: string, file: Buffer | string, mediaType: string) {
  const page = await app.open(`#/documents/${await upload(app, title, filename, file, 'photo', mediaType)}`)
  await view(page, title).click()
  return { page, dialog: viewer(page, title) }
}

it('offers to view images wherever a file can be opened, and says why some open elsewhere', async () => {
  const page = await app.open(`#/history/${ids.service}`)
  await view(page, 'Shaft seal').click()
  await viewer(page, 'Shaft seal').getByRole('img', { name: 'Shaft seal' }).waitFor()
  await viewer(page, 'Shaft seal').getByText('40 × 30 pixels').waitFor()
  // It is as large as it gets.
  expect(await viewer(page, 'Shaft seal').getByRole('button', { name: 'Full size' }).count()).toBe(0)
  await page.keyboard.press('Escape')
  await view(page).waitFor()
  await page.getByRole('link', { name: 'Open file: Bilge, in a new tab' }).waitFor()
  await page.getByRole('link', { name: 'Open link: Yard photo, in a new tab' }).waitFor()
  expect(await page.getByRole('button', { name: /^View Document/ }).count()).toBe(2)
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/documents/${ids.heic}`)
  await page.getByText('This browser cannot show HEIC images here.').waitFor()
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/documents/${ids.photo}`)
  await view(page).waitFor()
  expect(await page.getByText('This browser cannot show').count()).toBe(0)
  await page.context().close()
})

it.each(ALL)('fits an image to the dialog, and shows it at full size to move around in, on a %s', async (size) => {
  const page = await app.open(`#/documents/${ids.photo}`, { size, dark: size === 'tablet', as: 'reader' })
  await view(page).click()
  const dialog = viewer(page)
  const image = dialog.getByRole('img', { name: 'Engine room' })
  await image.waitFor()
  await dialog.getByText('2400 × 1600 pixels').waitFor()
  const hidden = () => frame(page).evaluate((e) => [e.scrollWidth - e.clientWidth, e.scrollHeight - e.clientHeight])
  expect(await hidden()).toEqual([0, 0])
  const box = (await image.boundingBox())!
  expect(box.width / box.height).toBeCloseTo(1.5, 1)
  await shot(page, `image-${size}`)
  // Everything is in reach without scrolling the dialog.
  const tools = (await dialog.getByRole('button', { name: 'Full size' }).boundingBox())!
  expect(tools.y + tools.height).toBeLessThanOrEqual(page.viewportSize()!.height)
  await expectNoSideScroll(page)

  await dialog.getByRole('button', { name: 'Full size' }).click()
  await settles(async () => (await image.boundingBox())!.width).toBe(2400)
  const place = () => frame(page).evaluate((e) => [(e.scrollLeft + e.clientWidth / 2) / e.scrollWidth, (e.scrollTop + e.clientHeight / 2) / e.scrollHeight])
  const [x, y] = await place()
  expect([x, y]).toEqual([expect.closeTo(0.5, 1), expect.closeTo(0.5, 1)])
  await shot(page, `image-${size}-full`)
  await expectNoSideScroll(page)
  await frame(page).focus()
  await page.keyboard.press('ArrowRight')
  await settles(async () => (await place())[0]! > x!).toBe(true)

  const middle = (await frame(page).boundingBox())!
  const [cx, cy] = [middle.x + middle.width / 2, middle.y + middle.height / 2]
  const before = await place()
  if (size === 'phone') {
    const client = await page.context().newCDPSession(page)
    // Chrome keeps a slightly slanted swipe on one axis, so swipe along each. Its own scroll gesture does nothing on Linux.
    for (const [dx, dy] of [[10, 0], [0, 8]] as const) {
      const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', step = 0) =>
        client.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: cx + dx * step, y: cy + dy * step }] })
      await touch('touchStart')
      for (let step = 1; step <= 10; step++) await touch('touchMove', step)
      await touch('touchEnd')
    }
  } else {
    await page.mouse.move(cx, cy)
    await page.mouse.down()
    await page.mouse.move(cx + 100, cy + 80, { steps: 5 })
    await page.mouse.up()
  }
  await settles(async () => (await place()).map((now, i) => now < before[i]!)).toEqual([true, true])
  // Moving it is not a click, which would fit it to the dialog again.
  expect((await image.boundingBox())!.width).toBe(2400)
  await dialog.getByRole('button', { name: 'Fit to window' }).click()
  await settles(hidden).toEqual([0, 0])

  // A click enlarges the part it is on.
  const fitted = (await image.boundingBox())!
  await page.mouse.click(fitted.x + fitted.width * 0.75, fitted.y + fitted.height * 0.5)
  await settles(async () => (await image.boundingBox())!.width).toBe(2400)
  expect((await place())[0]).toBeCloseTo(0.75, 1)
  // The same part stays in the middle when the device is turned, and everything stays in reach.
  const { width, height } = page.viewportSize()!
  const was = await frame(page).evaluate((e) => e.clientWidth)
  await page.setViewportSize({ width: height, height: width })
  await settles(() => frame(page).evaluate((e) => e.clientWidth)).not.toBe(was)
  await settles(async () => Math.abs((await place())[0]! - 0.75)).toBeLessThan(0.01)
  await shot(page, `image-${size}-turned`)
  const turned = (await dialog.getByRole('button', { name: 'Fit to window' }).boundingBox())!
  expect(turned.y + turned.height).toBeLessThanOrEqual(width)
  await expectNoSideScroll(page)
  await dialog.getByRole('button', { name: 'Close' }).click()
  await settles(() => view(page).evaluate((e) => e === document.activeElement)).toBe(true)
  await page.context().close()
})

it('takes a photo from the camera of a phone, turns it the right way up and gives the original back', async () => {
  const page = await app.open('#/documents', { size: 'phone' })
  const drawn = await page.evaluate(async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 400, height: 200 })
    canvas.getContext('2d')!.fillRect(0, 0, 200, 200)
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg'))
    return [...new Uint8Array(await blob!.arrayBuffer())]
  })
  // The camera was held on its side: orientation 6 in the picture's Exif data.
  const exif = Buffer.from('ffe1002245786966000049492a00080000000100120103000100000006000000' + '00000000', 'hex')
  const photo = Buffer.concat([Buffer.from(drawn.slice(0, 2)), exif, Buffer.from(drawn.slice(2))])
  await page.getByRole('button', { name: 'Add document' }).click()
  await page.getByRole('dialog').locator('input[capture=environment]').setInputFiles({ name: 'image.jpg', mimeType: 'image/jpeg', buffer: photo })
  await page.getByLabel('Title').fill('Hose clamp')
  await page.getByRole('button', { name: 'Upload', exact: true }).click()
  await view(page, 'Hose clamp').click()
  const dialog = viewer(page, 'Hose clamp')
  await dialog.getByText('200 × 400 pixels').waitFor()
  const box = (await dialog.getByRole('img', { name: 'Hose clamp' }).boundingBox())!
  expect(box.height / box.width).toBeCloseTo(2, 1)
  const { name, content } = await downloaded(page, () => dialog.getByRole('link', { name: 'Download original' }).click())
  expect([name, content.equals(photo)]).toEqual(['image.jpg', true])
  await page.context().close()
})

it('explains an iPhone photo in its own format when it is added', async () => {
  const page = await app.open('#/documents')
  await page.getByRole('button', { name: 'Add document' }).click()
  await page.getByRole('dialog').locator('input[type=file]').first().setInputFiles({ name: 'IMG_0002.heic', mimeType: 'application/octet-stream', buffer: Buffer.from('not really') })
  await page.getByRole('dialog').getByText('This browser cannot show HEIC images here.').waitFor()
  expect(await page.getByRole('textbox', { name: 'Type' }).or(page.getByRole('combobox', { name: 'Type' })).first().inputValue()).toBe('Photo')
  await page.context().close()
})

it('views an iPhone photo in a browser that says it can show one', async () => {
  const page = await app.open('#/more')
  // As Safari answers: it chooses the source of that type.
  await page.addInitScript(() => Object.defineProperty(HTMLImageElement.prototype, 'currentSrc', { get(this: HTMLImageElement) { return this.parentElement?.querySelector('source[type="image/heic"]')?.getAttribute('srcset') ?? this.src } }))
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/?heic#/documents/${ids.heic}`)
  await view(page, 'Bilge').click()
  await viewer(page, 'Bilge').getByText('Could not show this image').waitFor()
  expect(await page.getByText('This browser cannot show').count()).toBe(0)
  await page.context().close()
})

it('shows an SVG drawing without running or fetching what is in it', async () => {
  const { page, dialog } = await show('Wiring', 'wiring.svg', SVG, 'image/svg+xml')
  const image = dialog.getByRole('img', { name: 'Wiring' })
  await image.waitFor()
  // Opened in a tab of its own, a data address has no access to ShipKeeper. A blob address would.
  expect(await image.getAttribute('src')).toMatch(/^data:image\/svg\+xml;base64,/)
  expect(await dialog.locator('svg script, iframe, object, embed').count()).toBe(0)
  // Black lines on nothing stay readable in the dark.
  expect(await image.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe('rgb(255, 255, 255)')
  const before = (await image.boundingBox())!
  expect(before.width / before.height).toBeCloseTo(2, 1)
  await dialog.getByRole('button', { name: 'Enlarge' }).click()
  await settles(async () => (await image.boundingBox())!.width).toBeGreaterThan(before.width * 2)
  expect(await page.evaluate(() => (window as { hit?: number }).hit)).toBeUndefined()
  await page.context().close()
})

it('never takes the type of an image from the file, which would run as a page in a tab of its own', async () => {
  const { page, dialog } = await show('Disguised', 'photo.png', png(40, 30), 'text/html')
  const address = await dialog.getByRole('img', { name: 'Disguised' }).getAttribute('src')
  expect(await page.evaluate(async (url) => (await (await fetch(url)).blob()).type, address!)).toBe('image/png')
  await page.context().close()
})

it('says so when an image is damaged or cannot be loaded, and tries again', async () => {
  const page = await app.open(`#/documents/${ids.photo}`)
  await page.route(content(ids.photo!), (route) => route.fulfill({ status: 404, json: { code: 'fileMissing', message: 'The stored file is missing from the server.' } }))
  await view(page).click()
  await viewer(page).getByRole('alert').getByText('The stored file is missing from the server.').waitFor()
  await page.unroute(content(ids.photo!))
  await page.route(content(ids.photo!), (route) => route.fulfill({ status: 200, contentType: 'image/png', body: png(80, 80).subarray(0, 20) }))
  await viewer(page).getByRole('button', { name: 'Try again' }).click()
  await viewer(page).getByRole('alert').getByText('The file may be damaged').waitFor()
  await viewer(page).getByRole('link', { name: 'Download original' }).waitFor()
  await page.unroute(content(ids.photo!))
  // Cut short after its start: the browser shows what there is and reports nothing.
  await page.route(content(ids.photo!), (route) => route.fulfill({ status: 200, contentType: 'image/png', body: png(80, 80).subarray(0, -30) }))
  await viewer(page).getByRole('button', { name: 'Try again' }).click()
  await viewer(page).getByRole('alert').getByText('Part of the image may be missing.').waitFor()
  await viewer(page).getByRole('img', { name: 'Engine room' }).waitFor()
  // A try that fails says why, not that the file is damaged.
  await page.unroute(content(ids.photo!))
  await page.route(content(ids.photo!), (route) => route.abort())
  await viewer(page).getByRole('button', { name: 'Try again' }).click()
  await viewer(page).getByRole('alert').getByText('No answer from the server').waitFor()
  await page.unroute(content(ids.photo!))
  await viewer(page).getByRole('button', { name: 'Try again' }).click()
  await viewer(page).getByRole('img', { name: 'Engine room' }).waitFor()
  expect(await viewer(page).getByRole('alert').count()).toBe(0)
  await page.context().close()
})

it('offers only the original of an image too large for a tablet, by its pixels or its bytes', async () => {
  const { page, dialog } = await show('Chart scan', 'scan.png', png(12_000, 12_000, 1), 'image/png')
  await dialog.getByText('Too large to show here').waitFor()
  await dialog.getByRole('link', { name: 'Download original' }).waitFor()
  expect(await dialog.locator('img').count()).toBe(0)
  await page.context().close()

  const other = await app.open('#/more')
  await other.route(`**/resources/shipkeeperDocuments/${ids.photo}`, async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), byteLength: 80_000_000 } })
  })
  let asked = false
  other.on('request', (request) => void (asked ||= request.url().endsWith('/content')))
  await other.goto(`${app.signalk.origin}/signalk-shipkeeper/#/documents/${ids.photo}`)
  await view(other).click()
  await viewer(other).getByText('Too large to show here').waitFor()
  expect(asked).toBe(false)
  await other.context().close()
})
