// Who a document is from, or with (D98).
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest'
import { type App, expectNoSideScroll, startApp } from './app.js'
import { DETAIL, LIST, block, pick, settles, shot } from './helpers.js'
import type { Page } from './playwright.js'
import { ALL, question, upload } from './records.js'

let app: App
const ids: Record<string, string> = {}
const kept = new Set<string>()
const add = (title: string, type: string, partyId: string | null = null) => app.api.create('shipkeeperDocuments', { title, type, sourceKind: 'external', locator: 'Chart table', partyId })
beforeAll(async () => {
  app = await startApp()
  const { create, ok, day } = app.api
  ids.yard = await create('shipkeeperParties', { kind: 'organization', displayName: 'Harbor Yard' })
  ids.diver = await create('shipkeeperParties', { kind: 'person', displayName: 'Robin Vale' })
  ids.crew = await create('shipkeeperParties', { kind: 'person', displayName: 'Sam Reed' })
  for (let i = 1; i <= 12; i++) kept.add(await add(`Yard bill ${String(i).padStart(2, '0')}`, 'invoice', ids.yard))
  kept.add((ids.quote = await add('Yard quote', 'quote', ids.yard)))
  kept.add((ids.hull = await add('Hull photo', 'photo', ids.diver)))
  kept.add((ids.manual = await add('Pump manual', 'manual')))
  // Billed by the yard, although another did the work.
  ids.service = (await ok('recordService', { title: 'Clean the hull', target: { kind: 'vessel' }, completion: { serviceDate: day(-20), dateQuality: 'actual', performerId: ids.diver, documentIds: [ids.quote] } })).task.id
})
afterEach(async () => {
  const documents = Object.entries<any>(await app.api.list('shipkeeperDocuments')).filter(([id]) => !kept.has(id))
  const tasks = Object.values<any>(await app.api.list('shipkeeperTasks'))
  for (const [id, { revision }] of documents) {
    for (const task of tasks.filter((t) => t.documentIds.includes(id))) await app.api.ok('unlinkDocument', { ownerKind: 'task', ownerId: task.id, documentId: id })
    await app.api.ok('removeRecord', { type: 'documents', id, expectedRevision: revision })
  }
})
afterAll(() => {
  expect(app?.problems ?? []).toEqual([])
  return app?.close()
})

const list = (page: Page) => page.locator(LIST)
const detail = (page: Page) => page.locator(DETAIL)
const total = (page: Page, text: string) => list(page).getByRole('status').getByText(text, { exact: true }).waitFor()
const listed = (page: Page) => list(page).locator('li a[href*="#/documents/"]').evaluateAll((links) => links.map((a) => a.firstElementChild!.textContent))
const person = (page: Page) => page.getByRole('button', { name: /^Person/ })
const chip = (page: Page, name: string) => page.getByRole('button', { name: `Remove filter: ${name}`, exact: true })
const heading = (page: Page, name: string) => detail(page).getByRole('heading', { name, level: 1 }).waitFor()
const from = (page: Page) => page.getByRole('combobox', { name: 'From or with' }).or(page.getByRole('textbox', { name: 'From or with' })).filter({ visible: true }).last()
const partyOf = async (title: string) => Object.values<any>(await app.api.list('shipkeeperDocuments')).find((d) => d.title === title)?.partyId
const tall = async (...buttons: Array<ReturnType<Page['locator']>>) => {
  for (const button of buttons) {
    const box = (await button.boundingBox())!
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44)
  }
}
/** Opening a dialog moves the focus into it, which would close a list of choices. */
const focused = (page: Page) => settles(() => page.getByRole('dialog').evaluate((e) => e.contains(document.activeElement))).toBe(true)
async function choose(page: Page, search: string) {
  await person(page).click()
  await focused(page)
  await pick(page, 'From or with', search)
  await page.getByRole('dialog').getByRole('button', { name: /^Show \d/ }).click()
  await page.getByRole('dialog').waitFor({ state: 'detached' })
}
/** Fills in a reference in the dialog for adding a document. */
async function reference(page: Page, title: string) {
  const dialog = page.getByRole('dialog', { name: 'Add a document' })
  await dialog.getByText('Kept elsewhere', { exact: true }).click()
  await dialog.getByLabel('Title').fill(title)
  await dialog.getByRole('textbox', { name: 'Type' }).or(dialog.getByRole('combobox', { name: 'Type' })).first().fill('invoice')
  await dialog.getByLabel('Where it is').fill('Binder 3')
  return { dialog, save: async () => (await dialog.getByRole('button', { name: 'Add reference' }).click(), await dialog.waitFor({ state: 'detached' })) }
}

it.each(ALL)('D98: lists the documents of one person, together with the text and the types, on a %s', async (size) => {
  const page = await app.open('#/documents', { size })
  await total(page, '15 documents')
  await person(page).click()
  const dialog = page.getByRole('dialog', { name: 'Person or organization' })
  await from(page).click()
  // Only people with documents, and the documents that still need someone.
  await settles(() => page.getByRole('option').filter({ visible: true }).allInnerTexts().then((all) => all.map((t) => t.replace(/\s+/g, ' ')))).toEqual(['Nobody named 1 document', 'Harbor Yard 13 documents', 'Robin Vale 1 document'])
  await expectNoSideScroll(page)
  await shot(page, `person-dialog-${size}`)
  await page.getByRole('option', { name: /Harbor Yard/ }).click()
  await dialog.getByRole('button', { name: 'Show 13 documents' }).click()
  await total(page, '13 documents')
  await tall(person(page), chip(page, 'From or with Harbor Yard'))
  await list(page).getByRole('searchbox').fill('quote')
  await total(page, '1 document')
  await expectNoSideScroll(page)
  await shot(page, `person-list-${size}`)

  // The address holds it: after a reload, in another browser, and on the way back.
  await settles(() => new URL(page.url()).hash).toMatch(new RegExp(`\\?search=quote&person=${ids.yard}$`))
  await page.reload()
  await settles(() => listed(page)).toEqual(['Yard quote'])
  await chip(page, 'From or with Harbor Yard').waitFor()
  const other = await app.open(new URL(page.url()).hash, { size })
  await settles(() => listed(other)).toEqual(['Yard quote'])
  await other.context().close()
  await list(page).locator('li').getByRole('link', { name: /Yard quote/ }).click()
  await heading(page, 'Yard quote')
  if (size === 'phone') await page.goBack()
  await settles(() => listed(page)).toEqual(['Yard quote'])

  await choose(page, 'Nobody')
  await page.getByText('No documents match', { exact: true }).waitFor()
  await list(page).getByRole('searchbox').fill('')
  await total(page, '1 document')
  expect(await listed(page)).toEqual(['Pump manual'])
  await chip(page, 'Nobody named').click()
  await total(page, '15 documents')
  await page.context().close()
})

it('D98: counts types among the documents of the person, and says why an open one is left out', async () => {
  const page = await app.open(`#/documents/${ids.hull}?person=${ids.yard}`)
  await heading(page, 'Hull photo')
  await total(page, '13 documents')
  await list(page).getByText('The open one names someone else.').waitFor()
  await page.getByRole('button', { name: /^Types/ }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText('Invoice (12)').waitFor()
  expect(await dialog.getByText(/^(Manual|Photo)/).count()).toBe(0)
  await dialog.getByText('Quote (1)').click()
  await dialog.getByRole('button', { name: 'Show 1 document' }).click()
  await total(page, '1 document')
  await page.context().close()
})

it('D98: a person since removed leaves a filter that says so and can be taken off', async () => {
  const page = await app.open('#/documents?person=00000000-0000-4000-8000-000000000000')
  await page.getByText('No documents match', { exact: true }).waitFor()
  await chip(page, 'From or with someone since removed').click()
  await total(page, '15 documents')
  await page.context().close()
})

it.each(ALL)('D98: sets, changes and clears who a document is from, and never hides it from its list, on a %s', async (size) => {
  const page = await app.open(`#/documents?person=${ids.diver}`, { size })
  await total(page, '1 document')
  const toList = async () => void (size === 'phone' && (await page.goBack()))
  await page.getByRole('button', { name: 'Add document' }).click()
  const { save } = await reference(page, `Sail letter ${size}`)
  expect(await from(page).inputValue()).toBe('')
  await from(page).scrollIntoViewIfNeeded()
  await shot(page, `person-add-${size}`)
  await save()
  // Adding one that names nobody lifts the filter that would hide it.
  await heading(page, `Sail letter ${size}`)
  await detail(page).getByText('From or with').waitFor({ state: 'detached' })
  await toList()
  await list(page).locator('li').getByText(`Sail letter ${size}`, { exact: true }).waitFor()
  expect(await page.getByRole('group', { name: 'Active filters' }).count()).toBe(0)

  await list(page).locator('li').getByRole('link', { name: new RegExp(`Sail letter ${size}`) }).click()
  await heading(page, `Sail letter ${size}`)
  const edit = async (act: () => Promise<unknown>) => {
    await page.getByRole('button', { name: 'Edit', exact: true }).click()
    await act()
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByRole('button', { name: 'Save', exact: true }).waitFor({ state: 'detached' })
  }
  await edit(() => pick(page, 'From or with', 'Harbor'))
  expect(await partyOf(`Sail letter ${size}`)).toBe(ids.yard)
  const link = detail(page).getByRole('link', { name: 'Harbor Yard' })
  await link.waitFor()
  await tall(link)
  await expectNoSideScroll(page)
  await shot(page, `person-document-${size}`)

  // Someone new, from the form itself.
  await edit(async () => {
    await pick(page, 'From or with', `Loft ${size}`, `Add “Loft ${size}” As an organization`)
    await page.getByText(`Loft ${size} added to People.`).waitFor()
    await settles(() => from(page).inputValue()).toBe(`Loft ${size}`)
  })
  const loft = Object.values<any>(await app.api.list('shipkeeperParties')).find((p) => p.displayName === `Loft ${size}`)
  expect(await partyOf(`Sail letter ${size}`)).toBe(loft.id)
  await detail(page).getByRole('link', { name: `Loft ${size}` }).click()
  await page.getByRole('heading', { name: `Loft ${size}`, level: 1 }).waitFor()
  await block(page, 'Documents').getByRole('link', { name: new RegExp(`Sail letter ${size}.*Invoice`) }).click()
  await heading(page, `Sail letter ${size}`)

  // With the button, or by choosing the same one again from the keyboard.
  await edit(async () => {
    if (size !== 'desktop') return detail(page).getByLabel('Clear selection').click()
    await from(page).focus()
    await from(page).fill('Loft')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    await settles(() => from(page).inputValue()).toBe('')
  })
  expect(await partyOf(`Sail letter ${size}`)).toBeNull()
  await detail(page).getByText('From or with').waitFor({ state: 'detached' })
  await app.api.ok('removeRecord', { type: 'parties', id: loft.id, expectedRevision: loft.revision })
  await page.context().close()
})

it('D98: says so when a new person takes the open document out of the list', async () => {
  await add('Mast bill', 'invoice', ids.diver)
  const page = await app.open(`#/documents?person=${ids.diver}`)
  await total(page, '2 documents')
  await list(page).locator('li').getByRole('link', { name: /Mast bill/ }).click()
  await heading(page, 'Mast bill')
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await pick(page, 'From or with', 'Harbor')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByText('The filters now leave this document out of the list.').waitFor()
  await list(page).getByText('The open one names someone else.').waitFor()
  await total(page, '1 document')
  await page.context().close()
})

it.each(ALL)('D98: a person shows only the documents that name them, and all of them on the Documents tab, on a %s', async (size) => {
  const page = await app.open(`#/people/${ids.yard}`, { size })
  const panel = block(page, 'Documents')
  await panel.getByRole('link', { name: 'See all 13' }).waitFor()
  expect(await panel.getByRole('listitem').count()).toBe(10)
  await panel.getByRole('link', { name: /Yard bill 01.*Invoice/ }).waitFor()
  await expectNoSideScroll(page)
  await panel.scrollIntoViewIfNeeded()
  await shot(page, `person-page-${size}`, true)
  await page.getByText(/Cannot be removed, because your records name them: 13 documents\./).waitFor()
  expect(await page.getByRole('button', { name: 'Remove', exact: true }).count()).toBe(0)
  await tall(panel.getByRole('link', { name: 'See all 13' }))
  await panel.getByRole('link', { name: 'See all 13' }).click()
  await total(page, '13 documents')
  await chip(page, 'From or with Harbor Yard').waitFor()

  // The yard's quote for the job that this person did is not theirs.
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/people/${ids.diver}`)
  await block(page, 'Services done').getByRole('link', { name: /Clean the hull/ }).waitFor()
  await settles(() => block(page, 'Documents').getByRole('listitem').allInnerTexts().then((all) => all.map((t) => t.split('\n')[0]))).toEqual(['Hull photo'])
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/people/${ids.crew}`)
  await block(page, 'Documents').getByText('No documents name them.').waitFor()
  await page.getByRole('button', { name: 'Remove', exact: true }).waitFor()
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/people`)
  await list(page).getByRole('link', { name: /^Harbor Yard.*13 documents/ }).waitFor()
  await page.context().close()
})

it('D98: fills in who did a recorded service, says so, and leaves an existing document alone', async () => {
  const page = await app.open(`#/history/${ids.service}`)
  const documents = block(page, 'Documents')
  await documents.getByRole('button', { name: 'Add a document' }).click()
  const { dialog, save } = await reference(page, 'Dive bill')
  await settles(() => from(page).inputValue()).toBe('Robin Vale')
  await dialog.getByText('This is who did the work.').waitFor()
  await shot(page, 'person-filled-in')
  await save()
  await documents.getByText('Dive bill').waitFor()
  expect(await partyOf('Dive bill')).toBe(ids.diver)
  await documents.getByRole('button', { name: 'Link an existing one' }).click()
  await pick(page, 'Document', 'Pump manual')
  await documents.getByText('Pump manual').first().waitFor()
  await settles(async () => (await app.api.read('shipkeeperTasks', ids.service!)).documentIds.includes(ids.manual)).toBe(true)
  expect(await partyOf('Pump manual')).toBeNull()
  expect(await partyOf('Yard quote')).toBe(ids.yard)
  await app.api.ok('unlinkDocument', { ownerKind: 'task', ownerId: ids.service, documentId: ids.manual })
  await page.context().close()
})

it('D98: leaves it blank for work that is still open, whoever it is assigned to', async () => {
  const id = await app.api.create('shipkeeperTasks', { title: 'Fix the hatch', target: { kind: 'vessel' }, assigneeId: ids.crew })
  const page = await app.open(`#/tasks/${id}`)
  await block(page, 'Documents').getByRole('button', { name: 'Add a document' }).click()
  const { dialog, save } = await reference(page, 'Hatch quote')
  expect(await from(page).inputValue()).toBe('')
  expect(await dialog.getByText('This is who did the work.').count()).toBe(0)
  await save()
  await block(page, 'Documents').getByText('Hatch quote').waitFor()
  expect(await partyOf('Hatch quote')).toBeNull()
  await page.context().close()
})

it.each(ALL)('D98: while completing a task, an untouched person follows who did the work and a chosen one stays, on a %s', async (size) => {
  const id = await app.api.create('shipkeeperTasks', { title: `Wax the deck ${size}`, target: { kind: 'vessel' } })
  const page = await app.open(`#/tasks/${id}`, { size })
  await page.getByRole('button', { name: 'Complete', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: /Complete|Wax/ }).first()
  await dialog.getByRole('button', { name: 'More details' }).click()
  const linked = page.getByRole('list', { name: 'Linked documents' })
  const addOne = async (title: string, act?: () => Promise<unknown>) => {
    await dialog.getByRole('button', { name: 'Add a document' }).click()
    const { save } = await reference(page, title)
    await act?.()
    await save()
    await linked.getByText(title, { exact: false }).first().waitFor()
  }
  // Before anyone is chosen, and then with someone.
  await addOne(`Early ${size}`)
  expect(await partyOf(`Early ${size}`)).toBeNull()
  await pick(page, 'Done by', 'Robin')
  await linked.getByText('From or with Robin Vale').waitFor()
  await addOne(`Bill ${size}`, () => settles(() => from(page).inputValue()).toBe('Robin Vale'))
  await addOne(`Letter ${size}`, () => pick(page, 'From or with', 'Harbor'))
  await pick(page, 'Documents', 'Hull photo')
  await linked.getByText('Hull photo').waitFor()

  await pick(page, 'Done by', 'Sam')
  await settles(() => linked.getByText('From or with Sam Reed').count()).toBe(2)
  await linked.getByText('From or with Harbor Yard').waitFor()
  await linked.scrollIntoViewIfNeeded()
  await expectNoSideScroll(page)
  await shot(page, `person-completion-${size}`)
  await page.getByRole('button', { name: 'Confirm completion' }).click()
  await page.getByText('Service recorded.').waitFor()
  expect(await Promise.all(['Early', 'Bill', 'Letter'].map((t) => partyOf(`${t} ${size}`)))).toEqual([ids.crew, ids.crew, ids.yard])
  expect(await partyOf('Hull photo')).toBe(ids.diver)
  await page.context().close()
})

/** Starts a past service done by one person, with documents that nobody chose a person for. */
async function pastWork(page: Page, title: string, daysAgo: number, ...documents: string[]) {
  await page.getByText('Other task', { exact: true }).click()
  await page.getByLabel('Task done').fill(title)
  await pick(page, 'For', 'Vessel')
  await page.getByText('Exact date', { exact: true }).click()
  await page.getByLabel('Service date', { exact: true }).fill(app.api.day(-daysAgo))
  await pick(page, 'Done by', 'Robin')
  for (const name of documents) {
    await page.getByRole('button', { name: 'Add a document' }).click()
    await (await reference(page, name)).save()
    expect(await partyOf(name)).toBe(ids.diver)
  }
}
const people = (...titles: string[]) => Promise.all(titles.map(partyOf))
const slow = (page: Page, ms: number) =>
  page.route('**/resources/shipkeeper*/**', async (route) => {
    await new Promise((done) => setTimeout(done, ms))
    await route.continue()
  })

it('D98: every document follows who did past work, however soon it is saved, and none does if it is not', async () => {
  const page = await app.open('#/history/new')
  const bills = ['Rope bill', 'Rope letter', 'Rope photo']
  await pastWork(page, 'Replace the ropes', 3, ...bills)
  await slow(page, 250)
  await pick(page, 'Done by', 'Sam')
  await settles(() => page.getByRole('list', { name: 'Linked documents' }).getByText('From or with Sam Reed').count()).toBe(3)
  // It is part of saving the service, so until then nothing is changed.
  expect(await people(...bills)).toEqual([ids.diver, ids.diver, ids.diver])
  await page.getByRole('button', { name: 'Record service' }).click()
  await page.getByText('Service recorded').first().waitFor()
  expect(await people(...bills)).toEqual([ids.crew, ids.crew, ids.crew])
  await page.context().close()
})

it('D98: a correction takes its new documents along, and changing back leaves them as they were', async () => {
  const task = (await app.api.ok('recordService', { title: 'Paint the mast', target: { kind: 'vessel' }, completion: { serviceDate: app.api.day(-9), dateQuality: 'actual', performerId: ids.diver } })).task.id
  const page = await app.open(`#/history/${task}`)
  const open = async () => {
    await page.getByRole('button', { name: /^(Correct|Edit)/ }).first().click()
    await page.getByRole('button', { name: 'Save corrections' }).waitFor()
  }
  const save = async () => {
    await page.getByRole('button', { name: 'Save corrections' }).click()
    await page.getByRole('button', { name: 'Save corrections' }).waitFor({ state: 'detached' })
  }
  await open()
  await page.getByRole('button', { name: 'Add a document' }).click()
  await (await reference(page, 'Paint bill')).save()
  await slow(page, 2500)
  await pick(page, 'Done by', 'Sam')
  await pick(page, 'Done by', 'Robin')
  await save()
  expect(await partyOf('Paint bill')).toBe(ids.diver)
  // Not before the last of the slow requests is through.
  await page.unrouteAll({ behavior: 'wait' })
  await open()
  await page.getByRole('button', { name: 'Add a document' }).click()
  await (await reference(page, 'Paint letter')).save()
  await pick(page, 'Done by', 'Sam')
  await save()
  // The first one belongs to the service by now, and is nobody's suggestion any more.
  expect(await people('Paint bill', 'Paint letter')).toEqual([ids.diver, ids.crew])
  await page.context().close()
})

it('D98: names every document that could not follow, even if the form was closed while saving', async () => {
  const page = await app.open('#/history/new')
  await pastWork(page, 'Splice the lines', 5, 'Line bill', 'Line letter')
  const refuse = (...titles: string[]) =>
    page.route('**/resources/shipkeeperDocuments/**', async (route) => {
      const id = route.request().url().split('/').pop()!
      const { title } = await app.api.read('shipkeeperDocuments', id)
      return route.request().method() === 'PUT' && titles.includes(title) ? route.fulfill({ status: 403, json: { code: 'forbidden', message: 'Not allowed.' } }) : route.continue()
    })
  await refuse('Line bill', 'Line letter')
  await pick(page, 'Done by', 'Sam')
  await page.getByRole('button', { name: 'Record service' }).click()
  await page.getByText('Service recorded').first().waitFor()
  const notice = page.getByRole('alert').filter({ hasText: 'Check who 2 documents are from' })
  await notice.waitFor()
  await tall(notice.getByRole('link', { name: 'Open Line bill' }), notice.getByRole('link', { name: 'Open Line letter' }))
  await shot(page, 'person-not-followed')
  await notice.getByRole('link', { name: 'Open Line letter' }).click()
  await heading(page, 'Line letter')
  await page.context().close()

  // One of the two, with the dialog closed before the service is saved.
  const id = await app.api.create('shipkeeperTasks', { title: 'Oil the winch', target: { kind: 'vessel' } })
  const other = await app.open(`#/tasks/${id}`)
  await other.getByRole('button', { name: 'Complete', exact: true }).click()
  const dialog = other.getByRole('dialog').first()
  await dialog.getByRole('button', { name: 'More details' }).click()
  for (const title of ['Winch bill', 'Winch letter']) {
    await dialog.getByRole('button', { name: 'Add a document' }).click()
    await (await reference(other, title)).save()
  }
  const winch = Object.entries<any>(await app.api.list('shipkeeperDocuments')).find(([, d]) => d.title === 'Winch bill')![0]
  await other.route(`**/resources/shipkeeperDocuments/${winch}`, (route) => (route.request().method() === 'PUT' ? route.fulfill({ status: 403, json: { code: 'forbidden', message: 'Not allowed.' } }) : route.continue()))
  let answer = () => {}
  const held = new Promise<void>((done) => (answer = done))
  await other.route('**/tasks/*/complete', async (route) => (await held, route.continue()))
  await pick(other, 'Done by', 'Sam')
  await dialog.getByRole('button', { name: 'Confirm completion' }).click()
  await settles(() => dialog.getByRole('button', { name: 'Cancel' }).isDisabled()).toBe(true)
  await dialog.getByRole('button', { name: 'Close' }).first().click()
  await dialog.waitFor({ state: 'detached' })
  answer()
  await other.getByText('Check who Winch bill is from').waitFor()
  expect(await people('Winch bill', 'Winch letter')).toEqual([null, ids.crew])
  await other.context().close()
})

it('D98: works with the keyboard alone, which keeps its place when the filter goes', async () => {
  const page = await app.open('#/documents')
  await total(page, '15 documents')
  await person(page).focus()
  await page.keyboard.press('Enter')
  await focused(page)
  const onField = () => from(page).evaluate((e) => e === document.activeElement)
  for (let i = 0; i < 4 && !(await onField()); i++) await page.keyboard.press('Tab')
  expect(await onField()).toBe(true)
  await page.keyboard.type('Robin')
  await page.getByRole('option', { name: /Robin Vale/ }).waitFor()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await page.getByRole('dialog').getByRole('button', { name: 'Show 1 document' }).waitFor()
  await page.keyboard.press('Escape')
  if (await page.getByRole('dialog').count()) await page.keyboard.press('Escape')
  await total(page, '1 document')
  const onPerson = () => person(page).evaluate((e) => e === document.activeElement)
  await settles(onPerson).toBe(true)
  await page.keyboard.press('Tab')
  expect(await chip(page, 'From or with Robin Vale').evaluate((e) => e === document.activeElement)).toBe(true)
  await page.keyboard.press('Enter')
  await total(page, '15 documents')
  expect(await onPerson()).toBe(true)
  await page.context().close()
})

it('D98: a reader sees who a document is from, and an upload carries it', async () => {
  const id = await upload(app, 'Stored bill', 'bill.txt', 'A bill')
  await app.api.edit('shipkeeperDocuments', id, { partyId: ids.yard })
  const page = await app.open(`#/documents/${id}`, { as: 'reader' })
  await detail(page).getByRole('link', { name: 'Harbor Yard' }).waitFor()
  await page.context().close()
  const writer = await app.open('#/documents')
  await writer.getByRole('button', { name: 'Add document' }).click()
  const dialog = writer.getByRole('dialog')
  await dialog.locator('input[type=file]').first().setInputFiles({ name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('A note') })
  await dialog.getByLabel('Title').fill('Stored note')
  await dialog.getByRole('textbox', { name: 'Type' }).or(dialog.getByRole('combobox', { name: 'Type' })).first().fill('letter')
  await pick(writer, 'From or with', 'Robin')
  await dialog.getByRole('button', { name: 'Upload', exact: true }).click()
  await heading(writer, 'Stored note')
  expect(await partyOf('Stored note')).toBe(ids.diver)
  expect(await question(writer).count()).toBe(0)
  await writer.context().close()
})
