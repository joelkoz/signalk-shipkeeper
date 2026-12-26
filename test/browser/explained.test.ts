// What severity and priority mean, beside their labels (D90).
import { afterAll, beforeAll, expect, it } from 'vitest'
import { type App, type Size, expectNoSideScroll, startApp } from './app.js'
import { block, settles } from './helpers.js'
import type { Page } from './playwright.js'

let app: App
let task: string
let schedule: string
beforeAll(async () => {
  app = await startApp()
  const { create } = app.api
  const target = { kind: 'vessel' }
  task = await create('shipkeeperTasks', { target, title: 'Repack the leaking shaft', severity: 'major' })
  schedule = await create('shipkeeperDefinitions', { target, ownProcedure: { title: 'Wash the hull', calendar: { kind: 'elapsed', interval: 1, unit: 'month' } } })
})
afterAll(() => app?.close())

/** In the open dialog if there is one, since it covers the page. */
const icon = (page: Page, topic: string, inDialog = false) =>
  (inDialog ? page.getByRole('dialog') : page.getByRole('main')).getByRole('button', { name: `What ${topic} means` }).last()
const text = (page: Page) => page.getByRole('dialog').filter({ hasText: /^(Severity|Priority): / })
const SEVERITY = 'Fine for a day trip near home. Fix it before a long cruise.'
const PRIORITY = 'Your choice, whatever the severity.'

it.each<Size>(['phone', 'tablet', 'desktop'])('D90: explains severity and priority wherever they have a label, on a %s', async (size) => {
  const page = await app.open(`#/tasks/${task}`, { size })
  const goTo = (path: string) => page.evaluate((to) => void (location.hash = to), path)
  const press = (name: string) => page.getByRole('button', { name, exact: true }).first().click()
  const places: [string, () => Promise<unknown>][] = [
    ['task page', async () => page.getByRole('heading', { name: 'Repack the leaking shaft', level: 1 }).waitFor()],
    ['task form', async () => {
      await goTo(`#/tasks/new`)
      await page.getByRole('heading', { name: 'Add task' }).waitFor()
    }],
    ['new schedule', async () => {
      await goTo('#/schedules/new')
      await page.getByRole('heading', { name: 'Add a schedule' }).waitFor()
    }],
    ['schedule page', async () => {
      await goTo(`#/schedules/${schedule}`)
      await page.getByRole('heading', { name: 'Wash the hull', level: 1 }).waitFor()
    }],
    ['schedule settings', async () => block(page, 'Settings').getByRole('button', { name: 'Edit' }).click()],
    ['filters', async () => {
      await goTo(`#/tasks`)
      await page.reload()
      await press('Filters')
    }]
  ]
  for (const [place, go] of places) {
    await go()
    for (const [topic, meaning] of [['severity', SEVERITY], ['priority', PRIORITY]] as const) {
      const button = icon(page, topic, place === 'schedule settings' || place === 'filters')
      if (size === 'phone') await button.tap()
      else await button.click()
      await text(page).getByText(meaning).waitFor()
      expect(await text(page).count(), place).toBe(1)
      await expectNoSideScroll(page)
      // Beside its label, with the text right above or below it. All of them move while what is above them still arrives.
      const [mark, label] = [button.locator('svg'), button.locator('xpath=..')]
      const apart = async () => {
        const [a, b] = [(await mark.boundingBox())!, (await label.boundingBox())!]
        return Math.abs(a.y + a.height / 2 - b.y - b.height / 2)
      }
      await expect.poll(apart, { message: `${place}: icon` }).toBeLessThan(3)
      const gap = async () => {
        const [{ y, height }, a] = [(await text(page).boundingBox())!, (await mark.boundingBox())!]
        return Math.max(y - a.y - a.height, a.y - y - height)
      }
      await settles(async () => (await gap()) >= 0 && (await gap()) < 30).toBe(true)
      const box = (await text(page).boundingBox())!
      expect(box.x, place).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width, place).toBeLessThanOrEqual(page.viewportSize()!.width)
      // A second tap puts it away.
      if (size === 'phone') await button.tap()
      else await button.click()
      await text(page).waitFor({ state: 'hidden' })
      if (size === 'desktop') await page.mouse.move(0, 0)
    }
  }
  await page.context().close()
})

it('D90: opens under the mouse and from the keyboard, and Escape leaves the dialog open', async () => {
  const page = await app.open(`#/schedules/${schedule}`)
  await block(page, 'Settings').getByRole('button', { name: 'Edit' }).click()
  const form = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Schedule settings' }) })
  const severity = form.getByLabel('Severity', { exact: true }).first()
  // The icon has not changed what the field and its choices are called.
  await severity.click()
  await page.getByRole('listbox', { name: 'Severity' }).getByRole('option', { name: 'Major' }).click()
  /** The form holds a change, so an Escape that reached it would ask about discarding it. */
  const escapes = async () => {
    await page.keyboard.press('Escape')
    await text(page).waitFor({ state: 'hidden' })
    await page.waitForTimeout(200)
    expect(await page.getByText('Discard your entries?').count()).toBe(0)
    expect(await severity.inputValue()).toBe('Major')
  }

  // Resting on it, with the focus still in the field.
  await icon(page, 'severity', true).hover()
  await text(page).getByText(SEVERITY).hover()
  await page.waitForTimeout(400)
  expect(await text(page).count()).toBe(1)
  await escapes()
  await page.mouse.move(0, 0)
  await icon(page, 'severity', true).hover()
  await text(page).getByText(SEVERITY).waitFor()
  await page.mouse.move(0, 0)
  await text(page).waitFor({ state: 'hidden' })

  // Clicked, and Safari puts the focus nowhere near it.
  await icon(page, 'severity', true).click()
  await text(page).getByText(SEVERITY).waitFor()
  await settles(() => icon(page, 'severity', true).evaluate((b) => b === document.activeElement)).toBe(true)
  // The other one takes its place.
  await page.mouse.move(0, 0)
  await icon(page, 'priority', true).hover()
  await text(page).getByText(PRIORITY).waitFor()
  await settles(() => text(page).count()).toBe(1)
  await escapes()
  await page.mouse.move(0, 0)

  await icon(page, 'priority', true).focus()
  await page.keyboard.press('Enter')
  await text(page).getByText(PRIORITY).waitFor()
  await escapes()
  expect(await icon(page, 'priority', true).evaluate((b) => b === document.activeElement)).toBe(true)
  // Going on to the field puts it away.
  await page.keyboard.press('Enter')
  await text(page).getByText(PRIORITY).waitFor()
  await page.keyboard.press('Tab')
  await text(page).waitFor({ state: 'hidden' })
  // With none open, Escape is the dialog's again.
  await page.keyboard.press('Escape')
  await page.getByText('Discard your entries?').waitFor()
  await page.context().close()
})

it('D90: keeps out of the way of a mouse that is going somewhere else', async () => {
  const page = await app.open('#/tasks')
  // It opens by itself once the list is there, and takes the focus from what is open by then.
  await page.getByRole('heading', { name: 'Repack the leaking shaft', level: 1 }).waitFor()
  await page.getByRole('button', { name: 'Filters', exact: true }).click()
  const mark = (await icon(page, 'severity', true).locator('svg').boundingBox())!
  const [x, y] = [mark.x + mark.width / 2, mark.y + mark.height / 2]
  // Through the icon and on to the field.
  await page.mouse.move(x, y - 40)
  await page.mouse.move(x, y + 35, { steps: 6 })
  await page.waitForTimeout(500)
  expect(await text(page).count()).toBe(0)
  await page.mouse.click(x, y + 35)
  await page.getByRole('option', { name: 'Major' }).waitFor()
  await page.keyboard.press('Escape')
  // Filters closes without asking, so it would be gone.
  await icon(page, 'severity', true).hover()
  await text(page).getByText(SEVERITY).waitFor()
  await page.keyboard.press('Escape')
  await text(page).waitFor({ state: 'hidden' })
  await page.waitForTimeout(200)
  expect(await page.getByRole('dialog').count()).toBe(1)
  await page.context().close()
})

it('D90: is read by a screen reader along with the icon', async () => {
  const page = await app.open(`#/tasks/${task}`)
  const read = await icon(page, 'severity').evaluate((b) => document.getElementById(b.getAttribute('aria-describedby')!)!.textContent)
  expect(read).toContain('Severity: what could happen if this is left undone?')
  expect(read).toContain(SEVERITY)
  await page.context().close()
})
