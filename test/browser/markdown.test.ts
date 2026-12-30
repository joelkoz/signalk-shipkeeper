import { afterAll, beforeAll, expect, it } from 'vitest'
import { PLUGIN_BASE } from '../../src/api/openapi.js'
import { type App, expectNoSideScroll, startApp } from './app.js'
import { chooseType, addDocument, settles, shot } from './helpers.js'
import type { Page } from './playwright.js'
import { ALL, downloaded, png, upload } from './records.js'

const GUIDE = `# Winter storage

Drain the **raw water** side, then the *heads*. See [the steps](#step-by-step) or <https://yard.example/winter>.

## Step by step

1. Close the seacock
2. Open the strainer
   - Keep the gasket

- [x] Antifreeze aboard
- [ ] Batteries charged

| Part | Number | Where it is kept | Supplier | Price paid | Bought on | Fits | Remarks |
|:--|--:|---|---|---|---|---|---|
| Impeller | 1042 | Locker 3 | HarborChandlery | 41.50 | 2026-03-05 | GeneratorPump | First line<br>Second line |

\`\`\`sh
${'a-very-long-command --with-options '.repeat(12)}
\`\`\`

> Never run it dry.

> [!CAUTION]
> Mind the *belt*.

1. [x] Fogged the cylinders

   With a paragraph of its own.

---

${'Check every hose clamp twice.\n\n'.repeat(40)}

## Last page
`
let app: App
const ids: Record<string, string> = {}
beforeAll(async () => {
  app = await startApp()
  ids.guide = await upload(app, 'Winter guide', 'winter.md', GUIDE, 'manual', 'text/markdown')
  ids.typed = await upload(app, 'Typed notes', 'notes.markdown', 'Typed', 'report', 'application/octet-stream')
  ids.text = await upload(app, 'Plain notes', 'notes.txt', '# Not a heading', 'report', 'text/plain')
  ids.link = await app.api.create('shipkeeperDocuments', { title: 'Web notes', type: 'report', sourceKind: 'external', locator: 'https://yard.example/notes.md' })
  const documentIds = [ids.guide, ids.typed, ids.text, ids.link]
  ids.service = (await app.api.ok('recordService', { title: 'Lay up', target: { kind: 'vessel' }, completion: { dateQuality: 'unknown', documentIds } })).task.id
})
afterAll(() => app?.close())

const viewer = (page: Page, title = 'Winter guide') => page.getByRole('dialog', { name: title })
const view = (page: Page, title = 'Winter guide', kind: 'Document' | 'Image' | 'Note' = 'Note') => page.getByRole('button', { name: `View ${kind}: ${title}` })
async function show(title: string, filename: string, content: string, kind?: 'Document') {
  const page = await app.open(`#/documents/${await upload(app, title, filename, content)}`)
  await view(page, title, kind).click()
  return { page, dialog: viewer(page, title) }
}

it('offers to view Markdown wherever a file can be opened, and leaves other documents alone', async () => {
  const page = await app.open(`#/history/${ids.service}`)
  await view(page).waitFor()
  expect(await view(page).textContent()).toBe('View Note')
  await view(page, 'Typed notes').waitFor()
  await page.getByRole('link', { name: 'Open file: Plain notes, in a new tab' }).waitFor()
  await page.getByRole('link', { name: 'Open link: Web notes, in a new tab' }).waitFor()
  expect(await page.getByRole('link', { name: /^Open file/ }).count()).toBe(1)
  await view(page, 'Typed notes').click()
  await viewer(page, 'Typed notes').getByText('Typed', { exact: true }).waitFor()
  await page.context().close()
  for (const [id, label] of [[ids.text, /^Open file/], [ids.link, /^Open link/]] as const) {
    const other = await app.open(`#/documents/${id}`)
    await other.getByRole('link', { name: label }).first().waitFor()
    expect(await other.getByRole('button', { name: /^View (Document|Image|Note)/ }).count()).toBe(0)
    await other.context().close()
  }
})

it('takes an upload of an unknown type for Markdown by its name', async () => {
  const page = await app.open('#/documents')
  await addDocument(page)
  await page.getByRole('dialog').locator('input[type=file]').first().setInputFiles({ name: 'rig_check.md', mimeType: 'application/octet-stream', buffer: Buffer.from('## Shrouds') })
  await chooseType(page, 'report')
  await page.getByRole('button', { name: 'Upload', exact: true }).click()
  await view(page, 'rig check').click()
  await viewer(page, 'rig check').getByRole('heading', { name: 'Shrouds' }).waitFor()
  expect(Object.values(await app.api.list('shipkeeperDocuments')).find((d) => d.title === 'rig check')).toMatchObject({ mediaType: 'application/octet-stream' })
  await page.context().close()
})

it.each(ALL)('formats a document in a dialog that scrolls inside, on a %s', async (size) => {
  const page = await app.open(`#/documents/${ids.guide}`, { size, dark: size === 'tablet', as: 'reader' })
  await view(page).click()
  const dialog = viewer(page)
  await dialog.getByRole('heading', { name: 'Winter storage', level: 3 }).waitFor()
  await dialog.getByRole('heading', { name: 'Step by step', level: 4 }).waitFor()
  await shot(page, `markdown-${size}`)
  expect(await dialog.locator('strong').first().textContent()).toBe('raw water')
  expect(await dialog.locator('em').first().textContent()).toBe('heads')
  expect(await dialog.locator('ol').first().locator('> li').count()).toBe(2)
  expect(await dialog.locator('ol ul > li').textContent()).toBe('Keep the gasket')
  expect(await dialog.getByRole('checkbox', { name: 'Done', exact: true }).first().isChecked()).toBe(true)
  expect(await dialog.getByRole('checkbox', { name: 'Not done' }).isChecked()).toBe(false)
  // Beside its text, also where that is a paragraph.
  for (const text of ['Antifreeze aboard', 'Fogged the cylinders']) {
    const item = dialog.getByRole('listitem').filter({ hasText: text })
    const [box, words] = [await item.getByRole('checkbox').boundingBox(), await item.getByText(text).boundingBox()]
    expect(Math.abs(box!.y - words!.y)).toBeLessThan(10)
    expect(box!.x + box!.width).toBeLessThanOrEqual(await item.evaluate((e) => e.getBoundingClientRect().left))
  }
  expect(await dialog.getByRole('cell', { name: '1042' }).evaluate((cell) => getComputedStyle(cell).textAlign)).toBe('right')
  expect(await dialog.locator('td br').count()).toBe(1)
  expect(await dialog.locator('blockquote').first().textContent()).toContain('Never run it dry.')
  expect(await dialog.locator('blockquote').nth(1).innerText()).toMatch(/^caution\s+Mind the belt\.$/i)
  expect(await dialog.getByRole('separator').count()).toBe(1)
  const link = dialog.getByRole('link', { name: 'https://yard.example/winter' })
  expect([await link.getAttribute('target'), await link.getAttribute('rel')]).toEqual(['_blank', 'noopener noreferrer'])

  // What is too wide scrolls by itself. The dialog and the page never do.
  const spill = (name: string) => dialog.getByRole('group', { name }).evaluate((e) => e.scrollWidth - e.clientWidth)
  expect(await spill('Code')).toBeGreaterThan(0)
  if (size === 'phone') expect(await spill('Table')).toBeGreaterThan(0)
  expect(await dialog.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0)
  await expectNoSideScroll(page)

  const address = page.url()
  await dialog.getByRole('button', { name: 'the steps' }).click()
  await settles(() => page.evaluate(() => document.activeElement?.textContent)).toBe('Step by step')
  expect(page.url()).toBe(address)
  const last = dialog.getByRole('heading', { name: 'Last page' })
  await last.scrollIntoViewIfNeeded()
  await last.click()
  // The way out stays in reach at the end of a long document.
  const close = (await dialog.getByRole('button', { name: 'Close' }).boundingBox())!
  expect(close.y).toBeGreaterThanOrEqual(0)
  expect(close.y + close.height).toBeLessThan(page.viewportSize()!.height)
  await dialog.getByRole('button', { name: 'Close' }).click()
  await dialog.waitFor({ state: 'hidden' })
  await settles(() => view(page).evaluate((e) => e === document.activeElement)).toBe(true)

  await page.keyboard.press('Enter')
  const { name, content } = await downloaded(page, () => dialog.getByRole('link', { name: 'Download', exact: true }).click())
  expect([name, content.toString()]).toEqual(['winter.md', GUIDE])
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
  await settles(() => view(page).evaluate((e) => e === document.activeElement)).toBe(true)
  await page.context().close()
})

it('never runs, injects or fetches anything that a document asks for', async () => {
  const { page, dialog } = await show('Hostile', 'hostile.md', `# Hostile <img src=x onerror="window.hit=1">

<script>window.hit = 1</script>

<iframe src="frame.html"></iframe>

<div onclick="window.hit=1" style="position:fixed;inset:0">block</div>

[one](javascript:window.hit=1) [two](JaVaScRiPt:window.hit=1) [three](java&#115;cript:window.hit=1) [four](data:text/html,x) [five](//evil.example/x) [six](other.md) <javascript:window.hit=1>

![a chart](https://evil.example/chart.png) ![](https://evil.example/plain.png) [![badge](https://evil.example/badge.png)](https://yard.example/ok)

[ref]

[ref]: javascript:window.hit=1

<!-- a hidden remark -->

<!--
## Withdrawn steps

See a hidden remark in \`code\`, *text* or https://evil.example/x
-->

The end`)
  await dialog.getByText('The end', { exact: true }).waitFor()
  await dialog.getByText('<script>window.hit = 1</script>').waitFor()
  await dialog.getByText('Image not shown: a chart').waitFor()
  expect(await dialog.getByText('a hidden remark').count()).toBe(0)
  expect(await dialog.getByText('Withdrawn steps').count()).toBe(0)
  const text = dialog.locator('[data-markdown]')
  expect(await text.locator('script, img, iframe, object, embed, style, link, form').count()).toBe(0)
  expect(await text.evaluate((root) => [...root.querySelectorAll('*')].flatMap((e) => [...e.attributes]).filter((a) => /^on|^style$/.test(a.name)).length)).toBe(0)
  expect(await text.locator('a').evaluateAll((links) => links.map((a) => a.getAttribute('href')))).toEqual(['https://yard.example/ok'])
  for (const word of ['one', 'two', 'three', 'four', 'five', 'six', 'ref']) await text.getByText(word).first().click()
  expect(await page.evaluate(() => (window as { hit?: number }).hit)).toBeUndefined()
  await page.context().close()
})

it('shows a document nested beyond reason without taking the page down', async () => {
  const { page, dialog } = await show('Nested', 'nested.md', `${'>'.repeat(20_000)} deep\n\n${'*a '.repeat(3000)}\n\n${'- '.repeat(3000)}x\n\nThe end`)
  await dialog.getByText('The end').first().waitFor()
  await page.keyboard.press('Escape')
  await view(page, 'Nested').waitFor()
  await page.context().close()
})

it('says so when a document is empty, too large or cannot be loaded, and tries again', async () => {
  const empty = await show('Blank', 'blank.md', ' \n')
  await empty.dialog.getByText('This document is empty').waitFor()
  await empty.page.context().close()

  // Too large to be kept as a text, so it stays a file.
  const large = await show('Huge', 'huge.md', 'Long line.\n'.repeat(100_000), 'Document')
  await large.dialog.getByText('Too large to show here').waitFor()
  await large.dialog.getByRole('link', { name: 'Download original' }).waitFor()
  await large.page.context().close()

  const page = await app.open(`#/documents/${ids.guide}`)
  const content = `**${PLUGIN_BASE}/documents/${ids.guide}/content`
  await page.route(content, (route) => route.fulfill({ status: 404, json: { code: 'fileMissing', message: 'The stored file is missing from the server.' } }))
  await view(page).click()
  await viewer(page).getByRole('alert').getByText('The stored file is missing from the server.').waitFor()
  await page.unroute(content)
  await viewer(page).getByRole('button', { name: 'Try again' }).click()
  await viewer(page).getByRole('heading', { name: 'Winter storage' }).waitFor()
  await page.context().close()
})

it('tries again when the part of the app that formats documents did not load', async () => {
  const page = await app.open('#/')
  await page.route('**/MarkdownText-*.js', (route) => route.abort())
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/documents/${ids.guide}`)
  // The preview needs it first.
  await page.getByText('Could not load this text').waitFor()
  await view(page).click()
  await viewer(page).getByRole('alert').getByText('Could not load this document').waitFor()
  await page.unroute('**/MarkdownText-*.js')
  await viewer(page).getByRole('button', { name: 'Try again' }).click()
  await viewer(page).getByRole('heading', { name: 'Winter storage' }).waitFor()
  await page.context().close()
})

it('shows a file that looks like JSON as it is', async () => {
  const { page, dialog } = await show('Number', 'number.md', '1042')
  await dialog.getByText('1042', { exact: true }).waitFor()
  await page.context().close()
})

it('follows links to headings in any script, and back to the top', async () => {
  const { page, dialog } = await show('Contents', 'contents.md', `[к два](#два) [encoded](#${encodeURIComponent('два')})\n\n# Раз\n\n# Два\n\n[up](#top)`)
  const focused = () => settles(() => page.evaluate(() => document.activeElement?.textContent))
  for (const name of ['к два', 'encoded']) {
    await dialog.getByRole('button', { name }).click()
    await focused().toBe('Два')
  }
  await dialog.getByRole('button', { name: 'up' }).click()
  await focused().toContain('к два')
  await page.context().close()
})

// Links to ShipKeeper's own pages, and uploaded images in the text (D93)

const FILLER = 'Nothing else to report from the yard today.\n\n'
const doc = (id: string) => `#/documents/${id}`
const open = (page: Page) => page.evaluate(() => location.hash)
const scrolled = (page: Page, title: string) => viewer(page, title).evaluate((e) => e.scrollTop)
const picture = (page: Page, name: string) => page.locator('[data-markdown]').getByRole('img', { name, exact: true })
const isContent = (id: string) => (url: URL) => url.pathname.endsWith(`/documents/${id}/content`)
/** Counts the downloads of each document on a page. */
function downloads(page: Page) {
  const seen: string[] = []
  page.on('request', (request) => {
    const id = /\/documents\/([^/]+)\/content$/.exec(new URL(request.url()).pathname)?.[1]
    if (id) seen.push(id)
  })
  return seen
}

it.each(ALL)('shows uploaded images in the text, and Back returns to the same place in it, on a %s', async (size) => {
  const leak = await upload(app, `Shaft leak ${size}`, 'leak.png', png(1200, 1600), 'photo', 'image/png')
  const id = await upload(app, `Messages ${size}`, 'messages.md', `${FILLER.repeat(30)}Look at this:\n\n![The leak](${doc(leak)})\n\n${FILLER.repeat(30)}`)
  const page = await app.open(doc(id), { size, dark: size === 'tablet', as: 'reader' })
  const title = `Messages ${size}`
  await view(page, title).click()
  const link = viewer(page, title).getByRole('link', { name: 'The leak' })
  await link.scrollIntoViewIfNeeded()
  await picture(page, 'The leak').waitFor()
  const [box, room] = [(await picture(page, 'The leak').boundingBox())!, (await link.boundingBox())!]
  expect(box.width / box.height).toBeCloseTo(0.75, 1)
  expect(box.height).toBeLessThanOrEqual(room.height + 1)
  expect(await viewer(page, title).evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0)
  await expectNoSideScroll(page)
  await picture(page, 'The leak').evaluate((e) => (e as HTMLImageElement).decode())
  await shot(page, `picture-${size}`)

  const before = await scrolled(page, title)
  expect(before).toBeGreaterThan(200)
  await link.click()
  await viewer(page, `Shaft leak ${size}`).getByRole('img', { name: `Shaft leak ${size}` }).waitFor()
  expect(await open(page)).toBe(doc(leak))
  expect(page.context().pages()).toHaveLength(1)
  // Everything is still in reach without scrolling the dialog.
  const tools = (await viewer(page, `Shaft leak ${size}`).getByRole('button', { name: 'Full size' }).boundingBox())!
  expect(tools.y + tools.height).toBeLessThanOrEqual(page.viewportSize()!.height)
  await shot(page, `picture-${size}-opened`)
  await page.goBack()
  await picture(page, 'The leak').waitFor()
  expect(await scrolled(page, title)).toBe(before)
  await settles(() => link.evaluate((e) => e === document.activeElement)).toBe(true)

  // Also with the button, for a screen without a browser's own, and with the keyboard.
  await page.keyboard.press('Enter')
  await viewer(page, `Shaft leak ${size}`).getByRole('button', { name: `Back to ${title}` }).click()
  await picture(page, 'The leak').waitFor()
  expect(await scrolled(page, title)).toBe(before)
  expect(await open(page)).toBe(doc(id))
  // Closing it is final, and the page is still there to use.
  await page.keyboard.press('Escape')
  await viewer(page, title).waitFor({ state: 'hidden' })
  await settles(() => view(page, title).evaluate((e) => e === document.activeElement)).toBe(true)
  await page.goForward()
  await viewer(page, `Shaft leak ${size}`).waitFor()
  await page.keyboard.press('Escape')
  await viewer(page, `Shaft leak ${size}`).waitFor({ state: 'hidden' })
  await settles(() => view(page, `Shaft leak ${size}`, 'Image').evaluate((e) => e === document.activeElement)).toBe(true)
  await page.goBack()
  await view(page, title).waitFor()
  await page.waitForTimeout(300)
  expect(await page.getByRole('dialog').count()).toBe(0)
  await page.context().close()
})

it('links to other pages in the app, and back', async () => {
  const task = await app.api.create('shipkeeperTasks', { title: 'Repack the gland', target: { kind: 'vessel' } })
  const [systemId, locationId] = [await app.api.create('shipkeeperSystems', { name: 'Drive' }), await app.api.create('shipkeeperLocations', { name: 'Aft' })]
  const unit = await app.api.create('shipkeeperComponents', { displayName: 'Shaft seal', locationId, systemIds: [systemId] })
  const manual = await upload(app, 'Seal manual', 'seal.pdf', '%PDF-1.4', 'manual', 'application/pdf')
  const home = `${app.signalk.origin}/signalk-shipkeeper/`
  const id = await upload(app, 'Log', 'log.md', `# Log

[the task](#/tasks/${task}), [the service](#/history/${ids.service}), [the seal](#/equipment/${unit}), [the manual](${doc(manual)}), [the guide][g], [overdue](#/tasks?status=overdue)

[from the address bar](${home}#/tasks/${task}) and ${home}#/equipment/${unit}

[g]: ${doc(ids.guide!)}`)
  const self = await upload(app, 'Self', 'self.md', '# Self')
  const page = await app.open(doc(id))
  const dialog = viewer(page, 'Log')
  await view(page, 'Log').click()
  for (const [name, heading, to] of [
    ['the task', 'Repack the gland', `#/tasks/${task}`],
    ['the service', 'Lay up', `#/history/${ids.service}`],
    ['the seal', 'Shaft seal', `#/equipment/${unit}`],
    ['the manual', 'Seal manual', doc(manual)],
    ['from the address bar', 'Repack the gland', `#/tasks/${task}`],
    [`${home}#/equipment/${unit}`, 'Shaft seal', `#/equipment/${unit}`]
  ] as const) {
    const link = dialog.getByRole('link', { name, exact: true })
    expect([await link.getAttribute('href'), await link.getAttribute('target')]).toEqual([to, null])
    await link.click()
    await page.getByRole('heading', { level: 1, name: heading }).waitFor()
    expect(await open(page)).toBe(to)
    // A document that can be viewed here opens over its page.
    expect(await page.getByRole('dialog').count()).toBe(to === doc(manual) ? 1 : 0)
    await page.goBack()
    await settles(() => link.evaluate((e) => e === document.activeElement)).toBe(true)
  }
  // Another Markdown document opens in its place, over its own page.
  await dialog.getByRole('link', { name: 'the guide' }).click()
  await viewer(page).getByRole('heading', { name: 'Winter storage' }).waitFor()
  expect(await page.getByRole('dialog').count()).toBe(1)
  await viewer(page).getByRole('button', { name: 'Close' }).click()
  await page.getByRole('heading', { level: 1, name: 'Winter guide' }).waitFor()
  // The breadcrumb leads back to the text too.
  await page.getByRole('navigation', { name: /./ }).getByRole('link', { name: 'Log', exact: true }).click()
  await dialog.getByRole('heading', { name: 'Log', level: 3 }).waitFor()
  // A new tab when asked for.
  const [tab] = await Promise.all([page.context().waitForEvent('page'), dialog.getByRole('link', { name: 'the task' }).click({ modifiers: ['ControlOrMeta'] })])
  await tab.getByRole('heading', { level: 1, name: 'Repack the gland' }).waitFor()
  expect(await open(page)).toBe(doc(id))
  await page.context().close()

  // A document of a task that links to that task closes, because the page is right beneath.
  const note = await upload(app, 'Note', 'note.md', `[its task](#/tasks/${task}) [itself](${doc(self)})`)
  await app.api.ok('linkDocument', { ownerKind: 'task', ownerId: task, documentId: note })
  const beneath = await app.open(`#/tasks/${task}`)
  await view(beneath, 'Note').click()
  await viewer(beneath, 'Note').getByRole('link', { name: 'its task' }).click()
  await viewer(beneath, 'Note').waitFor({ state: 'hidden' })
  expect(await open(beneath)).toBe(`#/tasks/${task}`)
  // Back also returns to a text that was open over another page than its own.
  await view(beneath, 'Note').click()
  await viewer(beneath, 'Note').getByRole('link', { name: 'itself' }).click()
  await viewer(beneath, 'Self').waitFor()
  await beneath.goBack()
  await viewer(beneath, 'Note').getByRole('link', { name: 'itself' }).waitFor()
  expect(await open(beneath)).toBe(`#/tasks/${task}`)
  await beneath.context().close()
})

it('says why an image is not shown, and never shows a broken one', async () => {
  const gone = '3f2504e0-4f89-41d3-9a0c-0305e82c3301'
  const heic = await upload(app, 'Bilge', 'IMG_1.HEIC', 'not really', 'photo', 'image/heic')
  const broken = await upload(app, 'Broken', 'broken.png', 'not an image', 'photo', 'image/png')
  const whole = png(400, 300)
  const cut = await upload(app, 'Cut', 'cut.png', whole.subarray(0, whole.length - 60), 'photo', 'image/png')
  const vast = await upload(app, 'Vast', 'vast.png', png(20_000, 8000, 1), 'photo', 'image/png')
  const fine = await upload(app, 'Fine', 'fine.png', png(400, 300), 'photo', 'image/png')
  // Not the same one twice, because one retry serves both.
  const untitled = await upload(app, 'Untitled', 'untitled.png', png(400, 300), 'photo', 'image/png')
  const lines = [[gone, 'gone'], [ids.link, 'web'], [ids.text, 'words'], [ids.guide, 'guide'], [heic, 'heic'], [broken, 'broken'], [vast, 'vast'], [cut, 'cut'], [fine, 'late'], [untitled, '']]
  const id = await upload(app, 'Reasons', 'reasons.md', lines.map(([to, alt]) => `![${alt}](${doc(to!)})`).join('\n\n'))
  const page = await app.open(doc(id))
  const seen = downloads(page)
  let fail = true
  await page.route(isContent(fine), (route) => (fail ? route.fulfill({ status: 404, json: { code: 'fileMissing', message: 'The stored file is missing from the server.' } }) : route.fallback()))
  await view(page, 'Reasons').click()
  const frame = (i: number) => page.locator('[data-markdown] [data-place]').nth(i)
  await frame(9).waitFor()
  const heights = await page.locator('[data-markdown] [data-place]').evaluateAll((all) => all.map((e) => e.getBoundingClientRect().height))
  for (const [i, [alt, why]] of [
    ['gone', 'no longer in ShipKeeper'], ['web', 'kept elsewhere'], ['words', 'not an image'], ['guide', 'not an image'], ['heic', 'cannot show HEIC images'],
    ['broken', 'may be damaged'], ['vast', 'too large to show here'], ['cut', 'seems to be damaged'], ['late', 'The stored file is missing from the server.']
  ].entries()) {
    await frame(i).scrollIntoViewIfNeeded()
    await frame(i).getByText(why!).waitFor()
    if (alt !== 'cut') await frame(i).getByText(alt!, { exact: true }).waitFor()
    expect(await frame(i).getByRole('img').count(), alt).toBe(alt === 'cut' ? 1 : 0)
    expect(await frame(i).getByRole('link', { name: 'Open its document' }).count(), alt).toBe(['gone', 'cut'].includes(alt!) ? 0 : 1)
  }
  await shot(page, 'picture-reasons')
  // By keyboard, which keeps its place whatever comes of it.
  const again = frame(8).getByRole('button', { name: 'Try again' })
  const focused = (what: typeof again) => settles(() => what.evaluate((e) => e === document.activeElement)).toBe(true)
  /** Pages past the frame with its button in focus. The keys go on scrolling, and it loads again on coming back. */
  const pass = async () => {
    const top = () => frame(0).evaluate((e) => e.closest('[role="dialog"]')!.scrollTop)
    await again.focus()
    await settles(async () => {
      await page.keyboard.press('PageUp')
      return frame(8).innerText()
    }).toBe('late')
    await focused(frame(8).getByRole('link', { name: 'late' }))
    expect(await frame(8).getByRole('status').count()).toBe(0)
    const before = await top()
    expect(before).toBeGreaterThan(0)
    await page.keyboard.press('PageUp')
    await settles(top).toBeLessThan(before)
    await frame(8).scrollIntoViewIfNeeded()
    await frame(8).getByText('The stored file is missing from the server.').waitFor()
  }
  await pass()
  await again.focus()
  const answered = page.waitForResponse((r) => isContent(fine)(new URL(r.url())))
  await page.keyboard.press('Enter')
  await answered
  await frame(8).getByRole('status').getByText('The stored file is missing from the server.').waitFor()
  await focused(again)
  // Passed by, it is no longer being tried, and coming back is not an answer to announce.
  await pass()
  expect(await frame(8).getByRole('status').count()).toBe(0)
  await again.focus()
  fail = false
  await page.keyboard.press('Enter')
  await picture(page, 'late').waitFor()
  await focused(frame(8).getByRole('link', { name: 'late' }))
  // Without a description it gets the document's title.
  await frame(9).scrollIntoViewIfNeeded()
  await picture(page, 'Untitled').waitFor()
  // Nothing moved, whatever came of it.
  expect(await page.locator('[data-markdown] [data-place]').evaluateAll((all) => all.map((e) => e.getBoundingClientRect().height))).toEqual(heights)
  // What cannot be shown was not even asked for.
  for (const never of [gone, ids.link, ids.text, heic]) expect(seen).not.toContain(never)
  await frame(4).getByRole('link', { name: 'Open its document' }).click()
  await page.getByRole('heading', { level: 1, name: 'Bilge' }).waitFor()

  // A link to it says so too.
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/${doc(gone)}`)
  await page.getByText('This record no longer exists.').waitFor()
  await page.context().close()
})

it('loads images only near the place being read, two at a time, and keeps them', async () => {
  const photos: string[] = []
  for (let i = 0; i < 8; i++) photos.push(await upload(app, `Photo ${i}`, `${i}.png`, png(400, 300), 'photo', 'image/png'))
  const id = await upload(app, 'Album', 'album.md', photos.map((p, i) => `![p${i}](${doc(p)})`).join(`\n\n${FILLER.repeat(12)}`) + `\n\n${FILLER.repeat(30)}`)
  const page = await app.open(doc(id), { size: 'phone' })
  const seen = downloads(page)
  await view(page, 'Album').click()
  await picture(page, 'p0').waitFor()
  await page.waitForTimeout(500)
  expect(seen).not.toContain(photos[3])
  const frame = (i: number) => page.locator('[data-markdown] [data-place]').nth(i)
  const height = await viewer(page, 'Album').evaluate((e) => e.scrollHeight)

  // Passed before it arrived, so its download stops.
  let release = () => {}
  const held = new Promise<void>((done) => (release = done))
  await page.route(isContent(photos[3]!), async (route) => (await held, route.fallback()))
  const stopped = page.waitForEvent('requestfailed', (r) => isContent(photos[3]!)(new URL(r.url())))
  await frame(3).scrollIntoViewIfNeeded()
  await settles(() => seen.includes(photos[3]!)).toBe(true)
  await frame(7).scrollIntoViewIfNeeded()
  await picture(page, 'p7').waitFor()
  await stopped
  release()
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await frame(3).scrollIntoViewIfNeeded()
  await picture(page, 'p3').waitFor()
  await frame(0).scrollIntoViewIfNeeded()
  await picture(page, 'p0').waitFor()
  expect(seen.filter((x) => x === photos[0])).toHaveLength(1)
  expect(await viewer(page, 'Album').evaluate((e) => e.scrollHeight)).toBe(height)
  await page.context().close()

  // Side by side, so that all of them are wanted at once.
  const wall = await upload(app, 'Wall', 'wall.md', `|${' |'.repeat(6)}\n|${'---|'.repeat(6)}\n|${photos.slice(0, 6).map((p, i) => ` ![p${i}](${doc(p)}) |`).join('')}`)
  const busy = await app.open(doc(wall))
  let [now, most] = [0, 0]
  await busy.route((url) => photos.some((p) => isContent(p)(url)), async (route) => {
    most = Math.max(most, ++now)
    await new Promise((done) => setTimeout(done, 100))
    now--
    await route.fallback()
  })
  await view(busy, 'Wall').click()
  for (let i = 0; i < 4; i++) await picture(busy, `p${i}`).waitFor()
  expect(most).toBe(2)
  await busy.context().close()
})

it('lets no document lead or fetch outside the pages of ShipKeeper', async () => {
  const id = await upload(app, 'Tricks', 'tricks.md', `
[a1](#/nowhere) [a2](#/documents/..) [a3](#/documents/%2e%2e%2f%2e%2e) [a4](#/tasks/new?for=vessel) [a5](#/equipment/${ids.guide}/retire) [a6](/admin/#/tasks) [a7](/plugins/signalk-shipkeeper/documents)
[a8](${app.signalk.origin}/signalk-shipkeeper/#/equipment/${ids.guide}/retire) [a9](${app.signalk.origin}/signalk-shipkeeper/index.html#/tasks/new?for=vessel) [a10](${app.signalk.origin}/signalk-shipkeeper#/nowhere)
[c1](${app.signalk.origin}/signalk-shipkeeper/.%2Findex.html#/tasks/new?for=vessel) [c2](${app.signalk.origin}/signalk-shipkeeper/x%2F..%2Findex.html#/tasks/new) [c3](${app.signalk.origin}/signalk-shipkeeper/assets%2F..%2F#/equipment/${ids.guide}/retire) [c4](${app.signalk.origin}/#/tasks/new?for=vessel) [c5](${app.signalk.origin}#/equipment/${ids.guide}/retire)

![b1](/signalk/v1/api/vessels/self) ![b2](${app.signalk.origin}/signalk/v1/api/vessels/self) ![b3](#/documents/..%2f..%2fstatus) ![b4](#/tasks/${ids.service}) ![b5](https://evil.example/#/documents/${ids.guide}) ![b6](${app.signalk.origin}/admin/#/documents/${ids.guide}) ![b7](#b7)

[admin](${app.signalk.origin}/admin/#/tasks)

[![inside](${doc(ids.guide!)})](https://yard.example/ok)

The end`)
  const page = await app.open('#/')
  const requests: string[] = []
  page.on('request', (r) => requests.push(new URL(r.url()).pathname))
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/${doc(id)}`)
  // The preview comes first. It loads the text, and nothing that the text names.
  await page.getByRole('region', { name: 'Preview' }).getByText('a1 a2 a3').waitFor()
  expect(requests.filter((path) => path.endsWith('/content') || path.endsWith('/vessels/self') || path.startsWith('/admin'))).toEqual([`${PLUGIN_BASE}/documents/${id}/content`])
  requests.length = 0
  await view(page, 'Tricks').click()
  const text = page.locator('[data-markdown]')
  await text.getByText('The end').waitFor()
  await text.getByText('not an image').waitFor()
  for (const n of [1, 2, 3, 4, 5, 6, 7]) await text.getByText(`Image not shown: b${n}`).waitFor()
  // Any other page of the server is an ordinary web link, in a new tab.
  expect(await text.locator('a').evaluateAll((all) => all.map((a) => [a.getAttribute('href'), a.getAttribute('target')]))).toEqual([
    [`${app.signalk.origin}/admin/#/tasks`, '_blank'], ['https://yard.example/ok', '_blank']
  ])
  // What leads nowhere is only text: no link, and no button that looks for a heading.
  expect(await text.locator('img, button').count()).toBe(0)
  await text.getByText('a1 a2 a3 a4 a5 a6 a7 a8 a9 a10 c1 c2 c3 c4 c5', { exact: true }).waitFor()
  // Only the list of documents.
  expect(requests.filter((path) => !/\.(js|css)$/.test(path) && !path.endsWith('/resources/shipkeeperDocuments'))).toEqual([])
  await page.context().close()
})

it('asks before a link in a document leaves entries behind', async () => {
  const task = await app.api.create('shipkeeperTasks', { title: 'Paint the locker', target: { kind: 'vessel' } })
  const note = await upload(app, 'Paint note', 'paint.md', `[other](${doc(ids.guide!)})`)
  await app.api.ok('linkDocument', { ownerKind: 'task', ownerId: task, documentId: note })
  const page = await app.open(doc(note))
  await page.getByRole('button', { name: 'Edit' }).click()
  await page.getByRole('textbox', { name: 'Title' }).fill('Paint note, changed')
  await view(page, 'Paint note').click()
  page.once('dialog', (d) => void d.dismiss())
  await viewer(page, 'Paint note').getByRole('link', { name: 'other' }).click()
  expect(await open(page)).toBe(doc(note))
  await viewer(page, 'Paint note').getByRole('button', { name: 'Close' }).click()
  expect(await page.getByRole('textbox', { name: 'Title' }).inputValue()).toBe('Paint note, changed')
  await page.context().close()
})

it.each([['over HTTPS', false], ['over plain HTTP', true]])('copies a link that shows or opens the document elsewhere, %s', async (_, plainHttp) => {
  const title = `Seal [port] *${plainHttp ? 'http' : 'https'}*`
  const photo = await upload(app, title, 'seal.png', png(40, 30), 'photo', 'image/png')
  const page = await app.open(doc(photo), { as: 'reader', plainHttp })
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  const pasted = await page.evaluateHandle(() => navigator.clipboard)
  // Browsers leave it out over plain HTTP.
  if (plainHttp) await page.evaluate(() => void Object.defineProperty(navigator, 'clipboard', { value: undefined }))
  const copy = page.getByRole('button', { name: 'Copy link' })
  await copy.click()
  await page.getByText('Link copied.').waitFor()
  expect(await copy.evaluate((e) => e === document.activeElement)).toBe(true)
  const link = await pasted.evaluate((clipboard) => clipboard.readText())
  expect(link).toBe(`![Seal \\[port\\] \\*${plainHttp ? 'http' : 'https'}\\*](${doc(photo)})`)
  await page.context().close()
  const text = await show(`Pasted ${plainHttp}`, 'pasted.md', `Here: ${link}`)
  await picture(text.page, title).waitFor()
  await text.page.context().close()
})

it('offers the link to copy by hand when the browser refuses', async () => {
  const page = await app.open(doc(ids.link!))
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined })
    document.execCommand = () => false
  })
  await page.getByRole('button', { name: 'Copy link' }).click()
  const field = page.getByRole('dialog', { name: 'Copy this link' }).getByRole('textbox', { name: 'Link' })
  expect(await field.inputValue()).toBe(`[Web notes](${doc(ids.link!)})`)
  await settles(() => field.evaluate((e) => (e as HTMLInputElement).selectionEnd! - (e as HTMLInputElement).selectionStart!)).toBe(`[Web notes](${doc(ids.link!)})`.length)
  await page.context().close()
})

it('keeps the size of every frame on a phone, whatever it has to say and wherever it is', async () => {
  const broken = await upload(app, 'Torn', 'torn.png', 'not an image', 'photo', 'image/png')
  const long = 'A long description of what the yard found behind the panel. '.repeat(6).trim()
  const id = await upload(app, 'Narrow', 'narrow.md', `| Photo | Remark |\n|---|---|\n| ![cell](${doc(broken)}) | Seen |\n\n- One\n  - Two\n    - ![nested](${doc(broken)})\n\n![${long}](${doc(broken)})\n\n![${long}](${doc('3f2504e0-4f89-41d3-9a0c-0305e82c3301')})`)
  const page = await app.open(doc(id), { size: 'phone' })
  // Held back, to measure the frames before anything is known.
  let release = () => {}
  const held = new Promise<void>((done) => (release = done))
  await page.route(isContent(broken), async (route) => (await held, route.fallback()))
  await view(page, 'Narrow').click()
  const frames = page.locator('[data-markdown] [data-place]')
  await frames.nth(3).waitFor()
  const sizes = () => frames.evaluateAll((all) => all.map((e) => [e.getBoundingClientRect().width, e.getBoundingClientRect().height]))
  const before = await sizes()
  for (const [width, height] of before) expect(width! / height!).toBeCloseTo(4 / 3, 1)
  release()
  for (const i of [0, 1, 2]) {
    await frames.nth(i).scrollIntoViewIfNeeded()
    await frames.nth(i).getByText('may be damaged').waitFor()
  }
  await frames.nth(3).scrollIntoViewIfNeeded()
  await frames.nth(3).getByText('no longer in ShipKeeper').waitFor()
  expect(await sizes()).toEqual(before)
  // Everything in it can be reached, from its first line to its last button.
  const [frame, name] = [(await frames.nth(2).boundingBox())!, (await frames.nth(2).locator('strong').boundingBox())!]
  expect(name.y).toBeGreaterThanOrEqual(frame.y)
  await frames.nth(0).getByRole('link', { name: 'Open its document' }).click()
  await page.getByRole('heading', { level: 1, name: 'Torn' }).waitFor()
  await page.context().close()
})

it('keeps the way back through several documents', async () => {
  const c = await upload(app, 'Third', 'c.md', '# The end of it')
  const b = await upload(app, 'Second', 'b.md', `[to the third](${doc(c)})`)
  const a = await upload(app, 'First', 'a.md', `[to the second](${doc(b)})`)
  const page = await app.open(doc(a))
  await view(page, 'First').click()
  await viewer(page, 'First').getByRole('link', { name: 'to the second' }).click()
  await viewer(page, 'Second').getByRole('link', { name: 'to the third' }).click()
  await viewer(page, 'Third').getByRole('button', { name: 'Back to Second' }).click()
  await viewer(page, 'Second').getByRole('button', { name: 'Back to First' }).click()
  await viewer(page, 'First').getByRole('link', { name: 'to the second' }).waitFor()
  await page.context().close()
})

it('goes back to a document at the end of a long list', async () => {
  const systemId = await app.api.create('shipkeeperSystems', { name: 'Rig' })
  const task = await app.api.create('shipkeeperTasks', { title: 'Check the rig', target: { kind: 'system', id: systemId } })
  const titles = Array.from({ length: 12 }, (_, i) => `Rig note ${String(i + 1).padStart(2, '0')}`)
  for (const title of titles) await app.api.ok('linkDocument', { ownerKind: 'task', ownerId: task, documentId: await upload(app, title, 'rig.md', `[the guide](${doc(ids.guide!)})`) })
  const page = await app.open(`#/equipment/systems/${systemId}`)
  await page.getByRole('button', { name: 'Show all 12' }).click()
  const buttons = page.getByRole('button', { name: /^View Note: Rig note/ })
  await settles(() => buttons.count()).toBe(12)
  const title = (await buttons.last().getAttribute('aria-label'))!.replace('View Note: ', '')
  await buttons.last().click()
  await viewer(page, title).getByRole('link', { name: 'the guide' }).click()
  await viewer(page).getByRole('button', { name: `Back to ${title}` }).click()
  await viewer(page, title).getByRole('link', { name: 'the guide' }).waitFor()
  await page.keyboard.press('Escape')
  await settles(() => view(page, title).evaluate((e) => e === document.activeElement)).toBe(true)
  await page.context().close()
})

/** 80 by 40 pixels, with a note that it has to be turned a quarter to the right. */
const TURNED = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/4QAiRXhpZgAATU0AKgAAAAgAAQESAAMAAAABAAYAAAAAAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//2wBDAQ4ODhMREyYVFSZPNS01T09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT09PT0//wAARCAAoAFADASIAAhEBAxEB/8QAFgABAQEAAAAAAAAAAAAAAAAAAAUG/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/EABcBAQEBAQAAAAAAAAAAAAAAAAUABgT/xAAYEQEAAwEAAAAAAAAAAAAAAAAABUKBwf/aAAwDAQACEQMRAD8AywB9xACQsI6wGl6bw3DXzoAGNgCSOA2TEgCQsI6wGl6bw3DXzoAGNgCSOA2TEgCQsAGl6bw3DXzoAGNgCT//2Q==', 'base64')
it('shows a photo the right way up', async () => {
  const photo = await upload(app, 'Turned', 'turned.jpg', TURNED, 'photo', 'image/jpeg')
  const { page } = await show('Phone photo', 'phone.md', `![on its side](${doc(photo)})`)
  await picture(page, 'on its side').waitFor()
  expect(await picture(page, 'on its side').evaluate((e) => [e.clientWidth, e.clientHeight])).toEqual([40, 80])
  await page.locator('[data-markdown]').getByRole('link', { name: 'on its side' }).click()
  await viewer(page, 'Turned').getByText('40 × 80 pixels').waitFor()
  await page.context().close()
})

it('prints an image without the page beneath it', async () => {
  const photo = await upload(app, 'Poster', 'poster.png', png(1200, 900), 'photo', 'image/png')
  const page = await app.open(doc(photo))
  await view(page, 'Poster', 'Image').click()
  await viewer(page, 'Poster').getByRole('img', { name: 'Poster' }).waitFor()
  expect(((await page.pdf({ format: 'A4' })).toString('latin1').match(/\/Type \/Page\b/g) ?? []).length).toBe(1)
  await page.keyboard.press('Escape')
  await viewer(page, 'Poster').waitFor({ state: 'hidden' })
  await page.emulateMedia({ media: 'print' })
  await page.getByRole('heading', { level: 1, name: 'Poster' }).waitFor()
  await page.context().close()
})

it('prints the whole document, not only the part in view', async () => {
  const photo = await upload(app, 'Printed', 'printed.png', png(400, 300), 'photo', 'image/png')
  const slow = await upload(app, 'Printed later', 'later.png', png(400, 300), 'photo', 'image/png')
  const id = await upload(app, 'Long log', 'long.md', `![first](${doc(photo)})\n\n${FILLER.repeat(120)}![last](${doc(slow)})`)
  const page = await app.open(doc(id))
  // Without its scroll bar the whole text is in view, so this one is asked for too. It never arrives.
  await page.route(isContent(slow), () => {})
  await view(page, 'Long log').click()
  await picture(page, 'first').waitFor()
  const pages = ((await page.pdf({ format: 'A4' })).toString('latin1').match(/\/Type \/Page\b/g) ?? []).length
  expect(pages).toBeGreaterThan(2)
  if (process.env.SHOTS_DIR) await page.pdf({ format: 'A4', path: `${process.env.SHOTS_DIR}/print.pdf` })
  await page.emulateMedia({ media: 'print' })
  expect(await page.getByRole('navigation').count()).toBe(0)
  // What has not loaded is still named.
  await page.locator('[data-markdown]').getByText('last', { exact: true }).waitFor()
  await page.context().close()
})
