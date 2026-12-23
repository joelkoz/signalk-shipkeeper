import { chmodSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { type App, HOUR, expectNoSideScroll, startApp } from './app.js'
import { choose, settles } from './helpers.js'
import type { Page } from './playwright.js'
import { ALL, csv, downloaded, pdfText, picks, startPicking, unzip, upload } from './records.js'

let app: App
const ids: Record<string, string> = {}
const INVOICE = Buffer.from(Array.from({ length: 5000 }, (_, i) => (i * 37) % 256))

beforeAll(async () => {
  app = await startApp()
  const { create, ok } = app.api
  ids.system = await create('shipkeeperSystems', { name: 'Propulsion' })
  ids.room = await create('shipkeeperLocations', { name: 'Engine Room' })
  ids.engine = await create('shipkeeperComponents', { displayName: 'Port Engine', locationId: ids.room, systemIds: [ids.system] })
  ids.yard = await create('shipkeeperParties', { kind: 'organization', displayName: 'Harbor Yard' })
  ids.owner = await create('shipkeeperParties', { kind: 'person', displayName: 'Sam Rivera' })
  ids.meter = await create('shipkeeperMeters', { displayName: 'Port hours', quantity: { kind: 'runtime' }, sourceMode: 'manual' })
  ids.invoice = await upload(app, 'Yard invoice 1042', 'invoice.bin', INVOICE, 'invoice', 'application/octet-stream')
  ids.photo1 = await upload(app, 'Old impeller', 'photo.jpg', 'first photo', 'photo', 'image/jpeg')
  ids.photo2 = await upload(app, 'New impeller', 'photo.jpg', 'second photo', 'photo', 'image/jpeg')
  ids.binder = await create('shipkeeperDocuments', { title: 'Warranty card', type: 'certificate', sourceKind: 'external', locator: 'Binder 2, blue tab' })
  ids.unrelated = await upload(app, 'Dinghy receipt', 'dinghy.txt', 'nothing to see', 'receipt')
  const record = async (title: string, completion: object, more: object = {}) =>
    (await ok('recordService', { title, target: { kind: 'component', id: ids.engine }, completion, ...more })).task.id
  ids.oil = await record('Change oil, “both” filters', {
    serviceDate: '2026-03-05', dateQuality: 'actual', cost: '600.10', currency: 'USD', performerId: ids.yard, notes: 'Was "dark",\nsmelled burnt. Ünïcode',
    reading: { meterId: ids.meter, quality: 'estimated', physicalReading: 920 * HOUR }, documentIds: [ids.invoice, ids.photo1, ids.binder]
  }, { assigneeId: ids.owner })
  ids.impeller = await record('Replace impeller', { dateQuality: 'unknown', documentIds: [ids.invoice, ids.photo2] })
  ids.free = await record('Adjust belt', { serviceDate: '2026-02-01', dateQuality: 'estimated', cost: '0', currency: 'USD' })
  for (let i = 0; i < 30; i++) await record(`Log check ${i + 1}`, { serviceDate: `2025-01-${String(i + 1).padStart(2, '0')}`, dateQuality: 'actual', ...(i === 0 ? { documentIds: [ids.unrelated] } : {}) })
})
afterAll(() => {
  expect(app?.problems ?? []).toEqual([])
  return app?.close()
})

const dialog = (page: Page) => page.getByRole('dialog', { name: 'Export service history' })
const openExport = (page: Page) => page.getByRole('button', { name: 'Export', exact: true }).click()
const download = (page: Page) => downloaded(page, () => dialog(page).getByRole('button', { name: /^Download/ }).click())
const tick = (page: Page, title: string) => page.getByRole('checkbox', { name: new RegExp(`^Select ${title}`) }).check()
const ready = (page: Page, text: string | RegExp) => dialog(page).getByRole('status').filter({ hasText: text }).waitFor()

it.each(ALL)('D78, D74: exports the three scopes with the counts shown, on a %s', async (size) => {
  const page = await app.open('#/history', { size })
  await startPicking(page)
  await tick(page, 'Change oil')
  await tick(page, 'Replace impeller')
  await page.getByText('2 selected').waitFor()
  // The selection survives another order, a filter and opening a service.
  await page.getByRole('combobox', { name: 'Order' }).selectOption('recorded')
  await page.getByRole('searchbox').fill('belt')
  await page.getByText('1 service', { exact: true }).waitFor()
  await page.getByRole('link', { name: /Adjust belt/ }).click()
  await page.getByRole('heading', { name: 'Adjust belt', level: 1 }).waitFor()
  // Beside the list, choosing a service leaves no page to go back to.
  if (size === 'phone') await page.goBack()
  await page.getByText('2 selected').waitFor()

  await openExport(page)
  await dialog(page).getByLabel('Entire history (33)').waitFor()
  await dialog(page).getByLabel('Filtered results (1)').waitFor()
  expect(await dialog(page).getByLabel('Selected records (2)').isChecked()).toBe(true)
  await ready(page, '2 services · $600.10 · 1 without a recorded cost')
  await expectNoSideScroll(page)
  const selected = await download(page)
  expect(selected.name).toBe(`maintenance-log-${app.api.day()}.csv`)
  const rows = csv(selected.content)
  expect(rows.map((r) => r['Service ID'])).toEqual([ids.oil, ids.impeller])
  expect(rows[0]).toMatchObject({
    'Task': 'Change oil, “both” filters', 'Service notes': 'Was "dark",\nsmelled burnt. Ünïcode', 'Meter reading': '920', 'Meter unit': 'h', 'Reading quality': 'estimated',
    'Cost': '600.10', 'Currency': 'USD', 'Performed by': 'Harbor Yard', 'Assignee': 'Sam Rivera'
  })
  expect(rows[1]).toMatchObject({ 'Service date': '', 'Date quality': 'unknown', 'Cost': '' })

  await openExport(page)
  await dialog(page).getByLabel('Filtered results (1)').check()
  await ready(page, '1 service')
  expect(csv((await download(page)).content).map((r) => r['Service ID'])).toEqual([ids.free])
  await openExport(page)
  await dialog(page).getByLabel('Entire history (33)').check()
  await ready(page, '33 services')
  const everything = csv((await download(page)).content)
  expect(new Set(everything.map((r) => r['Service ID'])).size).toBe(33)
  await page.context().close()
})

it('D77: leaves out the chosen details, and starts the next export with all of them', async () => {
  const page = await app.open('#/history?search=oil')
  await openExport(page)
  for (const field of ['Costs', 'Performers', 'Notes']) await dialog(page).getByLabel(field, { exact: true }).uncheck()
  await choose(page, 'Format', 'Printable log (PDF)')
  await settles(() => dialog(page).getByRole('status').last().textContent()).toBe('1 service · names 3 of 3 documents')
  expect(await dialog(page).getByLabel('Costs', { exact: true }).isChecked()).toBe(false)
  const pdf = await download(page)
  expect(pdf.name).toMatch(/\.pdf$/)
  const text = await pdfText(pdf.content)
  expect(text).toContain('Change oil, “both” filters')
  expect(text).toContain('Sam Rivera')
  for (const hidden of ['600.10', 'Harbor Yard', 'burnt']) expect(text).not.toContain(hidden)
  await openExport(page)
  for (const field of ['Costs', 'Performers', 'Notes', 'Assignees']) expect(await dialog(page).getByLabel(field, { exact: true }).isChecked()).toBe(true)
  await ready(page, '$600.10')
  const full = await pdfText((await downloaded(page, async () => {
    await choose(page, 'Format', 'Printable log (PDF)')
    await ready(page, '$600.10')
    await dialog(page).getByRole('button', { name: 'Download PDF' }).click()
  })).content)
  for (const value of ['600.10', 'Harbor Yard', 'burnt']) expect(full).toContain(value)
  await page.context().close()
})

it.each(ALL)('D75, D76: puts the chosen documents in a ZIP, and none when none are chosen, on a %s', async (size) => {
  const page = await app.open('#/history', { size })
  await startPicking(page)
  await tick(page, 'Change oil')
  await tick(page, 'Replace impeller')
  await page.getByRole('button', { name: 'Export selected' }).click()
  await dialog(page).getByLabel('Include supporting documents (ZIP)').check()
  const documents = dialog(page).getByRole('list', { name: 'Documents to include' })
  await documents.getByText('Old impeller').waitFor()
  expect(await documents.getByRole('checkbox').count()).toBe(4)
  expect(await documents.getByText('Dinghy receipt').count()).toBe(0)
  const invoice = documents.getByRole('listitem').filter({ has: page.getByRole('checkbox', { name: 'Yard invoice 1042' }) })
  await invoice.getByText('Replace impeller, Port Engine, date unknown').waitFor()
  await invoice.getByText('Change oil, “both” filters, Port Engine, Mar 5, 2026').waitFor()
  await dialog(page).getByText(/Files are copied whole/).waitFor()
  await ready(page, '3 files (5 kB) · 1 listed as a reference only')
  await expectNoSideScroll(page)

  const everything = await download(page)
  expect(everything.name).toMatch(/\.zip$/)
  let files = await unzip(everything.content)
  const names = [...files.keys()]
  expect(names.filter((n) => n.startsWith('documents/')).map((n) => n.replace(/^documents\/\d+-/, '')).sort()).toEqual(['invoice.bin', 'photo.jpg', 'photo.jpg'])
  expect(files.get(names.find((n) => n.endsWith('invoice.bin'))!)!.equals(INVOICE)).toBe(true)
  const index = csv(files.get('index.csv')!)
  expect(index.filter((r) => r['Document ID'] === ids.invoice).map((r) => r['Service ID']).sort()).toEqual([ids.oil, ids.impeller].sort())
  expect(index.find((r) => r['Document ID'] === ids.binder)).toMatchObject({ Status: 'Reference only', File: '', Location: 'Binder 2, blue tab' })

  // Leaving out the invoice and the reference keeps both services.
  await page.getByRole('button', { name: 'Export selected' }).click()
  await dialog(page).getByLabel('Include supporting documents (ZIP)').check()
  await ready(page, '3 files')
  await documents.getByRole('checkbox', { name: 'Yard invoice 1042' }).uncheck()
  await documents.getByRole('checkbox', { name: 'Warranty card' }).uncheck()
  await ready(page, '2 files')
  // The choice survives another scope and back.
  await dialog(page).getByLabel(/^Entire history/).check()
  await documents.getByText('Dinghy receipt').waitFor()
  expect(await documents.getByRole('checkbox', { name: 'Yard invoice 1042' }).isChecked()).toBe(false)
  expect(await documents.getByRole('checkbox', { name: 'Dinghy receipt' }).isChecked()).toBe(true)
  await dialog(page).getByLabel(/^Selected records/).check()
  await ready(page, '2 services')
  files = await unzip((await download(page)).content)
  expect([...files.keys()].filter((n) => n.startsWith('documents/'))).toHaveLength(2)
  for (const name of ['index.csv', 'index.html', `maintenance-log-${app.api.day()}.csv`]) {
    expect(files.get(name)!.toString(), name).not.toMatch(/invoice 1042|Warranty card/)
  }
  expect(csv(files.get(`maintenance-log-${app.api.day()}.csv`)!)).toHaveLength(2)

  // None stays none.
  await page.getByRole('button', { name: 'Export selected' }).click()
  await dialog(page).getByLabel('Include supporting documents (ZIP)').check()
  await ready(page, '3 files')
  await dialog(page).getByRole('button', { name: 'Include none' }).click()
  await ready(page, 'no files')
  files = await unzip((await download(page)).content)
  expect([...files.keys()].filter((n) => n.startsWith('documents/'))).toEqual([])
  expect(csv(files.get('index.csv')!)).toEqual([])
  expect((await app.api.read('shipkeeperTasks', ids.oil!)).documentIds).toHaveLength(3)
  await page.context().close()
})

it('D78: reviews and clears the selection, and never turns an empty one into everything', async () => {
  const page = await app.open('#/history')
  await startPicking(page)
  await page.getByLabel('Select all (33)').check()
  await page.getByText('33 selected').waitFor()
  await page.getByRole('button', { name: 'Review' }).click()
  await page.getByRole('dialog').getByRole('button', { name: /^Remove Adjust belt/ }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Done' }).click()
  await page.getByText('32 selected').waitFor()
  await page.getByRole('button', { name: 'Clear', exact: true }).click()
  await picks(page).getByText('0 selected').waitFor()
  await picks(page).getByRole('button', { name: 'Export selected', disabled: true }).click({ force: true })
  expect(await dialog(page).count()).toBe(0)
  await openExport(page)
  await dialog(page).getByRole('button', { name: /^Select services in the list/ }).waitFor()
  expect(await dialog(page).getByLabel(/^Selected records/).count()).toBe(0)
  expect(await dialog(page).getByLabel('Entire history (33)').isChecked()).toBe(true)
  await page.context().close()
})

it('D78: drops a selected service that another person deleted', async () => {
  const { ok, read } = app.api
  const { task } = await ok('recordService', { title: 'Entered twice', target: { kind: 'vessel' }, completion: { serviceDate: '2026-11-01', dateQuality: 'actual' } })
  const page = await app.open('#/history')
  await startPicking(page)
  await tick(page, 'Entered twice')
  await tick(page, 'Change oil')
  await page.getByRole('button', { name: 'Export selected' }).click()
  await ready(page, '2 services')
  await ok('deleteServiceEntry', { taskId: task.id, expectedRevision: (await read('shipkeeperTasks', task.id)).revision })
  await dialog(page).getByText('One selected service is no longer in the history.').waitFor()
  expect(await dialog(page).getByRole('button', { name: /^Download/ }).isDisabled()).toBe(true)
  await dialog(page).getByRole('button', { name: 'Remove from the selection' }).click()
  await ready(page, '1 service')
  expect(csv((await download(page)).content).map((r) => r['Service ID'])).toEqual([ids.oil])
  await page.context().close()
})

it('clears the selection and closes the export when the account changes', async () => {
  const page = await app.open('#/history')
  await startPicking(page)
  await tick(page, 'Change oil')
  await page.getByRole('button', { name: 'Export selected' }).click()
  await ready(page, '1 service')
  await app.signIn(page.context(), 'second')
  await settles(() => dialog(page).count()).toBe(0)
  await settles(() => picks(page).count()).toBe(0)
  await startPicking(page)
  expect(await page.getByRole('checkbox', { name: /^Select Change oil/ }).isChecked()).toBe(false)
  await page.context().close()
})

it('lets a read-only account export, and says so when the file is cut short', async () => {
  const page = await app.open('#/history?search=belt', { as: 'reader' })
  await openExport(page)
  await ready(page, '1 service')
  await page.route('**/history/export', (route) => route.abort('connectionreset'))
  await dialog(page).getByRole('button', { name: 'Download CSV' }).click()
  await dialog(page).getByText('Not downloaded').waitFor()
  await page.unroute('**/history/export')
  expect(csv((await download(page)).content).map((r) => r['Service ID'])).toEqual([ids.free])
  await page.context().close()
})

it('D75: keeps nothing of a file that is cut short while it arrives', async () => {
  const uploads = join(app.signalk.configDir, 'plugin-config-data', 'signalk-shipkeeper', 'uploads')
  const path = readdirSync(uploads).map((f) => join(uploads, f)).find((f) => readFileSync(f).equals(INVOICE))!
  const page = await app.open('#/history?search=oil')
  await openExport(page)
  await dialog(page).getByLabel('Include supporting documents (ZIP)').check()
  await ready(page, '2 files')
  const saved: string[] = []
  page.on('download', (d) => saved.push(d.suggestedFilename()))
  // The server has sent the report by the time it finds it cannot read the invoice.
  chmodSync(path, 0o000)
  try {
    await dialog(page).getByRole('button', { name: 'Download ZIP' }).click()
    await dialog(page).getByText('The connection dropped before the file was complete, so it was not saved. Try again.').waitFor()
  } finally {
    chmodSync(path, 0o600)
  }
  expect(saved).toEqual([])
  expect([...(await unzip((await download(page)).content)).keys()].filter((n) => n.startsWith('documents/'))).toHaveLength(2)
  await page.context().close()
})
