import { join } from 'node:path'
import { type Page, expect } from './playwright.js'

/** Keeps a picture when SHOTS_DIR is set. */
export async function shot(page: Page, name: string, fullPage = false) {
  if (process.env.SHOTS_DIR) await page.screenshot({ path: join(process.env.SHOTS_DIR, `${name}.png`), fullPage })
}

/** A titled block, such as the dashboard's "Overdue". Its name starts with the title. */
export const block = (page: Page, title: string) => page.getByRole('region', { name: new RegExp(`^${title}`) })
/** Task IDs linked from a list, in order and without repeats. */
export const taskIds = (page: Page, scope = 'main') =>
  page.locator(`${scope} a[href*="#/work/"]`).evaluateAll((links) => [
    ...new Set(links.flatMap((a) => /#\/work\/([0-9a-f-]{36})/.exec((a as HTMLAnchorElement).getAttribute('href')!)?.[1] ?? []))
  ])
/** Waits until a value settles on what is expected. */
export const settles = (read: () => unknown) => expect.poll(read, { timeout: 10_000 })
/** Picks from one of the searchable fields by typing. */
export async function pick(page: Page, label: string, search: string, option = search) {
  await page.getByRole('combobox', { name: label }).or(page.getByRole('textbox', { name: label })).first().fill(search)
  await page.getByRole('option', { name: new RegExp(option) }).first().click()
}
export const choose = (page: Page, group: string, option: string) =>
  page.getByRole('radiogroup', { name: group }).getByText(option, { exact: true }).click()
