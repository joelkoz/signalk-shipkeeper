// Writing and editing Markdown documents, with their versions (D112–D114).
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { PLUGIN_BASE } from '../../src/api/openapi.js'
import { type App, type Size, expectNoSideScroll, startApp } from './app.js'
import { shot } from './helpers.js'
import type { Page } from './playwright.js'
import { png } from './records.js'

let app: App
beforeAll(async () => void (app = await startApp()))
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
const save = (page: Page) => page.getByRole('dialog').getByRole('button', { name: 'Save', exact: true })
async function edit(id: string, size: Size = 'desktop') {
  const page = await app.open(`#/documents/${id}`, { size })
  await page.getByRole('button', { name: 'Edit text' }).click()
  await editorOf(page).waitFor()
  return page
}

it.each(SIZES)('D113, D114: writes a document, edits it and shows what changed, on a %s', async (size) => {
  const page = await app.open('#/documents', { size })
  await page.getByRole('button', { name: 'Write a document' }).click()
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
