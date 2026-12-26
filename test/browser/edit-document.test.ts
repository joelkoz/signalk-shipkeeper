// Writing and editing Markdown documents, with their versions (D112–D114).
import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { PLUGIN_BASE } from '../../src/api/openapi.js'
import { type App, SIZES as ON, type Size, expectNoSideScroll, startApp } from './app.js'
import { addDocument, chooseType, shot } from './helpers.js'
import type { Locator, Page } from './playwright.js'
import { png } from './records.js'

let app: App
beforeAll(async () => void (app = await startApp()))
afterEach(() => app.closePages())
afterAll(() => app?.close())

const SIZES: Size[] = ['phone', 'tablet', 'desktop']
async function store(title: string, content: string | Buffer, more: Record<string, string> = {}) {
  const id = randomUUID()
  const query = new URLSearchParams({ title, type: 'notes', originalFilename: `${title}.md`, mediaType: 'text/markdown', readOnly: 'false', ...more })
  const response = await fetch(`${app.signalk.origin}${PLUGIN_BASE}/documents/${id}/content?${query}`, {
    method: 'POST', headers: { authorization: `Bearer ${app.signalk.token('writer')}`, 'content-type': 'application/octet-stream' }, body: new Uint8Array(Buffer.from(content))
  })
  expect(response.status).toBe(200)
  return (await response.json()) as { id: string; memoId: string }
}
const memo = (memoId: string, revision?: number) => app.api.ok('readMemo', { memoId, ...(revision ? { revision: String(revision) } : {}) })
const editorOf = (page: Page) => page.getByRole('dialog').getByRole('textbox', { name: 'Text' })
/** Clicks a word and goes to its end, which takes a moment longer when the computer is busy. */
async function toEnd(page: Page, word: string) {
  await editorOf(page).getByText(word, { exact: true }).click()
  await expect.poll(async () => (await page.keyboard.press('End'), page.evaluate(() => [getSelection()?.anchorNode?.textContent, getSelection()?.anchorOffset]))).toEqual([word, word.length])
  // The editor hears of it a moment later than the page.
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done, 100))))
}
const save = (page: Page) => page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true })
async function edit(id: string, size: Size = 'desktop') {
  const page = await app.open(`#/documents/${id}`, { size })
  await page.getByRole('button', { name: 'Edit text' }).click()
  await editorOf(page).waitFor()
  return page
}

it.each(SIZES)('D113, D114: writes a document, edits it and shows what changed, on a %s', async (size) => {
  const page = await app.open('#/documents', { size })
  await addDocument(page, 'Write a document')
  await page.getByLabel('Title').fill(`Engine notes ${size}`)
  await save(page).click()
  await page.getByText('Write something first').waitFor()
  await editorOf(page).click()
  await page.keyboard.type('# Port engine\nIdles at 600 rpm')
  await editorOf(page).locator('h1', { hasText: 'Port engine' }).waitFor()
  await expectNoSideScroll(page)
  await shot(page, `write-document-${size}`)
  await save(page).click()
  await page.getByRole('heading', { name: `Engine notes ${size}`, level: 1 }).waitFor()

  await page.getByRole('button', { name: 'Edit text' }).click()
  await toEnd(page, 'Idles at 600 rpm')
  await page.keyboard.type(' when warm')
  await page.getByLabel('What did you change?').fill('Measured again')
  await save(page).click()
  await page.getByText('Text saved.').waitFor()
  const id = /documents\/([0-9a-f-]+)/.exec(page.url())![1]!
  const { memoId, readOnly } = await app.api.read('shipkeeperDocuments', id)
  expect(readOnly).toBe(false)
  expect((await memo(memoId)).content).toBe('# Port engine\n\nIdles at 600 rpm when warm')

  await page.getByRole('button', { name: 'Versions (2)' }).click()
  const dialog = page.getByRole('dialog', { name: /^Versions of/ })
  await dialog.getByText('Measured again').waitFor()
  await dialog.getByRole('button', { name: /Version 2/ }).click()
  await expect.poll(() => dialog.locator('ins').allTextContents()).toEqual([' when warm'])
  await expectNoSideScroll(page)
  await shot(page, `versions-${size}`)
  await dialog.getByRole('button', { name: 'All versions' }).click()
  await dialog.getByRole('button', { name: /Version 1/ }).click()
  await dialog.getByRole('button', { name: 'Restore this version' }).click()
  await page.getByRole('button', { name: 'Restore', exact: true }).click()
  await page.getByText('Version 1 restored.').waitFor()
  expect(await memo(memoId)).toMatchObject({ revision: 3, content: '# Port engine\n\nIdles at 600 rpm', comment: 'Restored version 1' })
})

describe('the two views', () => {
  it('D114: switches to the source and back without a change, and edits in both', async () => {
    const text = '- Fuse **3 A**\n- See https://yard.example/a_b/c?x=1&y_z=2\n'
    const { id, memoId } = await store('Two views', text)
    const page = await edit(id)
    await page.getByRole('button', { name: 'View source' }).click()
    expect(await editorOf(page).inputValue()).toBe(text)
    await editorOf(page).fill(`${text}- Relay`)
    await page.getByRole('button', { name: 'View formatted' }).click()
    await toEnd(page, 'Relay')
    await page.keyboard.type(' 7')
    await save(page).click()
    await page.getByText('Text saved.').waitFor()
    expect((await memo(memoId)).content).toBe(`${text}- Relay 7`)
  })

  it('D114: keeps line breaks, and saves tidied formatting apart from the change', async () => {
    const { id, memoId } = await store('Breaks', '* First line  \n  second line\n* 24 V\n')
    const page = await edit(id)
    await toEnd(page, '24 V')
    await page.keyboard.type(' DC')
    await save(page).click()
    await page.getByText('Text saved.').waitFor()
    expect(await memo(memoId, 2)).toMatchObject({ formattingOnly: true, content: '- First line  \n  second line\n- 24 V\n' })
    expect(await memo(memoId)).toMatchObject({ revision: 3, formattingOnly: false, content: '- First line  \n  second line\n- 24 V DC\n' })
  })

  it('D114: saves nothing when nothing changed, or when a change was taken back', async () => {
    const { id, memoId } = await store('Same', '* one\n* two\n')
    const page = await edit(id)
    await toEnd(page, 'two')
    await page.keyboard.type('x')
    await page.keyboard.press('Backspace')
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    expect((await memo(memoId)).revision).toBe(1)
  })

  it.each([
    ['a comment', 'Text\n\n<!-- hidden -->\n'],
    ['a block of HTML', 'Text\n\n<br>\n\nmore\n'],
    ['HTML in a list', '- Text\n- <div>x</div>\n'],
    ['a footnote', 'Text[^1]\n\n[^1]: Note\n'],
    ['front matter', '---\ntitle: x\n---\n\nText\n']
  ])('D114: opens a text with %s as it is written, and changes nothing else in it', async (_, text) => {
    const { id, memoId } = await store(`Unfit ${randomUUID()}`, text)
    const page = await edit(id)
    await page.getByText(/formatted view would change how this text reads/).waitFor()
    expect(await editorOf(page).inputValue()).toBe(text)
    await editorOf(page).fill(text.replace('Text', 'Words'))
    await save(page).click()
    await page.getByText('Text saved.').waitFor()
    expect(await memo(memoId)).toMatchObject({ revision: 2, content: text.replace('Text', 'Words') })
  })
})

/** Everything about the versions but their time. */
const versions = async (memoId: string) => (await app.api.ok('listMemoRevisions', { memoId })).reverse().map((v: any) => v.formattingOnly)

it('D114: keeps what was written as source when the formatted view cannot show it', async () => {
  const { id, memoId } = await store('Source', 'Start\n')
  const page = await edit(id)
  await page.getByRole('button', { name: 'View source' }).click()
  await editorOf(page).fill('Start\n\nAn hour of notes\n\n<hr>\n')
  await page.getByRole('button', { name: 'View formatted' }).click()
  await page.getByText(/formatted view would change how this text reads/).waitFor()
  await save(page).click()
  await page.getByText('Text saved.').waitFor()
  expect((await memo(memoId)).content).toBe('Start\n\nAn hour of notes\n\n<hr>\n')
})

it('D114: leaves the formatting alone when a text is edited as source', async () => {
  const { id, memoId } = await store('Stars', '* one\n* two\n')
  const page = await edit(id)
  await page.getByRole('button', { name: 'View source' }).click()
  await editorOf(page).fill('* one\n* two!\n')
  await save(page).click()
  await page.getByText('Text saved.').waitFor()
  expect((await memo(memoId)).content).toBe('* one\n* two!\n')
  expect(await versions(memoId)).toEqual([false, false])
})

it('D114: pastes an image as Markdown, without its size and without fetching it', async () => {
  const { id, memoId } = await store('Paste', 'Start\n')
  const page = await edit(id)
  await toEnd(page, 'Start')
  await editorOf(page).evaluate((box) => {
    const data = new DataTransfer()
    data.setData('text/html', '<p>Pasted <u style="color:red">words</u> <img src="https://outside.example/a.png" width="300" height="200" alt="Pump"></p>')
    box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  await editorOf(page).getByText('Pasted').waitFor()
  await save(page).click()
  await page.getByText('Text saved.').waitFor()
  const { content } = await memo(memoId)
  expect(content).toContain('![Pump](https://outside.example/a.png)')
  expect(content).not.toMatch(/<\w/)
})

it('D93: puts a photo at the cursor of the source, also in a file from Windows', async () => {
  const photo = await store('Strainer', await png(40, 30), { originalFilename: 'strainer.png', mediaType: 'image/png', readOnly: 'true' })
  const { id, memoId } = await store('Windows', 'one\r\ntwo\r\nthree\r\nLine four\r\n')
  const page = await edit(id)
  await page.getByRole('button', { name: 'View source' }).click()
  await editorOf(page).evaluate((box: HTMLTextAreaElement) => box.setSelectionRange(box.value.indexOf('four'), box.value.indexOf('four')))
  await page.getByRole('button', { name: 'Photo' }).click()
  await page.getByRole('combobox', { name: 'Photo in ShipKeeper' }).or(page.getByRole('textbox', { name: 'Photo in ShipKeeper' })).first().click()
  await page.getByRole('option', { name: /Strainer/ }).click()
  await save(page).click()
  await page.getByText('Text saved.').waitFor()
  expect((await memo(memoId)).content).toBe(`one\ntwo\nthree\nLine ![Strainer](#/documents/${photo.id})four\n`)
})

it('D112: asks before a newer version replaces what is being typed in a table', async () => {
  const { id, memoId } = await store('Table', '| Tank | Level |\n| --- | --- |\n| One | 5 |\n')
  const page = await edit(id)
  await toEnd(page, 'One')
  await page.keyboard.type(' port')
  await app.api.ok('editMemo', { memoId, expectedRevision: 1, edits: [{ oldText: '| 5 |', newText: '| 6 |' }] })
  await page.getByText('This was changed elsewhere').waitFor()
  await editorOf(page).getByText('One port').waitFor()
  await page.getByRole('button', { name: 'Keep my edits' }).click()
  await save(page).click()
  await page.getByText('Text saved.').waitFor()
  expect((await memo(memoId)).content).toMatch(/One port/)
})

it('D112, D01: saves the corrected text when the answer to a first try was lost', async () => {
  const page = await app.open('#/documents')
  await addDocument(page, 'Write a document')
  await page.getByLabel('Title').fill('Fuses')
  await editorOf(page).click()
  await page.keyboard.type('Fuse 3 A')
  // Stored, and then neither its answer nor any question about it arrives.
  await page.route('**/documents/*/content?*', async (route) => (await route.fetch(), route.abort()))
  await page.route('**/resources/shipkeeperDocuments/*', (route) => route.abort())
  await save(page).click()
  await page.getByRole('dialog').getByRole('alert').first().waitFor({ timeout: 45_000 })
  await page.unrouteAll()
  await toEnd(page, 'Fuse 3 A')
  for (let i = 0; i < 3; i++) await page.keyboard.press('Backspace')
  await page.keyboard.type('5 A')
  await save(page).click()
  await page.getByRole('heading', { name: 'Fuses', level: 1 }).waitFor({ timeout: 45_000 })
  const id = /documents\/([0-9a-f-]+)/.exec(page.url())![1]!
  expect((await memo((await app.api.read('shipkeeperDocuments', id)).memoId)).content).toBe('Fuse 5 A')
}, 120_000)

it('D112: adds no version for a text that nobody changed, also with a mark at its start', async () => {
  const { id, memoId } = await store('Marked', '\ufeff# Title\n')
  const page = await edit(id)
  await save(page).click()
  await page.getByText('Nothing changed, so nothing was saved.').waitFor()
  expect(await versions(memoId)).toEqual([false])
})

it('D93, D114: shows photos that are in ShipKeeper, and never fetches one from outside', async () => {
  // Any request to another server fails this file.
  const photo = await store('Seal', await png(40, 30), { originalFilename: 'seal.png', mediaType: 'image/png', readOnly: 'true' })
  const { id, memoId } = await store('Pictures', `![Seal](#/documents/${photo.id})\n\n![Tracker](https://outside.example/pixel.png)\n\nEnd\n`)
  const page = await edit(id)
  await expect.poll(() => editorOf(page).locator('img').evaluateAll((all) => all.map((i) => (i as HTMLImageElement).src.slice(0, 5)))).toEqual(['blob:', 'data:'])
  await toEnd(page, 'End')
  await page.getByRole('button', { name: 'Photo' }).click()
  await page.getByRole('combobox', { name: 'Photo in ShipKeeper' }).or(page.getByRole('textbox', { name: 'Photo in ShipKeeper' })).first().click()
  await page.getByRole('option', { name: /Seal/ }).click()
  await expect.poll(() => editorOf(page).locator('img').count()).toBe(3)
  await save(page).click()
  await page.getByText('Text saved.').waitFor()
  expect((await memo(memoId)).content.match(/#\/documents\//g)).toHaveLength(2)
})

it('D112: shows what someone else saved meanwhile, and keeps both', async () => {
  const { id, memoId } = await store('Shared', 'Tank one\n\nTank two\n')
  const page = await edit(id)
  await toEnd(page, 'Tank two')
  await page.keyboard.type(' leaks')
  await app.api.ok('editMemo', { memoId, expectedRevision: 1, edits: [{ oldText: 'one', newText: '1' }] })
  await page.getByText('This was changed elsewhere').waitFor()
  await expect.poll(() => page.getByRole('group', { name: 'What was changed elsewhere' }).locator('ins').allTextContents()).toEqual(['1'])
  await page.getByRole('button', { name: 'Keep my edits' }).click()
  await save(page).click()
  await page.getByText('Text saved.').waitFor()
  expect((await memo(memoId)).content).toBe('Tank one\n\nTank two leaks\n')
  expect((await memo(memoId, 2)).content).toBe('Tank 1\n\nTank two\n')
  // No version may claim to be formatting while it takes back what someone else wrote.
  expect(await versions(memoId)).toEqual([false, false, false])
})

it('D112: takes over the newer version when asked to', async () => {
  const { id, memoId } = await store('Taken', 'Tank one\n')
  const page = await edit(id)
  await editorOf(page).getByText('Tank one').click()
  await page.keyboard.type('x')
  await app.api.ok('editMemo', { memoId, expectedRevision: 1, content: 'Tank two\n' })
  await page.getByRole('button', { name: 'Use the new version' }).click()
  await toEnd(page, 'Tank two')
  await page.keyboard.type(' full')
  await save(page).click()
  await page.getByText('Text saved.').waitFor()
  expect((await memo(memoId)).content).toBe('Tank two full\n')
})

it('D113: protects a text that is read only, until that is turned off', async () => {
  const { id } = await store('Message', 'As sent', { readOnly: 'true' })
  const page = await app.open(`#/documents/${id}`)
  await page.getByText(/Read only\. To edit the text/).waitFor()
  expect(await page.getByRole('button', { name: 'Edit text' }).count()).toBe(0)
  await page.getByRole('button', { name: 'Edit', exact: true }).click()
  await page.getByRole('switch', { name: 'Read only' }).click()
  await save2(page)
  await page.getByRole('button', { name: 'Edit text' }).waitFor()
  const reader = await app.open(`#/documents/${id}`, { as: 'reader' })
  await reader.getByRole('button', { name: 'Versions (1)' }).waitFor()
  expect(await reader.getByRole('button', { name: 'Edit text' }).count()).toBe(0)
})
const save2 = (page: Page) => page.getByRole('button', { name: 'Save', exact: true }).click()

it('D114: asks before it leaves a changed text, and works in the dark theme', async () => {
  const { id } = await store('Dark', '# Title\n\nText\n')
  const page = await app.open(`#/documents/${id}`, { dark: true })
  await page.getByRole('button', { name: 'Edit text' }).click()
  await editorOf(page).getByText('Text').click()
  await page.keyboard.type('More ')
  await shot(page, 'edit-document-dark')
  await page.keyboard.press('Escape')
  expect(await page.getByText('Discard your entries?').count()).toBe(0)
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
  await page.getByRole('button', { name: 'Discard' }).click()
  await page.getByRole('dialog').waitFor({ state: 'detached' })
})

it.each(SIZES)('D113: offers three ways to add a document in one menu, also from the keyboard, on a %s', async (size) => {
  const page = await app.open('#/documents', { size })
  const button = page.getByRole('button', { name: 'Add document' })
  await button.click()
  await expect.poll(() => page.getByRole('menuitem').allTextContents()).toEqual(['Upload a document', 'Write a document', 'Add an external reference'])
  for (const item of await page.getByRole('menuitem').all()) await expect.poll(async () => (await item.boundingBox())?.height).toBeGreaterThanOrEqual(44)
  await expectNoSideScroll(page)
  await shot(page, `add-document-menu-${size}`)
  await page.keyboard.press('Escape')
  await expect.poll(() => page.getByRole('menuitem').count()).toBe(0)

  const dialog = page.getByRole('dialog')
  const cancel = async () => {
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await dialog.waitFor({ state: 'detached' })
    // The keyboard goes on from where it was.
    await expect.poll(() => button.evaluate((e) => e === document.activeElement)).toBe(true)
  }
  const tab = () => dialog.getByRole('radiogroup', { name: 'Where the document is' }).getByRole('radio', { checked: true }).getAttribute('value')
  await button.focus()
  await page.keyboard.press('Enter')
  // The menu takes the keyboard once it is open.
  await expect.poll(() => page.evaluate(() => document.activeElement?.closest('[role=menu]') !== null)).toBe(true)
  await page.keyboard.press('ArrowDown')
  await expect.poll(() => page.evaluate(() => document.activeElement?.textContent)).toBe('Upload a document')
  await page.keyboard.press('Enter')
  expect(await tab()).toBe('upload')
  await cancel()
  await addDocument(page, 'Add an external reference')
  expect(await tab()).toBe('external')
  await dialog.getByLabel('Where it is').waitFor()
  await cancel()
  await addDocument(page, 'Write a document')
  await editorOf(page).waitFor()
  await cancel()
})

it('D96, D113: chooses a type from a list, and names a new one apart from it', async () => {
  const { id } = await store('Typed', 'Text')
  for (const type of ['Rigging survey', 'Haul-out list', 'Letter', 'Quote', 'Wiring plan', 'Insurance']) await store(type, 'Text', { type })
  const page = await app.open(`#/documents/${id}`)
  const stored = async () => (await app.api.read('shipkeeperDocuments', id)).type
  const field = page.getByRole('combobox', { name: 'Type', exact: true }).or(page.getByRole('textbox', { name: 'Type', exact: true })).first()
  const name = page.getByLabel('Name of the new type')
  const offered = () => page.getByRole('option').filter({ visible: true }).allTextContents()
  const start = () => page.getByRole('button', { name: 'Edit', exact: true }).click()
  const savedAs = async (type: string) => {
    await expect.poll(stored).toBe(type)
    await page.getByRole('button', { name: 'Edit', exact: true }).waitFor()
  }
  const submit = () => page.getByRole('button', { name: 'Save', exact: true }).click()
  await start()
  expect(await field.inputValue()).toBe('Notes')
  await field.click()
  // All of them, although one is chosen, and the way to a new one at the end.
  await expect.poll(offered).toEqual(expect.arrayContaining(['Certificate', 'Invoice', 'Manual', 'Notes', 'Rigging survey']))
  expect((await offered()).at(-1)).toBe('New type…')
  // The one that the keyboard is at is never behind it.
  for (let i = 0; i < 14; i++) {
    await page.keyboard.press('ArrowDown')
    await expect.poll(() => page.locator('[data-combobox-selected]').evaluate((e) => {
      const { left, bottom } = e.getBoundingClientRect()
      return e.contains(document.elementFromPoint(left + 20, bottom - 4))
    })).toBe(true)
  }
  // In sight without scrolling, also with more types than fit.
  const last = page.getByRole('option', { name: 'New type…' })
  await expect.poll(() => last.evaluate((e) => {
    const { left, top, height } = e.getBoundingClientRect()
    return e.contains(document.elementFromPoint(left + 20, top + height / 2))
  })).toBe(true)
  await shot(page, 'document-types-open')
  await page.getByRole('option', { name: 'Rigging survey' }).click()
  await submit()
  await savedAs('Rigging survey')

  // With the keyboard alone. The box for the name has the focus.
  await start()
  await field.focus()
  await page.keyboard.press('Enter')
  await expect.poll(offered).toContain('New type…')
  await expect.poll(async () => (await page.keyboard.press('ArrowDown'), page.locator('[data-combobox-selected]').textContent())).toBe('New type…')
  await page.keyboard.press('Enter')
  await expect.poll(() => name.evaluate((e) => e === document.activeElement)).toBe(true)
  await submit()
  await page.getByText('Say what kind of document it is').waitFor()
  await page.keyboard.type('Passage notes')
  await shot(page, 'document-type-new')
  await page.keyboard.press('Enter')
  await savedAs('Passage notes')

  // A name that is there already is that type. Any other spelling is another one.
  await start()
  await field.click()
  await page.getByRole('option', { name: 'New type…' }).click()
  await name.fill('rigging-survey')
  await page.getByText('It is in the list from then on.').waitFor()
  await name.fill('rigging SURVEY')
  await page.getByText('“Rigging survey” is in the list already, so that one is used.').waitFor()
  await submit()
  await savedAs('Rigging survey')

  // Leaving with nothing but a type typed asks first.
  await start()
  await field.click()
  await page.getByRole('option', { name: 'New type…' }).click()
  await name.fill('Lost?')
  await page.getByRole('button', { name: 'Cancel' }).click()
  await page.getByRole('button', { name: 'Discard' }).click()
  await savedAs('Rigging survey')
})

it('D113: starts with a type that fits, and says so when there is none', async () => {
  const page = await app.open('#/documents', { size: 'phone' })
  const dialog = page.getByRole('dialog')
  const field = dialog.getByRole('combobox', { name: 'Type', exact: true }).or(dialog.getByRole('textbox', { name: 'Type', exact: true })).first()
  await addDocument(page)
  await dialog.locator('input[type=file]').first().setInputFiles({ name: 'plain.txt', mimeType: 'text/plain', buffer: Buffer.from('x') })
  await dialog.getByRole('button', { name: 'Upload', exact: true }).click()
  // The message, and not the list on top of it.
  await dialog.getByText('Say what kind of document it is').waitFor()
  expect(await page.getByRole('option').filter({ visible: true }).count()).toBe(0)
  await dialog.locator('input[type=file]').first().setInputFiles({ name: 'hull.png', mimeType: 'image/png', buffer: Buffer.from('x') })
  await expect.poll(() => field.inputValue()).toBe('Photo')
  await chooseType(dialog, 'Hull survey photo')
  await expectNoSideScroll(page)
  await dialog.getByRole('button', { name: 'Upload', exact: true }).click()
  await page.getByRole('heading', { name: 'hull', level: 1 }).waitFor()

  const writing = await app.open('#/documents')
  await addDocument(writing, 'Write a document')
  const start = writing.getByRole('dialog').getByRole('combobox', { name: 'Type', exact: true }).or(writing.getByRole('dialog').getByRole('textbox', { name: 'Type', exact: true })).first()
  expect(await start.inputValue()).toBe('Owner notes')
  await writing.getByLabel('Title').fill('Off Bimini')
  await editorOf(writing).click()
  await writing.keyboard.type('Calm')
  await save(writing).click()
  await writing.getByRole('heading', { name: 'Off Bimini', level: 1 }).waitFor()
  const types = Object.values<any>(await app.api.list('shipkeeperDocuments')).map((d) => d.type)
  expect(types).toEqual(expect.arrayContaining(['Hull survey photo', 'Owner notes']))
})

it.each([
  ['pasting', async (page: Page) => page.evaluate(() => {
    const data = new DataTransfer()
    data.setData('text/plain', ' pasted')
    document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  }), 'One pasted'],
  ['deleting', async (page: Page) => (await page.keyboard.press('Backspace'), page.keyboard.press('Backspace')), 'O'],
  ['typing and then a button', async (page: Page) => (await page.keyboard.type(' port'), page.getByRole('button', { name: 'Bold' }).or(page.getByRole('radio', { name: 'Bold' })).first().click()), 'One port']
] as const)('D112, D114: keeps a change to a table made by %s when a newer version arrives', async (_, change, now) => {
  const { id, memoId } = await store('Table', '| Tank | Level |\n| --- | --- |\n| One | 5 |\n')
  const page = await edit(id)
  await toEnd(page, 'One')
  await change(page)
  await editorOf(page).getByText(now, { exact: true }).waitFor()
  await app.api.ok('editMemo', { memoId, expectedRevision: 1, edits: [{ oldText: '| 5 |', newText: '| 6 |' }] })
  await page.getByText('This was changed elsewhere').waitFor()
  await page.getByRole('button', { name: 'Keep my edits' }).click()
  await save(page).click()
  await page.getByText('Text saved.').waitFor()
  expect((await memo(memoId)).content).toContain(`| ${now} `)
})

describe('a change to a table cell that is left by way of a menu', () => {
  const start = async () => {
    const { id, memoId } = await store('Table', '| Tank | Level |\n| --- | --- |\n| One | 5 |\n')
    const page = await edit(id)
    await toEnd(page, 'One')
    await page.keyboard.type(' port')
    await editorOf(page).getByText('One port').waitFor()
    await page.getByRole('combobox', { name: 'Block type' }).click()
    // Each says which heading it is.
    await page.getByRole('option', { name: 'Heading 2' }).waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('option').first().waitFor({ state: 'detached' })
    return { page, memoId }
  }
  const saved = async (page: Page, memoId: string, text = '| One port |') => {
    await page.getByText('Text saved.').waitFor()
    expect((await memo(memoId)).content).toContain(text)
  }
  it('D112, D114: is saved', async () => {
    const { page, memoId } = await start()
    await save(page).click()
    await saved(page, memoId)
  })
  it('D112, D114: is saved when the form is sent without leaving the menu', async () => {
    const { page, memoId } = await start()
    await save(page).evaluate((button) => (button as HTMLButtonElement).form!.requestSubmit())
    await saved(page, memoId)
  })
  it('D112, D114: is in the source, and stays when another cell is edited', async () => {
    const { page, memoId } = await start()
    await editorOf(page).getByText('5', { exact: true }).click()
    await expect.poll(async () => (await page.keyboard.press('End'), page.evaluate(() => getSelection()?.anchorNode?.textContent))).toBe('5')
    await page.waitForTimeout(150)
    await page.keyboard.type('0')
    await page.getByRole('combobox', { name: 'Block type' }).click()
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'View source' }).click()
    await expect.poll(() => editorOf(page).inputValue()).toMatch(/\| One port \| 50 +\|/)
    await save(page).click()
    await saved(page, memoId)
  })
  it('D112, D114: is kept when a newer version arrives', async () => {
    const { page, memoId } = await start()
    await app.api.ok('editMemo', { memoId, expectedRevision: 1, edits: [{ oldText: '| 5 |', newText: '| 6 |' }] })
    await page.getByText('This was changed elsewhere').waitFor()
    await page.getByRole('button', { name: 'Keep my edits' }).click()
    await editorOf(page).getByText('One port').waitFor()
    await save(page).click()
    await saved(page, memoId)
  })
})

it('D112, D01: leaves what someone else wrote after a try whose answer was lost, and looks again when the server is busy', async () => {
  const lost = async (title: string) => {
    const page = await app.open('#/documents')
    await addDocument(page, 'Write a document')
    await page.getByLabel('Title').fill(title)
    await editorOf(page).click()
    await page.keyboard.type('Body')
    await page.route('**/documents/*/content?*', async (route) => (await route.fetch(), route.abort()))
    return page
  }
  // One busy answer while it checks is no reason to give up.
  const busy = await lost('Busy')
  let looks = 0
  await busy.route('**/resources/shipkeeperDocuments/*', (route) => (looks++ === 0 ? route.fulfill({ status: 503, json: { code: 'starting', message: 'Starting.' } }) : route.continue()))
  await save(busy).click()
  await busy.getByRole('heading', { name: 'Busy', level: 1 }).waitFor({ timeout: 30_000 })
  expect(looks).toBeGreaterThan(1)

  const page = await lost('Seacock')
  await page.route('**/resources/shipkeeperDocuments/*', (route) => route.abort())
  await save(page).click()
  await page.getByRole('dialog').getByRole('alert').first().waitFor({ timeout: 45_000 })
  await page.unrouteAll()
  const found = Object.values<any>(await app.api.list('shipkeeperDocuments')).find((d) => d.title === 'Seacock')
  await app.api.ok('editMemo', { memoId: found.memoId, expectedRevision: 1, content: 'Body\n\nThe seacock is cracked.' })
  // With something new to save it says so, and without it the text is there already.
  await toEnd(page, 'Body')
  await page.keyboard.type(' two')
  await save(page).click()
  await page.getByText(/An earlier try was saved, and someone has changed it since/).waitFor()
  expect(await page.getByRole('dialog').getByText('Not saved').count()).toBe(0)
  expect((await memo(found.memoId)).content).toContain('The seacock is cracked.')
}, 120_000)

it('D112, D01: never says that nothing was saved once the text is there', async () => {
  const page = await app.open('#/documents')
  await addDocument(page, 'Write a document')
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Title').fill('Bilge')
  await editorOf(page).click()
  await page.keyboard.type('Body')
  await page.route('**/documents/*/content?*', async (route) => (await route.fetch(), route.abort()))
  await page.route('**/resources/shipkeeperDocuments/*', (route) => route.abort())
  await save(page).click()
  await dialog.getByRole('alert').first().waitFor({ timeout: 45_000 })
  await page.unrouteAll()
  // The look before the next try is refused, and says so.
  await dialog.getByLabel('Title').fill('Bilge pump')
  await page.route('**/memos/*', (route) => route.fulfill({ status: 400, json: { code: 'invalidInput', message: 'Refused right now.' } }))
  await save(page).click()
  await dialog.getByText(/An earlier try was saved, with the text it had then.*Refused right now/).waitFor()
  await page.unrouteAll()
  await page.route('**/resources/shipkeeperDocuments/*', (route) => (route.request().method() === 'PUT' ? route.fulfill({ status: 400, json: { code: 'invalidInput', message: 'No.' } }) : route.continue()))
  await toEnd(page, 'Body')
  await page.keyboard.type(' two')
  await save(page).click()
  await dialog.getByText(/Your text is saved, but the title/).waitFor()
  expect(await dialog.getByText('Not saved').count()).toBe(0)
  await page.unrouteAll()
  await save(page).click()
  await page.getByRole('heading', { name: 'Bilge pump', level: 1 }).waitFor()
  const id = /documents\/([0-9a-f-]+)/.exec(page.url())![1]!
  expect((await memo((await app.api.read('shipkeeperDocuments', id)).memoId)).content).toBe('Body two')
}, 120_000)

it.each(SIZES)('D114: keeps every button in reach while a long text scrolls, formatted and as source, on a %s', async (size) => {
  const { id } = await store('Long', Array.from({ length: 60 }, (_, i) => `Line ${i + 1}`).join('\n\n'))
  const page = await edit(id, size)
  /** Of the bar that has the button to change the view: how tall it is, on how many rows its buttons are, and what is wrong with them. */
  const bar = (name: string) => page.getByRole('button', { name }).evaluate((button) => {
    const el = button.closest('[role=toolbar]') ?? button.parentElement!
    const { top, bottom, left, right, height } = el.getBoundingClientRect()
    const wrong: string[] = []
    const rows = new Set<number>()
    for (const tool of el.querySelectorAll('button, [role=combobox]')) {
      const box = tool.getBoundingClientRect()
      const what = tool.getAttribute('aria-label') || tool.textContent
      rows.add(Math.round(box.top + box.height / 2))
      if (box.height < 44 || (el.role && box.width < 44)) wrong.push(`${what} is ${box.width} by ${box.height}`)
      if (box.top < top || box.bottom > bottom || box.left < left || box.right > right) wrong.push(`${what} is cut off`)
      // One that is off lets the pointer through to the bar.
      const hit = tool.matches(':disabled') ? el : tool
      for (const y of [box.top + 3, box.bottom - 3]) if (!hit.contains(document.elementFromPoint(box.left + box.width / 2, y))) wrong.push(`${what} is covered`)
    }
    return { top: Math.round(top), height: Math.round(height), rows: rows.size, wrong }
  })
  const formatted = await bar('View source')
  expect(formatted.wrong).toEqual([])
  if (size === 'phone') expect(formatted.rows).toBeGreaterThan(1)
  await shot(page, `toolbar-${size}`)
  const last = editorOf(page).getByText('Line 60', { exact: true })
  await last.scrollIntoViewIfNeeded()
  await expect.poll(() => last.evaluate((e) => e.contains(document.elementFromPoint(e.getBoundingClientRect().left + 5, e.getBoundingClientRect().top + 5)))).toBe(true)
  expect(await bar('View source')).toEqual(formatted)
  await shot(page, `toolbar-scrolled-${size}`)

  await page.getByRole('button', { name: 'View source' }).click()
  const source = await bar('View formatted')
  expect(source.wrong).toEqual([])
  await editorOf(page).evaluate((e) => void (e.scrollTop = e.scrollHeight))
  expect(await editorOf(page).evaluate((e) => e.scrollTop)).toBeGreaterThan(0)
  expect(await bar('View formatted')).toEqual(source)
  await shot(page, `toolbar-source-${size}`)
})

it.each([...Object.entries(ON), ['narrow phone', { width: 320, height: 640 }], ['small tablet', { width: 600, height: 960 }], ['small laptop', { width: 1000, height: 700 }]] as const)('D114: keeps the caret out from behind the buttons, on a %s', async (_, viewport) => {
  const { id } = await store('Caret', Array.from({ length: 60 }, (_, i) => `Line ${i + 1}`).join('\n\n'))
  const page = await edit(id)
  await page.setViewportSize(viewport)
  /** How far the line with the caret is below the buttons. */
  const below = () => page.evaluate(() => Math.round(getSelection()!.anchorNode!.parentElement!.getBoundingClientRect().top - document.querySelector('.mdxeditor [role=toolbar]')!.getBoundingClientRect().bottom))
  const line = () => page.evaluate(() => Number(/^Line (\d+)/.exec(getSelection()!.anchorNode!.textContent!)?.[1]))
  await toEnd(page, 'Line 50')
  for (let at = 49; at >= 25; at--) {
    await page.keyboard.press('ArrowUp')
    await expect.poll(line).toBe(at)
    expect(await below()).toBeGreaterThanOrEqual(0)
  }
  // Scrolled behind them by hand, it comes back when something is typed.
  await editorOf(page).evaluate((e, by) => void (e.closest('.mdxeditor')!.scrollTop += by), (await below()) + 30)
  expect(await below()).toBeLessThan(0)
  await page.keyboard.type('x')
  await expect.poll(below).toBeGreaterThanOrEqual(0)
})

describe('the pop-ups of the editor', () => {
  const linkForm = (page: Page) => page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Set URL' }) }).last()
  const linkShown = (page: Page) => page.getByRole('dialog').filter({ has: page.getByRole('button', { name: 'Edit link URL' }) }).last()
  /** All of it is on the screen, and nothing lies over any part of it that can be used. */
  async function expectUsable(popup: Locator) {
    await popup.waitFor()
    await expect.poll(() => popup.evaluate((el) => {
      const { left, top, right, bottom } = el.getBoundingClientRect()
      const wrong: string[] = []
      if (left < 0 || top < 0 || right > innerWidth || bottom > innerHeight) wrong.push(`out of view: ${[left, top, right, bottom].map(Math.round)}`)
      for (const part of [el, ...el.querySelectorAll('label, input, button, a, [role=option]')]) {
        const box = part.getBoundingClientRect()
        for (const [x, y] of [[box.left + 3, box.top + box.height / 2], [box.right - 3, box.top + box.height / 2], [box.left + box.width / 2, box.top + 3], [box.left + box.width / 2, box.bottom - 3]] as const) {
          if (!el.contains(document.elementFromPoint(x, y))) wrong.push(`covered: ${part.tagName} ${part.textContent} at ${Math.round(x)}, ${Math.round(y)}`)
        }
      }
      return wrong
    })).toEqual([])
  }
  const focused = (page: Page) => page.evaluate(() => (document.activeElement as HTMLInputElement | null)?.name || document.activeElement?.textContent)
  /** Selects a word by the keyboard, once the editor knows where it is. */
  async function select(page: Page, word: string) {
    await toEnd(page, word)
    for (const _ of word) await page.keyboard.press('Shift+ArrowLeft')
    await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toBe(word)
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done, 100))))
  }
  const addLink = (page: Page) => page.getByRole('button', { name: 'Create link' }).click()

  const LONG = Array.from({ length: 40 }, (_, i) => `Line ${i + 1}`).join('\n\n')
  describe.each(SIZES)('on a %s', (size) => {
    it.each([['light', false], ['dark', true]] as const)('D114: shows all of the pop-up for a link, wherever the text is, in the %s theme', async (theme, dark) => {
      const { id } = await store('Links', `**Left**\n\n${LONG}\n\n**Last**\n`)
      const page = await app.open(`#/documents/${id}`, { size, dark })
      await page.getByRole('button', { name: 'Edit text' }).click()
      await editorOf(page).waitFor()
      const cancel = async () => {
        await page.keyboard.press('Escape')
        await linkForm(page).waitFor({ state: 'detached' })
        await editorOf(page).waitFor()
      }
      await select(page, 'Left')
      await addLink(page)
      await expectUsable(linkForm(page))
      await shot(page, `link-left-${size}-${theme}`)
      await cancel()

      // By its keys, so that nothing moves the text.
      await select(page, 'Last')
      await page.keyboard.press('ControlOrMeta+k')
      await expectUsable(linkForm(page))
      const word = (await editorOf(page).getByText('Last', { exact: true }).boundingBox())!
      const popup = (await linkForm(page).boundingBox())!
      expect(Math.min(Math.abs(popup.y - word.y - word.height), Math.abs(word.y - popup.y - popup.height))).toBeLessThan(20)
      await shot(page, `link-bottom-${size}-${theme}`)
      await cancel()

      // Most of what is selected is out of sight.
      await editorOf(page).press('ControlOrMeta+a')
      await page.waitForTimeout(150)
      await addLink(page)
      await expectUsable(linkForm(page))
      await cancel()

      // At the right edge.
      await select(page, 'Left')
      await editorOf(page).getByText('Left', { exact: true }).evaluate((e) => void ((e.closest('p') as HTMLElement).style.textAlign = 'right'))
      await addLink(page)
      await expectUsable(linkForm(page))
      const right = (await editorOf(page).getByText('Left', { exact: true }).boundingBox())!
      const form = (await linkForm(page).boundingBox())!
      expect(right.x).toBeGreaterThan(ON[size].width / 2)
      expect(form.x + form.width).toBeGreaterThan(right.x)
      await shot(page, `link-right-${size}-${theme}`)
      await cancel()
    })

    it('D114: shows all of the pop-up for a link in a new document', async () => {
      const page = await app.open('#/documents', { size })
      await addDocument(page, 'Write a document')
      await editorOf(page).click()
      await page.keyboard.type('Short line')
      await editorOf(page).getByText('Short line').waitFor()
      await page.keyboard.press('Shift+Home')
      await page.waitForTimeout(150)
      await addLink(page)
      await expectUsable(linkForm(page))
      await shot(page, `link-new-${size}`)
    })

    it('D114: shows all of a link and of the block types, and works from the keyboard', async () => {
      const { id, memoId } = await store('Links', '**Pump**\n\nand more\n')
      const page = await edit(id, size)
      await select(page, 'Pump')
      await addLink(page)
      await expect.poll(() => focused(page)).toBe('url')
      const order: unknown[] = []
      for (let i = 0; i < 4; i++) {
        await page.keyboard.press('Tab')
        order.push(await focused(page))
      }
      expect(order).toEqual(['title', 'Save', 'Cancel', 'url'])
      await page.keyboard.type('https://example.com/a/rather/long/address/of/a/pump')
      await page.keyboard.press('Enter')
      await linkForm(page).waitFor({ state: 'detached' })
      await editorOf(page).getByRole('link', { name: 'Pump' }).waitFor()
      await toEnd(page, 'Pump')
      await expectUsable(linkShown(page))
      await shot(page, `link-shown-${size}`)
      await linkShown(page).getByRole('button', { name: 'Edit link URL' }).click()
      await expectUsable(linkForm(page))
      await page.keyboard.press('Escape')
      await linkForm(page).waitFor({ state: 'detached' })
      await linkShown(page).waitFor()

      await page.getByRole('combobox', { name: 'Block type' }).click()
      await expectUsable(page.locator('.mdxeditor-select-content'))
      await shot(page, `block-types-${size}`)
      await page.keyboard.press('Escape')
      await page.getByRole('option').first().waitFor({ state: 'detached' })
      await save(page).click()
      await page.getByText('Text saved.').waitFor()
      expect((await memo(memoId)).content).toContain('](https://example.com/a/rather/long/address/of/a/pump)')

      // Its buttons are for the link, and do not send the form.
      await page.getByRole('button', { name: 'Edit text' }).click()
      await toEnd(page, 'Pump')
      await linkShown(page).getByRole('button', { name: 'Remove link' }).click()
      await editorOf(page).getByRole('link').waitFor({ state: 'detached' })
      expect(await save(page).isVisible()).toBe(true)
    })

    it('D114: shows all of the menu for a column of a table', async () => {
      const { id } = await store('Table', '| Tank | Level |\n| --- | --- |\n| One | 5 |\n')
      const page = await app.open(`#/documents/${id}`, { size, dark: size !== 'tablet' })
      await page.getByRole('button', { name: 'Edit text' }).click()
      await editorOf(page).waitFor()
      await toEnd(page, 'One')
      const table = editorOf(page).locator('table')
      await table.hover()
      await table.locator('thead button[aria-haspopup=dialog]').last().click()
      const menu = page.locator('.mdxeditor-popup-container [data-radix-popper-content-wrapper] > *').last()
      await expectUsable(menu)
      await shot(page, `table-menu-${size}`)
      await menu.getByRole('button').last().click()
      await expect.poll(() => table.getByText('Level', { exact: true }).count()).toBe(0)
      expect(await save(page).isVisible()).toBe(true)
    })

    it('D114: stays with the text, and in view, when that is scrolled', async () => {
      const { id } = await store('Links', `${LONG}\n\n**Middle**\n\n${LONG}\n`)
      const page = await edit(id, size)
      await select(page, 'Middle')
      await page.keyboard.press('ControlOrMeta+k')
      await expectUsable(linkForm(page))
      await page.keyboard.type('https://example.com')
      const word = editorOf(page).getByText('Middle', { exact: true })
      /** How far the pop-up is below the word. */
      const gap = async () => {
        const [at, popup] = [(await word.boundingBox())!, (await linkForm(page).boundingBox())!]
        return Math.round(popup.y - at.y - at.height)
      }
      /** Scrolls the text so that the word is this far below the top of what can be seen of it. */
      const scrollTo = (below: number) => word.evaluate((e, below) => {
        const box = e.closest('.mdxeditor')!
        box.scrollTop += e.getBoundingClientRect().top - box.querySelector('[role=toolbar]')!.getBoundingClientRect().bottom - below
      }, below)
      await scrollTo(20)
      await expect.poll(async () => { const g = await gap(); return g >= 0 && g < 20 }).toBe(true)
      await expectUsable(linkForm(page))
      // The pop-up follows a moment after the text, so not before it has come to rest.
      let close = await gap()
      await expect.poll(async () => {
        const before = close
        await page.waitForTimeout(100)
        close = await gap()
        return close === before
      }).toBe(true)
      await scrollTo(60)
      await expect.poll(async () => Math.abs((await gap()) - close)).toBeLessThanOrEqual(1)
      // Out of sight, and back.
      await scrollTo(-500)
      await expect.poll(gap).toBeGreaterThan(400)
      await expectUsable(linkForm(page))
      await scrollTo(20)
      await expect.poll(async () => Math.abs((await gap()) - close)).toBeLessThanOrEqual(1)
      expect(await linkForm(page).locator('input[name=url]').inputValue()).toBe('https://example.com')
    })

    it('D114: keeps the form for a link in view at the end of a text, and closes a link by Escape', async () => {
      const { id } = await store('Links', `${LONG}\n\n[Pump](https://example.com)\n`)
      const page = await edit(id, size)
      await toEnd(page, 'Pump')
      await expectUsable(linkShown(page))
      await linkShown(page).getByRole('button', { name: 'Edit link URL' }).click()
      await linkForm(page).getByText('Anchor text').waitFor()
      await expectUsable(linkForm(page))
      await page.keyboard.press('Escape')
      await linkShown(page).getByRole('button', { name: 'Edit link URL' }).focus()
      await page.keyboard.press('Escape')
      await linkShown(page).waitFor({ state: 'detached' })
      await expect.poll(() => editorOf(page).evaluate((e) => e === document.activeElement)).toBe(true)
      expect(await save(page).isVisible()).toBe(true)
    })

    it.each(['a button of it', 'the text'])('D114: keeps a link closed after Escape twice in a row, the second in %s, until it is wanted again', async (where) => {
      const { id } = await store('Links', 'Before\n\n[Pump](https://example.com)\n')
      const page = await edit(id, size)
      await toEnd(page, 'Pump')
      await linkShown(page).getByRole('button', { name: 'Edit link URL' }).click()
      await linkForm(page).waitFor()
      // The second as soon as the link is shown, before the browser tells where the caret is.
      await page.evaluate((inText) => new Promise<void>((done) => {
        const escape = (on: Element) => on.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true }))
        const watch = new MutationObserver(() => {
          const button = document.querySelector<HTMLElement>('[aria-label="Edit link URL"]')
          if (!button) return
          watch.disconnect()
          if (!inText) button.focus()
          escape(document.activeElement!)
          done()
        })
        watch.observe(document.body, { subtree: true, childList: true })
        escape(document.querySelector('input[name=url]')!)
      }), where === 'the text')
      await page.waitForTimeout(300)
      expect(await linkShown(page).count()).toBe(0)
      await expect.poll(() => editorOf(page).evaluate((e) => e === document.activeElement)).toBe(true)

      await editorOf(page).getByText('Pump', { exact: true }).click()
      await linkShown(page).waitFor()
      await page.keyboard.press('Escape')
      await linkShown(page).waitFor({ state: 'detached' })
      await page.keyboard.press('ArrowUp')
      await expect.poll(() => page.evaluate(() => getSelection()?.anchorNode?.textContent)).toBe('Before')
      // The editor hears of it a moment later. Before that, the caret was never away.
      await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => setTimeout(done, 100))))
      await page.keyboard.press('ArrowDown')
      await linkShown(page).waitFor()
      await page.keyboard.press('Escape')
      await linkShown(page).waitFor({ state: 'detached' })
      await page.keyboard.press('ControlOrMeta+k')
      await linkForm(page).waitFor()
      await page.keyboard.press('Escape')
      await linkShown(page).waitFor()
    })

    it('D114: keeps a new link closed after Escape right after it was saved', async () => {
      const { id } = await store('Links', 'Before\n')
      const page = await edit(id, size)
      await toEnd(page, 'Before')
      await page.keyboard.press('ControlOrMeta+k')
      await linkForm(page).waitFor()
      await page.keyboard.type('https://example.com')
      const on = await page.evaluate(() => new Promise<string>((done) => {
        const watch = new MutationObserver(() => {
          if (!document.querySelector('[aria-label="Edit link URL"]')) return
          watch.disconnect()
          done(document.activeElement!.getAttribute('aria-label') ?? document.activeElement!.tagName)
          document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true }))
        })
        watch.observe(document.body, { subtree: true, childList: true })
        document.querySelector<HTMLElement>('[aria-label="Set URL"]')!.click()
      }))
      expect(on).toBe('Text')
      await page.waitForTimeout(300)
      expect(await linkShown(page).count()).toBe(0)
    })
  })
})
