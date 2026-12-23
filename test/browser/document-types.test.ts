// Filtering the documents by type (D96).
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { type App, expectNoSideScroll, startApp } from './app.js'
import { DETAIL, LIST, settles, shot } from './helpers.js'
import type { Page } from './playwright.js'
import { ALL, question } from './records.js'

const LONG = 'Correspondence, quotes & estimates (100% of them) from the yard, its suppliers and WhoeverElseWroteToUsAboutTheRefitWithoutASpace'
let app: App
const ids: Record<string, string> = {}
const add = async (title: string, type: string) => (ids[title] = await app.api.create('shipkeeperDocuments', { title, type, sourceKind: 'external', locator: 'Chart table' }))
beforeAll(async () => {
  app = await startApp()
  await Promise.all(Array.from({ length: 40 }, (_, i) => add(`Guide ${String(i).padStart(2, '0')}`, 'manual')))
  await add('Pump invoice', 'invoice')
  await add('Yard invoice', 'Invoice')
  await add('Pump quote', 'email, sent')
  await add('Pump letter', LONG)
  await add('Hull report', 'report')
})
// A test that fails leaves nothing behind that the next one would count.
afterEach(async () => {
  const kept = new Set(Object.values(ids))
  for (const [id, { revision }] of Object.entries<any>(await app.api.list('shipkeeperDocuments'))) {
    if (!kept.has(id)) await app.api.ok('removeRecord', { type: 'documents', id, expectedRevision: revision })
  }
})
afterAll(() => app?.close())

const list = (page: Page) => page.locator(LIST)
const types = (page: Page) => page.getByRole('button', { name: /^Types/ })
const chip = (page: Page, name: string) => page.getByRole('button', { name: `Remove filter: ${name}`, exact: true })
const total = (page: Page, text: string) => list(page).getByRole('status').getByText(text, { exact: true }).waitFor()
const listed = (page: Page) => list(page).locator('li a[href*="#/documents/"]').evaluateAll((links) => links.map((a) => a.firstElementChild!.textContent))
async function choose(page: Page, ...names: string[]) {
  await types(page).click()
  for (const name of names) await page.getByRole('dialog').getByRole('checkbox', { name: new RegExp(`^${name} \\(`) }).check()
  await page.getByRole('dialog').getByRole('button', { name: /^Show \d/ }).click()
  await page.getByRole('dialog').waitFor({ state: 'detached' })
}

it.each(ALL)('D96: lists the documents that match the search text and any of the chosen types, on a %s', async (size) => {
  const page = await app.open('#/documents', { size })
  await total(page, '45 documents')
  await types(page).click()
  const dialog = page.getByRole('dialog')
  // Only types in use, one for both spellings of an invoice.
  await dialog.getByRole('group', { name: 'Show only these types' }).waitFor()
  expect(await dialog.getByRole('checkbox').evaluateAll((boxes) => boxes.map((b) => (b as HTMLInputElement).labels![0]!.textContent))).toEqual([
    `${LONG} (1)`, 'Email, sent (1)', 'Invoice (2)', 'Manual (40)', 'Report (1)'
  ])
  await expectNoSideScroll(page)
  // All of each choice takes a tap.
  for (const label of await dialog.locator('label').all()) expect((await label.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await dialog.getByText('Invoice (2)').click()
  await dialog.getByText('Email, sent (1)').click()
  expect(await dialog.getByRole('checkbox', { checked: true }).count()).toBe(2)
  await dialog.getByRole('button', { name: 'Show 3 documents' }).waitFor()
  if (process.env.SHOTS_DIR) await page.waitForTimeout(300)
  await shot(page, `types-dialog-${size}`)
  await dialog.getByRole('button', { name: 'Show 3 documents' }).click()
  await total(page, '3 documents')
  expect(await listed(page)).toEqual(['Pump invoice', 'Pump quote', 'Yard invoice'])
  await list(page).getByRole('searchbox').fill('pump')
  await total(page, '2 documents')
  await choose(page, 'Correspondence.*')
  await total(page, '3 documents')
  await expectNoSideScroll(page)
  for (const button of [types(page), chip(page, 'Invoice'), chip(page, LONG), page.getByRole('button', { name: 'Clear filters' })]) {
    const box = (await button.boundingBox())!
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44)
  }
  await shot(page, `types-list-${size}`)

  // The address holds it all: after a reload, in another browser, and on the way back from a document.
  const expected = ['Pump invoice', 'Pump letter', 'Pump quote']
  await page.reload()
  await settles(() => listed(page)).toEqual(expected)
  const other = await app.open(new URL(page.url()).hash, { size })
  await settles(() => listed(other)).toEqual(expected)
  await other.context().close()
  await list(page).locator('li').getByRole('link', { name: /Pump quote/ }).click()
  await page.locator(DETAIL).getByRole('heading', { name: 'Pump quote', level: 1 }).waitFor()
  if (size === 'phone') await page.goBack()
  await settles(() => listed(page)).toEqual(expected)

  await chip(page, 'Email, sent').click()
  await total(page, '2 documents')
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await total(page, '45 documents')
  await settles(() => list(page).getByRole('searchbox').inputValue()).toBe('')
  expect(await page.getByRole('group', { name: 'Active filters' }).count()).toBe(0)
  await page.context().close()
})

it('D96: counts what the search text finds, and explains an empty list', async () => {
  const page = await app.open('#/documents?search=pump&type=Report')
  await page.getByText('No documents match', { exact: true }).waitFor()
  await types(page).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText('Counts only documents that match “pump”.').waitFor()
  await dialog.getByText('Invoice (1)').waitFor()
  expect(await dialog.getByText(/^Manual/).count()).toBe(0)
  // One that finds nothing can be taken back and chosen again.
  await dialog.getByText('Report (0)').click()
  await dialog.getByRole('button', { name: 'Show 3 documents' }).waitFor()
  await dialog.getByText('Report (0)').click()
  await dialog.getByRole('button', { name: 'Show 0 documents' }).click()
  await list(page).getByRole('button', { name: 'Show all' }).click()
  await total(page, '45 documents')
  await page.context().close()
})

it('D96: says so when no document has a type that an address asks for', async () => {
  const page = await app.open('#/documents?type=survey')
  await page.getByText('No document has this type.').waitFor()
  await list(page).getByText('Survey (not in use)').waitFor()
  await shot(page, 'types-unused')
  await choose(page, 'Invoice')
  await total(page, '2 documents')
  await chip(page, 'Survey (not in use)').click()
  await settles(() => new URL(page.url()).hash).toMatch(/\?type=Invoice$/)
  expect(await listed(page)).toEqual(['Pump invoice', 'Yard invoice'])
  await page.context().close()
})

it('D96: shows a document that the filter leaves out, and starts the list at the top when the filter changes', async () => {
  const page = await app.open(`#/documents/${ids['Hull report']}?type=manual`)
  await page.getByRole('heading', { name: 'Hull report', level: 1 }).waitFor()
  await total(page, '40 documents')
  await list(page).getByText('The open one has another type.').waitFor()
  await shot(page, 'types-left-out')
  const body = page.locator('[data-list-pane] [data-list-body]')
  await body.evaluate((e) => void (e.scrollTop = 900))
  await settles(() => body.evaluate((e) => e.scrollTop)).toBeGreaterThan(500)
  await choose(page, 'Invoice')
  await total(page, '42 documents')
  await settles(() => body.evaluate((e) => e.scrollTop)).toBe(0)
  await choose(page, 'Report')
  await list(page).getByText('The open one has another type.').waitFor({ state: 'detached' })
  await page.getByRole('heading', { name: 'Hull report', level: 1 }).waitFor()
  await page.context().close()
})

it.each(ALL)('D96: lists a new document, and says when a new type takes one out of the list, on a %s', async (size) => {
  const page = await app.open('#/documents?type=Invoice', { size })
  await total(page, '2 documents')
  const reference = async (title: string, type: string) => {
    await page.getByRole('button', { name: 'Add document' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText('Kept elsewhere', { exact: true }).click()
    await dialog.getByLabel('Title').fill(title)
    await dialog.getByRole('textbox', { name: 'Type' }).or(dialog.getByRole('combobox', { name: 'Type' })).first().fill(type)
    await dialog.getByLabel('Where it is').fill('Binder 3')
    await dialog.getByRole('button', { name: 'Add reference' }).click()
    await page.locator(DETAIL).getByRole('heading', { name: title, level: 1 }).waitFor()
  }
  const toList = async () => void (size === 'phone' && (await page.goBack()))
  // One that the filter shows leaves it as it is.
  await reference(`Sail invoice ${size}`, 'INVOICE')
  await toList()
  await total(page, '3 documents')
  // One that it would hide does not disappear.
  await reference(`Sail photo ${size}`, 'photo')
  await toList()
  await list(page).locator('li').getByText(`Sail photo ${size}`, { exact: true }).waitFor()
  expect(await page.getByRole('group', { name: 'Active filters' }).count()).toBe(0)

  await choose(page, 'Invoice')
  await list(page).locator('li').getByRole('link', { name: new RegExp(`Sail invoice ${size}`) }).click()
  await page.locator(DETAIL).getByRole('heading', { name: `Sail invoice ${size}`, level: 1 }).waitFor()
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await page.locator(DETAIL).getByRole('textbox', { name: 'Type' }).or(page.locator(DETAIL).getByRole('combobox', { name: 'Type' })).first().fill('receipt')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByText('The filters now leave this document out of the list.').waitFor()
  await page.locator(DETAIL).getByRole('heading', { name: `Sail invoice ${size}`, level: 1 }).waitFor()
  if (size !== 'phone') await list(page).getByText('The open one has another type.').waitFor()
  await toList()
  await total(page, '2 documents')

  // Removing one keeps the filter while it finds others.
  await choose(page, 'Receipt')
  await list(page).locator('li').getByRole('link', { name: new RegExp(`Sail invoice ${size}`) }).click()
  await page.locator(DETAIL).getByRole('heading', { name: `Sail invoice ${size}`, level: 1 }).waitFor()
  await page.getByRole('button', { name: 'Remove document' }).click()
  await question(page).getByRole('button', { name: 'Remove document' }).click()
  await total(page, '2 documents')
  await chip(page, 'Receipt (not in use)').waitFor()
  await page.context().close()
})

it('D96: says when the search text leaves out the open document, and shows everything once the last match is removed', async () => {
  const id = await app.api.create('shipkeeperDocuments', { title: 'Mast bill', type: 'quotation', sourceKind: 'external', locator: 'Binder 4' })
  const page = await app.open(`#/documents/${id}?search=quotation`)
  await total(page, '1 document')
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await page.locator(DETAIL).getByRole('textbox', { name: 'Type' }).or(page.locator(DETAIL).getByRole('combobox', { name: 'Type' })).first().fill('warranty')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByText('The filters now leave this document out of the list.').waitFor()
  await list(page).getByText('The open one does not match the search.').waitFor()

  await list(page).getByRole('button', { name: 'Show all' }).click()
  await choose(page, 'Warranty')
  await total(page, '1 document')
  await page.getByRole('button', { name: 'Remove document' }).click()
  await question(page).getByRole('button', { name: 'Remove document' }).click()
  await total(page, '45 documents')
  expect(await page.getByRole('group', { name: 'Active filters' }).count()).toBe(0)
  await page.context().close()
})

it('D96: removes a filter for good while the search box still has text to send', async () => {
  const page = await app.open('#/documents?type=Invoice&type=Report')
  await total(page, '3 documents')
  // As assistive technology does, which presses a button without moving the focus to it.
  const press = (name: string) => page.getByRole('button', { name, exact: true }).evaluate((e) => (e as HTMLElement).click())
  await list(page).getByRole('searchbox').fill('pump')
  await press('Remove filter: Report')
  await total(page, '1 document')
  await settles(() => new URL(page.url()).hash).toMatch(/\?search=pump&type=Invoice$/)
  await list(page).getByRole('searchbox').fill('yard')
  await press('Clear filters')
  await total(page, '45 documents')
  await settles(() => list(page).getByRole('searchbox').inputValue()).toBe('')
  await page.context().close()
})

it('D96: works with the keyboard alone, which keeps its place when a filter goes', async () => {
  const page = await app.open('#/documents')
  await total(page, '45 documents')
  await list(page).getByRole('searchbox').focus()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  const invoice = page.getByRole('dialog').getByRole('checkbox', { name: 'Invoice (2)' })
  await invoice.waitFor()
  const focused = () => invoice.evaluate((e) => e === document.activeElement)
  for (let i = 0; i < 6 && !(await focused()); i++) await page.keyboard.press('Tab')
  expect(await focused()).toBe(true)
  await page.keyboard.press('Space')
  await page.keyboard.press('Escape')
  await total(page, '2 documents')
  const onTypes = () => types(page).evaluate((e) => e === document.activeElement)
  await settles(onTypes).toBe(true)
  // Past the choice of a person (D98).
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  expect(await chip(page, 'Invoice').evaluate((e) => e === document.activeElement)).toBe(true)
  await page.keyboard.press('Enter')
  await total(page, '45 documents')
  expect(await onTypes()).toBe(true)
  await page.context().close()
})
