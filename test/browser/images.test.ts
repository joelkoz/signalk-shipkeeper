import { afterAll, beforeAll, expect, it } from 'vitest'
import { type App, type Size, expectNoSideScroll, startApp } from './app.js'
import { settles, shot } from './helpers.js'
import type { Page } from './playwright.js'
import { ALL, downloaded, png, upload } from './records.js'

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
const zoom = (page: Page) => page.getByRole('slider', { name: 'Zoom' })
const level = (page: Page) => zoom(page).getAttribute('aria-valuetext')
const width = async (page: Page) => (await frame(page).getByRole('img').boundingBox())!.width
/** What is in the middle, as fractions of the image. */
const middle = (page: Page) => frame(page).evaluate((e) => {
  const [view, image] = [e.getBoundingClientRect(), e.querySelector('img')!.getBoundingClientRect()]
  return [(view.x + e.clientLeft + e.clientWidth / 2 - image.x) / image.width, (view.y + e.clientTop + e.clientHeight / 2 - image.y) / image.height]
})
const near = ([x, y]: number[], within = 0.005) => [expect.closeTo(x!, -Math.log10(2 * within)), expect.closeTo(y!, -Math.log10(2 * within))]
/** Fingers on the screen, one after the other. An empty step lifts them. */
async function touches(page: Page, steps: { x: number; y: number }[][]) {
  const client = await page.context().newCDPSession(page)
  for (const [i, touchPoints] of steps.entries())
    await client.send('Input.dispatchTouchEvent', { type: !touchPoints.length ? 'touchEnd' : i ? 'touchMove' : 'touchStart', touchPoints })
}
const content = (id: string) => `**/documents/${id}/content`
async function show(title: string, filename: string, file: Buffer | string, mediaType: string, on = app, size: Size = 'desktop') {
  const page = await on.open(`#/documents/${await upload(on, title, filename, file, 'photo', mediaType)}`, { size })
  await view(page, title).click()
  return { page, dialog: viewer(page, title) }
}

it('offers to view images wherever a file can be opened, and says why some open elsewhere', async () => {
  const page = await app.open(`#/history/${ids.service}`)
  await view(page, 'Shaft seal').click()
  await viewer(page, 'Shaft seal').getByRole('img', { name: 'Shaft seal' }).waitFor()
  await viewer(page, 'Shaft seal').getByText('40 × 30 pixels').waitFor()
  // It fits at full size already.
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

it.each(ALL)('zooms an image to any size between with a slider, on a %s', async (size) => {
  const page = await app.open(`#/documents/${ids.photo}`, { size, dark: size === 'phone' })
  // Every size the image has from the start.
  await page.evaluate(() => {
    const seen: string[] = ((window as { sizes?: string[] }).sizes = [])
    new MutationObserver(() => {
      const image = document.querySelector<HTMLElement>('[aria-label=Image] img')
      if (image && seen.at(-1) !== image.style.width) seen.push(image.style.width)
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['style'] })
  })
  await view(page).click()
  await frame(page).getByRole('img').waitFor()
  // It fits from the first moment.
  await settles(() => page.evaluate(() => (window as { sizes?: string[] }).sizes!.length)).toBeGreaterThan(0)
  expect(await page.evaluate(() => (window as { sizes?: string[] }).sizes)).not.toContain('2400px')
  const fitted = await width(page)
  const percent = (now: number) => `${now < 480 ? Math.round(now / 2.4) / 10 : Math.round(now / 24)}%`
  expect(await level(page)).toBe(percent(fitted))
  await viewer(page).getByText(percent(fitted), { exact: true }).waitFor()
  const pressed = (name: string) => viewer(page).getByRole('button', { name }).getAttribute('aria-pressed')
  expect([await pressed('Fit to window'), await pressed('Full size')]).toEqual(['true', 'false'])

  // By mouse or finger, well above and below the thin line itself.
  const knob = (await zoom(page).boundingBox())!
  const [x, y] = [knob.x + knob.width / 2, knob.y + knob.height / 2]
  if (size === 'phone') await touches(page, [[{ x, y: y - 20 }], [{ x: x + 30, y: y - 20 }], [{ x: x + 60, y: y - 20 }], []])
  else {
    await page.mouse.move(x, y + 20)
    await page.mouse.down()
    await page.mouse.move(x + 60, y + 20, { steps: 4 })
    await page.mouse.up()
  }
  await settles(() => width(page)).toBeGreaterThan(fitted + 20)
  expect(await width(page)).toBeLessThan(2400)
  await settles(async () => (await level(page)) === percent(await width(page))).toBe(true)
  expect([await pressed('Fit to window'), await pressed('Full size')]).toEqual(['false', 'false'])
  await shot(page, `image-${size}-between`)

  // By keyboard, in even steps that do not miss full size, up to four times that.
  await zoom(page).focus()
  await page.keyboard.press('Home')
  await settles(() => width(page)).toBeCloseTo(fitted, 0)
  const seen: (string | null)[] = []
  while (seen.at(-1) !== '400%' && seen.length < 101) {
    await page.keyboard.press('ArrowRight')
    seen.push(await level(page))
  }
  expect(seen).toContain('100%')
  expect(seen.at(-1)).toBe('400%')
  await settles(() => width(page)).toBe(9600)
  expect(await middle(page)).toEqual(near([0.5, 0.5]))
  await expectNoSideScroll(page)

  // What is in the middle stays there through many steps, and when the device is turned.
  await frame(page).evaluate((e) => e.scrollTo(e.scrollWidth * 0.6, e.scrollHeight * 0.55))
  // The page hears of it in the next frame.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  const spot = await middle(page)
  for (let i = 0; i < 12; i++) await page.keyboard.press('ArrowLeft')
  expect(await width(page)).toBeLessThan(8000)
  expect(await middle(page)).toEqual(near(spot, 0.001))
  await page.keyboard.press('PageUp')
  expect(await middle(page)).toEqual(near(spot, 0.001))
  const [chosen, was] = [await level(page), await frame(page).evaluate((e) => e.clientWidth)]
  const { width: w, height: h } = page.viewportSize()!
  await page.setViewportSize({ width: h, height: w })
  await settles(() => frame(page).evaluate((e) => e.clientWidth)).not.toBe(was)
  await settles(() => middle(page)).toEqual(near(spot, 0.001))
  expect(await level(page)).toBe(chosen)

  // Everything is in reach without scrolling the dialog, upright and on its side.
  for (const viewport of [{ width: h, height: w }, { width: w, height: h }]) {
    await page.setViewportSize(viewport)
    for (const tool of [zoom(page), viewer(page).getByRole('button', { name: 'Fit to window' }), viewer(page).getByRole('button', { name: 'Full size' }), viewer(page).getByText('2400 × 1600 pixels')]) {
      await settles(async () => {
        const box = (await tool.boundingBox())!
        return box.x >= 0 && box.x + box.width <= viewport.width && box.y >= 0 && box.y + box.height <= viewport.height
      }).toBe(true)
    }
    const scrolls = () => viewer(page).evaluate((e) => [e, ...e.querySelectorAll('*')].filter((part) => part.scrollHeight > part.clientHeight && /auto|scroll/.test(getComputedStyle(part).overflowY)).map((part) => part.getAttribute('aria-label')))
    await settles(scrolls).toEqual(['Image'])
    await shot(page, `image-${size}-${viewport.width}`)
  }
  await viewer(page).getByRole('button', { name: 'Fit to window' }).click()
  await settles(() => width(page)).toBeCloseTo(fitted, 0)
  await page.context().close()
})

it('zooms by pinching, around the fingers or the pointer', async () => {
  const page = await app.open(`#/documents/${ids.photo}`, { size: 'phone' })
  await view(page).click()
  await frame(page).getByRole('img').waitFor()
  const fitted = await width(page)
  const box = (await frame(page).boundingBox())!
  const [x, y] = [box.x + box.width * 0.7, box.y + box.height / 2]
  /** Where a point on the screen is in the image. */
  const under = async (px: number) => (px - (await frame(page).getByRole('img').boundingBox())!.x) / (await width(page))
  const spread = (apart: number, at = x) => [{ x: at - apart / 2, y }, { x: at + apart / 2, y }]

  const start = await under(x)
  await touches(page, [spread(40), spread(60), spread(100), spread(160), []])
  await settles(() => width(page)).toBeCloseTo(fitted * 4, -1)
  expect(await under(x)).toBeCloseTo(start, 2)
  // Two fingers also move it.
  await touches(page, [spread(100), spread(100, x - 30), spread(100, x - 60), []])
  await settles(() => under(x - 60)).toBeCloseTo(start, 2)
  expect(await width(page)).toBeCloseTo(fitted * 4, -1)
  // It gets no smaller than the window, and the page itself is never zoomed.
  await touches(page, [spread(200), spread(100), spread(20), []])
  await settles(() => width(page)).toBeCloseTo(fitted, 0)
  expect(await page.evaluate(() => visualViewport!.scale)).toBe(1)

  // A trackpad in Chrome, Edge and Firefox.
  await page.mouse.move(x, y)
  await page.keyboard.down('Control')
  for (let i = 0; i < 10; i++) await page.mouse.wheel(0, -15)
  await page.keyboard.up('Control')
  await settles(() => width(page)).toBeCloseTo(fitted * Math.exp(1.5), -1)
  expect(await under(x)).toBeCloseTo(start, 2)
  // Dragged away and back, it goes on from where it is.
  const [there, now] = [await middle(page), await width(page)]
  await page.mouse.down()
  await page.mouse.move(x - 80, y, { steps: 2 })
  await settles(async () => (await middle(page))[0]! > there[0]! + 0.01).toBe(true)
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  await page.mouse.move(x, y, { steps: 2 })
  await settles(() => middle(page)).toEqual(near(there, 0.002))
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  await page.mouse.up()
  await zoom(page).press('ArrowRight')
  await settles(() => width(page)).toBeGreaterThan(now)
  expect(await middle(page)).toEqual(near(there, 0.002))
  await page.mouse.move(x, y)
  // Without a pinch it scrolls as ever.
  const before = await width(page)
  const place = await under(x)
  await page.mouse.wheel(60, 0)
  await settles(() => under(x)).toBeGreaterThan(place)
  expect(await width(page)).toBe(before)

  // Safari's own events. They say how much larger it is than at the start.
  await viewer(page).getByRole('button', { name: 'Fit to window' }).click()
  await settles(() => width(page)).toBeCloseTo(fitted, 0)
  const stopped = await frame(page).evaluate((e, at) => ([['gesturestart', 1], ['gesturechange', 1.5], ['gesturechange', 3]] as const).map(([type, scale]) =>
    !e.dispatchEvent(Object.assign(new Event(type, { bubbles: true, cancelable: true }), { scale, clientX: at.x, clientY: at.y }))), { x, y })
  expect(stopped).toEqual([true, true, true])
  await settles(() => width(page)).toBeCloseTo(fitted * 3, 0)
  expect(await under(x)).toBeCloseTo(start, 2)
  await page.context().close()
})

it('pinches only with fingers on the image, and leaves a page that is zoomed itself to the browser', async () => {
  const page = await app.open(`#/documents/${ids.photo}`, { size: 'phone' })
  await view(page).click()
  await frame(page).getByRole('img').waitFor()
  const fitted = await level(page)
  await viewer(page).getByRole('button', { name: 'Full size' }).click()
  const box = (await frame(page).boundingBox())!
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
  // A thumb rests on the title while a finger moves over the image. That does not zoom it.
  const start = await middle(page)
  const thumb = { x: 60, y: 38, id: 1 }
  await touches(page, [[thumb], [thumb, { x, y, id: 2 }], ...[15, 40, 70, 100].map((dx) => [thumb, { x: x - dx, y, id: 2 }]), []])
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
  expect(await level(page)).toBe('100%')
  expect((await middle(page))[1]).toBeCloseTo(start[1]!, 2)

  /** Sends touches as a browser does: the image hears nothing of a finger elsewhere. */
  const send = (steps: [type: string, inside: number[], outside?: number][], gesture?: number) => frame(page).evaluate((e, { steps, gesture, x, y }) => {
    const touch = (target: Element, dx: number, identifier: number) => new Touch({ identifier, target, clientX: x + dx, clientY: y })
    for (const [type, inside, outside] of steps) {
      const touches = [...inside.map((dx, i) => touch(e.firstElementChild!, dx, i)), ...(outside === undefined ? [] : [touch(document.body, outside, 9)])]
      e.dispatchEvent(new TouchEvent(type, { touches, changedTouches: touches.length ? touches : [touch(e, 0, 0)], bubbles: true, cancelable: true }))
      if (gesture && type === 'touchmove') e.dispatchEvent(Object.assign(new Event('gesturechange', { cancelable: true }), { scale: gesture, clientX: x, clientY: y }))
    }
  }, { steps, gesture, x, y })
  // The thumb is lifted first, and the finger moves on.
  await send([['touchstart', [0], 90], ['touchmove', [-20], 90], ['touchmove', [-40]], ['touchend', []]])
  expect([await level(page), app.problems]).toEqual(['100%', []])
  // A third finger stops the pinch. Two of them go on from where they are, without a jump.
  await send([['touchstart', [-50, 50]], ['touchmove', [-75, 75]], ['touchstart', [-75, 75, 0]], ['touchmove', [-20, 90, 0]], ['touchend', [-10, 10]], ['touchmove', [-10, 10]], ['touchcancel', []], ['touchmove', [-90, 90]], ['touchend', []]])
  expect(await level(page)).toBe('150%')
  // Safari on a tablet reports the same pinch a second time.
  await send([['touchstart', [-50, 50]], ['touchmove', [-100, 100]], ['touchend', []]], 2)
  expect(await level(page)).toBe('300%')

  /** Whether the browser is kept from zooming the page with a pinch there. */
  const stopped = (selector: string) => page.evaluate((selector) => {
    const target = document.querySelector(selector)!
    const touches = [-40, 40].map((dx, identifier) => new Touch({ identifier, target, clientX: 150 + dx, clientY: 60 }))
    const stops = ['touchstart', 'touchmove'].map((type) => !target.dispatchEvent(new TouchEvent(type, { touches, changedTouches: touches, bubbles: true, cancelable: true })))
    target.dispatchEvent(new TouchEvent('touchend', { changedTouches: touches, bubbles: true, cancelable: true }))
    return [...stops, !target.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true, bubbles: true, cancelable: true }))]
  }, selector)
  expect(await stopped('[role=dialog] h2')).toEqual([false, false, false])
  expect(await stopped('[aria-label=Image]')).toEqual([true, true, true])

  // Someone who zoomed the page itself can pinch it back, even if the image fills the screen.
  const client = await page.context().newCDPSession(page)
  const allowed = () => frame(page).evaluate((e) => getComputedStyle(e).touchAction)
  expect(await allowed()).toBe('pan-x pan-y')
  await client.send('Emulation.setPageScaleFactor', { pageScaleFactor: 2 })
  // Chrome's short name for all three.
  await settles(allowed).toBe('manipulation')
  expect(await stopped('[aria-label=Image]')).toEqual([false, false, false])
  await send([['touchstart', [-50, 50]], ['touchmove', [-20, 20]], ['touchend', []]])
  expect(await level(page)).toBe('300%')
  // Safari's gesture belongs to the page to its end, also when the page is back at its own size before that.
  const gesture = (type: string, scale: number) => frame(page).evaluate((e, { type, scale, x, y }) => void e.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { scale, clientX: x, clientY: y })), { type, scale, x, y })
  await gesture('gesturestart', 1)
  await gesture('gesturechange', 0.6)
  await client.send('Emulation.setPageScaleFactor', { pageScaleFactor: 1 })
  await settles(allowed).toBe('pan-x pan-y')
  await gesture('gesturechange', 0.3)
  expect(await level(page)).toBe('300%')
  await send([['touchstart', [-50, 50]], ['touchmove', [-1, 1]], ['touchend', []]])
  await settles(() => level(page)).toBe(fitted)
  await page.context().close()
})

it('keeps its place and its size with scroll bars that take room', async () => {
  const other = await startApp({ scrollBars: true })
  try {
    const { page, dialog } = await show('Engine room', 'engine.png', png(2400, 1600), 'image/png', other)
    await dialog.getByRole('button', { name: 'Full size' }).click()
    await settles(() => width(page)).toBe(2400)
    expect(await frame(page).evaluate((e: HTMLElement) => e.offsetWidth - e.clientWidth)).toBeGreaterThan(8)
    const box = (await frame(page).boundingBox())!
    await page.mouse.move(box.x + 300, box.y + 200)
    const start = await middle(page)
    await page.keyboard.down('Control')
    for (let i = 0; i < 40; i++) await page.mouse.wheel(0, i % 2 ? 2 : -2)
    await page.keyboard.up('Control')
    await settles(() => middle(page)).toEqual(near(start, 0.002))
    await page.context().close()

    // A drawing shaped like the frame, barely larger than fits: its size must not depend on the bars it causes.
    const drawing = await show('Wiring', 'wiring.svg', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 205 100"><path d="M0 0L205 100"/></svg>', 'image/svg+xml', other)
    await frame(drawing.page).getByRole('img').waitFor()
    for (let step = 0; step < 3; step++) {
      await zoom(drawing.page).press('ArrowRight')
      const widths = await frame(drawing.page).evaluate(async (e) => {
        const seen = new Set<number>()
        for (let i = 0; i < 20; i++) {
          await new Promise((done) => requestAnimationFrame(done))
          seen.add(e.querySelector('img')!.getBoundingClientRect().width)
        }
        return [...seen]
      })
      expect(widths).toHaveLength(1)
    }
    await drawing.page.context().close()
  } finally {
    await other.close()
  }
})

it('fits an image that is barely larger than the window, and keeps a drawing enlarged when turned', async () => {
  const { page, dialog } = await show('Label', 'label.png', png(1170, 300), 'image/png')
  await frame(page).getByRole('img').waitFor()
  const fitted = await width(page)
  expect(fitted).toBeLessThan(1170)
  await zoom(page).press('ArrowRight')
  await settles(() => width(page)).toBe(1170)
  await zoom(page).press('Home')
  await settles(() => width(page)).toBe(fitted)
  expect(await dialog.getByRole('button', { name: 'Fit to window' }).getAttribute('aria-pressed')).toBe('true')
  await page.context().close()

  const plan = await show('Plan', 'plan.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="4000" height="3000"><path d="M0 0L4000 3000" stroke="#000"/></svg>', 'image/svg+xml', app, 'tablet')
  const enlarge = plan.dialog.getByRole('button', { name: 'Enlarge' })
  await enlarge.click()
  await settles(() => width(plan.page)).toBeCloseTo(4000, 0)
  const was = await level(plan.page)
  await plan.page.setViewportSize({ width: 1180, height: 820 })
  await settles(() => level(plan.page)).not.toBe(was)
  await settles(() => width(plan.page)).toBeCloseTo(4000, 0)
  expect(await enlarge.getAttribute('aria-pressed')).toBe('true')
  await plan.page.context().close()
})

it('enlarges a small photo past full size, to read what is on it', async () => {
  const { page, dialog } = await show('Serial number', 'plate.png', png(400, 300), 'image/png')
  await frame(page).getByRole('img').waitFor()
  expect([await width(page), await level(page)]).toEqual([400, '100%'])
  await dialog.getByRole('button', { name: 'Enlarge' }).click()
  await settles(() => width(page)).toBe(1200)
  await zoom(page).press('End')
  await settles(() => width(page)).toBe(1600)
  expect(await level(page)).toBe('400%')
  await shot(page, 'image-small')
  // Choosing it when it is as large as Enlarge makes it, or larger, fits it again.
  await frame(page).click()
  await settles(() => width(page)).toBe(400)
  await frame(page).click()
  await settles(() => width(page)).toBe(1200)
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
  // A drawing has no pixels to count, so its zoom starts from what fits.
  expect(await level(page)).toBe('100%')
  await dialog.getByRole('button', { name: 'Enlarge' }).click()
  await settles(() => width(page)).toBeCloseTo(before.width * 3, 0)
  expect(await level(page)).toBe('300%')
  await zoom(page).press('End')
  await settles(() => width(page)).toBeCloseTo(before.width * 9, 0)
  await shot(page, 'image-drawing')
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
