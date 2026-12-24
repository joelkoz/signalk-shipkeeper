// Notes and links of a unit (D110): on its page, in its form, in the search and when it is replaced.
import { afterAll, beforeAll, expect, it } from 'vitest'
import { type App, type Size, expectNoSideScroll, seedBoat, startApp } from './app.js'
import { settles, shot } from './helpers.js'
import type { Page } from './playwright.js'

let app: App
let ids: Record<string, string>
beforeAll(async () => {
  app = await startApp()
  ids = await seedBoat(app.api)
}, 60_000)
afterAll(() => app?.close())

const NOTES = 'Absorption at 28.4 V, float at 27.0 V.\nNever equalize. The fan ticks for a minute after a cold start, which is normal.'
const LINKS = [
  { kind: 'signalkPath', target: 'electrical.batteries.house.voltage', label: 'House voltage' },
  { kind: 'signalkResource', target: 'wiring/circuit-with-a-very-long-identifier-7f3a9c2e-51d4-4a5e-b1a0', label: null }
]
const add = (name: string, more: object = {}) =>
  app.api.create('shipkeeperComponents', { displayName: name, locationId: ids.forward, systemIds: [ids.propulsion], ...more })
const read = async (id: string) => (({ notes, links, revision }) => ({ notes, links, revision }))(await app.api.read('shipkeeperComponents', id))
const row = (page: Page, n: number) => page.getByRole('group', { name: `Link ${n}`, exact: true })
/** Exactly, because the form of a unit has its name in the title too. */
const title = (page: Page, name: string) => page.getByRole('heading', { level: 1, name, exact: true }).waitFor()
const open = (path: string, size: Size, dark = false) => app.open(path, { size, dark })

it.each([['phone', false], ['phone', true], ['desktop', false], ['desktop', true]] as [Size, boolean][])('D110: shows and edits notes and links (%s, dark: %s)', async (size, dark) => {
  const name = `${size}-${dark ? 'dark' : 'light'}`
  const id = await add(`Charger ${name}`)
  const page = await open(`#/equipment/${id}`, size, dark)
  await title(page, `Charger ${name}`)
  // Nothing to say, so nothing is said.
  expect(await page.getByRole('heading', { name: 'Notes', exact: true }).count()).toBe(0)
  await page.getByRole('link', { name: 'Edit', exact: true }).click()
  await page.getByLabel('Notes').fill(NOTES)
  for (const [i, link] of LINKS.entries()) {
    await page.getByRole('button', { name: 'Add link' }).click()
    // The new row is ready to type in.
    await expect.poll(() => row(page, i + 1).locator('input').first().evaluate((el) => el === document.activeElement)).toBe(true)
    await row(page, i + 1).getByLabel('Leads to').selectOption(link.kind)
    await row(page, i + 1).getByLabel(link.kind === 'signalkPath' ? 'Path' : 'Type and ID').fill(link.target)
    if (link.label) await row(page, i + 1).getByLabel('Name').fill(link.label)
  }
  // A row that nobody filled in is no link.
  await page.getByRole('button', { name: 'Add link' }).click()
  await expectNoSideScroll(page)
  await shot(page, `notes-form-${name}`, true)
  await page.getByRole('button', { name: 'Save changes' }).click()
  await title(page, `Charger ${name}`)
  await page.getByText('Never equalize.').waitFor()
  expect(await read(id)).toEqual({ notes: NOTES, links: LINKS, revision: 2 })
  const list = page.getByRole('list', { name: 'Links' })
  expect(await list.getByRole('listitem').allTextContents()).toEqual(['House voltage Signal K path, electrical.batteries.house.voltage', `${LINKS[1]!.target} Signal K resource`])
  await expectNoSideScroll(page)
  await shot(page, `notes-page-${name}`, true)
  await page.context().close()
})

it('D110: says which link is wrong, and keeps everything else that was typed', async () => {
  const id = await add('Inverter', { notes: 'Old', links: LINKS })
  const page = await open(`#/equipment/${id}/edit`, 'phone')
  await row(page, 1).getByLabel('Path').fill('electrical/batteries/house')
  await page.getByLabel('Notes').fill('New')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await row(page, 1).getByText('Write the path with dots').waitFor()
  expect(await row(page, 1).getByLabel('Path').evaluate((el) => el === document.activeElement)).toBe(true)
  await shot(page, 'notes-wrong-phone', true)
  expect((await read(id)).notes).toBe('Old')
  await row(page, 1).getByLabel('Path').fill(' electrical.batteries.house ')
  await page.getByRole('button', { name: 'Remove link 2' }).click()
  await page.getByRole('button', { name: 'Save changes' }).click()
  await title(page, 'Inverter')
  await settles(() => read(id)).toEqual({ notes: 'New', links: [{ ...LINKS[0], target: 'electrical.batteries.house' }], revision: 2 })
  // Cleared, and not just left out.
  await page.goto(page.url().replace(/#.*/, `#/equipment/${id}/edit`))
  await page.getByLabel('Notes').fill('')
  await page.getByRole('button', { name: 'Remove link 1' }).click()
  await page.getByRole('button', { name: 'Save changes' }).click()
  await settles(() => read(id)).toEqual({ notes: null, links: [], revision: 3 })
  await page.context().close()
})

it('D110: goes on marking the other wrong link, keeps the focus in the list, and undoes nobody\'s link', async () => {
  const id = await add('Pump', { links: LINKS })
  const page = await open(`#/equipment/${id}/edit`, 'desktop')
  await row(page, 1).getByLabel('Path').fill('a/b')
  await row(page, 2).getByLabel('Type and ID').fill('wiring')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await row(page, 1).getByText('Write the path with dots').waitFor()
  await row(page, 1).getByLabel('Path').fill('pump.mine')
  await settles(() => row(page, 1).getByText('Write the path').count()).toBe(0)
  await row(page, 2).getByText('Write the type and the ID').waitFor()
  const focused = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent)
  await page.getByRole('button', { name: 'Remove link 2' }).press('Enter')
  await settles(focused).toBe('Remove link 1')
  // Someone adds a link meanwhile. Keeping my edits keeps that one too.
  const theirs = { kind: 'signalkPath', target: 'pump.theirs', label: null }
  await app.api.edit('shipkeeperComponents', id, { links: [...LINKS, theirs] })
  await page.getByRole('button', { name: 'Keep my edits' }).click()
  await row(page, 2).waitFor()
  expect(await row(page, 2).getByLabel('Path').inputValue()).toBe('pump.theirs')
  await page.getByRole('button', { name: 'Save changes' }).click()
  await title(page, 'Pump')
  expect((await read(id)).links).toEqual([{ kind: 'signalkPath', target: 'pump.mine', label: 'House voltage' }, theirs])
  await page.goto(page.url().replace(/#.*/, `#/equipment/${id}/edit`))
  await page.getByRole('button', { name: 'Remove link 2' }).press('Enter')
  await page.getByRole('button', { name: 'Remove link 1' }).press('Enter')
  await settles(focused).toBe('Add link')
  await page.context().close()
})

it.each(['phone', 'desktop'] as Size[])('D110, D100: finds a unit by its notes and quotes them (%s)', async (size) => {
  const id = await add(`Windlass ${size}`, { notes: `${'Grease it every spring. '.repeat(8)}The breaker is behind the ${size} panel.` })
  const page = await open('#/equipment', size, true)
  await page.getByRole('searchbox', { name: 'Search equipment' }).fill(`breaker ${size} windlass`)
  const found = page.getByRole('list', { name: 'Equipment', exact: true }).getByRole('link', { name: new RegExp(`^Windlass ${size}`) })
  await found.getByText('The breaker is behind').waitFor()
  await shot(page, `notes-search-${size}`)
  expect(await found.getAttribute('href')).toContain(id)
  // What the row shows anyway needs no quote.
  await page.getByRole('searchbox', { name: 'Search equipment' }).fill(`windlass ${size}`)
  await settles(() => page.getByText('Notes:').count()).toBe(0)
  await expectNoSideScroll(page)
  await page.context().close()
})

it('D111, D100: finds units and choices by word, with brackets and other punctuation around them', async () => {
  const id = await add('Kestrel 900', { notes: 'Supply for the pump controls' })
  await app.api.create('shipkeeperDocuments', { title: 'Wiring sketch of the bow', type: 'drawing', sourceKind: 'external', locator: 'Binder 3' })
  const page = await open('#/equipment', 'desktop')
  await page.getByRole('searchbox', { name: 'Search equipment' }).fill('Kestrel 900 (pump supply)')
  await page.getByRole('list', { name: 'Equipment', exact: true }).getByRole('link', { name: /^Kestrel 900/ }).waitFor()
  // One box chooses a single place, and one several systems. They search alike.
  await page.goto(`${page.url().split('#')[0]}#/equipment/${id}/edit`)
  await page.getByRole('combobox', { name: 'Location' }).fill('(forward), engine')
  await page.getByRole('option', { name: 'Engine Room › Forward' }).filter({ visible: true }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('combobox', { name: 'Systems' }).fill('“electrical”')
  await page.getByRole('option', { name: 'Electrical', exact: true }).filter({ visible: true }).waitFor()
  await page.goto(`${page.url().split('#')[0]}#/equipment/models/${ids.model}`)
  await page.getByRole('button', { name: 'Link a document' }).first().click()
  await page.getByRole('combobox', { name: 'Document' }).fill('bow (wiring)')
  await page.getByRole('option', { name: 'Wiring sketch of the bow (drawing)' }).filter({ visible: true }).waitFor()
  await page.context().close()
})

it.each([['phone', true], ['desktop', false]] as [Size, boolean][])('D110: offers the links for a replacement, and leaves the notes with the old unit (%s)', async (size, dark) => {
  const id = await add(`Heater ${size}`, { notes: 'Trips above 60 °C', links: LINKS })
  const page = await open(`#/equipment/${id}/replace`, size, dark)
  await page.getByText('The notes stay with the old unit.').waitFor()
  await page.getByText('These are from the old unit.').waitFor()
  expect(await row(page, 1).getByLabel('Path').inputValue()).toBe(LINKS[0]!.target)
  await shot(page, `notes-replace-${size}`, true)
  // The second one is about the old unit only, and the first gets another name.
  await page.getByRole('button', { name: 'Remove link 2' }).click()
  await row(page, 1).getByLabel('Name').fill('Supply voltage')
  await page.getByRole('textbox', { name: 'Name', exact: true }).first().fill(`New heater ${size}`)
  await page.getByRole('button', { name: 'Next' }).click()
  await page.getByRole('list', { name: 'Links' }).getByText('Supply voltage').waitFor()
  await shot(page, `notes-replace-check-${size}`, true)
  await page.getByRole('button', { name: 'Replace unit' }).click()
  await title(page, `New heater ${size}`)
  const replacement = Object.values(await app.api.list('shipkeeperComponents')).find((u: any) => u.replacesId === id)
  expect(replacement).toMatchObject({ notes: null, links: [{ ...LINKS[0], label: 'Supply voltage' }] })
  expect(await read(id)).toMatchObject({ notes: 'Trips above 60 °C', links: LINKS })
  await page.context().close()
})

it('D110: shows them to someone who may only read, without a way to change them', async () => {
  const id = await add('Stove', { notes: 'Low flame needs priming', links: LINKS })
  const page = await app.open(`#/equipment/${id}`, { as: 'reader', size: 'phone' })
  await page.getByText('Low flame needs priming').waitFor()
  await page.getByRole('list', { name: 'Links' }).waitFor()
  expect(await page.getByRole('link', { name: 'Edit', exact: true }).count()).toBe(0)
  await page.context().close()
})
