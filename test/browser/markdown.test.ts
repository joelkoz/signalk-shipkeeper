import { afterAll, beforeAll, expect, it } from 'vitest'
import { PLUGIN_BASE } from '../../src/api/openapi.js'
import { type App, expectNoSideScroll, startApp } from './app.js'
import { settles, shot } from './helpers.js'
import type { Page } from './playwright.js'
import { ALL, downloaded, upload } from './records.js'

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
const view = (page: Page, title = 'Winter guide') => page.getByRole('button', { name: `View Document: ${title}` })
async function show(title: string, filename: string, content: string) {
  const page = await app.open(`#/documents/${await upload(app, title, filename, content)}`)
  await view(page, title).click()
  return { page, dialog: viewer(page, title) }
}

it('offers to view Markdown wherever a file can be opened, and leaves other documents alone', async () => {
  const page = await app.open(`#/history/${ids.service}`)
  await view(page).waitFor()
  expect(await view(page).textContent()).toBe('View Document')
  await view(page, 'Typed notes').waitFor()
  await page.getByRole('link', { name: 'Open file: Plain notes, in a new tab' }).waitFor()
  await page.getByRole('link', { name: 'Open link: Web notes, in a new tab' }).waitFor()
  expect(await page.getByRole('link', { name: /^Open file/ }).count()).toBe(1)
  await view(page, 'Typed notes').click()
  await viewer(page, 'Typed notes').getByText('Typed', { exact: true }).waitFor()
  await page.context().close()
  for (const [id, label] of [[ids.text, /^Open file/], [ids.link, /^Open link/]] as const) {
    const other = await app.open(`#/documents/${id}`)
    await other.getByRole('link', { name: label }).waitFor()
    expect(await other.getByRole('button', { name: /^View Document/ }).count()).toBe(0)
    await other.context().close()
  }
})

it('takes an upload of an unknown type for Markdown by its name', async () => {
  const page = await app.open('#/documents')
  await page.getByRole('button', { name: 'Add document' }).click()
  await page.getByRole('dialog').locator('input[type=file]').first().setInputFiles({ name: 'rig_check.md', mimeType: 'application/octet-stream', buffer: Buffer.from('## Shrouds') })
  await page.getByRole('textbox', { name: 'Type' }).or(page.getByRole('combobox', { name: 'Type' })).first().fill('report')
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
  const { name, content } = await downloaded(page, () => dialog.getByRole('link', { name: 'Download original' }).click())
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

  const large = await show('Huge', 'huge.md', 'Long line.\n'.repeat(100_000))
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
  const page = await app.open(`#/documents/${ids.guide}`)
  await view(page).waitFor()
  await page.route('**/MarkdownText-*.js', (route) => route.abort())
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
