// What the app says and sends when a save is interrupted (D01). "Not saved" is
// a promise, and nothing may leave after the person has.
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { type App, HOUR, startApp } from './app.js'
import { pick, settles } from './helpers.js'
import type { Page } from './playwright.js'

let app: App
let id: string
beforeAll(async () => void (app = await startApp()))
afterAll(() => app?.close())
beforeEach(async () => {
  id = await app.api.create('shipkeeperTasks', { title: 'Grease the steering', target: { kind: 'vessel' } })
})

const state = async () => (await app.api.read('shipkeeperTasks', id)).state
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Complete task' })
const question = (page: Page, name: string) => page.getByRole('dialog', { name })
const gate = () => {
  let open = () => {}
  const opened = new Promise<void>((done) => (open = done))
  return { open, opened }
}
async function completing(options: Parameters<App['open']>[1] & { notes?: string } = {}) {
  const page = await app.open(`#/tasks/${id}`, options)
  await page.getByRole('button', { name: 'Complete' }).click()
  if (options.notes) {
    await page.getByRole('button', { name: 'More details' }).click()
    await dialog(page).getByLabel('Notes').fill(options.notes)
  }
  const sent: string[] = []
  page.on('request', (r) => void (r.url().endsWith('/complete') && sent.push(r.postDataJSON().requestId)))
  return { page, sent }
}
const confirm = (page: Page) => page.getByRole('button', { name: 'Confirm completion' }).click()
/** Makes the page ask who is signed in, and holds back the answer. */
async function holdIdentity(page: Page, user: 'writer' | 'second' = 'writer') {
  const answer = gate()
  const asked = gate()
  await page.route('**/skServer/loginStatus', async (route) => {
    asked.open()
    await answer.opened
    await route.continue()
  })
  await app.signIn(page.context(), user)
  // A login renews the cookie that prompts the question.
  await page.context().addCookies([{ name: 'skLoginInfo', value: encodeURIComponent(JSON.stringify({ status: 'loggedIn', user, renewed: true })), url: app.signalk.origin, sameSite: 'Strict' }])
  return { release: answer.open, asked: asked.opened }
}

it('1: never calls a saved task "Not saved" because the stream broke at the same moment', async () => {
  const page = await app.open('#/more')
  const streams: { close(): Promise<void> }[] = []
  const hold = gate()
  const again = gate()
  await page.routeWebSocket(/\/signalk\/v1\/stream/, async (socket) => {
    // The first stream works. The next stays connecting.
    if (streams.length) {
      again.open()
      await hold.opened
    }
    socket.connectToServer()
    streams.push(socket)
  })
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/tasks/${id}`)
  await page.reload()
  await settles(() => streams.length).toBe(1)
  await page.getByRole('button', { name: 'Complete' }).click()
  const status = gate()
  await page.route('**/signalk-shipkeeper/status', async (route) => (await status.opened, route.continue()))
  let drop = true
  await page.route('**/complete', async (route) => {
    if (!drop) return route.continue()
    drop = false
    await route.fetch()
    await streams[0]!.close()
    await again.opened
    await route.abort()
  })
  await confirm(page)
  await page.getByText('Not confirmed yet').waitFor()
  expect(await page.getByText('Not saved').count()).toBe(0)
  status.open()
  hold.open()
  await page.getByText('Service recorded.').waitFor()
  expect(await state()).toBe('completed')
  await page.context().close()
})

it('2: sends nothing after the person discarded it, though a session check held it up', async () => {
  const { page, sent } = await completing({ notes: 'Second thoughts' })
  const { release, asked } = await holdIdentity(page)
  await confirm(page)
  await asked
  await dialog(page).getByRole('button', { name: 'Cancel', exact: true }).click()
  await question(page, 'Discard your entries?').getByRole('button', { name: 'Discard' }).click()
  await settles(() => dialog(page).count()).toBe(0)
  const answered = page.waitForResponse('**/skServer/loginStatus')
  release()
  await answered
  // Saving something else afterwards proves the page is past the point of sending.
  await page.getByRole('link', { name: 'Edit' }).click()
  await page.getByLabel('Notes').fill('Still to do')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByText('Task saved.').waitFor()
  expect([sent, await state()]).toEqual([[], 'pending'])
  await page.context().close()
})

it('2: can save again at once after a held-up save was called off', async () => {
  const { page, sent } = await completing({ notes: 'Kept' })
  const { release, asked } = await holdIdentity(page)
  await confirm(page)
  await asked
  await dialog(page).getByRole('button', { name: 'Cancel', exact: true }).click()
  await question(page, 'Discard your entries?').getByRole('button', { name: 'Keep editing' }).click()
  const button = page.getByRole('button', { name: 'Confirm completion' })
  await settles(() => button.isEnabled()).toBe(true)
  await confirm(page)
  release()
  await page.getByText('Service recorded.').waitFor()
  expect(sent).toHaveLength(1)
  expect((await app.api.read('shipkeeperTasks', id)).completion.notes).toBe('Kept')
  await page.context().close()
})

it('2: says so when closing a dialog with nothing typed calls off its save', async () => {
  const { page, sent } = await completing()
  const { release, asked } = await holdIdentity(page)
  await confirm(page)
  await asked
  await dialog(page).getByRole('button', { name: 'Close' }).click()
  await page.getByText('You closed this before it was sent.').waitFor()
  release()
  await settles(() => dialog(page).count()).toBe(0)
  // The message stays, and leaves the button free.
  await page.getByRole('button', { name: 'Complete' }).click()
  await confirm(page)
  await page.getByText('Service recorded.').waitFor()
  expect(sent).toHaveLength(1)
  await page.context().close()
})

it('2: says so when the person leaves the page before anything was sent', async () => {
  const page = await app.open('#/tasks/new')
  await page.getByLabel('Title').fill('Left behind')
  await pick(page, 'For', 'vessel', 'Vessel')
  const { release, asked } = await holdIdentity(page)
  page.on('dialog', (native) => void native.accept())
  await page.getByRole('button', { name: 'Add task' }).click()
  await asked
  await page.getByRole('link', { name: 'Dashboard' }).click()
  await page.getByRole('heading', { name: 'Dashboard' }).waitFor()
  release()
  await page.getByText('You left before your change was sent. It was not saved.').waitFor()
  expect(Object.values(await app.api.list('shipkeeperTasks')).filter((t) => t.title === 'Left behind')).toEqual([])
  await page.context().close()
})

it('7: leaves a question standing, and the dialog working, when the account turns out to have changed', async () => {
  const { page, sent } = await completing({ notes: 'Keep these' })
  const { release, asked } = await holdIdentity(page, 'second')
  await confirm(page)
  await asked
  await dialog(page).getByRole('button', { name: 'Cancel', exact: true }).click()
  await question(page, 'Discard your entries?').waitFor()
  release()
  await dialog(page).getByText('second is signed in now').waitFor()
  await question(page, 'Discard your entries?').getByRole('button', { name: 'Keep editing' }).click()
  expect(await dialog(page).getByLabel('Notes').inputValue()).toBe('Keep these')
  expect(sent).toEqual([])
  // Both the dialog and the form still answer.
  await confirm(page)
  await question(page, 'Save under a different account?').getByRole('button', { name: 'Cancel' }).click()
  await dialog(page).getByRole('button', { name: 'Close' }).click()
  await question(page, 'Discard your entries?').getByRole('button', { name: 'Discard' }).click()
  await settles(() => dialog(page).count()).toBe(0)
  expect(await state()).toBe('pending')
  await page.context().close()
})

it('7: answers no to a question when the page is left, and never asks it again elsewhere', async () => {
  const page = await app.open('#/more')
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Tasks', exact: true }).click()
  await page.evaluate((to) => void (window.location.hash = to), `#/tasks/${id}/edit`)
  await page.getByLabel('Notes').fill('Never sent')
  page.on('dialog', (native) => void native.accept())
  await app.signIn(page.context(), 'second')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  const ask = question(page, 'Save under a different account?')
  await ask.waitFor()
  await page.goBack()
  await settles(() => ask.count()).toBe(0)
  await page.getByText('It was not saved.').waitFor()
  expect((await app.api.read('shipkeeperTasks', id)).notes).toBeNull()
  await page.context().close()
})

it('13: asks again when a third account signs in while the question is open', async () => {
  const { page, sent } = await completing()
  await app.signIn(page.context(), 'second')
  await confirm(page)
  const ask = question(page, 'Save under a different account?')
  await ask.getByText('It will be saved as second.').waitFor()
  await app.signIn(page.context(), 'admin')
  await page.getByRole('button', { name: 'Account: admin', includeHidden: true }).waitFor({ state: 'attached' })
  await ask.getByRole('button', { name: 'Save as second' }).click()
  await ask.getByText('It will be saved as admin.').waitFor()
  expect(sent).toEqual([])
  await ask.getByRole('button', { name: 'Save as admin' }).click()
  await page.getByText('Service recorded.').waitFor()
  expect((await app.api.read('shipkeeperTasks', id)).completion.recorderId).toBe('admin')
  await page.context().close()
})

it('8: checks first when an unconfirmed new record is saved again', async () => {
  const page = await app.open('#/tasks/new')
  await page.getByLabel('Title').fill('Saved the first time')
  await pick(page, 'For', 'vessel', 'Vessel')
  let puts = 0
  await page.route('**/resources/shipkeeperTasks/*', async (route) => {
    if (route.request().method() !== 'PUT') return route.continue()
    puts++
    await route.fetch()
    // Another account signs in, so the page may not repeat anything to find out.
    await app.signIn(page.context(), 'second')
    await route.abort()
  })
  await page.getByRole('button', { name: 'Add task' }).click()
  await page.getByRole('alert').filter({ hasText: 'Not confirmed' }).waitFor()
  expect(await page.getByText('Not saved').count()).toBe(0)
  await app.signIn(page.context(), 'writer')
  await page.getByRole('button', { name: 'Account: writer' }).waitFor()
  await page.getByRole('button', { name: 'Add task' }).click()
  await page.getByRole('heading', { name: 'Saved the first time' }).waitFor()
  expect(puts).toBe(1)
  await page.context().close()
})

it('says that nothing was sent when nobody can say who is signed in', async () => {
  const { page, sent } = await completing({ notes: 'Still here' })
  await page.route('**/skServer/loginStatus', (route) => route.abort())
  await page.context().addCookies([{ name: 'skLoginInfo', value: 'renewed', url: app.signalk.origin, sameSite: 'Strict' }])
  await confirm(page)
  const notice = page.getByRole('alert').filter({ hasText: 'Not saved' })
  await notice.getByText('The boat did not answer. Nothing was sent, and your entries are still here.').waitFor()
  expect([sent, await state()]).toEqual([[], 'pending'])
  await page.context().close()
})

it('16: asks what an amount means when the language of the browser leaves it open', async () => {
  const { create, ok } = app.api
  const meterId = await create('shipkeeperMeters', { displayName: 'Generator', quantity: { kind: 'runtime' }, sourceMode: 'manual' })
  const definitionId = await create('shipkeeperDefinitions', { target: { kind: 'vessel' }, meterId, ownProcedure: { title: 'Oil', usage: { quantity: { kind: 'runtime' }, interval: 100 * HOUR } } })
  await ok('setScheduleBaseline', { definitionId, expectedRevision: 1, choice: 'baseline', cumulativeReading: 0 })
  const { task } = await ok('createNextOccurrence', { definitionId })
  id = task.id
  const { page, sent } = await completing({ locale: 'de-DE' })
  const reading = page.getByRole('textbox', { name: 'Meter reading' })
  await reading.fill('1,234')
  await page.getByText('This can be read two ways. Enter 1234 or 1,2340.').waitFor()
  await confirm(page)
  await settles(() => page.evaluate(() => document.activeElement?.getAttribute('aria-invalid'))).toBe('true')
  expect(sent).toEqual([])
  await reading.fill('0,5')
  await confirm(page)
  await page.getByText('Service recorded').waitFor()
  expect((await app.api.read('shipkeeperTasks', id)).completion.reading.physicalReading).toBe(0.5 * HOUR)
  await page.context().close()
})

it('1: never repeats an unknown completion as someone else, and settles it as the first account', async () => {
  const { page, sent } = await completing()
  let first = true
  await page.route('**/complete', async (route) => {
    if (!first) return route.continue()
    first = false
    await route.fetch()
    await app.signIn(page.context(), 'second')
    await route.abort()
  })
  await confirm(page)
  const alert = dialog(page).getByRole('alert').filter({ hasText: 'Not confirmed' })
  await alert.waitFor()
  const next = async () => {
    // The task is closed by now, perhaps by this very try, so the form asks first.
    await dialog(page).getByRole('button', { name: 'Continue' }).click()
    await confirm(page)
  }
  await next()
  await alert.getByText(/The first try was sent as writer and may have been saved/).waitFor()
  expect(await question(page, 'Save under a different account?').count()).toBe(0)
  expect(await page.getByText('Not saved').count()).toBe(0)
  expect(sent).toHaveLength(1)

  await app.signIn(page.context(), 'writer')
  await page.getByRole('button', { name: 'Account: writer', includeHidden: true }).waitFor({ state: 'attached' })
  await confirm(page)
  await page.getByText('Service recorded.').waitFor()
  // The same request again, which the server answers from its receipt.
  expect(sent).toEqual([sent[0], sent[0]])
  expect((await app.api.read('shipkeeperTasks', id)).completion.recorderId).toBe('writer')
  await page.context().close()
})

it('7: leaves the next dialog alone when the last one finishes refreshing', async () => {
  const page = await app.open('#/more')
  await page.clock.install()
  await page.goto(`${app.signalk.origin}/signalk-shipkeeper/#/tasks/${id}`)
  await page.reload()
  await page.getByRole('button', { name: 'Complete' }).click()
  const refresh = gate()
  const answer = gate()
  const stored = gate()
  let answered = false
  await page.route('**/complete', async (route) => {
    const response = await route.fetch()
    stored.open()
    await answer.opened
    answered = true
    await route.fulfill({ response })
  })
  await page.route('**/evaluation', async (route) => {
    if (answered) await refresh.opened
    await route.continue()
  })
  await confirm(page)
  await stored.opened
  // From here the page's clock moves only when told to, so the refresh that follows cannot run out of time.
  // The jump stays well short of the request's own time limit.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 5000))
  const refreshing = page.waitForRequest((r) => answered && r.url().endsWith('/evaluation'))
  answer.open()
  await refreshing
  await dialog(page).getByRole('button', { name: 'Close' }).click()
  await page.clock.runFor(100)
  await settles(() => dialog(page).count()).toBe(0)
  await page.getByRole('button', { name: 'More' }).click()
  await page.clock.runFor(100)
  await page.getByRole('menuitem', { name: 'Cancel task…' }).click()
  await page.clock.runFor(100)
  const next = question(page, 'Cancel task')
  await next.getByLabel('Reason').fill('Typed in the next dialog')
  await page.clock.runFor(3000)
  await page.getByText(/recorded|was saved/).first().waitFor()
  expect(await next.getByLabel('Reason').inputValue()).toBe('Typed in the next dialog')
  refresh.open()
  await page.context().close()
})

it('8: takes back its question about closing once the save has ended', async () => {
  const { page } = await completing({ notes: 'Still typing' })
  const held = gate()
  await page.route('**/resources/shipkeeperParties/*', async (route) => {
    if (route.request().method() === 'PUT') await held.opened
    await route.continue()
  })
  const put = page.waitForRequest((r) => r.method() === 'PUT')
  await pick(page, 'Done by', 'New Rigger', 'Add “New Rigger” As a person')
  await put
  await dialog(page).getByRole('button', { name: 'Close' }).click()
  const ask = question(page, 'Close while saving?')
  await ask.waitFor()
  held.open()
  await settles(() => ask.count()).toBe(0)
  expect(await dialog(page).getByLabel('Notes').inputValue()).toBe('Still typing')
  // Now there is only the notes to ask about.
  await dialog(page).getByRole('button', { name: 'Close' }).click()
  await question(page, 'Discard your entries?').getByRole('button', { name: 'Discard' }).click()
  await settles(() => dialog(page).count()).toBe(0)
  expect(await state()).toBe('pending')
  await page.context().close()
})

it('8: closes a form at once when all of it is on its way, and says how that ended', async () => {
  const meterId = await app.api.create('shipkeeperMeters', { displayName: 'Windlass', quantity: { kind: 'runtime' }, sourceMode: 'manual' })
  const page = await app.open(`#/equipment/meters/${meterId}`)
  const held = gate()
  await page.route('**/readings', async (route) => {
    if (route.request().method() === 'POST') await held.opened
    await route.continue()
  })
  await page.getByRole('button', { name: 'Enter reading' }).first().click()
  const form = question(page, 'Enter reading')
  await form.getByRole('textbox', { name: 'Meter reading' }).fill('610')
  const post = page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/readings'))
  await form.getByRole('button', { name: 'Save reading' }).click()
  await post
  await form.getByRole('button', { name: 'Close' }).click()
  await settles(() => page.getByRole('dialog').count()).toBe(0)
  held.open()
  await page.getByText('Reading saved.').waitFor()
  expect(await page.getByRole('dialog').count()).toBe(0)
  await page.context().close()
})

it('10: stops asking about a change that was taken back', async () => {
  await app.api.edit('shipkeeperTasks', id, { notes: 'One' })
  const { page } = await completing()
  const notice = dialog(page).getByText('This changed while you were here')
  await app.api.edit('shipkeeperTasks', id, { notes: 'Two' })
  await notice.waitFor()
  await app.api.edit('shipkeeperTasks', id, { notes: 'One' })
  await settles(() => notice.count()).toBe(0)
  await confirm(page)
  await page.getByText('Service recorded.').waitFor()
  await page.context().close()
})

it('saves at once what was agreed to, when an earlier try turns out never to have arrived', async () => {
  const { page, sent } = await completing({ notes: 'Two pumps of grease' })
  let first = true
  await page.route('**/complete', async (route) => {
    if (!first) return route.continue()
    first = false
    // Lost on the way there. The other account only ends the checking early.
    await app.signIn(page.context(), 'second')
    await route.abort()
  })
  await confirm(page)
  await dialog(page).getByRole('alert').filter({ hasText: 'Not confirmed' }).waitFor()
  await app.signIn(page.context(), 'writer')
  await page.getByRole('button', { name: 'Account: writer', includeHidden: true }).waitFor({ state: 'attached' })
  await app.api.edit('shipkeeperTasks', id, { title: 'Grease the steering', target: { kind: 'vessel' }, notes: 'Both ends' })
  await dialog(page).getByText('Both ends').waitFor()
  await dialog(page).getByRole('button', { name: 'Continue' }).click()
  await confirm(page)
  await page.getByText('Service recorded.').waitFor()
  // First the old request, to find out what became of it, and then the one just agreed to.
  expect(sent).toHaveLength(3)
  expect(sent[1]).toBe(sent[0])
  expect(sent[2]).not.toBe(sent[0])
  expect(await app.api.read('shipkeeperTasks', id)).toMatchObject({ state: 'completed', notes: 'Both ends', completion: { notes: 'Two pumps of grease' } })
  await page.context().close()
})
