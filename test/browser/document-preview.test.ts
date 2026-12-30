// The first lines of a text and the thumbnail of an image, on the page of their document (D117).
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { type App, expectNoSideScroll, startApp } from './app.js'
import { settles, shot } from './helpers.js'
import type { Page } from './playwright.js'
import { ALL, png, region, upload } from './records.js'

const LONG = `# Winter lay-up

Do this *before* the first frost. The order matters, because the engine has to be **warm** for the oil.

- [x] Change the oil
- [ ] Rinse the raw water side, see [the yard](https://yard.example/rinse)
- [ ] Close \`SC-4\`

| Part | Number |
|---|---|
| Impeller | IMP-100 |

${Array.from({ length: 40 }, (_, i) => `Step ${i + 1} of the list.`).join('\n\n')}
`
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 100"><rect width="200" height="100" fill="teal"/></svg>'

let app: App
beforeAll(async () => void (app = await startApp()))
afterEach(() => app.closePages())
afterAll(() => app?.close())

const text = (title: string, content: string | Uint8Array) => upload(app, title, `${title}.md`, content, 'notes', 'text/markdown')
const photo = (title: string, content: string | Uint8Array, name = `${title}.png`, type = 'image/png') => upload(app, title, name, content, 'photo', type)
const preview = (page: Page) => region(page, 'Preview')
const view = (page: Page, title: string) => preview(page).getByRole('button', { name: `View: ${title}` })
const start = (page: Page) => preview(page).locator('[class*=start]').first()
const box = async (of: ReturnType<Page['locator']>) => (await of.boundingBox())!
const hasFocus = (of: ReturnType<Page['locator']>) => settles(() => of.evaluate((e) => e === document.activeElement)).toBe(true)
/** The panels of the document, in order. */
const panels = async (page: Page) => (await page.getByRole('heading', { level: 2 }).allTextContents()).flatMap((h) => /^(Description|Preview|Used by)/.exec(h)?.[0] ?? [])
const go = (page: Page, id: string) => page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/documents/${id}`)
/** The lines of text that can be seen, each with the part of it that is cut away. */
const lines = (page: Page) => start(page).evaluate((e) => {
  const frame = e.getBoundingClientRect()
  const found = new Map<number, number>()
  const walker = document.createTreeWalker(e, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) {
    const range = document.createRange()
    range.selectNodeContents(walker.currentNode)
    for (const r of range.getClientRects()) {
      if (r.top >= frame.bottom - 1 || !r.width) continue
      const row = Math.floor((r.top + r.height / 2 - frame.top) / 24)
      found.set(row, Math.max(found.get(row) ?? 0, r.bottom - frame.bottom))
    }
  }
  return [...found.values()]
})

it.each(ALL.flatMap((size) => [[size, 'Light'], [size, 'Dark']] as const))('D117: shows the first seven lines of a text below its description, on a %s in %s', async (size, theme) => {
  const title = `Lay-up ${size} ${theme}`
  const page = await app.open(`#/documents/${await text(title, LONG)}`, { size, dark: theme === 'Dark' })
  await start(page).getByText('Winter lay-up').waitFor()
  expect(await panels(page)).toEqual(['Description', 'Preview', 'Used by'])
  expect((await box(start(page))).height).toBe(7 * 24)
  const seen = await lines(page)
  expect(seen).toHaveLength(7)
  expect(Math.max(...seen)).toBeLessThanOrEqual(1)
  expect(await start(page).getAttribute('data-more')).not.toBeNull()
  await expectNoSideScroll(page)
  const [button, panel] = [await box(view(page, title)), await box(preview(page))]
  expect(await view(page, title).textContent()).toBe('View')
  expect([panel.x + panel.width - button.x - button.width, panel.y + panel.height - button.y - button.height]).toEqual([expect.closeTo(17, 0), expect.closeTo(17, 0)])
  await preview(page).scrollIntoViewIfNeeded()
  await shot(page, `text-${size}-${theme.toLowerCase()}`, true)

  // Both buttons open the one viewer, and each gets the focus back.
  for (const opener of [view(page, title), page.getByRole('button', { name: `View Note: ${title}` }), view(page, title)]) {
    await opener.click()
    await page.getByRole('dialog', { name: title }).getByRole('link', { name: 'the yard' }).waitFor()
    expect(await page.getByRole('dialog').count()).toBe(1)
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    await hasFocus(opener)
  }
})

it.each([
  ['a heading and a long paragraph', `# One\n\n${'Many words follow each other here. '.repeat(100)}`, true],
  ['a paragraph without a space', 'x'.repeat(9000), true],
  ['a deep list', Array.from({ length: 12 }, (_, i) => `${'  '.repeat(i % 4)}- Item ${i}`).join('\n'), true],
  ['a list of 40 levels', Array.from({ length: 40 }, (_, i) => `${'  '.repeat(i)}- Item ${i}`).join('\n'), true],
  ['a quote of 40 levels', `${'>'.repeat(40)} Deep\n\nAfter`, false],
  ['a picture in the text itself', `Before\n\n![Pump](data:image/png;base64,${'A'.repeat(20_000)})\n\nAfter`, false],
  ['a wide and long table', `| ${'Column | '.repeat(12)}\n|${'---|'.repeat(12)}\n${`| ${'some longer words in a cell | '.repeat(12)}\n`.repeat(20)}`, true],
  ['code', `\`\`\`\n${'a = 1; '.repeat(40)}\n${'b\n'.repeat(20)}\`\`\``, true],
  ['headings of every level', [1, 2, 3, 4, 5, 6, 1, 2, 3].map((n) => `${'#'.repeat(n)} Level ${n}`).join('\n\n'), true],
  ['marks within lines', 'Turn `SC-4` off[^1] 🚤\n\n> Quote with ~~old~~ text\n\n---\n\n> [!WARNING]\n> Hot\n\n[^1]: By hand', false],
  ['line breaks in a table', '| a | b |\n|---|---|\n| 1<br>2 | 3 |', false],
  ['large list numbers', '100. A\n101. B', false],
  ['two lines', 'One\n\nTwo', false],
  ['a comment before the text', '<!-- hidden -->\n\nShown', false]
])('D117: takes whole lines, and seven at most, for %s', async (name, content, more) => {
  for (const size of ['desktop', 'phone'] as const) {
    const page = await app.open(`#/documents/${await text(`${name} ${size}`, content)}`, { size })
    await start(page).waitFor()
    const { height } = await box(start(page))
    expect(height % 24).toBe(0)
    expect(height).toBeLessThanOrEqual(7 * 24)
    expect(Math.max(...(await lines(page)))).toBeLessThanOrEqual(1)
    // Not even a search in the page scrolls it to half a line.
    expect(await start(page).evaluate((e) => ((e.scrollTop = 10), e.scrollTop))).toBe(0)
    expect((await start(page).getAttribute('data-more')) !== null).toBe(more)
    await expectNoSideScroll(page)
    await shot(page, `shape-${name.replaceAll(' ', '-')}-${size}`)
  }
})

it('D117: loads and leads to nothing from the preview, and follows an edit', async () => {
  const image = await photo('Seal', png(40, 30))
  const id = await text('Linked', `![Seal](#/documents/${image}) and [the seal](#/documents/${image})\n\n![Far](https://evil.example/x.png)\n\n[Ref][r]\n\n${'word '.repeat(2000)}\n\n[r]: https://yard.example`)
  await app.api.edit('shipkeeperDocuments', id, { readOnly: false })
  const page = await app.open('#/')
  const asked: string[] = []
  page.on('request', (r) => asked.push(r.url()))
  await go(page, id)
  await start(page).getByText('Image: Seal and the seal').waitFor()
  await start(page).getByText('Image: Far').waitFor()
  // Its address stands at the end of the text.
  await start(page).getByText('Ref', { exact: true }).waitFor()
  expect(asked.filter((url) => url.includes(image) || !url.startsWith(app.signalk.origin))).toEqual([])
  expect(await start(page).locator('a, button, [tabindex]').count()).toBe(0)
  await preview(page).getByRole('button', { name: 'Edit text' }).waitFor()

  const { memoId } = await app.api.read('shipkeeperDocuments', id)
  await app.api.ok('editMemo', { memoId, expectedRevision: 1, content: 'Now short' })
  await start(page).getByText('Now short').waitFor()
  await preview(page).getByRole('button', { name: 'Versions (2)' }).waitFor()
  // The size of the text is measured again after it has changed.
  await settles(() => start(page).getAttribute('data-more')).toBeNull()
  expect((await box(start(page))).height).toBe(24)
})

it('D117: shows a text that is kept as a file, without its versions, and says so when there is nothing to view', async () => {
  const latin = await text('Old letter', Buffer.from('Gr\u00fc\u00dfe\n\nFrom the yard', 'latin1'))
  expect((await app.api.read('shipkeeperDocuments', latin)).memoId).toBeNull()
  const page = await app.open(`#/documents/${latin}`)
  await start(page).getByText('Grüße', { exact: true }).waitFor()
  await view(page, 'Old letter').click()
  await page.getByRole('dialog', { name: 'Old letter' }).getByText('Grüße', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await view(page, 'Old letter').waitFor()
  expect(await preview(page).getByRole('button').count()).toBe(1)
  for (const [title, content, says] of [
    ['Large', 'word '.repeat(220_000), 'This text is too large to show here. View Document offers it as a download.'],
    ['Comments', '<!-- only this -->', 'This document has nothing that can be shown'],
    ['Addresses', '[a]: https://yard.example', 'This document has nothing that can be shown']
  ] as const) {
    await go(page, await text(title, content))
    await preview(page).getByText(says).waitFor()
    expect(await view(page, title).count()).toBe(0)
  }
})

it('D117: offers a reader the preview and the versions, and no edit', async () => {
  const id = await text('For all', 'Read me')
  await app.api.edit('shipkeeperDocuments', id, { readOnly: false })
  const page = await app.open(`#/documents/${id}`, { as: 'reader' })
  await start(page).getByText('Read me').waitFor()
  await preview(page).getByRole('button', { name: 'Versions (1)' }).waitFor()
  await view(page, 'For all').waitFor()
  expect(await page.getByRole('button', { name: /Edit/ }).count()).toBe(0)
})

it.each(ALL.flatMap((size) => [[size, 'Light'], [size, 'Dark']] as const))('D117: shows a thumbnail of an image, on a %s in %s', async (size, theme) => {
  const title = `Engine room ${size} ${theme}`
  const page = await app.open(`#/documents/${await photo(title, png(2400, 1600))}`, { size, dark: theme === 'Dark' })
  const image = preview(page).getByRole('img', { name: title })
  await image.waitFor()
  await settles(async () => (await box(image)).width).toBeCloseTo(187.5, 0)
  expect((await box(image)).height).toBe(125)
  expect(await panels(page)).toEqual(['Description', 'Preview', 'Used by'])
  await shot(page, `image-${size}-${theme.toLowerCase()}`, true)
  await view(page, title).click()
  await page.getByRole('dialog', { name: title }).getByText('2400 × 1600 pixels').waitFor()
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  await hasFocus(view(page, title))

  // The thumbnail opens it too, but not the empty space beside it, and it is no second stop for the keyboard.
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  expect(await image.evaluate((e) => [getComputedStyle(e).cursor, getComputedStyle(e.parentElement!).cursor, (e as HTMLElement).tabIndex])).toEqual(['pointer', 'auto', -1])
  expect(await preview(page).getByRole('button').count()).toBe(1)
  const { x, y, width } = await box(image)
  const press = (at: number) => (size === 'phone' ? page.touchscreen.tap(at, y + 60) : page.mouse.click(at, y + 60))
  await press(x + width + 20)
  // Long enough for a dialog that should not be there.
  await page.waitForTimeout(200)
  expect(await page.getByRole('dialog').count()).toBe(0)
  await press(x + width / 2)
  await page.getByRole('dialog', { name: title }).getByText('2400 × 1600 pixels').waitFor()
  expect(await page.getByRole('dialog').count()).toBe(1)
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await hasFocus(view(page, title))
})

it.each(['desktop', 'phone'] as const)('D117: opens the viewer once for a double click on the thumbnail, on a %s', async (size) => {
  const title = `Twice ${size}`
  const id = await photo(title, png(4000, 3000))
  for (const pause of [50, 200, 350]) {
    let page: Page
    let gap = Infinity
    // Two clicks half a second apart are no double click. On a busy computer the second one can come that late, and then this tries again.
    for (let tries = 0; gap >= 500; tries++) {
      expect(tries).toBeLessThan(5)
      page = await app.open(`#/documents/${id}`, { size })
      const image = preview(page).getByRole('img', { name: title })
      await image.waitFor()
      await page.evaluate(() => {
        const clicks: number[] = ((window as { clicks?: number[] }).clicks = [])
        // Not the click on the button that the app makes itself.
        window.addEventListener('click', (event) => void (event.isTrusted && clicks.push(performance.now())), true)
      })
      const { x, y, width, height } = await box(image)
      await page.mouse.click(x + width / 2, y + height / 2)
      await page.waitForTimeout(pause)
      await page.mouse.click(x + width / 2, y + height / 2)
      const clicks = () => page.evaluate(() => (window as { clicks?: number[] }).clicks!)
      await settles(async () => (await clicks()).length).toBe(2)
      const [first, second] = await clicks()
      gap = second! - first!
    }
    const shown = page!.getByRole('dialog', { name: title }).getByRole('group', { name: 'Image' }).getByRole('img')
    await shown.waitFor()
    await page!.waitForTimeout(300)
    // Neither closed again nor enlarged.
    expect([pause, await shown.getAttribute('data-click')]).toEqual([pause, 'enlarge'])
  }
})

it('D117: keeps the proportions of any image, within the panel, and enlarges only a drawing', async () => {
  const page = await app.open('#/documents', { size: 'phone' })
  for (const [title, content, width, height, name, type] of [
    ['Panorama', png(4000, 400), 324, 32.4],
    ['Tall', png(400, 1600), 31.25, 125],
    ['Small', png(40, 30), 40, 30],
    ['Drawing', SVG, 250, 125, 'drawing.svg', 'image/svg+xml']
  ] as const) {
    await go(page, await photo(title, content, name, type))
    const image = preview(page).getByRole('img', { name: title })
    await settles(async () => (await image.boundingBox())?.height).toBeCloseTo(height, 0)
    expect((await box(image)).width).toBeCloseTo(width, 0)
    await expectNoSideScroll(page)
  }
})

it('D117: says why an image has no thumbnail, and offers to view only what can be viewed', async () => {
  const whole = png(600, 600)
  const page = await app.open(`#/documents/${await photo('Broken', 'not an image')}`)
  await preview(page).getByText('This image could not be shown.').waitFor()
  await preview(page).getByRole('button', { name: 'Try again' }).waitFor()
  expect(await view(page, 'Broken').count()).toBe(0)
  await go(page, await photo('Vast', png(13_000, 10_000, 1)))
  await preview(page).getByText('This image is too large to show here. View Image offers it as a download.').waitFor()
  expect(await view(page, 'Vast').count()).toBe(0)
  // It could be shown, but opening the page must not take that much memory by itself.
  await go(page, await photo('Big', png(10_000, 6_000, 1)))
  await preview(page).getByText('This image is large').waitFor()
  await view(page, 'Big').click()
  await page.getByRole('dialog', { name: 'Big' }).getByText('10000 × 6000 pixels').waitFor()
  await page.keyboard.press('Escape')
  await go(page, await photo('Half', whole.subarray(0, whole.length * 0.6)))
  await preview(page).getByText('This file seems to be damaged.').waitFor()
  await preview(page).getByRole('img', { name: 'Half' }).waitFor()
  await view(page, 'Half').waitFor()
})

it.each(['desktop', 'phone'] as const)('D117: shows the start of a plain text file as it is written, on a %s', async (size) => {
  const page = await app.open('#/documents', { size })
  const markup = '<img src="https://evil.example/x.png" onerror="window.hit=1"><script>window.hit=1</script>'
  for (const [name, type, content, says, rows] of [
    ['readings.csv', 'application/vnd.ms-excel', 'Date,Hours\r\n2026-03-05,"1,204"\r\n', 'Date,Hours\n2026-03-05,"1,204"\n', 2],
    ['page.html', 'text/html', markup, markup, null],
    ['notes.txt', 'text/plain', '# Not a *heading*\n\n  - as written', '# Not a *heading*\n\n  - as written', 3],
    ['old.txt', 'text/plain', Buffer.from('Gr\u00fc\u00dfe', 'latin1'), 'Gr\u00fc\u00dfe', 1],
    ['wide.txt', 'text/plain', Buffer.from('\ufeffWind 5 kn', 'utf16le'), 'Wind 5 kn', 1],
    ['engine.log', 'application/octet-stream', Array.from({ length: 30 }, (_, i) => `10:${i + 10} OK`).join('\n'), null, 7]
  ] as const) {
    const title = `${name} ${size}`
    await go(page, await upload(app, title, name, content, 'log', type))
    await page.getByRole('heading', { name: title, level: 1 }).waitFor()
    await start(page).waitFor()
    if (says !== null) expect(await start(page).textContent()).toBe(says)
    if (rows !== null) expect((await box(start(page))).height).toBe(rows * 24)
    if (rows !== null) expect((await start(page).getAttribute('data-more')) !== null).toBe(name === 'engine.log')
    // The viewer does not show it, so both buttons say the same and lead to the same place.
    const links = page.getByRole('link', { name: `Open file: ${title}, in a new tab` })
    expect(await links.evaluateAll((all) => all.map((a) => [a.textContent, a.getAttribute('href')]))).toEqual(Array(2).fill(['Open file', expect.stringMatching(/\/content$/)]))
    expect(await view(page, title).count()).toBe(0)
    await expectNoSideScroll(page)
    if (name === 'engine.log') await shot(page, `plain-${size}`, true)
  }
  expect(await page.evaluate(() => (window as { hit?: number }).hit)).toBeUndefined()
})

it('D117: reads only the start of a large text file, however long its lines are, and finds out what is no text', async () => {
  const page = await app.open('#/documents')
  await page.evaluate(() => {
    const seen: number[] = ((window as { read?: number[] }).read = [])
    const slow = window as { wait?: number }
    const { read } = ReadableStreamDefaultReader.prototype
    ReadableStreamDefaultReader.prototype.read = async function (this: ReadableStreamDefaultReader) {
      await new Promise((done) => setTimeout(done, slow.wait))
      const part = await read.call(this)
      if (part.value) seen.push(part.value.length)
      return part
    } as typeof read
  })
  // A page that is slow to read finds more waiting for it.
  for (const [title, content, wait] of [['Many lines', 'a,b,c\n'.repeat(5_000_000), 0], ['One line', 'x'.repeat(30_000_000), 200]] as const) {
    await page.evaluate((ms) => {
      const w = window as { read?: number[]; wait?: number }
      w.read!.length = 0
      w.wait = ms
    }, wait)
    const id = await upload(app, title, `${title}.csv`, content, 'log', 'text/csv')
    const ended = page.waitForEvent('requestfailed', (r) => r.url().endsWith(`/documents/${id}/content`))
    await go(page, id)
    await page.getByRole('heading', { name: title, level: 1 }).waitFor()
    await start(page).waitFor()
    expect((await box(start(page))).height).toBe(7 * 24)
    expect(await start(page).getAttribute('data-more')).not.toBeNull()
    // It stops at the first part that brings enough. How large that is depends on what the browser has at hand, up to 2 MiB in Chrome.
    const parts = await page.evaluate(() => (window as { read?: number[] }).read!)
    const total = (of: number[]) => of.reduce((sum, n) => sum + n, 0)
    expect(total(parts)).toBeGreaterThan(16_384)
    expect(total(parts.slice(0, -1))).toBeLessThanOrEqual(16_384)
    // The browser stops the download, and does not only leave the rest unread.
    await ended
    await expectNoSideScroll(page)
  }
  await go(page, await upload(app, 'Disguised', 'photo.txt', png(400, 400), 'log', 'text/plain'))
  await preview(page).getByText('This file does not seem to hold text').waitFor()
  expect(await preview(page).getByRole('link').count()).toBe(0)
  await go(page, await upload(app, 'Nothing', 'nothing.txt', '\n \n', 'log', 'text/plain'))
  await preview(page).getByText('This document is empty.').waitFor()
  expect(await preview(page).getByRole('link').count()).toBe(0)
})

it('D117: has no preview for any other document', async () => {
  const page = await app.open('#/documents')
  for (const id of [
    await photo('Phone photo', 'not really', 'IMG_1.HEIC', 'image/heic'),
    await upload(app, 'Manual', 'manual.pdf', '%PDF-1.4 stand-in', 'manual', 'application/pdf'),
    await upload(app, 'Clip', 'clip.mp4', 'not really', 'video', 'video/mp4'),
    await upload(app, 'Letter', 'letter.docx', 'not really', 'letter', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
    await upload(app, 'Archive', 'all.zip', 'not really', 'other', 'application/zip'),
    await app.api.create('shipkeeperDocuments', { title: 'Yard photo', type: 'photo', sourceKind: 'external', locator: 'https://yard.example/photo.jpg' })
  ]) {
    await go(page, id)
    await region(page, /^Used by/).getByText('Nothing links to this document.').waitFor()
    await page.waitForTimeout(100)
    expect(await panels(page)).toEqual(['Description', 'Used by'])
  }
})

it('D117: stays in place while a preview loads, and offers to try again when it fails', async () => {
  for (const [title, id, shown] of [
    ['Slow text', await text('Slow text', LONG), 'Winter lay-up'],
    ['Slow log', await upload(app, 'Slow log', 'slow.log', 'Pump on\n'.repeat(200), 'log'), 'Pump on'],
    ['Slow photo', await photo('Slow photo', png(1500, 1000)), null]
  ] as const) {
    const page = await app.open('#/')
    let answer: 'hold' | 'fail' | 'send' = 'hold'
    let release = () => {}
    const held = new Promise<void>((done) => (release = done))
    await page.route(`**/documents/${id}/content`, async (route) => {
      if (answer === 'hold') await held
      return answer === 'fail' ? route.fulfill({ status: 500, json: { code: 'internal', message: 'Something went wrong.' } }) : route.continue()
    })
    await go(page, id)
    await preview(page).getByRole('status').waitFor()
    await region(page, /^Used by/).getByText('Nothing links to this document.').waitFor()
    if (title === 'Slow text') await preview(page).getByRole('button', { name: 'Versions (1)' }).waitFor()
    const before = await box(region(page, /^Used by/))
    answer = 'send'
    release()
    const content = shown ? start(page).getByText(shown).first() : preview(page).getByRole('img', { name: title })
    await content.waitFor()
    expect(await box(region(page, /^Used by/))).toEqual(before)

    answer = 'fail'
    await page.reload()
    await preview(page).getByText(`Could not load this ${shown ? 'text' : 'image'}`).waitFor()
    const way = title === 'Slow log' ? preview(page).getByRole('link', { name: /^Open file/ }) : view(page, title)
    expect(await way.count()).toBe(0)
    answer = 'send'
    await preview(page).getByRole('button', { name: 'Try again' }).click()
    await content.waitFor()
    await way.waitFor()
  }
})
