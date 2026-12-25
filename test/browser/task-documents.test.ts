// Documents of a task: a photo of the problem stays with the work and the equipment (D89).
import { afterAll, beforeAll, expect, it } from 'vitest'
import { type App, expectNoSideScroll, startApp } from './app.js'
import { LIST, block, pick, settles, shot } from './helpers.js'
import type { Page } from './playwright.js'
import { ALL, question, upload } from './records.js'

/** One grey pixel. */
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGOoBwAAgQCAJ2F2yQAAAABJRU5ErkJggg==', 'base64')

let app: App
const ids: Record<string, string> = {}
beforeAll(async () => {
  app = await startApp()
  const { create, ok } = app.api
  ids.system = await create('shipkeeperSystems', { name: 'Propulsion' })
  ids.location = await create('shipkeeperLocations', { name: 'Engine Room' })
  ids.model = await create('shipkeeperModels', { manufacturer: 'Acme', modelNumber: 'D100' })
  const at = { locationId: ids.location, systemIds: [ids.system] }
  ids.engine = await create('shipkeeperComponents', { displayName: 'Port Engine', modelId: ids.model, ...at })
  ids.pump = await create('shipkeeperComponents', { displayName: 'Raw Water Pump', parentComponentId: ids.engine, ...at })
  ids.manual = await upload(app, 'Engine manual', 'manual.pdf', '%PDF-1.4 stand-in', 'manual', 'application/pdf')
  await ok('linkDocument', { ownerKind: 'model', ownerId: ids.model, documentId: ids.manual })
  ids.quote = await upload(app, 'Yard quote', 'quote.txt', 'A quote', 'invoice')
})
afterAll(() => {
  expect(app?.problems ?? []).toEqual([])
  return app?.close()
})
const go = (page: Page, hash: string) => page.goto(`${app.signalk.origin}/signalk-shipkeeper/${hash}`)
const documents = (page: Page) => block(page, 'Documents')
/** The row of a document, by its title. */
const row = (page: Page, title: string) => documents(page).getByRole('listitem').filter({ hasText: new RegExp(`^${title}`) })
const task = (id: string) => app.api.read('shipkeeperTasks', id)
const newTask = (title: string, more = {}) => app.api.create('shipkeeperTasks', { title, target: { kind: 'component', id: ids.engine }, ...more })
/** Adds a picture in the dialog that is open. */
async function addPhoto(page: Page, title: string) {
  const dialog = page.getByRole('dialog', { name: 'Add a document' })
  await dialog.locator('input[type=file]').first().setInputFiles({ name: 'IMG_1.png', mimeType: 'image/png', buffer: PIXEL })
  await dialog.getByLabel('Title').fill(title)
  await dialog.getByRole('button', { name: 'Upload', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
}

it.each(ALL)('D89: a photo added to an open task stays with it, its history and its equipment, on a %s', async (size) => {
  const id = await newTask(`Stop the leak ${size}`)
  const page = await app.open(`#/tasks/${id}`, { size })
  await documents(page).getByText('None yet. Add a photo of the problem').waitFor()
  await documents(page).getByRole('button', { name: 'Add a document' }).click()
  await addPhoto(page, `Leak ${size}`)
  await documents(page).getByRole('button', { name: `View Document: Leak ${size}` }).click()
  await page.getByRole('dialog', { name: `Leak ${size}` }).getByRole('img', { name: `Leak ${size}` }).waitFor()
  await page.keyboard.press('Escape')
  await expectNoSideScroll(page)
  await shot(page, `task-documents-${size}`, true)

  await go(page, `#/equipment/${ids.engine}`)
  await documents(page).getByText(`Open task: Stop the leak ${size}`).waitFor()

  await go(page, `#/tasks/${id}`)
  await page.getByRole('button', { name: 'Complete', exact: true }).click()
  await page.getByRole('button', { name: 'More details' }).click()
  await page.getByText(`Already with this task: Leak ${size}.`).waitFor()
  await pick(page, 'Documents', 'Yard quote')
  await page.getByRole('button', { name: 'Confirm completion' }).click()
  await page.getByText('Service recorded.').waitFor()
  expect((await task(id)).documentIds).toHaveLength(2)
  expect((await task(id)).evidenceIds).toEqual([ids.quote])

  await go(page, `#/history/${id}`)
  await documents(page).getByRole('button', { name: `View Document: Leak ${size}` }).waitFor()
  await go(page, `#/equipment/${ids.engine}`)
  await row(page, `Leak ${size}`).getByText(new RegExp(`^Stop the leak ${size}, \\w`)).waitFor()
  await expectNoSideScroll(page)
  await shot(page, `equipment-documents-${size}`, true)
  await row(page, `Leak ${size}`).getByRole('button', { name: `View Document: Leak ${size}` }).click()
  await page.getByRole('dialog', { name: `Leak ${size}` }).getByRole('img', { name: `Leak ${size}` }).waitFor()
  await page.context().close()
})

it('D89: adds a photo and a document already there while adding a task', async () => {
  const page = await app.open(`#/tasks/new?for=component:${ids.engine}`, { size: 'phone' })
  await page.getByLabel('Title').fill('Replace the hose')
  await page.getByRole('button', { name: 'Add a document' }).click()
  await addPhoto(page, 'Split hose')
  await page.getByRole('list', { name: 'Linked documents' }).getByText('Split hose').waitFor()
  await pick(page, 'Documents', 'Yard quote')
  await shot(page, 'new-task-documents', true)
  await page.getByRole('button', { name: 'Add task', exact: true }).click()
  await page.getByRole('heading', { name: 'Replace the hose', level: 1 }).waitFor()
  await row(page, 'Split hose').waitFor()
  await row(page, 'Yard quote').waitFor()
  const id = /tasks\/([0-9a-f-]{36})/.exec(page.url())![1]!
  expect(await task(id)).toMatchObject({ evidenceIds: [], revision: 1 })
  expect((await task(id)).documentIds).toHaveLength(2)
  // An edit leaves them alone.
  await page.getByRole('link', { name: 'Edit', exact: true }).click()
  await page.getByLabel('Notes').fill('Both clamps too')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await settles(async () => (await task(id)).notes).toBe('Both clamps too')
  expect((await task(id)).documentIds).toHaveLength(2)
  await page.context().close()
})

it('D89: links a document already there, removes a link, and changes nothing for a reader', async () => {
  const id = await newTask('Check the mounts')
  const page = await app.open(`#/tasks/${id}`)
  await documents(page).getByRole('button', { name: 'Link an existing one' }).click()
  await pick(page, 'Document', 'Yard quote')
  await row(page, 'Yard quote').waitFor()
  await settles(() => documents(page).getByRole('combobox', { name: 'Document' }).count()).toBe(0)
  const reader = await app.open(`#/tasks/${id}`, { as: 'reader' })
  await row(reader, 'Yard quote').waitFor()
  // Only the arrow that closes the section.
  expect(await documents(reader).getByRole('button').evaluateAll((all) => all.map((b) => b.getAttribute('aria-label')))).toEqual(['Documents section'])
  await reader.context().close()
  await documents(page).getByRole('button', { name: 'Remove link to Yard quote' }).click()
  await question(page).getByRole('button', { name: 'Remove link' }).click()
  await documents(page).getByText('None yet.').waitFor()
  expect((await task(id)).documentIds).toEqual([])
  expect(await app.api.read('shipkeeperDocuments', ids.quote!)).toMatchObject({ title: 'Yard quote' })
  await page.context().close()
})

it('D89: keeps an uploaded file and offers to link it when the link could not be saved', async () => {
  const id = await newTask('Tighten the belt')
  const page = await app.open(`#/tasks/${id}`)
  await page.route('**/links/task/**', (route) => route.fulfill({ status: 409, json: { code: 'busy', message: 'Try again shortly.' } }), { times: 1 })
  await documents(page).getByRole('button', { name: 'Add a document' }).click()
  await addPhoto(page, 'Loose belt')
  await documents(page).getByText('Try again shortly.').waitFor()
  expect((await task(id)).documentIds).toEqual([])
  await documents(page).getByRole('button', { name: 'Link Loose belt' }).click()
  await row(page, 'Loose belt').waitFor()
  expect(await documents(page).getByText('Try again shortly.').count()).toBe(0)
  await page.context().close()
})

it('D89: lists the documents of parts only when they are included, and shows long lists in two steps', async () => {
  const photos = await Promise.all(Array.from({ length: 11 }, (_, i) => app.api.create('shipkeeperDocuments', { title: `Impeller ${i + 1}`, type: 'photo', sourceKind: 'external', locator: 'Phone' })))
  await app.api.ok('recordService', { title: 'Replace the impeller', target: { kind: 'component', id: ids.pump }, completion: { serviceDate: '2026-03-05', dateQuality: 'estimated', documentIds: photos } })
  const page = await app.open(`#/equipment/${ids.pump}`)
  const items = documents(page).getByRole('list', { name: 'Documents' }).locator('> li')
  await documents(page).getByRole('button', { name: 'Show all 11' }).click()
  await settles(() => items.count()).toBe(11)
  await items.first().getByText(/^Replace the impeller, .*2026 \(estimated\)$/).waitFor()
  await go(page, `#/equipment/${ids.engine}`)
  await row(page, 'Engine manual').getByText('Manual for this model').waitFor()
  await items.first().getByText(/Engine manual/).waitFor()
  await documents(page).getByText(/^Replace the impeller \(Raw Water Pump\), /).first().waitFor()
  await page.getByRole('switch', { name: 'Include subcomponents' }).click({ force: true })
  await settles(() => documents(page).getByText(/Raw Water Pump/).count()).toBe(0)
  await row(page, 'Engine manual').waitFor()
  await go(page, `#/equipment/locations/${ids.location}`)
  await documents(page).getByText('None yet. What you add to tasks for the location itself shows here.').waitFor()
  await page.context().close()
})

it('D89: a choice begun on one task is not carried to the next one in the list', async () => {
  const [first, second] = [await newTask('Grease the shaft'), await newTask('Check the zincs')]
  const page = await app.open(`#/tasks/${first}`)
  await documents(page).getByRole('button', { name: 'Link an existing one' }).click()
  await documents(page).getByRole('combobox', { name: 'Document' }).waitFor()
  await page.locator(`${LIST} a[href*="${second}"]`).click()
  await page.getByRole('heading', { name: 'Check the zincs', level: 1 }).waitFor()
  await documents(page).getByRole('button', { name: 'Link an existing one' }).waitFor()
  expect(await documents(page).getByRole('combobox', { name: 'Document' }).count()).toBe(0)
  await page.context().close()
})

it('D89: goes on offering each file that is not linked yet, whatever is added after it', async () => {
  const id = await newTask('Seal the hatch')
  const page = await app.open(`#/tasks/${id}`)
  await page.route('**/links/task/**', (route) => route.fulfill({ status: 409, json: { code: 'busy', message: 'Try again shortly.' } }), { times: 1 })
  for (const title of ['Hatch outside', 'Hatch inside']) {
    await documents(page).getByRole('button', { name: 'Add a document' }).click()
    await addPhoto(page, title)
    if (title === 'Hatch outside') await documents(page).getByText('Try again shortly.').waitFor()
  }
  await row(page, 'Hatch inside').waitFor()
  await documents(page).getByText('Hatch outside is in Documents, but not linked to this yet.').waitFor()
  await documents(page).getByRole('button', { name: 'Link Hatch outside' }).click()
  await row(page, 'Hatch outside').waitFor()
  await settles(() => documents(page).getByText('not linked to this yet').count()).toBe(0)
  expect((await task(id)).documentIds).toHaveLength(2)
  // Unlinking is a choice, so it is not offered back.
  await documents(page).getByRole('button', { name: 'Remove link to Hatch outside' }).click()
  await question(page).getByRole('button', { name: 'Remove link' }).click()
  await settles(() => row(page, 'Hatch outside').count()).toBe(0)
  expect(await documents(page).getByRole('button', { name: 'Link Hatch outside' }).count()).toBe(0)
  await page.context().close()
})

it('D89: still says what went wrong when the task is canceled meanwhile', async () => {
  const id = await newTask('Paint the bracket', { documentIds: [ids.quote] })
  const page = await app.open(`#/tasks/${id}`)
  await page.route('**/links/task/**', async (route) => {
    await app.api.ok('cancelTask', { taskId: id, expectedRevision: 1 })
    await route.fulfill({ status: 409, json: { code: 'busy', message: 'Try again shortly.' } })
  }, { times: 1 })
  await documents(page).getByRole('button', { name: 'Add a document' }).click()
  await addPhoto(page, 'Rusty bracket')
  await page.getByRole('heading', { name: 'Canceled' }).waitFor()
  await documents(page).getByText('Try again shortly.').waitFor()
  await documents(page).getByText('Rusty bracket is in Documents, but not linked to this yet.').waitFor()
  expect(await documents(page).getByRole('button', { name: /^(Add|Link|Remove)/ }).count()).toBe(0)
  await page.context().close()
})
