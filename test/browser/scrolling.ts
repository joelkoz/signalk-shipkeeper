// Shared by the tests of lists that load as they are scrolled (D94).
import type { App, Size } from './app.js'
import { settles } from './helpers.js'
import type { Page } from './playwright.js'

export const rows = (page: Page) => page.locator('[data-entry]')
/** The IDs of the entries, in order. */
export const listed = (page: Page) => rows(page).evaluateAll((all) => all.map((e) => e.getAttribute('data-entry')!))
export const row = (page: Page, id: string) => page.locator(`[data-entry="${id}"]`)
/** Scrolls what scrolls the list: its entries, or the page on a phone. */
export const scroller = (page: Page, act: 'end' | 'place' | number) => page.evaluate((act) => {
  const e = document.querySelector('[data-list-fixed] [data-list-body]') ?? document.scrollingElement!
  if (act === 'end') e.scrollTop = e.scrollHeight
  else if (act !== 'place') e.scrollTop = act
  return Math.round(e.scrollTop)
}, act)
export async function toEnd(page: Page, count: number) {
  await settles(async () => (await scroller(page, 'end'), rows(page).count())).toBe(count)
}
export const at = (page: Page, id: string) => row(page, id).evaluate((e) => Math.round(e.getBoundingClientRect().top))
/** A list by itself, at every size but the widest. */
export async function openList(app: App, size: Size, path: string) {
  const page = await app.open(size === 'tablet' ? '#/' : path, { size })
  if (size === 'tablet') {
    await page.getByRole('button', { name: 'Expand' }).click()
    await page.goto(`${page.url().split('#')[0]}${path}`)
    await page.locator('[data-list-alone]').waitFor()
  }
  await rows(page).first().waitFor()
  return page
}
/** The parts of a list asked for from now on, as page × size. */
export function asked(page: Page, address: string) {
  const parts: string[] = []
  page.on('request', (r) => {
    const { pathname, searchParams: s } = new URL(r.url())
    if (pathname.endsWith(`/signalk-shipkeeper/${address}`) && s.get('pageSize') !== '1') parts.push(`${s.get('page')}×${s.get('pageSize')}`)
  })
  return parts
}
