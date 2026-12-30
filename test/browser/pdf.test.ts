import { readdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { type App, expectNoSideScroll, startApp } from './app.js'
import { settles, shot } from './helpers.js'
import type { Page } from './playwright.js'
import { ALL, downloaded, pdf, pdfText, upload } from './records.js'

let app: App
let manual: Buffer
const ids: Record<string, string> = {}
beforeAll(async () => {
  app = await startApp()
  manual = await pdf(5)
  ids.manual = await upload(app, 'Engine manual', 'engine.pdf', manual, 'manual', 'application/pdf')
  ids.log = await upload(app, 'Log', 'log.md', `See [the manual](${doc(ids.manual)}).`)
  ids.link = await app.api.create('shipkeeperDocuments', { title: 'Yard survey', type: 'report', sourceKind: 'external', locator: 'https://yard.example/survey.pdf' })
})
afterAll(() => app?.close())

const doc = (id: string) => `#/documents/${id}`
const viewer = (page: Page, title = 'Engine manual') => page.getByRole('dialog', { name: title })
const view = (page: Page, title = 'Engine manual', kind: 'Document' | 'Note' = 'Document') => page.getByRole('button', { name: `View ${kind}: ${title}` })
const frame = (page: Page, title = 'Engine manual') => viewer(page, title).locator(`iframe[title="${title}"]`)
const content = (id: string) => `**/documents/${id}/content`
/** Chrome's own viewer, which is a page of its own inside the frame. */
const inside = (page: Page) => page.frames().find((f) => f.url().startsWith('chrome-extension://'))
/** How many pages Chrome's viewer has found. It has none until it has read the file. */
const pages = (page: Page) => settles(() => inside(page)?.locator('#pagelength').textContent({ timeout: 1000 }).catch(() => null))
const focused = (page: Page) => page.evaluate(() => document.activeElement!.tagName + (document.activeElement!.getAttribute('aria-label') ?? ''))
/** Browsers that show no PDF in a page: Chrome on Android says so, and an iPad does not. */
const withoutViewer = {
  'a phone with Android': () => Object.defineProperty(Navigator.prototype, 'pdfViewerEnabled', { get: () => false }),
  'an older browser': () => delete (Navigator.prototype as { pdfViewerEnabled?: boolean }).pdfViewerEnabled,
  'an iPad': () => {
    const { supports } = CSS
    CSS.supports = (...args: string[]) => args[0] === '-webkit-touch-callout' || supports.apply(CSS, args as [string])
  }
}

it.each(ALL)('shows every page of a PDF in the dialog, as large as fits, on a %s', async (size) => {
  const page = await app.open(doc(ids.manual!), { size, dark: size === 'tablet', as: 'reader' })
  await view(page).click()
  await pages(page).toBe('5')
  const fits = async () => {
    const [box, dialog, { width, height }] = [(await frame(page).boundingBox())!, (await viewer(page).boundingBox())!, page.viewportSize()!]
    // It ends just above the end of the dialog, which has nothing to scroll.
    expect(dialog.y + dialog.height - (box.y + box.height)).toBeLessThanOrEqual(20)
    expect(await viewer(page).evaluate((e) => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(0)
    expect(box.width).toBeGreaterThan(Math.min(width, 1200) * 0.85)
    expect(box.height).toBeGreaterThan(height * (height < 480 ? 0.6 : 0.65))
    for (const name of ['Close', 'Open in new tab', 'Download original']) {
      const tool = (await viewer(page).getByRole(name === 'Close' ? 'button' : 'link', { name }).boundingBox())!
      expect(tool.y + tool.height, name).toBeLessThanOrEqual(box.y)
    }
    await expectNoSideScroll(page)
  }
  await fits()
  await shot(page, `pdf-${size}`)
  const { width, height } = page.viewportSize()!
  await page.setViewportSize({ width: height, height: width })
  await settles(async () => (await frame(page).boundingBox())!.width > (height > width ? width : height)).toBe(height > width)
  if (size !== 'desktop') await fits()
  await shot(page, `pdf-${size}-turned`)
  await viewer(page).getByRole('button', { name: 'Close' }).click()
  await settles(() => view(page).evaluate((e) => e === document.activeElement)).toBe(true)
  await page.context().close()
})

it.each(Object.entries(withoutViewer))('keeps opening a PDF in a new tab in %s, which cannot show all of it', async (_, pretend) => {
  const page = await app.open('#/dashboard')
  await page.addInitScript(pretend)
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/?again${doc(ids.manual!)}`)
  const link = page.getByRole('link', { name: 'Open file: Engine manual, in a new tab' })
  await link.waitFor()
  expect(await view(page).count()).toBe(0)
  const [tab] = await Promise.all([page.waitForEvent('popup'), link.click()])
  await settles(() => tab.url()).toContain(`/documents/${ids.manual}/content`)
  // A link in a document leads to its page, and no empty dialog.
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/?again${doc(ids.log!)}`)
  await view(page, 'Log', 'Note').click()
  await viewer(page, 'Log').getByRole('link', { name: 'the manual' }).click()
  await link.waitFor()
  expect(await page.getByRole('dialog').count()).toBe(0)
  await page.context().close()
})

it('opens PDFs in the dialog from a task, its history and the list of files, but no web link', async () => {
  const documentIds = [ids.manual, ids.link]
  const task = await app.api.create('shipkeeperTasks', { title: 'Service the pump', target: { kind: 'vessel' }, documentIds })
  const done = (await app.api.ok('recordService', { title: 'Haul out', target: { kind: 'vessel' }, completion: { dateQuality: 'unknown', documentIds } })).task.id
  const page = await app.open(`#/tasks/${task}`)
  for (const path of [`#/tasks/${task}`, `#/history/${done}`]) {
    await page.goto(`${app.signalk.origin}/signalk-shipkeeper/${path}`)
    await page.getByRole('link', { name: 'Open link: Yard survey, in a new tab' }).waitFor()
    expect(await page.getByRole('link', { name: /^Open file/ }).count()).toBe(0)
    await view(page).click()
    await pages(page).toBe('5')
    await page.keyboard.press('Escape')
    await viewer(page).waitFor({ state: 'hidden' })
  }
  await page.context().close()
})

it('shows nothing in a frame that is only named like a PDF, and runs nothing that claims to be one', async () => {
  const script = '<script>top.hit = 1; parent.hit = 1</script>'
  const page = await app.open()
  for (const [title, mediaType] of [['Named', 'text/html'], ['Typeless', 'application/octet-stream'], ['Capitals', 'Application/PDF']] as const) {
    const id = await upload(app, title, 'manual.pdf', script, 'manual', mediaType)
    await page.goto(`${app.signalk.origin}/signalk-shipkeeper/${doc(id)}`)
    await page.getByRole('link', { name: `Open file: ${title}, in a new tab` }).first().waitFor()
    expect(await view(page, title).count()).toBe(0)
  }
  const id = await upload(app, 'Claimed', 'claimed.html', script, 'manual', 'application/pdf')
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/${doc(id)}`)
  await view(page, 'Claimed').click()
  await settles(() => inside(page)?.getByText('Failed to load PDF document').isVisible()).toBe(true)
  expect(await page.evaluate(() => 'hit' in window)).toBe(false)
  await viewer(page, 'Claimed').getByRole('button', { name: 'Close' }).click()
  await viewer(page, 'Claimed').waitFor({ state: 'hidden' })
  await page.context().close()
})

it('says in its own words why a PDF cannot be opened, and tries again', async () => {
  const id = await upload(app, 'Lost manual', 'lost.pdf', manual, 'manual', 'application/pdf')
  const page = await app.open(doc(id))
  await view(page, 'Lost manual').waitFor()
  const uploads = join(app.signalk.configDir, 'plugin-config-data', 'signalk-shipkeeper', 'uploads')
  const newest = readdirSync(uploads).map((name) => join(uploads, name)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0]!
  const away = join(app.signalk.configDir, 'moved-away')
  renameSync(newest, away)
  await view(page, 'Lost manual').click()
  const alert = viewer(page, 'Lost manual').getByRole('alert')
  await alert.getByText(/missing/).waitFor()
  expect(await page.locator('iframe').count()).toBe(0)
  renameSync(away, newest)
  await page.keyboard.press('Escape')
  await view(page, 'Lost manual').click()
  await pages(page).toBe('5')
  await page.keyboard.press('Escape')

  // Whatever answers for the server, only a PDF gets into the frame.
  for (const answer of [{ status: 503, json: { code: 'stopped', message: 'ShipKeeper is not running' } }, { status: 200, contentType: 'text/html', body: 'Log in' }]) {
    await page.route(content(id), (route) => route.fulfill(answer))
    await view(page, 'Lost manual').click()
    await alert.getByText('Could not load this PDF').waitFor()
    expect(await page.locator('iframe').count()).toBe(0)
    await page.unroute(content(id))
    await alert.getByRole('button', { name: 'Try again' }).click()
    await pages(page).toBe('5')
    await viewer(page, 'Lost manual').getByRole('button', { name: 'Close' }).click()
  }
  await page.context().close()
})

it('keeps the keyboard in the dialog, before and after the PDF', async () => {
  const page = await app.open(doc(ids.manual!))
  await view(page).click()
  await pages(page).toBe('5')
  await settles(() => focused(page)).toBe('BUTTONClose')
  await page.keyboard.press('Shift+Tab')
  await settles(() => focused(page)).toBe('IFRAME')
  // The viewer has some twenty controls of its own.
  let stops = 0
  while ((await focused(page)) === 'IFRAME' && stops < 60) {
    await page.keyboard.press('Tab')
    // The browser passes the focus on between processes.
    await page.waitForTimeout(50)
    stops++
  }
  expect(await focused(page)).toBe('BUTTONClose')
  await page.keyboard.press('Escape')
  await viewer(page).waitFor({ state: 'hidden' })
  await settles(() => view(page).evaluate((e) => e === document.activeElement)).toBe(true)
  await page.context().close()
})

it('opens a PDF from a link in a document, goes back, and opens it again after a reload', async () => {
  const page = await app.open(doc(ids.log!), { size: 'phone' })
  await view(page, 'Log', 'Note').click()
  await viewer(page, 'Log').getByRole('link', { name: 'the manual' }).click()
  await pages(page).toBe('5')
  await shot(page, 'pdf-phone-from')
  await page.reload()
  await pages(page).toBe('5')
  await viewer(page).getByRole('button', { name: 'Back to Log' }).click()
  await settles(() => viewer(page, 'Log').getByRole('link', { name: 'the manual' }).evaluate((e) => e === document.activeElement)).toBe(true)
  // The frame added nothing to go back through.
  await page.goForward()
  await pages(page).toBe('5')
  await page.setViewportSize({ width: 844, height: 390 })
  await settles(async () => (await frame(page).boundingBox())!.height).toBeGreaterThan(220)
  await shot(page, 'pdf-phone-from-turned')
  await page.goBack()
  await viewer(page, 'Log').waitFor()
  await page.context().close()
})

it('comes back to a PDF after a link in it', async () => {
  const id = await upload(app, 'Linked', 'linked.pdf', await pdf(2, `${app.signalk.origin}/signalk-shipkeeper/#/people`), 'manual', 'application/pdf')
  const page = await app.open(doc(id))
  await view(page, 'Linked').click()
  await pages(page).toBe('2')
  const box = (await frame(page, 'Linked').boundingBox())!
  await settles(async () => {
    await page.mouse.click(box.x + box.width / 2, box.y + 490)
    return page.url()
  }).toContain('#/people')
  await page.goBack()
  await pages(page).toBe('2')
  await page.context().close()
})

it('opens a PDF in a tab of its own and gives the original back', async () => {
  const page = await app.open(doc(ids.manual!))
  await view(page).click()
  const [tab] = await Promise.all([page.waitForEvent('popup'), viewer(page).getByRole('link', { name: 'Open in new tab' }).click()])
  await settles(() => tab.url()).toContain(`/documents/${ids.manual}/content`)
  await tab.close()
  const file = await downloaded(page, () => viewer(page).getByRole('link', { name: 'Download original' }).click())
  expect(file.name).toBe('engine.pdf')
  expect(file.content.equals(manual)).toBe(true)
  await page.context().close()
})

it('prints how to print a PDF instead of an empty frame', async () => {
  const page = await app.open(doc(ids.manual!))
  await view(page).click()
  await pages(page).toBe('5')
  const note = viewer(page).getByText('To print this PDF, open it in a new tab.')
  expect(await note.isVisible()).toBe(false)
  await page.emulateMedia({ media: 'print' })
  await note.waitFor()
  expect(await frame(page).isVisible()).toBe(false)
  const printed = await page.pdf({ format: 'A4' })
  expect(await pdfText(printed)).toMatch(/^engine\.pdf · [\d.]+ kB To print this PDF, open it in a new tab\. Engine manual$/)
  await page.context().close()
})

it('leaves the PDF its room in a low window, however long the titles are', async () => {
  const long = 'Survey with recommendations for the underwater fittings, the shafts and the rudder'
  const id = await upload(app, long, `${'survey-final-signed-'.repeat(5)}.pdf`, manual, 'report', 'application/pdf')
  const from = await upload(app, `Notes on the ${long}`, 'notes.md', `See [the survey](${doc(id)}).`)
  const page = await app.open(doc(from), { size: 'phone' })
  await view(page, `Notes on the ${long}`, 'Note').click()
  for (const linked of [false, true]) {
    if (linked) {
      await page.goto(`${app.signalk.origin}/signalk-shipkeeper/?again${doc(from)}`)
      await view(page, `Notes on the ${long}`, 'Note').click()
      await page.getByRole('link', { name: 'the survey' }).click()
    } else {
      await page.goto(`${app.signalk.origin}/signalk-shipkeeper/?again${doc(id)}`)
      await view(page, long).click()
    }
    await pages(page).toBe('5')
    for (const [width, height] of [[844, 390], [667, 375], [568, 320]] as const) {
      await page.setViewportSize({ width, height })
      await settles(() => viewer(page, long).evaluate((e) => [e.clientWidth, Math.max(0, e.scrollHeight - e.clientHeight)])).toEqual([width, 0])
      const [open, download] = [(await viewer(page, long).getByRole('link', { name: 'Open in new tab' }).boundingBox())!, (await viewer(page, long).getByRole('link', { name: 'Download original' }).boundingBox())!]
      expect(open.y).toBe(download.y)
      expect(download.x + download.width).toBeLessThanOrEqual(width)
      expect((await frame(page, long).boundingBox())!.y).toBeLessThan(180)
      await shot(page, `pdf-low-${linked ? 'from-' : ''}${width}`)
    }
  }
  await page.context().close()
})
