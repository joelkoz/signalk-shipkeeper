import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { type App, SIZES, expectNoSideScroll, startApp } from './app.js'
import { block, pick, settles } from './helpers.js'
import type { Page } from './playwright.js'

const vessel = { kind: 'vessel' }

describe('with security on', () => {
  let app: App
  let id: string
  beforeAll(async () => {
    // Fourteen hours ahead of UTC and eleven behind never share a date (D68).
    app = await startApp({ env: { TZ: 'Pacific/Kiritimati' } })
    id = await app.api.create('shipkeeperTasks', { title: 'Service the windlass', target: vessel, due: { date: app.api.day() }, notes: 'First' })
  })
  afterAll(() => app?.close())

  it('sends a guest to the Signal K login page and back', async () => {
    const page = await app.open(`#/tasks/${id}`, { as: null })
    const href = await page.getByRole('link', { name: 'Sign in' }).getAttribute('href')
    expect(href).toBe(`/admin/#/login?redirect=${encodeURIComponent(`/signalk-shipkeeper/#/tasks/${id}`)}`)
    // Guests may not even look here.
    await page.getByRole('button', { name: 'Account', exact: true }).click()
    const account = page.getByRole('dialog', { name: 'Account' })
    await account.getByText('Sign in to view records.').waitFor()
    expect(await account.getByRole('link', { name: 'Sign in' }).getAttribute('href')).toBe(href)
    await app.signIn(page.context(), 'writer')
    await page.getByRole('heading', { name: 'Service the windlass' }).waitFor()
    await page.context().close()
  })

  it('hides every change from a read-only user', async () => {
    const page = await app.open(`#/tasks/${id}`, { as: 'reader' })
    await page.getByRole('heading', { name: 'Service the windlass' }).waitFor()
    for (const name of ['Complete', 'Edit', 'More', 'Add step']) expect(await page.getByRole('button', { name, exact: true }).or(page.getByRole('link', { name, exact: true })).count()).toBe(0)
    await page.getByRole('link', { name: 'Dashboard' }).click()
    await block(page, 'Due now').getByRole('link', { name: 'Due now 1' }).waitFor()
    expect(await page.getByRole('link', { name: 'Add task' }).count()).toBe(0)
    await page.context().close()
  })

  it('D68: uses the date aboard and says when it differs', async () => {
    const page = await app.open(`#/tasks/${id}`, { timezone: 'Pacific/Pago_Pago' })
    await page.getByText(/due today/).first().waitFor()
    await page.getByRole('button', { name: 'Complete' }).click()
    expect(await page.getByLabel('Service date', { exact: true }).inputValue()).toBe(app.api.day())
    await page.getByText(/Today aboard is .*Pacific\/Kiritimati/).waitFor()
    await page.context().close()
  })

  it('keeps a draft when the account changes, and asks before saving it', async () => {
    const page = await app.open(`#/tasks/${id}/edit`)
    await page.getByLabel('Notes').fill('Written by writer')
    await app.signIn(page.context(), 'second')
    await page.getByText('second is signed in now').waitFor()
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    const question = page.getByRole('dialog', { name: 'Save under a different account?' })
    await question.getByText('You started this as writer. It will be saved as second.').waitFor()
    await question.getByRole('button', { name: 'Cancel' }).click()
    await settles(() => question.count()).toBe(0)
    expect((await app.api.read('shipkeeperTasks', id)).notes).toBe('First')
    expect(await page.getByLabel('Notes').inputValue()).toBe('Written by writer')
    // Signed out altogether, the entries still wait behind the sign-in page.
    await app.signIn(page.context(), null)
    await page.getByRole('heading', { name: 'Sign in to ShipKeeper' }).waitFor()
    await app.signIn(page.context(), 'second')
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await question.getByRole('button', { name: 'Save as second' }).click()
    await page.getByText('Task saved.').waitFor()
    expect((await app.api.read('shipkeeperTasks', id)).notes).toBe('Written by writer')
    await page.context().close()
  })

  it('D53: keeps a draft across resizing and asks about a change made elsewhere', async () => {
    const page = await app.open(`#/tasks/${id}/edit`, { size: 'phone' })
    const notes = page.getByLabel('Notes')
    await notes.fill('My notes')
    for (const size of [{ width: 844, height: 390 }, SIZES.desktop, SIZES.tablet, SIZES.phone]) {
      await page.setViewportSize(size)
      expect(await notes.inputValue()).toBe('My notes')
    }
    await app.api.edit('shipkeeperTasks', id, { priority: 'high', notes: 'Their notes' })
    await page.getByText('This was changed elsewhere').waitFor()
    expect(await notes.inputValue()).toBe('My notes')
    expect(await page.getByRole('button', { name: 'Save', exact: true }).isDisabled()).toBe(true)
    await page.getByRole('button', { name: 'Keep my edits' }).click()
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    await page.getByText('Task saved.').waitFor()
    // Their other change survives.
    expect(await app.api.read('shipkeeperTasks', id)).toMatchObject({ notes: 'My notes', priority: 'high' })
    await page.context().close()
  })

  it('shows a server refusal beside its field and focuses it', async () => {
    const page = await app.open('#/tasks/new')
    await page.getByLabel('Title').fill('Too early')
    await pick(page, 'For', 'vessel', 'Vessel')
    // The browser accepts this year, and the server does not.
    await page.getByLabel('Due date').fill('1066-01-01')
    await page.getByRole('button', { name: 'Add task' }).click()
    await page.getByText('Enter a valid date as YYYY-MM-DD').waitFor()
    await settles(() => page.evaluate(() => document.activeElement?.getAttribute('type'))).toBe('date')
    expect(await page.getByLabel('Title').inputValue()).toBe('Too early')
    await page.context().close()
  })

  it('stays where the person went when a save finishes after they left', async () => {
    const page = await app.open('#/tasks/new')
    await page.getByLabel('Title').fill('Saved behind my back')
    await pick(page, 'For', 'vessel', 'Vessel')
    let release = () => {}
    const held = new Promise<void>((done) => (release = done))
    await page.route('**/resources/shipkeeperTasks/*', async (route) => {
      if (route.request().method() === 'PUT') await held
      await route.continue()
    })
    page.on('dialog', (question) => void question.accept())
    await page.getByRole('button', { name: 'Add task' }).click()
    await page.getByRole('link', { name: 'Dashboard' }).click()
    await page.getByRole('heading', { name: 'Dashboard' }).waitFor()
    release()
    await page.getByText('Your earlier change was saved.').waitFor()
    expect(await page.getByRole('heading', { level: 1 }).innerText()).toBe('Dashboard')
    await page.context().close()
  })

  it('never closes a dialog with entries in it without asking', async () => {
    const page = await app.open(`#/tasks/${id}`)
    await page.getByRole('button', { name: 'Complete' }).click()
    const dialog = page.getByRole('dialog', { name: 'Complete task' })
    const question = page.getByRole('dialog', { name: 'Discard your entries?' })
    await page.getByRole('button', { name: 'More details' }).click()
    const notes = dialog.getByLabel('Notes')
    await notes.fill('Half an hour of typing')
    await page.mouse.click(5, 5)
    const routes = [() => page.keyboard.press('Escape'), () => dialog.getByRole('button', { name: 'Close' }).click(), () => dialog.getByRole('button', { name: 'Cancel', exact: true }).click()]
    for (const leave of routes) {
      await leave()
      await question.waitFor()
      // Escape answers the question, and does not reach the dialog behind it.
      await page.keyboard.press('Escape')
      await settles(() => question.count()).toBe(0)
      expect(await notes.inputValue()).toBe('Half an hour of typing')
    }
    await page.keyboard.press('Escape')
    await question.getByRole('button', { name: 'Discard' }).click()
    await settles(() => dialog.count()).toBe(0)
    await page.context().close()
  })

  it('signs in from another tab while a dialog or form holds entries', async () => {
    const page = await app.open(`#/tasks/${id}`)
    await page.getByRole('button', { name: 'Complete' }).click()
    await page.getByRole('button', { name: 'More details' }).click()
    const notes = page.getByRole('dialog').getByLabel('Notes')
    await notes.fill('Typed before the session ended')
    await app.signIn(page.context(), null)
    const inDialog = page.getByRole('dialog').getByRole('link', { name: 'Sign in' })
    const [login] = await Promise.all([page.context().waitForEvent('page'), inDialog.click()])
    await settles(() => login.url()).toContain('/admin/')
    await login.close()
    await app.signIn(page.context(), 'writer')
    await settles(() => page.getByText('You are signed out now').count()).toBe(0)
    expect(await notes.inputValue()).toBe('Typed before the session ended')
    await page.context().close()

    const form = await app.open(`#/tasks/${id}/edit`)
    await form.getByLabel('Notes').fill('A draft')
    await app.signIn(form.context(), null)
    const cover = form.getByRole('main').getByRole('link', { name: 'Sign in' }).first()
    const [second] = await Promise.all([form.context().waitForEvent('page'), cover.click()])
    await second.close()
    await app.signIn(form.context(), 'writer')
    await form.getByRole('button', { name: 'Save', exact: true }).waitFor()
    expect(await form.getByLabel('Notes').inputValue()).toBe('A draft')
    await form.context().close()
  })

  it('says what failed when a form cannot load, and tries again', async () => {
    const page = await app.open('#/more')
    // Refused until the button is pressed, because the form also asks again by itself.
    const pressed = () => page.evaluate(() => document.documentElement.dataset.pressed === 'yes')
    await page.route('**/resources/shipkeeperMeters*', async (route) => ((await pressed()) ? route.continue() : route.fulfill({ status: 403, body: '{}' })))
    await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/tasks/new`)
    await page.getByText('Could not load the form').waitFor()
    await page.evaluate(() => document.addEventListener('click', () => void (document.documentElement.dataset.pressed = 'yes'), { capture: true, once: true }))
    await page.getByRole('button', { name: 'Try again' }).click()
    await page.getByLabel('Title').waitFor()
    await page.context().close()
  })

  it('completes a task with the keyboard alone', async () => {
    const task = await app.api.create('shipkeeperTasks', { title: 'Keyboard only', target: vessel })
    const page = await app.open('#/tasks?all=true')
    await page.getByRole('link', { name: 'Keyboard only' }).waitFor()
    // Just after Tab leaves a date field, the dialog corrects the focus. Tabs a millisecond apart would overtake that.
    const focused = () => page.evaluate(() => new Promise<string | undefined>((done) => setTimeout(() => done(document.activeElement?.textContent?.trim()))))
    // A row of the list starts with its title.
    const tabTo = async (text: string) => {
      for (let i = 0; i < 60 && !(await focused())?.startsWith(text); i++) await page.keyboard.press('Tab')
      expect(await focused()).toMatch(new RegExp(`^${text}`))
    }
    await tabTo('Keyboard only')
    await page.keyboard.press('Enter')
    await page.getByRole('heading', { name: 'Keyboard only' }).waitFor()
    await tabTo('Complete')
    await page.keyboard.press('Enter')
    await page.getByRole('dialog').waitFor()
    await tabTo('Confirm completion')
    await page.keyboard.press('Enter')
    await page.getByText('Service recorded.').waitFor()
    expect((await app.api.read('shipkeeperTasks', task)).state).toBe('completed')
    await page.context().close()
  })

  it('D53: fits 320 px with touch targets of at least 44 px', async () => {
    const party = await app.api.create('shipkeeperParties', { kind: 'person', displayName: 'Sam Rivera' })
    await app.api.edit('shipkeeperTasks', id, { assigneeId: party, severity: 'minor' })
    await app.api.create('shipkeeperDocuments', { title: 'Manual', type: 'manual', sourceKind: 'external', locator: 'Shelf' })
    const schedule = await app.api.create('shipkeeperDefinitions', { target: vessel, ownProcedure: { title: 'Wash down', calendar: { kind: 'elapsed', interval: 1, unit: 'day' } } })
    await app.api.ok('setScheduleBaseline', { definitionId: schedule, expectedRevision: 1, choice: 'baseline', date: app.api.day(-3) })
    const { task } = await app.api.ok('createNextOccurrence', { definitionId: schedule })
    const click = (name: string) => (page: Page) => page.getByRole('button', { name, exact: true }).click()
    const SCREENS: [path: string, open?: (page: Page) => Promise<unknown>][] = [
      ['#/'], ['#/tasks?all=true&status=due'], [`#/tasks/${id}`], [`#/tasks/${id}/edit`], ['#/tasks/new'], ['#/more'],
      ['#/tasks?status=due', click('Filters (1)')],
      [`#/tasks/${task.id}`, async (page) => {
        await click('Complete')(page)
        await click('More details')(page)
        await pick(page, 'Documents', 'Manual')
      }],
      [`#/tasks/${task.id}`, async (page) => {
        await click('More')(page)
        await page.getByRole('menuitem', { name: 'Cancel task…' }).click()
        await page.getByRole('radio', { name: 'Skip this one' }).waitFor()
      }]
    ]
    for (const [path, open] of SCREENS) {
      const page = await app.open(path, { size: 'phone' })
      await page.setViewportSize({ width: 320, height: 640 })
      await page.getByRole('heading', { level: 1 }).waitFor()
      await settles(() => page.getByRole('status', { name: /^Loading/ }).count()).toBe(0)
      await open?.(page)
      await expectNoSideScroll(page)
      const small = await page.evaluate(() =>
        [...(document.querySelector('[role=dialog]') ?? document.body).querySelectorAll<HTMLElement>('button, input, select, textarea, nav a')]
          .filter((e) => e.getClientRects().length && getComputedStyle(e).visibility === 'visible')
          // A label passes its touch on, so it counts for the control it names.
          .map((e) => ({ e, label: e.matches('[type=radio], [type=checkbox]') ? document.querySelector<HTMLElement>(`label[for="${e.id}"]`) : null }))
          .map(({ e, label }) => ({ text: `${e.tagName} ${label?.textContent || e.textContent || e.getAttribute('aria-label') || e.id}`, box: (label ?? e).getBoundingClientRect() }))
          .filter(({ box }) => box.width > 0 && (box.height < 43.5 || box.width < 43.5))
          .map(({ text, box }) => `${text}: ${box.width}x${box.height}`)
      )
      expect(small, path).toEqual([])
      await page.context().close()
    }
  })

  it('opens every destination, and reloads a deep link', async () => {
    const page = await app.open()
    for (const name of ['Tasks', 'Upcoming', 'Equipment', 'Schedules', 'History', 'Incidents', 'Documents', 'People', 'Settings', 'Dashboard']) {
      await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name, exact: true }).click()
      // Beside a record, the list's title is a level below the record's.
      await page.getByRole('heading', { name, exact: true }).first().waitFor()
    }
    await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/tasks?status=due`)
    await page.reload()
    await page.getByRole('button', { name: 'Remove filter: Due now' }).waitFor()
    await page.context().close()
  })

  it('D68: says when it last heard from the boat, by the time aboard', async () => {
    const page = await app.open(`#/tasks/${id}`)
    // Both this and the time aboard need the vessel's time zone. On a slow machine the heading is there before the
    // server has given it, and a page that has read nothing has no time to give.
    await page.getByText(/due today|overdue/).first().waitFor()
    const at = (ago = 0) => new Intl.DateTimeFormat('en-US', { timeStyle: 'short', timeZone: 'Pacific/Kiritimati' }).format(Date.now() - ago).replace(/\s/g, ' ')
    // It was last heard some seconds ago, which may have been in the minute before.
    const before = `${at(60_000)}|${at()}`
    await app.signalk.stop()
    const notice = page.getByText('Not connected to the boat.').locator('..')
    await notice.waitFor()
    await settles(async () => (await notice.innerText()).replace(/\s/g, ' ')).toMatch(new RegExp(`last updated (${before}|${at()})`))
    await app.signalk.start()
    await page.context().close()
  }, 120_000)
})

describe('with security off', () => {
  let app: App
  beforeAll(async () => void (app = await startApp({ secure: false })))
  afterAll(() => app?.close())

  it('shares access without naming anyone, and keeps preferences in the browser', async () => {
    const page = await app.open('#/tasks/new')
    await page.getByLabel('Title').fill('Shared task')
    await pick(page, 'For', 'vessel', 'Vessel')
    await page.getByRole('button', { name: 'Add task' }).click()
    await page.getByRole('button', { name: 'Complete' }).click()
    await page.getByRole('button', { name: 'Confirm completion' }).click()
    await page.getByRole('heading', { name: 'Completed' }).waitFor()
    const { items } = await app.api.ok('listServiceHistory')
    expect(items[0].task.completion.recorderId).toBeNull()
    await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/tasks?all=true`)
    await page.getByRole('combobox', { name: 'Sort' }).selectOption('due')
    await page.reload()
    await settles(() => page.getByRole('combobox', { name: 'Sort' }).inputValue()).toBe('due')
    const other = await app.open('#/tasks?all=true')
    await settles(() => other.getByRole('combobox', { name: 'Sort' }).inputValue()).toBe('priority')
    await other.context().close()
    // There is nobody to sign in as.
    const link = page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Account', exact: true })
    expect(await link.innerText()).toBe('Account')
    await link.click()
    const account = page.getByRole('dialog', { name: 'Account' })
    await account.getByText('Signal K security is off, so anyone aboard can make changes.').waitFor()
    expect(await account.getByRole('link').count()).toBe(0)
    await settles(() => account.evaluate((e) => e === document.activeElement)).toBe(true)
    await page.keyboard.press('Escape')
    await account.waitFor({ state: 'hidden' })
    await page.context().close()
  })
})
