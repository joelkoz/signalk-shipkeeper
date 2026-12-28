import { join } from 'node:path'
import type { User } from '../integration/server.js'
import type { App } from './app.js'
import { type Locator, type Page, expect } from './playwright.js'

/** Keeps a picture when SHOTS_DIR is set. */
export async function shot(page: Page, name: string, fullPage = false) {
  if (process.env.SHOTS_DIR) await page.screenshot({ path: join(process.env.SHOTS_DIR, `${name}.png`), fullPage })
}

/** A titled block, such as the dashboard's "Overdue". Its name starts with the title. */
export const block = (page: Page, title: string) => page.getByRole('region', { name: new RegExp(`^${title}`) })
/** The list, whether or not a record is open beside it. */
export const LIST = ':is([data-list-pane], main:not(:has([data-list-pane])))'
/** The record beside a list, or the whole page where there is no list beside it. */
export const DETAIL = ':is([data-detail-pane], main:not(:has([data-detail-pane])))'
/** Task IDs linked from a list, in order and without repeats. */
export const taskIds = (page: Page, scope = LIST) =>
  page.locator(`${scope} li a[href*="#/tasks/"]`).evaluateAll((links) => [
    ...new Set(links.flatMap((a) => /#\/tasks\/([0-9a-f-]{36})/.exec((a as HTMLAnchorElement).getAttribute('href')!)?.[1] ?? []))
  ])
/** Waits until a value settles on what is expected. */
export const settles = (read: () => unknown) => expect.poll(read, { timeout: 10_000 })
/** Signs in as someone else, and waits until the page knows. It then opens a new change stream, so its current one must be open already. */
export async function changeAccount(app: App, page: Page, user: User) {
  const stream = page.waitForEvent('websocket')
  const told = page.waitForResponse(async (r) => r.url().endsWith('/skServer/loginStatus') && (await r.json()).username === user)
  await app.signIn(page.context(), user)
  await Promise.all([told, stream])
}
/** Opens one of the ways to add a document, from the menu of that button on the Documents screen. */
export async function addDocument(page: Page, how: 'Upload a document' | 'Write a document' | 'Add an external reference' = 'Upload a document') {
  await page.getByRole('button', { name: 'Add document' }).click()
  await page.getByRole('menuitem', { name: how }).click()
}
/** Chooses a way to add something to a section, from the menu of the button in its heading (D118). */
export async function addTo(page: Page, title: string, how: 'Add a task' | 'Add a document' | 'Write a document' | 'Link an existing one') {
  await block(page, title).getByRole('button', { name: /^Add (task|document)$/ }).click()
  await page.getByRole('menuitem', { name: how }).click()
}
const typeField = (scope: Page | Locator) => scope.getByRole('combobox', { name: 'Type', exact: true }).or(scope.getByRole('textbox', { name: 'Type', exact: true })).first()
/** Chooses the type of a document, or names a new one. */
export async function chooseType(scope: Page | Locator, type: string) {
  const page = 'page' in scope ? scope.page() : scope
  await typeField(scope).click()
  const option = (name: string | RegExp) => page.getByRole('option', { name }).filter({ visible: true })
  await option('New type…').waitFor()
  const there = option(new RegExp(`^${type}$`, 'i'))
  if (await there.count()) return there.click()
  await option('New type…').click()
  await scope.getByLabel('Name of the new type').fill(type)
}
/** Picks from one of the searchable fields by typing. */
export async function pick(page: Page, label: string, search: string, option = search) {
  await page.getByRole('combobox', { name: label }).or(page.getByRole('textbox', { name: label })).first().fill(search)
  // The choices of a plain select are options too, but not visible ones.
  await page.getByRole('option', { name: new RegExp(option) }).filter({ visible: true }).first().click()
}
export const choose = (page: Page, group: string, option: string) =>
  page.getByRole('radiogroup', { name: group }).getByText(option, { exact: true }).click()

/** How well a text stands out from what is behind it. 4.5 or more is easy to read. */
export const contrast = (text: Locator) => text.evaluate((el) => {
  const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
  // From the page up to the text, so that what is see-through mixes with what is behind it.
  const over = (css: string) => {
    context.fillStyle = css
    context.fillRect(0, 0, 1, 1)
    const [r, g, b] = [...context.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number]
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const behind: Element[] = []
  for (let e: Element | null = el; e; e = e.parentElement) behind.unshift(e)
  const a = behind.map((e) => over(getComputedStyle(e).backgroundColor)).at(-1)!
  const b = over(getComputedStyle(el).color)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
})
