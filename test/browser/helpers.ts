import { join } from 'node:path'
import type { User } from '../integration/server.js'
import type { App } from './app.js'
import { type Page, expect } from './playwright.js'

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
/** Picks from one of the searchable fields by typing. */
export async function pick(page: Page, label: string, search: string, option = search) {
  await page.getByRole('combobox', { name: label }).or(page.getByRole('textbox', { name: label })).first().fill(search)
  // The choices of a plain select are options too, but not visible ones.
  await page.getByRole('option', { name: new RegExp(option) }).filter({ visible: true }).first().click()
}
export const choose = (page: Page, group: string, option: string) =>
  page.getByRole('radiogroup', { name: group }).getByText(option, { exact: true }).click()
