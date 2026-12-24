// Writing and editing Markdown documents, with their versions (D112–D114).
import { randomUUID } from 'node:crypto'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { PLUGIN_BASE } from '../../src/api/openapi.js'
import { type App, type Size, expectNoSideScroll, startApp } from './app.js'
import { addDocument, shot } from './helpers.js'
import type { Page } from './playwright.js'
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
  await editorOf(page).getByText('Idles at 600 rpm').click()
  await page.keyboard.press('End')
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
    await editorOf(page).getByText('Relay').click()
    await page.keyboard.press('End')
    await page.keyboard.type(' 7')
    await save(page).click()
    await page.getByText('Text saved.').waitFor()
    expect((await memo(memoId)).content).toBe(`${text}- Relay 7`)
  })

  it('D114: keeps line breaks, and saves tidied formatting apart from the change', async () => {
    const { id, memoId } = await store('Breaks', '* First line  \n  second line\n* 24 V\n')
    const page = await edit(id)
    await editorOf(page).getByText('24 V').click()
    await page.keyboard.press('End')
    await page.keyboard.type(' DC')
    await save(page).click()
    await page.getByText('Text saved.').waitFor()
    expect(await memo(memoId, 2)).toMatchObject({ formattingOnly: true, content: '- First line  \n  second line\n- 24 V\n' })
    expect(await memo(memoId)).toMatchObject({ revision: 3, formattingOnly: false, content: '- First line  \n  second line\n- 24 V DC\n' })
  })

  it('D114: saves nothing when nothing changed, or when a change was taken back', async () => {
    const { id, memoId } = await store('Same', '* one\n* two\n')
    const page = await edit(id)
    await editorOf(page).getByText('two').click()
    await page.keyboard.press('End')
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
  await editorOf(page).getByText('Start').click()
  await page.keyboard.press('End')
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
  await editorOf(page).getByText('End').click()
  await page.keyboard.press('End')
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
  await editorOf(page).getByText('Tank two').click()
  await page.keyboard.press('End')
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
  await editorOf(page).getByText('Tank two').click()
  await page.keyboard.press('End')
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

it('D96, D113: offers every type when the list opens, and saves what the box shows', async () => {
  const { id } = await store('Typed', 'Text')
  await store('Other', 'Text', { type: 'Rigging survey' })
  const page = await app.open(`#/documents/${id}`)
  const typeOf = async () => (await app.api.read('shipkeeperDocuments', id)).type
  const field = page.getByRole('combobox', { name: 'Type' }).or(page.getByRole('textbox', { name: 'Type' })).first()
  const offered = () => page.getByRole('option').filter({ visible: true }).allTextContents()
  const start = () => page.getByRole('button', { name: 'Edit', exact: true }).click()
  const saved = async (type: string) => {
    await expect.poll(typeOf).toBe(type)
    await page.getByRole('button', { name: 'Edit', exact: true }).waitFor()
  }
  await start()
  expect(await field.inputValue()).toBe('Notes')
  await field.click()
  // All of them, although one is chosen.
  await expect.poll(offered).toEqual(expect.arrayContaining(['Certificate', 'Invoice', 'Manual', 'Notes', 'Rigging survey']))
  await field.fill('survey')
  await expect.poll(offered).toEqual(['Rigging survey'])
  // One that is there, whatever its capitals, without choosing it from the list.
  await field.fill('rigging SURVEY')
  await page.getByLabel('Title').focus()
  await expect.poll(() => field.inputValue()).toBe('Rigging survey')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await saved('Rigging survey')
  // Enter saves too, straight from the box.
  await start()
  await field.fill('manual')
  await field.press('Enter')
  await saved('manual')
  // A new one needs nothing more, and it says that it is new.
  await start()
  await field.fill('Passage notes')
  await page.getByText('“Passage notes” is a new type.', { exact: false }).waitFor()
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await saved('Passage notes')
  // Leaving with nothing but a type typed asks first.
  await start()
  await field.fill('Lost?')
  await page.getByRole('button', { name: 'Cancel' }).click()
  await page.getByRole('button', { name: 'Discard' }).click()
  await saved('Passage notes')
})

it('D113: replaces a type that was filled in, and says so when there is none', async () => {
  const page = await app.open('#/documents', { size: 'phone' })
  const dialog = page.getByRole('dialog')
  const field = dialog.getByRole('combobox', { name: 'Type' }).or(dialog.getByRole('textbox', { name: 'Type' })).first()
  await addDocument(page)
  await dialog.locator('input[type=file]').first().setInputFiles({ name: 'plain.txt', mimeType: 'text/plain', buffer: Buffer.from('x') })
  await dialog.getByRole('button', { name: 'Upload', exact: true }).click()
  // The message, and not the list on top of it.
  await dialog.getByText('Say what kind of document it is').waitFor()
  expect(await page.getByRole('option').filter({ visible: true }).count()).toBe(0)
  await dialog.locator('input[type=file]').first().setInputFiles({ name: 'hull.png', mimeType: 'image/png', buffer: Buffer.from('x') })
  await expect.poll(() => field.inputValue()).toBe('Photo')
  await field.fill('Hull survey photo')
  await dialog.getByRole('button', { name: 'Upload', exact: true }).click()
  await dialog.waitFor({ state: 'detached' })
  await addDocument(page, 'Write a document').catch(async () => (await page.goBack(), addDocument(page, 'Write a document')))
  await dialog.getByLabel('Title').fill('Off Bimini')
  await field.fill('Passage log')
  await editorOf(page).click()
  await page.keyboard.type('Calm')
  await save(page).click()
  await page.getByRole('heading', { name: 'Off Bimini', level: 1 }).waitFor()
  const types = Object.values<any>(await app.api.list('shipkeeperDocuments')).map((d) => d.type)
  expect(types).toEqual(expect.arrayContaining(['Hull survey photo', 'Passage log']))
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
  // The look before the next try fails, and says so.
  await dialog.getByLabel('Title').fill('Bilge pump')
  await page.route('**/memos/*', (route) => route.fulfill({ status: 503, json: { code: 'unavailable', message: 'Busy right now.' } }))
  await save(page).click()
  await dialog.getByText(/An earlier try was saved, with the text it had then.*Busy right now/).waitFor()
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
