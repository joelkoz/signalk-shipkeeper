// Documents that are about one unit, beside its manuals and the papers of its work (D128).
// Set SHOTS_DIR to keep pictures.
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { type App, expectNoSideScroll, startApp } from './app.js'
import { addTo, block, chooseType, pick, settles, shot } from './helpers.js'
import type { Locator, Page } from './playwright.js'
import { ALL, pdf, png, question, upload } from './records.js'

let app: App
const ids: Record<string, string> = {}
const unit = (displayName: string, more: object = {}) => app.api.create('shipkeeperComponents', { displayName, locationId: ids.location, systemIds: [ids.system], ...more })
const paper = (title: string, type = 'photo') => app.api.create('shipkeeperDocuments', { title, type, sourceKind: 'external', locator: 'Phone' })
const link = (ownerKind: string, ownerId: string, documentId: string) => app.api.ok('linkDocument', { ownerKind, ownerId, documentId })
beforeAll(async () => {
  app = await startApp()
  const { create, ok } = app.api
  ids.system = await create('shipkeeperSystems', { name: 'Fresh Water' })
  ids.location = await create('shipkeeperLocations', { name: 'Bilge' })
  ids.model = await create('shipkeeperModels', { manufacturer: 'Acme', modelNumber: 'W20' })
  ids.manual = await upload(app, 'W20 user manual', 'manual.pdf', '%PDF-1.4 stand-in', 'manual', 'application/pdf')
  await link('model', ids.model, ids.manual)
  ids.maker = await unit('Watermaker', { modelId: ids.model })
  ids.pump = await unit('Feed pump', { parentComponentId: ids.maker })
  ids.invoice = await paper('A yard invoice', 'invoice')
  await ok('recordService', { title: 'New membrane', target: { kind: 'component', id: ids.maker }, completion: { serviceDate: '2026-05-04', dateQuality: 'actual', documentIds: [ids.invoice] } })
})
afterEach(() => app.closePages())
afterAll(() => {
  expect(app?.problems ?? []).toEqual([])
  return app?.close()
})
const go = (page: Page, hash: string) => page.goto(`${app.signalk.origin}/signalk-shipkeeper/${hash}`)
const documents = (page: Page) => block(page, 'Documents')
const row = (page: Page, title: string) => documents(page).getByRole('listitem').filter({ hasText: new RegExp(`^${title}`) })
const titles = (page: Page) => documents(page).getByRole('list', { name: 'Documents' }).locator('> li a > span:first-child').allTextContents()
/** Types into the editor, which is ready for it a moment after the click. */
async function write(dialog: Locator, text: string) {
  const editor = dialog.locator('[contenteditable=true]')
  await editor.click()
  await dialog.page().evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done, 100))))
  await dialog.page().keyboard.type(text)
  await editor.getByText(text).waitFor()
}
const documentsOf = async (id: string): Promise<string[]> => (await app.api.read('shipkeeperComponents', id)).documentIds

it.each(ALL)('D128: a unit without a model gets a photo, a text and a document that is there already, on a %s', async (size) => {
  const id = await unit(`Windlass ${size}`)
  const page = await app.open(`#/equipment/${id}`, { size })
  await documents(page).getByText('None yet. Add a photo of its label').waitFor()
  await addTo(page, 'Documents', 'Add a file')
  const adding = page.getByRole('dialog', { name: 'Add a file' })
  await adding.getByText(`It is saved in Documents and linked to Windlass ${size}.`).waitFor()
  await adding.locator('input[type=file]').first().setInputFiles({ name: 'IMG_1.png', mimeType: 'image/png', buffer: png(60, 40) })
  await adding.getByLabel('Title').fill(`Label ${size}`)
  await adding.getByRole('button', { name: 'Upload', exact: true }).click()
  await row(page, `Label ${size}`).getByText('Linked to this unit').waitFor()

  await addTo(page, 'Documents', 'Write a note')
  const writing = page.getByRole('dialog', { name: 'Write a note' })
  await writing.getByText(`It is saved in Documents and linked to Windlass ${size}.`).waitFor()
  await writing.getByLabel('Title').fill(`Bolts ${size}`)
  await write(writing, 'Two are 5 mm longer')
  await writing.getByRole('button', { name: 'Save', exact: true }).click()
  await row(page, `Bolts ${size}`).getByText('Linked to this unit').waitFor()

  await addTo(page, 'Documents', 'Link an existing one')
  await pick(page, 'Document', 'A yard invoice')
  await row(page, 'A yard invoice').getByText('Linked to this unit').waitFor()
  expect(await titles(page)).toEqual(['A yard invoice', `Bolts ${size}`, `Label ${size}`])
  await expectNoSideScroll(page)
  await shot(page, `unit-documents-${size}`, true)
  await documents(page).getByRole('button', { name: `View Note: Bolts ${size}` }).click()
  await page.getByRole('dialog', { name: `Bolts ${size}` }).getByText('Two are 5 mm longer').waitFor()
  await page.keyboard.press('Escape')

  await documents(page).getByRole('button', { name: 'Remove link to A yard invoice' }).click()
  await question(page).getByText(`A yard invoice will no longer be linked to Windlass ${size}.`).waitFor()
  await question(page).getByRole('button', { name: 'Remove link' }).click()
  await settles(() => titles(page)).toEqual([`Bolts ${size}`, `Label ${size}`])
  expect(await documentsOf(id)).toHaveLength(2)
})

it.each(['desktop', 'phone'] as const)('D129: names the button of a document after what it opens, in one width for the whole list, on a %s', async (size) => {
  const id = await unit(`Thruster ${size}`)
  const task = await app.api.create('shipkeeperTasks', { title: `Look at it ${size}`, target: { kind: 'component', id } })
  const added = [
    await upload(app, 'Wiring', 'wiring.png', png(60, 40), 'photo', 'image/png'),
    // Read only, as every uploaded one is until that is turned off.
    await upload(app, 'Fuse sizes', 'fuses.md', 'The big one is 250 A', 'owner notes', 'text/markdown'),
    await upload(app, 'Handbook', 'handbook.pdf', await pdf(1), 'manual', 'application/pdf'),
    await upload(app, 'Test log', 'log.txt', 'All well', 'log')
  ]
  for (const documentId of added) for (const [kind, owner] of [['component', id], ['task', task]] as const) await link(kind, owner, documentId)
  const page = await app.open(`#/equipment/${id}`, { size })
  if (size === 'phone') await page.setViewportSize({ width: 320, height: 640 })
  const buttons = documents(page).locator('li').locator('button[aria-haspopup=dialog], a[target=_blank]')
  const seen = () => buttons.evaluateAll((all) => all.map((b) => [b.getAttribute('aria-label'), b.textContent]).sort())
  for (const path of [`#/equipment/${id}`, `#/tasks/${task}`]) {
    await go(page, path)
    await page.getByRole('heading', { name: path.includes('tasks') ? `Look at it ${size}` : `Thruster ${size}`, level: 1 }).waitFor()
    await settles(seen).toEqual([
      ['Open file: Test log, in a new tab', 'Open file'],
      ['View Document: Handbook', 'View Document'],
      ['View Image: Wiring', 'View Image'],
      ['View Note: Fuse sizes', 'View Note']
    ])
    // Also in a font that takes more room, as Linux has, in large text, and in both.
    const wide = '* { letter-spacing: normal !important; font-family: Verdana, "DejaVu Sans", sans-serif !important }'
    const large = 'html { font-size: 125% }'
    for (const css of ['', wide, large, wide + large]) {
      const style = css ? await page.addStyleTag({ content: css }) : null
      await settles(() => buttons.evaluateAll((all) => new Set(all.map((b) => (({ x, width }) => `${x.toFixed(1)} ${width.toFixed(1)}`)(b.getBoundingClientRect()))).size)).toBe(1)
      await expectNoSideScroll(page)
      await style?.evaluate((el) => (el as HTMLElement).remove())
    }
    await shot(page, `document-buttons-${path.includes('tasks') ? 'task' : 'unit'}-${size}`, true)
  }
  // The page of a document says the same.
  await go(page, `#/documents/${added[1]}`)
  await page.getByRole('button', { name: 'View Note: Fuse sizes' }).click()
  await page.getByRole('dialog', { name: 'Fuse sizes' }).getByText('The big one is 250 A').waitFor()
})

it('D128: lists the manual first, then what is about the unit, then the papers of its work, each once and with its reasons', async () => {
  const [both, own, part] = [ids.manual!, await paper('Zinc sizes', 'owner notes'), await paper('Belt number', 'owner notes')]
  await link('component', ids.maker!, both)
  await link('component', ids.maker!, own)
  await link('component', ids.pump!, part)
  await link('component', ids.pump!, own)
  const page = await app.open(`#/equipment/${ids.maker}`)
  await row(page, 'Belt number').getByText('Linked to Feed pump').waitFor()
  expect(await titles(page)).toEqual(['W20 user manual', 'Zinc sizes', 'A yard invoice', 'Belt number'])
  await row(page, 'W20 user manual').getByText('Manual for this model').waitFor()
  await row(page, 'W20 user manual').getByText('Linked to this unit').waitFor()
  await row(page, 'A yard invoice').getByText(/^New membrane, /).waitFor()
  // Without this one, removing the link to the unit would leave a row with a new reason.
  await row(page, 'Zinc sizes').getByText('Linked to this unit').waitFor()
  await row(page, 'Zinc sizes').getByText('Linked to Feed pump').waitFor()
  // Only its own links are removed here. The others belong to the model, the part and the service.
  expect(await documents(page).getByRole('button', { name: /^Remove link to/ }).evaluateAll((all) => all.map((b) => b.getAttribute('aria-label')))).toEqual(['Remove link to W20 user manual', 'Remove link to Zinc sizes'])
  await shot(page, 'unit-documents-reasons', true)
  await documents(page).getByRole('button', { name: 'Remove link to W20 user manual' }).click()
  await question(page).getByRole('button', { name: 'Remove link' }).click()
  // It stays, as the manual of the model.
  await settles(() => row(page, 'W20 user manual').getByText('Linked to this unit').count()).toBe(0)
  expect(await titles(page)).toEqual(['W20 user manual', 'Zinc sizes', 'A yard invoice', 'Belt number'])
  await page.getByRole('switch', { name: 'Include subcomponents' }).click({ force: true })
  await settles(() => titles(page)).toEqual(['W20 user manual', 'Zinc sizes', 'A yard invoice'])

  const reader = await app.open(`#/equipment/${ids.maker}`, { as: 'reader' })
  await row(reader, 'Zinc sizes').waitFor()
  expect(await documents(reader).getByRole('button', { name: /^(Add|Remove)/ }).count()).toBe(0)
})

it('D128: shows a document that was just added also where the list is longer than what is shown', async () => {
  const id = await unit('Anchor light')
  for (let n = 10; n < 21; n++) await link('component', id, await paper(`Hose ${n}`))
  const page = await app.open(`#/equipment/${id}`)
  await documents(page).getByRole('button', { name: 'Show all 11' }).waitFor()
  expect(await titles(page)).toHaveLength(10)
  await paper('Vent')
  await addTo(page, 'Documents', 'Link an existing one')
  await pick(page, 'Document', 'Vent')
  await row(page, 'Vent').waitFor()
  expect(await titles(page)).toHaveLength(12)
})

it.each([['a text', 'text'], ['a reference', 'reference']])('D128: offers to link %s that was still being saved when its dialog was closed', async (_, kind) => {
  const id = await unit(`Bilge pump, ${kind}`)
  const page = await app.open(`#/equipment/${id}`)
  let release!: () => void
  const held = new Promise<void>((done) => (release = done))
  await page.route(/\/documents\/[^/]+\/content|\/shipkeeperDocuments\/[^/]+$/, async (route) => {
    if (route.request().method() !== 'GET') await held
    await route.continue()
  })
  const sent = page.waitForRequest((r) => r.method() !== 'GET' && /\/content|\/shipkeeperDocuments\//.test(r.url()))
  const title = `Float switch, ${kind}`
  if (kind === 'text') {
    await addTo(page, 'Documents', 'Write a note')
    const writing = page.getByRole('dialog', { name: 'Write a note' })
    await writing.getByLabel('Title').fill(title)
    await write(writing, 'Sticks when it is dry')
    await writing.getByRole('button', { name: 'Save', exact: true }).click()
  } else {
    await addTo(page, 'Documents', 'Add a file')
    const adding = page.getByRole('dialog', { name: 'Add a file' })
    await adding.getByText('Kept elsewhere', { exact: true }).click()
    await adding.getByLabel('Title').fill(title)
    await chooseType(adding, 'drawing')
    await adding.getByLabel('Where it is').fill('Binder 2')
    await adding.getByRole('button', { name: 'Add reference' }).click()
  }
  await sent
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
  await settles(() => page.getByRole('dialog').count()).toBe(0)
  release()
  await page.getByText(`${title} added to Documents.`).waitFor()
  await documents(page).getByText(`${title} is in Documents, but not linked to this yet.`).waitFor()
  expect(await documentsOf(id)).toEqual([])
  await documents(page).getByRole('button', { name: `Link ${title}` }).click()
  await row(page, title).getByText('Linked to this unit').waitFor()
  expect(await documents(page).getByText('not linked to this yet').count()).toBe(0)
  expect(await documentsOf(id)).toHaveLength(1)
})

it('D128: begins nothing on one unit that is carried to the next', async () => {
  const page = await app.open(`#/equipment/${ids.maker}`)
  await addTo(page, 'Documents', 'Link an existing one')
  await documents(page).getByRole('combobox', { name: 'Document' }).waitFor()
  await page.getByRole('region', { name: /^Subcomponents/ }).getByRole('link', { name: 'Feed pump' }).click()
  await page.getByRole('heading', { name: 'Feed pump', level: 1 }).waitFor()
  await documents(page).getByRole('button', { name: 'Add document' }).waitFor()
  expect(await documents(page).getByRole('combobox', { name: 'Document' }).count()).toBe(0)
})

it('D128: the page of the document leads to its units and back, and neither goes while they are linked', async () => {
  const [kept, gone] = [await unit('Fridge'), await unit('First fridge')]
  const sketch = await paper('Fridge sketch', 'drawing')
  for (const id of [kept, gone]) await link('component', id, sketch)
  await app.api.ok('retireComponent', { componentId: gone, expectedRevision: 1 })
  const page = await app.open(`#/documents/${sketch}`)
  const used = block(page, 'Used by')
  await used.getByText('Equipment · Retired').waitFor()
  await page.getByText('It cannot be removed while 2 records use it.').waitFor()
  await shot(page, 'unit-documents-used-by', true)

  await used.getByRole('link', { name: /^Fridge/ }).click()
  await page.getByRole('heading', { name: 'Fridge', level: 1 }).waitFor()
  await page.getByRole('button', { name: 'More' }).click()
  await page.getByRole('menuitem', { name: 'Delete…' }).click()
  await question(page).getByRole('button', { name: 'Delete unit' }).click()
  await page.getByText('This component cannot be removed while it has 1 document of its own.').waitFor()

  await go(page, `#/documents/${sketch}`)
  for (const [name, left] of [['First fridge', 1], ['Fridge', 0]] as const) {
    await used.getByRole('button', { name: `Remove link to ${name}`, exact: true }).click()
    await question(page).getByRole('button', { name: 'Remove link' }).click()
    await settles(() => used.getByRole('listitem').count()).toBe(left)
  }
  expect([await documentsOf(kept), await documentsOf(gone)]).toEqual([[], []])
  await page.getByRole('button', { name: 'Remove document' }).waitFor()
})

it.each([['with notes', 'Sticks', 'The notes and 1 document stay with the old unit.'], ['without notes', null, 'Its document stays with the old unit.']])('D128: a replaced unit keeps its documents, and the guide says so (%s)', async (_, notes, said) => {
  const old = await unit('Transfer pump', { notes })
  const note = await paper(`Wiring of the pump, ${notes}`, 'owner notes')
  await link('component', old, note)
  const page = await app.open(`#/equipment/${old}/replace`, { size: 'phone' })
  await page.getByText(`${said} A document that holds for the new one too can be linked to it afterwards.`).waitFor()
  await page.getByRole('textbox', { name: 'Name', exact: true }).first().fill('New transfer pump')
  await page.getByRole('button', { name: 'Next' }).click()
  await page.getByRole('button', { name: 'Replace unit' }).click()
  await page.getByRole('heading', { name: 'New transfer pump', level: 1 }).waitFor()
  await documents(page).getByText('None yet.').waitFor()
  expect(await documentsOf(old)).toEqual([note])
  // Papers of a unit that is gone can turn up later.
  await go(page, `#/equipment/${old}`)
  await row(page, 'Wiring of the pump').waitFor()
  await documents(page).getByRole('button', { name: 'Add document' }).waitFor()
})

it('D89, D128: a text can be written on a task too, and stays with it', async () => {
  const task = await app.api.create('shipkeeperTasks', { title: 'Find the leak', target: { kind: 'component', id: ids.pump } })
  const page = await app.open(`#/tasks/${task}`)
  await addTo(page, 'Documents', 'Write a note')
  const writing = page.getByRole('dialog', { name: 'Write a note' })
  await writing.getByLabel('Title').fill('What I tried')
  await write(writing, 'Dye in the bilge')
  await writing.getByRole('button', { name: 'Save', exact: true }).click()
  await row(page, 'What I tried').waitFor()
  expect((await app.api.read('shipkeeperTasks', task)).documentIds).toHaveLength(1)
})
