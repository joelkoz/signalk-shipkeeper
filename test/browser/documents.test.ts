import { readdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { PLUGIN_BASE } from '../../src/api/openapi.js'
import { type App, expectNoSideScroll, startApp } from './app.js'
import { LIST, choose, settles } from './helpers.js'
import type { Page } from './playwright.js'
import { ALL, region, upload, question } from './records.js'

let app: App
const ids: Record<string, string> = {}
beforeAll(async () => {
  app = await startApp()
  const { create, ok } = app.api
  ids.model = await create('shipkeeperModels', { manufacturer: 'Acme', modelNumber: 'D100' })
  ids.manual = await upload(app, 'Engine manual', 'manual.pdf', '%PDF-1.4 stand-in', 'manual', 'application/pdf')
  ids.invoice = await create('shipkeeperDocuments', { title: 'Yard invoice 1042', type: 'invoice', sourceKind: 'external', locator: 'https://example.invalid/1042', documentRevision: 'B' })
  await ok('linkDocument', { ownerKind: 'model', ownerId: ids.model, documentId: ids.manual })
  for (const title of ['Change oil', 'Replace belt']) {
    ids[title] = (await ok('recordService', { title, target: { kind: 'vessel' }, completion: { serviceDate: '2026-03-05', dateQuality: 'actual', documentIds: [ids.invoice] } })).task.id
  }
})
afterAll(() => {
  expect(app?.problems ?? []).toEqual([])
  return app?.close()
})
const typeField = (page: Page) => page.getByRole('textbox', { name: 'Type' }).or(page.getByRole('combobox', { name: 'Type' })).first()
const fileInput = (page: Page) => page.getByRole('dialog').locator('input[type=file]').first()

it.each(ALL)('D29: uploads a file, finds it, opens it and edits its description, on a %s', async (size) => {
  const page = await app.open('#/documents', { size })
  await page.getByRole('button', { name: 'Add document' }).click()
  await page.getByRole('button', { name: 'Upload', exact: true }).click()
  await page.getByText('Give it a title').waitFor()
  const content = Buffer.from(`Survey for ${size}`)
  await fileInput(page).setInputFiles({ name: `survey_${size}.txt`, mimeType: 'text/plain', buffer: content })
  await typeField(page).fill('report')
  await expectNoSideScroll(page)
  await page.getByRole('button', { name: 'Upload', exact: true }).click()
  await page.getByRole('heading', { name: `survey ${size}`, level: 1 }).waitFor()
  const [popup] = await Promise.all([page.waitForEvent('popup'), page.getByRole('link', { name: /^Open file/ }).click()])
  await popup.waitForLoadState()
  expect(await popup.locator('body').textContent()).toBe(content.toString())
  await popup.close()

  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await page.getByLabel('Title').fill(`Hull survey ${size}`)
  await page.getByLabel('Edition').fill('2026')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByRole('heading', { name: `Hull survey ${size}`, level: 1 }).waitFor()
  await expectNoSideScroll(page)
  const id = /documents\/([0-9a-f-]{36})/.exec(page.url())![1]!
  expect(await app.api.read('shipkeeperDocuments', id)).toMatchObject({ title: `Hull survey ${size}`, type: 'report', documentRevision: '2026', byteLength: content.length })

  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/documents`)
  await page.getByRole('searchbox').fill(`survey_${size}`)
  await page.getByText('1 document', { exact: true }).waitFor()
  // After the breadcrumb, which names it too.
  await page.locator(LIST).getByRole('link', { name: new RegExp(`Hull survey ${size}`) }).last().click()

  // Nothing uses it, so it can go, and the warning says what goes.
  await page.getByRole('button', { name: 'Remove document' }).click()
  await question(page).getByText(`survey_${size}.txt`).waitFor()
  await question(page).getByRole('button', { name: 'Remove document' }).click()
  // Another document opens in its place, or the list, where nothing is beside it.
  await settles(() => new URL(page.url()).hash).toMatch(new RegExp(`^#/documents(/(?!${id})|$)`))
  expect((await app.signalk.request(`${PLUGIN_BASE}/documents/${id}/content`, { as: 'reader' })).status).toBe(404)
  await page.context().close()
})

it('D29: keeps a reference to a document held elsewhere without opening it', async () => {
  const page = await app.open('#/documents')
  await page.getByRole('button', { name: 'Add document' }).click()
  await choose(page, 'Where the document is', 'Kept elsewhere')
  await page.getByLabel('Title').fill('Rigging certificate')
  await typeField(page).fill('CERTIFICATE')
  await page.getByRole('button', { name: 'Add reference' }).click()
  await page.getByText('Say where to find it').waitFor()
  await page.getByLabel('Where it is').fill('javascript:alert(1)')
  await page.getByRole('button', { name: 'Add reference' }).click()
  await page.getByRole('heading', { name: 'Rigging certificate', level: 1 }).waitFor()
  // Only web addresses become links.
  expect(await page.getByRole('link', { name: /Open link|javascript/ }).count()).toBe(0)
  const all: any[] = Object.values(await app.api.list('shipkeeperDocuments'))
  expect(all.find((d) => d.title === 'Rigging certificate')).toMatchObject({ type: 'certificate', sourceKind: 'external' })
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/documents/${ids.invoice}`)
  expect(await page.getByRole('link', { name: /^Open link/ }).getAttribute('href')).toBe('https://example.invalid/1042')
  await page.context().close()
})

it('D29: shows where a document is used, why it cannot go, and removes one link of two', async () => {
  const page = await app.open(`#/documents/${ids.invoice}`)
  await page.getByText('It cannot be removed while 2 records use it. Remove the links above first.').waitFor()
  expect(await page.getByRole('button', { name: 'Remove document' }).count()).toBe(0)
  await page.getByRole('button', { name: 'Remove link to Replace belt' }).click()
  await question(page).getByRole('button', { name: 'Remove link' }).click()
  await page.getByText('It cannot be removed while a record uses it.').waitFor()
  expect((await app.api.read('shipkeeperTasks', ids['Change oil']!)).documentIds).toEqual([ids.invoice])
  expect((await app.api.read('shipkeeperTasks', ids['Replace belt']!)).documentIds).toEqual([])
  await region(page, /^Used by/).getByRole('link', { name: /Change oil/ }).click()
  await page.getByRole('heading', { name: 'Change oil', level: 1 }).waitFor()
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/documents/${ids.manual}`)
  await region(page, /^Used by/).getByText('Acme D100').waitFor()
  await page.context().close()
})

it('explains a refusal when the document gains a use while it is being removed', async () => {
  const id = await app.api.create('shipkeeperDocuments', { title: 'Loose note', type: 'report', sourceKind: 'external', locator: 'Desk' })
  const page = await app.open(`#/documents/${id}`)
  await page.getByRole('button', { name: 'Remove document' }).click()
  await page.route('**/records/documents/**', async (route) => {
    await app.api.ok('linkDocument', { ownerKind: 'model', ownerId: ids.model, documentId: id })
    await route.continue()
  })
  await question(page).getByRole('button', { name: 'Remove document' }).click()
  await page.getByText(/cannot be removed while it has 1 model/).waitFor()
  await page.context().close()
})

it('shows a file that is missing from the server as missing', async () => {
  const id = await upload(app, 'Lost photo', 'lost.jpg', 'pixels', 'photo', 'image/jpeg')
  const { task } = await app.api.ok('recordService', { title: 'Photograph the bilge', target: { kind: 'vessel' }, completion: { dateQuality: 'unknown', documentIds: [id] } })
  const uploads = join(app.signalk.configDir, 'plugin-config-data', 'signalk-shipkeeper', 'uploads')
  // The newest file is the one just stored.
  const before = new Set(readdirSync(uploads))
  expect(before.size).toBeGreaterThan(0)
  const { statSync } = await import('node:fs')
  const newest = [...before].sort((a, b) => statSync(join(uploads, b)).mtimeMs - statSync(join(uploads, a)).mtimeMs)[0]!
  renameSync(join(uploads, newest), join(app.signalk.configDir, 'moved-away'))
  const page = await app.open(`#/documents/${id}`)
  await page.getByText('The file is missing from the server').waitFor()
  expect(await page.getByRole('link', { name: /^Open file/ }).count()).toBe(0)
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/history/${task.id}`)
  await page.getByText('File missing from the server').waitFor()
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/history`)
  await page.getByRole('button', { name: 'Export', exact: true }).click()
  await page.getByLabel('Include supporting documents (ZIP)').check()
  await page.getByText('the file is missing from the server and cannot be included').waitFor()
  await page.context().close()
})

it('stops an upload, and confirms one whose answer was lost without sending it twice', async () => {
  const page = await app.open('#/documents')
  await page.getByRole('button', { name: 'Add document' }).click()
  const buffer = Buffer.alloc(3_000_000, 7)
  await fileInput(page).setInputFiles({ name: 'plans.bin', mimeType: 'application/octet-stream', buffer })
  await typeField(page).fill('Drawing')
  let release = () => {}
  const held = new Promise<void>((done) => (release = done))
  await page.route('**/documents/*/content?*', async (route) => {
    await held
    await route.abort().catch(() => {})
  })
  await page.getByRole('button', { name: 'Upload', exact: true }).click()
  await page.getByText('% of 3 MB sent').waitFor()
  await page.getByRole('button', { name: 'Stop upload' }).click()
  await page.getByText('The upload was stopped. Nothing was added.').waitFor()
  release()
  await page.unroute('**/documents/*/content?*')
  expect(Object.values<any>(await app.api.list('shipkeeperDocuments')).map((d) => d.title)).not.toContain('plans')

  let sent = 0
  await page.route('**/documents/*/content?*', async (route) => {
    sent++
    await route.fetch()
    await route.abort('connectionreset')
  })
  await page.getByRole('button', { name: 'Upload', exact: true }).click()
  await page.getByRole('heading', { name: 'plans', level: 1 }).waitFor()
  expect(sent).toBe(1)
  const stored = Object.values<any>(await app.api.list('shipkeeperDocuments')).filter((d) => d.title === 'plans')
  expect(stored).toHaveLength(1)
  expect(stored[0]).toMatchObject({ byteLength: buffer.length, type: 'drawing' })
  await page.context().close()
})

it('offers the camera on a phone, and no changes to a read-only account', async () => {
  const page = await app.open('#/documents', { size: 'phone' })
  await page.getByRole('button', { name: 'Add document' }).click()
  await page.getByRole('button', { name: 'Choose a file' }).waitFor()
  const camera = page.getByRole('dialog').locator('input[capture=environment]')
  expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true)
  await camera.setInputFiles({ name: 'image.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('jpeg') })
  expect(await page.getByLabel('Title').inputValue()).toBe('')
  expect(await typeField(page).inputValue()).toBe('Photo')
  await page.context().close()
  const guest = await app.open(`#/documents/${ids.manual}`, { as: 'reader' })
  await guest.getByRole('button', { name: /^View Document/ }).waitFor()
  expect(await guest.getByRole('button', { name: /Edit|Remove/ }).count()).toBe(0)
  await guest.context().close()
})
