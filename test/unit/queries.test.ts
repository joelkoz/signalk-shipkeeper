import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildReport } from '../../src/export/report.js'
import { type HistoryItem, Queries, addMoney } from '../../src/service/queries.js'
import type { Severity } from '../../src/domain/types.js'
import type { BackfillInput, TaskInput } from '../../src/service/tasks.js'
import { type Services, createServices, hours } from './harness.js'

const me = { principal: 'ann' }
const vessel = { kind: 'vessel' as const }
let s: Services
let q: Queries
let system: string
let place: string
beforeEach(() => {
  s = createServices()
  q = new Queries(s.core, s.catalog, s.meters, s.schedules, s.tasks)
  system = s.id()
  place = s.id()
  s.catalog.systems.put(system, { name: 'Propulsion' })
  s.catalog.locations.put(place, { name: 'Engine Room' })
})
afterEach(() => {
  expect(s.errors).toEqual([])
  s.close()
})

const unit = (displayName: string, parentComponentId: string | null = null) => {
  const id = s.id()
  s.catalog.components.put(id, { displayName, parentComponentId, locationId: place, systemIds: [system] })
  return id
}
const on = (id: string) => ({ kind: 'component' as const, id })
const task = (title: string, input: Partial<TaskInput> = {}) => {
  const id = s.id()
  s.tasks.put(id, { title, target: vessel, ...input })
  return id
}
const service = (title: string, date: string | null, input: Partial<BackfillInput> & { cost?: string } = {}) => {
  const { cost, ...rest } = input
  const id = s.id()
  s.tasks.backfill(me, {
    id, title, target: vessel, ...rest,
    completion: {
      serviceDate: date, dateQuality: date ? 'actual' : 'unknown', ...(cost ? { cost, currency: 'USD' } : {}), ...rest.completion
    }
  })
  return id
}
const past = { date: '2027-01-01' }
const today = { date: '2027-01-15' }
const later = { date: '2027-03-01' }
const titles = (items: Array<{ task: { title: string } }>) => items.map((i) => i.task.title)

describe('work list', () => {
  it('D59: sorts by priority then due status, or the reverse, before paging', () => {
    task('urgent later', { priority: 'urgent', due: later })
    task('normal overdue', { due: past })
    task('urgent today', { priority: 'urgent', due: today })
    const pages = (sort: 'priority' | 'due') =>
      [1, 2, 3].flatMap((page) => titles(q.work({}, { sort, page, pageSize: 1 }).items))
    expect(pages('priority')).toEqual(['urgent today', 'urgent later', 'normal overdue'])
    expect(pages('due')).toEqual(['normal overdue', 'urgent today', 'urgent later'])
  })

  it('D59: puts unassessed work last when sorting by severity', () => {
    task('none', { priority: 'urgent' })
    task('cosmetic', { severity: 'cosmetic' })
    task('critical', { severity: 'critical', priority: 'low' })
    expect(titles(q.work({}, { sort: 'severity' }).items)).toEqual(['critical', 'cosmetic', 'none'])
  })

  it('D39, D40: filters by each classification, including missing ones', () => {
    task('leak', { category: 'repair', severity: 'major', priority: 'urgent' })
    task('note')
    expect(titles(q.work({ category: 'repair', severity: 'major', priority: 'urgent' }).items)).toEqual(['leak'])
    expect(titles(q.work({ severity: null }).items)).toEqual(['note'])
    expect(q.work({ assigneeId: null }).total).toBe(2)
  })

  it('D100: searches the title, target, description and notes, and explains a match out of sight', () => {
    const pump = unit('Bilge Pump')
    task('Check the float switch', { target: on(pump), notes: 'Sticks when it is cold' })
    task('Paint the locker')
    expect(titles(q.work({ search: 'pump check' }).items)).toEqual(['Check the float switch'])
    const page = q.work({ search: 'cold float' })
    expect(page).toMatchObject({ total: 1, items: [{ foundIn: [{ field: 'notes', text: 'Sticks when it is cold' }] }] })
    expect(q.work({ search: 'cold paint' }).total).toBe(0)
  })

  it('D62: counts the same tasks in both views and keeps progress on the parent', () => {
    const job = task('Annual service')
    const steps = [1, 2, 3, 4, 5].map((n) => task(`Step ${n}`, { parentTaskId: job }))
    expect([q.work({}, { view: 'flat' }).total, q.work().total]).toEqual([6, 6])
    for (const id of steps.slice(0, 3)) s.tasks.complete(me, id, 1, { dateQuality: 'unknown' })
    s.tasks.cancel(steps[3]!, 1, {})
    expect([q.work({}, { view: 'flat' }).total, q.work().total]).toEqual([2, 2])
    expect(q.work().items[0]!.task).toMatchObject({ childCount: 5, completedChildCount: 3, canceledChildCount: 1 })
  })

  it('D63: adds ancestors for context without counting them, on every page that needs them', () => {
    const annual = task('Annual')
    const port = task('Port', { parentTaskId: annual })
    task('a', { parentTaskId: port, due: past })
    task('b', { parentTaskId: port, due: past })
    task('c', { parentTaskId: port, due: later })
    expect(titles(q.work({ status: 'overdue' }, { view: 'flat' }).items).sort()).toEqual(['a', 'b'])
    const pages = [1, 2].map((page) => q.work({ status: 'overdue' }, { page, pageSize: 1 }))
    for (const p of pages) {
      expect(p.total).toBe(2)
      expect(p.items.map((i) => [i.task.title, i.matches]).slice(0, 2)).toEqual([['Annual', false], ['Port', false]])
      expect(p.items).toHaveLength(3)
    }
    expect(new Set(pages.map((p) => p.items[2]!.task.title))).toEqual(new Set(['a', 'b']))
    s.tasks.put(port, { revision: 1, due: past })
    const all = q.work({ status: 'overdue' })
    expect([all.total, all.items.filter((i) => i.matches).length, all.items.length]).toEqual([3, 3, 4])
  })

  describe('D123: scheduled jobs before one-off ones', () => {
    /** A task of its own that comes from a schedule. */
    const scheduled = (title: string, input: Partial<TaskInput> = {}) => {
      const id = s.id()
      s.schedules.put(id, { target: vessel, ownProcedure: { title, calendar: { kind: 'fixedAnnual', firstDate: '2027-01-10' } } })
      s.enable()
      const made = s.schedules.outstanding(id)!.id
      if (Object.keys(input).length) s.tasks.put(made, { revision: s.tasks.get(made).revision, ...input })
      return made
    }
    const rows = (options: Parameters<Queries['work']>[1] = {}, criteria: Parameters<Queries['work']>[0] = {}) => q.work(criteria, { origins: true, ...options })

    it('puts them first, each in the chosen order, and only if asked to', () => {
      task('urgent leak', { priority: 'urgent' })
      task('late paint', { due: past })
      scheduled('oil', { priority: 'low' })
      scheduled('zincs', { priority: 'high' })
      expect(titles(rows().items)).toEqual(['zincs', 'oil', 'urgent leak', 'late paint'])
      expect(titles(rows({ sort: 'due' }).items)).toEqual(['zincs', 'oil', 'late paint', 'urgent leak'])
      expect(rows().origins).toEqual({ scheduled: 2, oneOff: 2 })
      expect(titles(q.work({}, { sort: 'priority' }).items)).toEqual(['urgent leak', 'zincs', 'late paint', 'oil'])
      for (const view of ['hierarchy', 'flat'] as const) expect(q.work({}, { view })).not.toHaveProperty('origins')
      expect(() => rows({ view: 'flat' })).toThrow(/Only in the hierarchy/)
    })

    it('lets only the top of a job decide, whatever its steps are', () => {
      const refit = task('refit')
      const section = task('section', { parentTaskId: refit })
      scheduled('oil in the refit', { parentTaskId: section })
      const yearly = scheduled('yearly', { priority: 'low' })
      task('belt', { parentTaskId: yearly, priority: 'urgent' })
      expect(titles(rows().items)).toEqual(['yearly', 'belt', 'refit', 'section', 'oil in the refit'])
      expect(rows().origins).toEqual({ scheduled: 2, oneOff: 3 })
      // Also when the job itself does not match, and is there for context.
      expect(rows({}, { search: 'oil' })).toMatchObject({ total: 1, origins: { scheduled: 0, oneOff: 1 } })
      expect(rows({}, { search: 'belt' })).toMatchObject({ total: 1, origins: { scheduled: 1, oneOff: 0 }, items: [{ matches: false }, { matches: true }] })
      expect(rows({}, { search: 'nothing' })).toMatchObject({ total: 0, origins: { scheduled: 0, oneOff: 0 }, items: [] })
    })

    it('keeps one order and the same counts over all pages', () => {
      const jobs = [scheduled('s1'), task('o1'), scheduled('s2'), task('o2')]
      for (let i = 0; i < 24; i++) jobs.push(i % 5 ? task(`step ${i}`, { parentTaskId: jobs[(i * 7) % jobs.length]!, priority: i % 3 ? 'normal' : 'high' }) : scheduled(`s${i}`))
      const whole = rows({ pageSize: 500 })
      const pages = Array.from({ length: Math.ceil(whole.total / 5) }, (_, n) => rows({ page: n + 1, pageSize: 5 }))
      const matching = (items: typeof whole.items) => items.filter((i) => i.matches).map((i) => i.task.id)
      expect(pages.flatMap((p) => matching(p.items))).toEqual(matching(whole.items))
      for (const p of pages) expect(p.origins).toEqual(whole.origins)
      expect(whole.origins!.scheduled + whole.origins!.oneOff).toBe(whole.total)
      const tops = whole.items.filter((i) => i.task.parentTaskId === null).map((i) => i.task.definitionId === null)
      expect(tops).toEqual([...tops].sort())
      expect(matching(whole.items).sort()).toEqual(matching(q.work({}, { pageSize: 500 }).items).sort())
    })
  })

  it('D100, D63: a search adds the job of a match for context, without counting or explaining it', () => {
    const job = task('Annual service', { notes: 'Order early' })
    task('Impeller', { parentTaskId: job, notes: 'Grease it' })
    task('Belts', { parentTaskId: job, description: 'Grease the tensioner' })
    task('Zincs', { parentTaskId: job })
    task('Grease the winches')
    const pages = [1, 2, 3].map((page) => q.work({ search: 'grease' }, { page, pageSize: 1 }))
    expect(pages.map((p) => p.total)).toEqual([3, 3, 3])
    const rows = pages.flatMap((p) => p.items.map((i) => [i.task.title, i.matches, i.foundIn?.map((f) => f.field)]))
    expect(rows.filter(([, matches]) => !matches)).toEqual([['Annual service', false, undefined], ['Annual service', false, undefined]])
    expect(rows.filter(([, matches]) => matches).sort()).toEqual([['Belts', true, ['description']], ['Grease the winches', true, undefined], ['Impeller', true, ['notes']]])
    // On top of a filter, and with the job itself found.
    expect(q.work({ search: 'grease', status: 'overdue' }).total).toBe(0)
    expect(q.work({ search: 'annual early' })).toMatchObject({ total: 1, items: [{ matches: true, foundIn: [{ field: 'notes' }] }] })
  })
})

describe('history', () => {
  it('D79: applies dates to known ones and adds undated work only on request', () => {
    const [port, starboard] = [unit('Port Engine'), unit('Starboard Engine')]
    service('first', '2027-01-01', { target: on(port) })
    s.at('2027-03-01T12:00:00Z')
    service('last', '2027-01-31', { target: on(port), completion: { dateQuality: 'estimated' } })
    service('after', '2027-02-01', { target: on(port) })
    service('undated', null, { target: on(port) })
    service('other', null, { target: on(starboard) })
    const january = { componentId: port, from: '2027-01-01', through: '2027-01-31' }
    expect(titles(q.history(january).items)).toEqual(['last', 'first'])
    expect(titles(q.history({ ...january, includeUndated: true }).items)).toEqual(['last', 'first', 'undated'])
    expect(q.history({ componentId: port })).toMatchObject({ total: 4, undated: 1 })
    expect(q.history().total).toBe(5)
    expect(() => q.history({ from: '2027-02-01', through: '2027-01-01' })).toThrow(/before the start/)
  })

  it('D57, D58: follows the current assembly, so a moved part takes its costs along', () => {
    const [port, starboard] = [unit('Port Engine'), unit('Starboard Engine')]
    const alternator = unit('Alternator', port)
    service('engine', '2027-01-02', { target: on(port), cost: '300' })
    service('repair', '2027-01-03', { target: on(alternator), cost: '120.50' })
    const cost = (componentId: string, includeSubcomponents = true) => q.history({ componentId, includeSubcomponents }).costs
    expect(cost(port)).toEqual({ USD: '420.50' })
    expect(cost(port, false)).toEqual({ USD: '300.00' })
    s.catalog.components.put(alternator, { revision: 1, parentComponentId: starboard })
    expect([cost(port), cost(starboard), cost(alternator)]).toEqual([{ USD: '300.00' }, { USD: '120.50' }, { USD: '120.50' }])
    expect(q.history().costs).toEqual({ USD: '420.50' })
  })

  it('D121: reports the cost of a job that is not listed apart, once, whatever is nested in it', () => {
    const port = unit('Port')
    const starboard = unit('Starboard')
    const whole = { kind: 'system' as const, id: system }
    const visit = service('visit', '2027-01-05', { target: whole, cost: '900' })
    const step = (title: string, target: string, parentTaskId = visit, cost?: string) => service(title, '2027-01-05', { target: on(target), parentTaskId, cost })
    step('oil', port)
    step('belt', port, visit, '40')
    const section = step('section', port)
    step('impeller', port, section)
    step('other oil', starboard)
    service('own', '2027-01-06', { target: on(port), cost: '100' })
    const seen = (componentId: string) => q.history({ componentId })
    const shared = { total: 1, costs: { USD: '900.00' } }
    expect(seen(port)).toMatchObject({ total: 5, costs: { USD: '140.00' }, missingCosts: 3, missingInJobs: 3, sharedJobs: { ...shared, services: 4 } })
    expect(seen(port).sharedJobs.items).toEqual([{ taskId: visit, title: 'visit', targetName: 'Propulsion', serviceDate: '2027-01-05', cost: '900', currency: 'USD', services: 4 }])
    expect(seen(starboard)).toMatchObject({ costs: {}, missingCosts: 1, missingInJobs: 1, sharedJobs: { ...shared, services: 1 } })
    // Where the job itself is listed, it is in the total and nowhere else.
    for (const all of [q.history(), q.history({ systemId: system }), q.history({}, { view: 'hierarchy', pageSize: 1 })]) {
      expect(all).toMatchObject({ costs: { USD: '1040.00' }, missingCosts: 4, missingInJobs: 4, sharedJobs: { total: 0, services: 0, costs: {}, items: [] } })
    }

    // Jobs at two levels are two costs. Currencies stay apart, and a free job leaves nothing out.
    const euros = service('euros', '2027-01-07', { target: on(starboard), parentTaskId: visit, completion: { dateQuality: 'actual', serviceDate: '2027-01-07', cost: '70', currency: 'EUR' } })
    step('deep', port, euros)
    const free = service('free', '2027-01-08', { target: whole, cost: '0' })
    step('warranty', port, free)
    expect(seen(port)).toMatchObject({ missingCosts: 5, missingInJobs: 5, sharedJobs: { total: 2, services: 5, costs: { EUR: '70.00', USD: '900.00' } } })
  })

  it('D121: names five shared jobs and counts all of them, and none that is open', () => {
    const port = unit('Port')
    const whole = { kind: 'system' as const, id: system }
    for (let i = 1; i <= 7; i++) service(`step ${i}`, `2027-01-0${i}`, { target: on(port), parentTaskId: service(`job ${i}`, `2027-01-0${i}`, { target: whole, cost: '10' }) })
    service('step of open', '2027-01-09', { target: on(port), parentTaskId: task('open job', { target: whole }) })
    const { sharedJobs, missingCosts, missingInJobs } = q.history({ componentId: port })
    expect(sharedJobs).toMatchObject({ total: 7, services: 7, costs: { USD: '70.00' } })
    expect(sharedJobs.items.map((j) => j.title)).toEqual(['job 7', 'job 6', 'job 5', 'job 4', 'job 3'])
    expect([missingCosts, missingInJobs]).toEqual([8, 7])
  })

  it('D28: keeps currencies apart and counts missing costs separately from zero', () => {
    service('a', '2027-01-02', { cost: '0' })
    service('b', '2027-01-02')
    service('c', '2027-01-02', { completion: { dateQuality: 'actual', serviceDate: '2027-01-02', cost: '10.125', currency: 'EUR' } })
    expect(q.history()).toMatchObject({ costs: { EUR: '10.125', USD: '0.00' }, missingCosts: 1 })
  })

  it('orders by service date, or by entry', () => {
    service('new', '2027-01-10')
    s.at('2027-01-16T12:00:00Z')
    service('old invoice', '2020-05-01')
    expect(titles(q.history().items)).toEqual(['new', 'old invoice'])
    expect(titles(q.history({}, { sort: 'recorded' }).items)).toEqual(['old invoice', 'new'])
    expect(titles(q.history({ search: ' INVOICE ' }).items)).toEqual(['old invoice'])
  })

  it('D100: finds every word in any order, in the notes too, and says where', () => {
    const pump = unit('Raw Water Pump')
    service('Replace impeller', '2027-01-02', { target: on(pump), completion: { dateQuality: 'actual', serviceDate: '2027-01-02', notes: 'Two vanes were missing. Found them in the heat exchanger.' } })
    service('Clean strainer', '2027-01-03', { target: on(pump), description: 'After the overheating alarm', notes: 'Bring a bucket' })
    const search = (text: string) => q.history({ search: text })
    for (const text of ['pump impeller', 'impeller PUMP', 'pel ump']) {
      expect(titles(search(text).items)).toEqual(['Replace impeller'])
      expect(search(text).items[0]).not.toHaveProperty('foundIn')
    }
    // One word in sight and one that is not.
    expect(search('impeller vanes').items[0]!.foundIn).toEqual([{ field: 'completion.notes', text: 'Two vanes were missing. Found them in the heat exchanger.' }])
    expect(search('bucket overheating').items[0]!.foundIn).toEqual([
      { field: 'description', text: 'After the overheating alarm' },
      { field: 'notes', text: 'Bring a bucket' }
    ])
    expect(search('vanes bucket').total).toBe(0)
    expect(q.historyIds({ search: 'vanes' })).toEqual(search('vanes').items.map((i) => i.task.id))
    expect(q.history({ search: 'vanes' }, { view: 'hierarchy' }).items[0]!.foundIn).toHaveLength(1)
  })
})

describe('history of jobs with steps (D97)', () => {
  let minute = 0
  /** Entered a minute after the one before it. */
  const entered = (title: string, date: string | null, input: Parameters<typeof service>[2] = {}) => {
    s.at(new Date(Date.UTC(2027, 1, 1, 12, minute++)).toISOString())
    return service(title, date, input)
  }
  beforeEach(() => void (minute = 0))
  /** Each title with its depth, and a mark for one that is there only for context. */
  const tree = (options: Parameters<Queries['history']>[1] = {}, criteria: Parameters<Queries['history']>[0] = {}) => {
    const depth = new Map<string | null, number>()
    return q.history(criteria, { view: 'hierarchy', ...options }).items.map(({ task, matches }) => {
      depth.set(task.id, (depth.get(task.parentTaskId) ?? -1) + 1)
      return `${'-'.repeat(depth.get(task.id)!)}${task.title}${matches ? '' : '?'}`
    })
  }
  const flat = (options: Parameters<Queries['history']>[1] = {}, criteria: Parameters<Queries['history']>[0] = {}) => titles(q.history(criteria, options).items)

  it('puts steps after their job when they tie on the date, whichever was entered first', () => {
    const job = entered('job', '2027-01-10')
    entered('impeller', '2027-01-10', { parentTaskId: job })
    const belts = entered('belts', '2027-01-10', { parentTaskId: job })
    entered('bolt', '2027-01-10', { parentTaskId: belts })
    entered('early step', '2027-01-08', { parentTaskId: job })
    entered('late step', '2027-01-12', { parentTaskId: job })
    entered('undated step', null, { parentTaskId: job })
    entered('single', '2027-01-10')
    entered('between', '2027-01-09')
    expect(flat()).toEqual(['late step', 'single', 'job', 'belts', 'bolt', 'impeller', 'between', 'early step', 'undated step'])
    expect(tree()).toEqual(['single', 'job', '-late step', '-belts', '--bolt', '-impeller', '-early step', '-undated step', 'between'])
    // By entry, nothing ties. The job was entered first, so it comes last in Flat.
    expect(flat({ sort: 'recorded' })).toEqual(['between', 'single', 'undated step', 'late step', 'early step', 'bolt', 'belts', 'impeller', 'job'])
    expect(tree({ sort: 'recorded' })).toEqual(['between', 'single', 'job', '-undated step', '-late step', '-early step', '-belts', '--bolt', '-impeller'])
    // An export is in the order of Flat.
    expect(buildReport({ ...s, queries: q } as never, { format: 'csv', scope: 'all' } as never).rows.map((r) => r.title)).toEqual(flat())
  })

  it('keeps the steps of a job together when a filter leaves the job out', () => {
    const job = entered('job', '2027-01-10')
    entered('oil a', '2027-01-10', { parentTaskId: job })
    entered('oil single', '2027-01-10')
    entered('oil b', '2027-01-10', { parentTaskId: job })
    expect(flat({}, { search: 'oil' })).toEqual(['oil single', 'oil b', 'oil a'])
    // By entry the newest is first, even though all of them have one date.
    expect(flat({ sort: 'recorded' })).toEqual(['oil b', 'oil single', 'oil a', 'job'])
  })

  it('keeps undated steps with an undated job, and passes over a job that was canceled or has another date', () => {
    const job = entered('undated job', null)
    entered('undated step', null, { parentTaskId: job })
    entered('undated single', null)
    const refit = task('refit')
    const section = task('canceled section', { parentTaskId: refit })
    entered('sanding', '2027-01-05', { parentTaskId: section })
    s.tasks.cancel(section, s.tasks.get(section).revision, {})
    s.tasks.complete(me, refit, s.tasks.get(refit).revision, { serviceDate: '2027-01-05', dateQuality: 'actual' })
    const visit = entered('second visit', '2027-01-07', { parentTaskId: refit })
    entered('primer', '2027-01-05', { parentTaskId: visit })
    entered('other', '2027-01-05')
    expect(flat()).toEqual(['second visit', 'other', 'refit', 'primer', 'sanding', 'undated single', 'undated job', 'undated step'])
  })

  it('shows a job that is open, canceled or filtered out for context, where its own or its first step puts it', () => {
    const open = task('open job')
    entered('open a', '2027-01-20', { parentTaskId: open })
    entered('open b', '2027-01-02', { parentTaskId: open })
    const canceled = task('canceled job')
    entered('canceled a', null, { parentTaskId: canceled })
    s.tasks.cancel(canceled, 1, {})
    const done = entered('done job', '2027-01-25', { cost: '100', category: 'repair' })
    entered('done a', '2027-01-03', { parentTaskId: done, cost: '5', category: 'inspection' })
    entered('single', '2027-01-10')
    expect(tree()).toEqual(['done job', '-done a', 'open job?', '-open a', '-open b', 'single', 'canceled job?', '-canceled a'])
    for (const view of ['hierarchy', 'flat'] as const) {
      expect(q.history({}, { view })).toMatchObject({ total: 6, undated: 1, costs: { USD: '105.00' }, missingCosts: 4 })
      expect(q.history({ category: 'inspection' }, { view })).toMatchObject({ total: 1, undated: 0, costs: { USD: '5.00' }, missingCosts: 0 })
    }
    expect(tree({}, { category: 'inspection' })).toEqual(['done job?', '-done a'])
    expect(flat({}, { category: 'inspection' })).toEqual(['done a'])
    // The job matches the first two pages' worth of services once, and is context on the page after it.
    expect([1, 2, 3].map((page) => tree({ page, pageSize: 1 }))).toEqual([['done job'], ['done job?', '-done a'], ['open job?', '-open a']])
    // A client that does not ask for a view gets the services alone, as before.
    expect(q.history().items.every((i) => i.matches && i.task.completion)).toBe(true)
  })

  it('lists every service once over all pages, in both views and orders, whatever the jobs are like', () => {
    let seed = 97
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n
    for (let round = 0; round < 6; round++) {
      const made: string[] = []
      for (let i = 0; i < 30; i++) {
        const parentTaskId = made.length && random(3) ? made[random(made.length)]! : null
        const title = `${round}-${i} ${random(2) ? 'oil' : 'zinc'}`
        // Open work can only be a step of open work.
        const isOpen = parentTaskId === null && random(4) === 0
        if (isOpen) made.push(task(title))
        else made.push((random(2) ? entered : service)(title, random(5) ? `2027-01-0${1 + random(4)}` : null, { parentTaskId, ...(random(2) ? { cost: '1.10' } : {}) }))
      }
    }
    const compare = (sort: string) => (i: HistoryItem) => (sort === 'recorded' ? i.task.completion!.recordedAt : (i.task.completion!.serviceDate ?? ''))
    for (const criteria of [{}, { search: 'oil' }, { from: '2027-01-02', includeUndated: true }]) {
      for (const sort of ['service', 'recorded'] as const) {
        const whole = q.history(criteria, { sort, pageSize: 500 })
        const ids = whole.items.map((i) => i.task.id)
        const keys = whole.items.map(compare(sort))
        expect(keys).toEqual([...keys].sort().reverse())
        for (const { task: { id, parentTaskId } } of whole.items) {
          const job = ids.indexOf(parentTaskId!)
          if (job >= 0 && keys[job] === keys[ids.indexOf(id)]) expect(job).toBeLessThan(ids.indexOf(id))
        }
        for (const view of ['hierarchy', 'flat'] as const) {
          const all = q.history(criteria, { sort, view, pageSize: 500 })
          const order = all.items.filter((i) => i.matches).map((i) => i.task.id)
          expect([...order].sort()).toEqual([...ids].sort())
          expect({ ...all, items: 0 }).toEqual({ ...whole, items: 0 })
          const paged = Array.from({ length: Math.ceil(ids.length / 7) }, (_, n) => q.history(criteria, { sort, view, page: n + 1, pageSize: 7 }))
          expect(paged.flatMap((p) => p.items.filter((i) => i.matches).map((i) => i.task.id))).toEqual(order)
          if (view === 'flat') continue
          // Every page can be read by itself: each row comes after the job it is under.
          for (const { items } of [all, ...paged]) {
            const seen = new Set<string>()
            for (const { task: t } of items) {
              if (t.parentTaskId) expect(seen).toContain(t.parentTaskId)
              seen.add(t.id)
            }
            expect(seen.size).toBe(items.length)
          }
        }
      }
    }
  })
})

describe('dashboard and forecasts', () => {
  it('D97: shows recent services by date, then by entry, as the flat history does', () => {
    const enter = (minute: number, title: string, date: string | null, input: Parameters<typeof service>[2] = {}) => {
      s.at(`2027-02-01T12:0${minute}:00Z`)
      return service(title, date, input)
    }
    enter(0, 'latest', '2027-01-20')
    const job = enter(1, 'job', '2027-01-10')
    enter(2, 'step', '2027-01-10', { parentTaskId: job })
    enter(3, 'same day, entered later', '2027-01-10')
    enter(4, 'undated', null)
    enter(5, 'old invoice, entered last', '2020-05-01')
    const order = ['latest', 'same day, entered later', 'job', 'step', 'old invoice, entered last', 'undated']
    expect(titles(q.dashboard(10).recent.items)).toEqual(order)
    expect(titles(q.history({}, { view: 'flat' }).items)).toEqual(order)
    expect(q.dashboard()).toMatchObject({ recent: { total: 6 } })
    expect(titles(q.dashboard().recent.items)).toEqual(order.slice(0, 5))
  })

  it('D52: counts each section by distinct task, matching the work list', () => {
    task('repair', { severity: 'critical', due: past })
    task('worry', { severity: 'critical' })
    task('today', { due: today })
    const canceled = task('gone', { due: past })
    s.tasks.cancel(canceled, 1, {})
    const d = q.dashboard()
    expect([d.overdue.total, d.critical.total, d.due.total, d.outstanding]).toEqual([1, 2, 1, 3])
    expect(q.work({ status: 'overdue' }).total).toBe(d.overdue.total)
    expect(q.work({ severity: 'critical' }).total).toBe(d.critical.total)
  })

  it('D52: shows an advance task once as upcoming, returned or not, then once as due', () => {
    const engine = unit('Engine')
    const schedule = s.id()
    s.schedules.put(schedule, {
      target: on(engine),
      ownProcedure: { title: 'Zincs', calendar: { kind: 'fixedAnnual', firstDate: '2027-02-01' } }
    })
    const { task: created } = s.tasks.createNext(schedule)
    const upcoming = () => q.dashboard().upcoming.items.map((i) => i.taskState)
    expect(upcoming()).toEqual(['pending'])
    s.tasks.returnToForecast(created.id!, created.revision)
    expect(upcoming()).toEqual(['returned'])
    s.at('2027-02-01T17:00:00Z')
    s.enable()
    const d = q.dashboard()
    expect([d.upcoming.total, d.due.total, d.due.items[0]!.task.id]).toEqual([0, 1, created.id])
  })

  it('D52: reports a due schedule that has no task, and one with no starting point', () => {
    const engine = unit('Engine')
    const put = (title: string) => {
      const id = s.id()
      s.schedules.put(id, { target: on(engine), ownProcedure: { title, calendar: { kind: 'elapsed', interval: 1, unit: 'year' } } })
      return id
    }
    put('unresolved')
    s.schedules.setBaseline(put('late'), 1, { choice: 'baseline', date: '2025-01-01' })
    const d = q.dashboard()
    expect(d.dueWithoutTask.items.map((i) => i.procedure.title)).toEqual(['late'])
    expect(d.uncertain.items.map((i) => i.procedure.title)).toEqual(['unresolved'])
    expect(q.componentSummaries([engine])).toEqual([{ componentId: engine, overdue: 1, due: 0, critical: 0, unassessed: 1, uncertain: 1 }])
  })

  it('D121: counts what is late, critical or not assessed among schedules without a task, apart from the tasks', () => {
    const engine = unit('Engine')
    const put = (title: string, date: string, severity: Severity | null = null) => {
      const id = s.id()
      s.schedules.put(id, { target: on(engine), severity, ownProcedure: { title, calendar: { kind: 'elapsed', interval: 1, unit: 'year' } } })
      s.schedules.setBaseline(id, 1, { choice: 'baseline', date })
      return id
    }
    const counts = () => {
      const { outstanding, unassessed, overdue, due, critical, dueWithoutTask: { items: _, ...without } } = q.dashboard()
      return { outstanding, unassessed, overdue: overdue.total, due: due.total, critical: critical.total, without }
    }
    const old = put('Critical and years late', '2020-01-01', 'critical')
    put('Late', '2021-01-01')
    put('Today', '2026-01-15', 'minor')
    // Not due, so its severity is in no count.
    put('Next year', '2027-01-10', 'critical')
    put('Not assessed, next year', '2027-01-10')
    task('Assessed', { target: on(engine), severity: 'minor' })
    task('Not assessed', { target: on(engine) })
    expect(counts()).toEqual({
      outstanding: 2, unassessed: 1, overdue: 0, due: 0, critical: 0,
      without: { total: 3, overdue: 2, due: 1, critical: 1, unassessed: 1 }
    })
    expect(q.componentSummaries([engine])).toEqual([{ componentId: engine, overdue: 2, due: 1, critical: 1, unassessed: 2, uncertain: 0 }])
    expect(q.severities({ target: on(engine) })).toEqual({ critical: 0, unassessed: 1 })

    // With a task it is counted once, as a task, by the severity of the task.
    const { task: created } = s.tasks.createNext(old)
    expect(counts()).toMatchObject({ outstanding: 3, overdue: 1, critical: 1, without: { total: 2, overdue: 1, critical: 0 } })
    expect(q.componentSummaries([engine])).toMatchObject([{ overdue: 2, critical: 1, unassessed: 2 }])
    s.tasks.put(created.id!, { ...s.tasks.get(created.id!), severity: 'cosmetic' } as never)
    expect(counts()).toMatchObject({ critical: 0 })
  })

  it('never compares hours with dates when ordering', () => {
    const engine = unit('Engine')
    const meter = s.id()
    s.meters.put(meter, { componentId: engine, displayName: 'Hours', quantity: { kind: 'runtime' }, sourceMode: 'manual' })
    s.meters.observeManually(me, meter, { physicalReading: hours(10), observedAt: '2027-01-15T12:00:00Z' })
    for (const [title, left] of [['far', 90], ['near', 20]] as const) {
      const id = s.id()
      s.schedules.put(id, {
        target: on(engine), meterId: meter,
        ownProcedure: { title, usage: { quantity: { kind: 'runtime' }, interval: hours(left) } }
      })
      s.schedules.setBaseline(id, 1, { choice: 'baseline', cumulativeReading: hours(10) })
    }
    const dated = s.id()
    s.schedules.put(dated, { target: vessel, ownProcedure: { title: 'dated', calendar: { kind: 'fixedAnnual', firstDate: '2028-01-01' } } })
    expect(q.upcoming().map((i) => i.procedure.title)).toEqual(['dated', 'near', 'far'])
  })
})

it('adds money exactly', () => {
  expect(addMoney(Array.from({ length: 10 }, () => '0.1'))).toBe('1.00')
  expect(addMoney(['999999999999.9999', '0.0001'])).toBe('1000000000000.0000')
  expect(addMoney([])).toBe('0.00')
})

describe('work by system and location (D106)', () => {
  it('covers the place itself, those beneath it and all of their units, retired ones too, once each', () => {
    const [raw, electrical, aft, cabin] = [s.id(), s.id(), s.id(), s.id()]
    s.catalog.systems.put(raw, { name: 'Raw Water', parentSystemId: system })
    s.catalog.systems.put(electrical, { name: 'Electrical' })
    s.catalog.locations.put(aft, { name: 'Aft', parentLocationId: place })
    s.catalog.locations.put(cabin, { name: 'Cabin' })
    const fit = (displayName: string, locationId: string, systemIds: string[]) => {
      const id = s.id()
      s.catalog.components.put(id, { displayName, locationId, systemIds })
      return id
    }
    // In both systems by itself, and in one of them twice: directly and through the one beneath it.
    const alternator = fit('Alternator', aft, [system, raw, electrical])
    const old = fit('Old pump', place, [raw])
    const lamp = fit('Lamp', cabin, [electrical])
    const targets = {
      Alternator: on(alternator), 'Old pump': on(old), Lamp: on(lamp), Vessel: vessel,
      Propulsion: { kind: 'system' as const, id: system }, 'Raw Water': { kind: 'system' as const, id: raw }, Electrical: { kind: 'system' as const, id: electrical },
      'Engine Room': { kind: 'location' as const, id: place }, Aft: { kind: 'location' as const, id: aft }, Cabin: { kind: 'location' as const, id: cabin }
    }
    for (const [name, target] of Object.entries(targets)) {
      service(name, '2027-01-02', { target, cost: '10' })
      s.tasks.cancel(task(name, { target }), 1, {})
    }
    s.lifecycle.retire(old, { expectedRevision: s.catalog.components.get(old).revision } as never)
    for (const [name, target] of Object.entries(targets)) {
      if (name === 'Old pump') continue
      task(name, { target })
      s.schedules.put(s.id(), { ownProcedure: { title: name, calendar: { kind: 'elapsed', interval: 1, unit: 'year' } }, target } as never)
    }
    const all = (area: { systemId?: string; locationId?: string; target?: never; componentId?: string }) => {
      const names = (items: Array<{ targetName: string }>) => items.map((i) => i.targetName).sort()
      const history = q.history(area)
      expect(history.total).toBe(history.items.length)
      expect(names(history.items)).toEqual(names(q.canceledWork(area).items))
      expect(names(q.work(area).items)).toEqual(names(q.upcoming(area)))
      // Nothing can be open on a unit that is gone.
      expect(names(q.work(area).items)).toEqual(names(history.items).filter((name) => name !== 'Old pump'))
      expect(q.historyIds(area)).toEqual(history.items.map((i) => i.task.id))
      return names(history.items)
    }
    expect(all({ systemId: system })).toEqual(['Alternator', 'Old pump', 'Propulsion', 'Raw Water'])
    expect(all({ systemId: raw })).toEqual(['Alternator', 'Old pump', 'Raw Water'])
    expect(all({ systemId: electrical })).toEqual(['Alternator', 'Electrical', 'Lamp'])
    expect(all({ locationId: place })).toEqual(['Aft', 'Alternator', 'Engine Room', 'Old pump'])
    expect(all({ locationId: cabin })).toEqual(['Cabin', 'Lamp'])
    // Both have to fit.
    expect(all({ systemId: electrical, locationId: place })).toEqual(['Alternator'])
    expect(q.history({ systemId: system, componentId: lamp }).total).toBe(0)
    expect(q.history({ systemId: system }).costs).toEqual({ USD: '40.00' })
    // What the work itself is for stays exactly that.
    expect(q.work({ target: { kind: 'system', id: system } }).items.map((i) => i.targetName)).toEqual(['Propulsion'])
    expect(q.work({ target: { kind: 'system', id: raw }, systemId: system }).total).toBe(1)
    expect(() => q.history({ systemId: s.id() })).toThrow(/No system/)
    expect(() => q.work({ locationId: s.id() })).toThrow(/No location/)
  })
})

describe('canceled work (D07, D11)', () => {
  const cancel = (id: string, reason: string | null = null) => s.tasks.cancel(id, s.tasks.get(id).revision, { reason })
  const found = (criteria = {}, options = {}) => titles(q.canceledWork(criteria, options).items)

  it('finds canceled tasks by title, reason and target, newest first, before paging', () => {
    const engine = unit('Port Engine')
    const [belt, paint, hose] = [task('Replace belt', { target: on(engine) }), task('Paint locker', { priority: 'low' }), task('Replace hose')]
    task('Replace wipers')
    service('Replace anode', '2027-01-02')
    cancel(belt, 'Engine is being replaced')
    s.at('2027-01-16T17:00:00Z')
    cancel(paint)
    s.at('2027-01-17T17:00:00Z')
    cancel(hose, 'Yard did it')
    expect(found()).toEqual(['Replace hose', 'Paint locker', 'Replace belt'])
    expect(found({ search: ' REPLACE ' })).toEqual(['Replace hose', 'Replace belt'])
    expect(found({ search: 'yard did' })).toEqual(['Replace hose'])
    expect(found({ search: 'did hose' })).toEqual(['Replace hose'])
    expect(q.canceledWork({ search: 'yard' }).items[0]!.foundIn).toEqual([{ field: 'cancellation.reason', text: 'Yard did it' }])
    expect(found({ search: 'port engine' })).toEqual(['Replace belt'])
    expect(found({ target: on(engine) })).toEqual(['Replace belt'])
    expect(found({ priority: 'low' })).toEqual(['Paint locker'])
    expect(q.canceledWork({ search: 'replace' }, { page: 2, pageSize: 1 })).toMatchObject({ total: 2, page: 2, items: [{ task: { id: belt, cancellation: { reason: 'Engine is being replaced' } } }] })
  })

  it('keeps canceled tasks out of the work list, its counts and the history', () => {
    cancel(task('Dropped', { severity: 'critical', due: past }), 'Not needed')
    task('Kept', { due: past })
    expect(q.work()).toMatchObject({ total: 1 })
    expect(titles(q.work().items)).toEqual(['Kept'])
    expect(q.dashboard()).toMatchObject({ outstanding: 1, overdue: { total: 1 }, critical: { total: 0 } })
    expect(q.history().total).toBe(0)
  })

  it('finds the work canceled when equipment was retired, with its reason', () => {
    const engine = unit('Starboard Engine')
    const oil = task('Oil change', { target: on(engine), due: past })
    s.lifecycle.retire(engine, { expectedRevision: s.catalog.components.get(engine).revision, tasks: [{ taskId: oil, revision: s.tasks.get(oil).revision, action: 'cancel' }] })
    const [item] = q.canceledWork({ search: 'oil' }).items
    expect(item!.task).toMatchObject({ id: oil, state: 'canceled', cancellation: { action: 'retirement' } })
    expect(item!.task.cancellation!.reason).toBeTruthy()
  })
})

describe('documents about equipment (D89)', () => {
  const doc = (title: string) => {
    const id = s.id()
    s.catalog.documents.put(id, { title, type: 'photo', locator: 'Binder' })
    return id
  }
  const model = (modelNumber: string, ...manuals: string[]) => {
    const id = s.id()
    s.catalog.models.put(id, { manufacturer: 'Acme', modelNumber })
    for (const m of manuals) s.catalog.link('model', id, m)
    return id
  }
  const of = (target: Parameters<Queries['relatedDocuments']>[0], parts?: boolean) => q.relatedDocuments(target, parts).map((r) => r.document.title)

  it('lists its manuals, then open work, then the latest service, then the manuals of its parts', () => {
    const engine = unit('Engine')
    const pump = unit('Pump', engine)
    const other = unit('Other engine')
    const edit = (id: string, modelId: string) => s.catalog.components.put(id, { revision: s.catalog.components.get(id).revision, modelId })
    edit(engine, model('E1', doc('Engine manual')))
    edit(pump, model('P1', doc('Pump manual')))
    const [photo, invoice, dropped, far] = [doc('Photo'), doc('Invoice'), doc('Dropped'), doc('Elsewhere')]
    service('Undated', null, { target: on(engine), completion: { dateQuality: 'unknown', documentIds: [doc('Undated note')] } })
    service('Old', '2026-02-01', { target: on(engine), completion: { dateQuality: 'actual', documentIds: [doc('Old report')] } })
    const latest = service('New', '2026-06-01', { target: on(pump), completion: { dateQuality: 'actual', documentIds: [invoice, photo] } })
    const open = task('Stop the leak', { target: on(engine), documentIds: [photo] })
    const canceled = task('Paint it', { target: on(engine), documentIds: [dropped] })
    s.tasks.cancel(canceled, 1, {})
    task('Not here', { target: on(other), documentIds: [far] })
    task('Nor here', { documentIds: [far] })

    expect(of(on(engine))).toEqual(['Engine manual', 'Photo', 'Invoice', 'Old report', 'Undated note', 'Dropped', 'Pump manual'])
    expect(of(on(engine), false)).toEqual(['Engine manual', 'Photo', 'Old report', 'Undated note', 'Dropped'])
    expect(of(on(pump))).toEqual(['Pump manual', 'Invoice', 'Photo'])
    expect(of(vessel)).toEqual(['Elsewhere'])
    // A document is one row, with every use of it.
    const found = q.relatedDocuments(on(engine)).find((r) => r.document.id === photo)!
    expect(found.manualFor).toEqual([])
    expect(found.tasks).toEqual([
      { taskId: open, title: 'Stop the leak', state: 'pending', serviceDate: null, dateQuality: null, target: on(engine), targetName: 'Engine' },
      { taskId: latest, title: 'New', state: 'completed', serviceDate: '2026-06-01', dateQuality: 'actual', target: on(pump), targetName: 'Pump' }
    ])
  })

  it('D128: puts what is about the unit itself after its manuals and before the papers of its work, each once', () => {
    const engine = unit('Engine')
    const pump = unit('Pump', engine)
    const [manual, label, note] = [doc('Zeta manual'), doc('Label'), doc('alarm limits')]
    s.catalog.components.put(engine, { revision: s.catalog.components.get(engine).revision, modelId: model('E1', manual) })
    const invoice = doc('An invoice')
    service('New', '2026-06-01', { target: on(engine), completion: { dateQuality: 'actual', documentIds: [invoice, label] } })
    for (const d of [label, note, manual]) s.catalog.link('component', engine, d)
    const partNote = doc('A note on the pump')
    s.catalog.link('component', pump, partNote)
    s.catalog.link('component', pump, label)
    // By title, without regard to capitals.
    expect(of(on(engine))).toEqual(['Zeta manual', 'alarm limits', 'Label', 'An invoice', 'A note on the pump'])
    expect(of(on(engine), false)).toEqual(['Zeta manual', 'alarm limits', 'Label', 'An invoice'])
    const found = (d: string, parts = true) => q.relatedDocuments(on(engine), parts).find((r) => r.document.id === d)!
    // The manual is linked both ways, and the photo to both units and a service.
    expect(found(manual)).toMatchObject({ componentIds: [engine], manualFor: [{ componentIds: [engine] }], tasks: [] })
    expect(found(label)).toMatchObject({ componentIds: [engine, pump], manualFor: [], tasks: [{ title: 'New' }] })
    expect(found(label, false).componentIds).toEqual([engine])
    expect(found(partNote).componentIds).toEqual([pump])
    expect(found(invoice).componentIds).toEqual([])
    // A unit without a model has documents too.
    expect(of(on(pump))).toEqual(['A note on the pump', 'Label'])
    // As with manuals, a place lists only its own work.
    expect(of({ kind: 'system', id: system })).toEqual([])
  })

  it('keeps a photo of the problem with the equipment once the work is done, and after an undo', () => {
    const engine = unit('Engine')
    const id = task('Stop the leak', { target: on(engine), documentIds: [doc('Photo')] })
    s.tasks.complete(me, id, 1, { serviceDate: '2027-01-15', dateQuality: 'actual', documentIds: [doc('Invoice')] })
    expect(of(on(engine)).sort()).toEqual(['Invoice', 'Photo'])
    s.tasks.undo(id, s.tasks.get(id).revision)
    expect(of(on(engine))).toEqual(['Photo'])
  })

  it('covers a system or location for its own work, and refuses what does not exist', () => {
    const engine = unit('Engine')
    task('Bleed the system', { target: { kind: 'system', id: system }, documentIds: [doc('Diagram')] })
    task('On the engine', { target: on(engine), documentIds: [doc('Photo')] })
    expect(of({ kind: 'system', id: system })).toEqual(['Diagram'])
    expect(of({ kind: 'location', id: place })).toEqual([])
    expect(() => of(on(s.id()))).toThrow()
    expect(() => of({ kind: 'component' } as never)).toThrow('Say which one')
  })
})
