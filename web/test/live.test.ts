import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const page = { visible: true, listeners: new Map<string, () => void>() }
const { Live, reconnected, setLive } = await (async () => {
  const listen = { addEventListener: (type: string, f: () => void) => void page.listeners.set(type, f), removeEventListener: () => {} }
  vi.stubGlobal('window', { ...listen, location: { hash: '' } })
  vi.stubGlobal('document', { ...listen, cookie: '', get visibilityState() { return page.visible ? 'visible' : 'hidden' } })
  return import('../src/session/live')
})()
const { applyChanges, refreshAll } = await import('../src/api/queries')

class FakeSocket {
  static OPEN = 1
  static all: FakeSocket[] = []
  readyState = 0
  onopen?: () => void
  onclose?: () => void
  onmessage?: (event: { data: string }) => void
  closed = false
  sent: any[] = []
  constructor() {
    FakeSocket.all.push(this)
  }
  send(text: string) {
    // As a real one does.
    if (this.readyState === 0) throw new DOMException("Failed to execute 'send' on 'WebSocket': Still in CONNECTING state.", 'InvalidStateError')
    this.sent.push(JSON.parse(text))
  }
  close() {
    this.closed = true
    this.readyState = 3
  }
  open() {
    this.readyState = 1
    this.onopen!()
  }
  /** Connects, and answers echoes as Signal K does. */
  accept() {
    this.open()
    this.echo()
  }
  echo() {
    const asked = this.sent.filter((m) => m.query).at(-1)
    this.onmessage!({ data: JSON.stringify({ requestId: asked.requestId, statusCode: 404 }) })
  }
}
const newest = () => FakeSocket.all.at(-1)!
let answers: ((reachable: boolean) => void)[]
let events: string[]
let live: InstanceType<typeof Live>
beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(Math, 'random').mockReturnValue(0.5)
  vi.stubGlobal('WebSocket', FakeSocket)
  FakeSocket.all = []
  answers = []
  events = []
  live = new Live(() => 'ws://boat', {
    onChanges: () => void events.push('changes'),
    onReconnect: () => void events.push('refresh'),
    onFailure: () => void events.push('failure'),
    reachable: () => new Promise((done) => answers.push(done))
  })
  live.start()
})
afterEach(() => {
  live.stop()
  vi.useRealTimers()
})
const settle = () => vi.advanceTimersByTimeAsync(0)
const answer = async (n: number, reachable: boolean) => (answers[n]!(reachable), settle())

describe('the change stream', () => {
  it('counts as open, and refreshes, only once the subscription is in place', () => {
    newest().open()
    expect(newest().sent[0].subscribe).toHaveLength(2)
    expect([live.connection.get(), events]).toEqual(['connecting', []])
    newest().echo()
    expect([live.connection.get(), events]).toEqual(['open', ['refresh']])
  })
  it('passes over what Signal K sends again to every new subscriber, and hears what changes after that', async () => {
    const change = (id: string) => newest().onmessage!({ data: JSON.stringify({ updates: [{ values: [{ path: `resources.shipkeeperTasks.${id}` }] }] }) })
    newest().open()
    change('old')
    // Many can take longer than the wait that gathers them.
    await vi.advanceTimersByTimeAsync(500)
    change('older')
    newest().echo()
    await vi.advanceTimersByTimeAsync(500)
    expect(events).toEqual(['refresh'])
    change('new')
    await vi.advanceTimersByTimeAsync(500)
    expect(events).toEqual(['refresh', 'changes'])
  })
  it('lets reading begin once the stream is open, after the refresh that goes with it', () => {
    live.begun.subscribe((begun) => void events.push(`begun ${begun}`))
    newest().open()
    expect(live.begun.get()).toBe(false)
    newest().echo()
    expect(events).toEqual(['refresh', 'begun true'])
    // What is on screen stays readable while the account changes.
    live.restart()
    expect(live.begun.get()).toBe(true)
    live.stop()
    live.start()
    expect(live.begun.get()).toBe(false)
  })
  it.each([true, false])('lets reading begin when there is no stream, whether the boat answers or not: %s', async (reachable) => {
    newest().onclose!()
    expect(live.begun.get()).toBe(false)
    await answer(0, reachable)
    expect(live.begun.get()).toBe(true)
  })
  it('does not keep anyone waiting for a slow stream', async () => {
    await vi.advanceTimersByTimeAsync(999)
    expect(live.begun.get()).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect([live.begun.get(), live.connection.get(), events]).toEqual([true, 'connecting', []])
    // What was read meanwhile can be out of date.
    newest().accept()
    expect(events).toEqual(['refresh'])
  })
  it('gives up on a connection that is stuck', async () => {
    const stuck = newest()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(stuck.closed).toBe(true)
    await vi.advanceTimersByTimeAsync(600)
    expect(FakeSocket.all).toHaveLength(2)
  })
  it('replaces a stuck connection when asked to try now', () => {
    const stuck = newest()
    live.retry()
    expect([stuck.closed, FakeSocket.all.length]).toEqual([true, 2])
    newest().accept()
    live.retry()
    expect(FakeSocket.all).toHaveLength(2)
  })
  it.each([
    ['on a timer', () => vi.advanceTimersByTimeAsync(30_000)],
    ['when the page is shown again', async () => page.listeners.get('visibilitychange')!()],
    ['after a request got no answer', async () => live.probe()]
  ])('notices a stream that went silent: %s', async (_, prompt) => {
    newest().accept()
    await prompt()
    await vi.advanceTimersByTimeAsync(5000)
    await answer(answers.length - 1, false)
    expect(live.connection.get()).toBe('lost')
  })
  it('stops counting as open as soon as the stream breaks, and survives a question meanwhile', async () => {
    newest().accept()
    newest().onclose!()
    expect(live.connection.get()).toBe('connecting')
    await vi.advanceTimersByTimeAsync(600)
    expect(FakeSocket.all).toHaveLength(2)
    // A request loses its answer while the new socket is still connecting.
    expect(() => live.probe()).not.toThrow()
    newest().accept()
    await vi.advanceTimersByTimeAsync(6000)
    expect([live.connection.get(), FakeSocket.all.length]).toEqual(['open', 2])
  })
  it.each([
    ['another account signs in', () => live.restart()],
    ['someone signs out and in', () => (live.stop(), live.start())]
  ])('has no word on the connection just after %s', (_, change) => {
    newest().accept()
    change()
    expect(live.connection.get()).toBe('connecting')
    expect(() => live.probe()).not.toThrow()
  })
  it('lets a waiting save go on when nobody is signed in any more', async () => {
    newest().accept()
    setLive(live)
    newest().onclose!()
    let resolved = false
    void reconnected(0).then(() => (resolved = true))
    await vi.advanceTimersByTimeAsync(400)
    expect(resolved).toBe(false)
    live.stop()
    await settle()
    expect(resolved).toBe(true)
  })
  it('keeps a stream that answers', async () => {
    newest().accept()
    live.probe()
    newest().echo()
    await vi.advanceTimersByTimeAsync(5000)
    expect([live.connection.get(), FakeSocket.all.length]).toEqual(['open', 1])
  })
  it('keeps the newest word on whether the boat can be reached', async () => {
    newest().onclose!()
    await vi.advanceTimersByTimeAsync(600)
    newest().onclose!()
    await answer(1, true)
    await answer(0, false)
    expect(live.connection.get()).toBe('limited')
  })
  it('ignores answers to questions from before it stopped', async () => {
    newest().onclose!()
    live.stop()
    live.start()
    await answer(0, false)
    expect(live.connection.get()).toBe('connecting')
  })
  it('slows down for a stream that keeps opening and closing', async () => {
    for (let t = 0; t < 10_000; t += 50) {
      const socket = newest()
      if (!socket.closed && !socket.sent.length) {
        socket.accept()
        socket.onclose!()
      }
      await vi.advanceTimersByTimeAsync(50)
    }
    expect(FakeSocket.all.length).toBeLessThanOrEqual(6)
    expect(events.filter((e) => e === 'refresh').length).toBeLessThanOrEqual(3)
    expect(events.filter((e) => e === 'failure')).toHaveLength(1)
  })
  it('retries quickly again once a stream has lasted', async () => {
    for (let i = 0; i < 5; i++) {
      newest().onclose!()
      await vi.advanceTimersByTimeAsync(40_000)
    }
    live.retry()
    newest().accept()
    await vi.advanceTimersByTimeAsync(15_000)
    const count = FakeSocket.all.length
    newest().onclose!()
    await vi.advanceTimersByTimeAsync(600)
    expect(FakeSocket.all).toHaveLength(count + 1)
  })
  it('refreshes about every half minute while only the stream is blocked', async () => {
    for (let t = 0; t < 120_000; t += 500) {
      newest().onclose?.()
      while (answers.length) answers.shift()!(true)
      await vi.advanceTimersByTimeAsync(500)
    }
    expect(live.connection.get()).toBe('limited')
    const refreshes = events.filter((e) => e === 'refresh').length
    expect(refreshes).toBeGreaterThanOrEqual(3)
    expect(refreshes).toBeLessThanOrEqual(5)
  })
})

describe('refreshing', () => {
  it.each([
    ['a change', (c: QueryClient) => applyChanges(c, { records: new Map([['shipkeeperTasks', new Set(['t'])]]), notification: false })],
    ['a reconnect', refreshAll]
  ] as const)('reads a list again when %s arrives during its first load', async (_, refresh) => {
    const client = new QueryClient()
    const loads: ((value: string) => void)[] = []
    const observer = new QueryObserver(client, { queryKey: ['op', 'listOutstandingTasks', {}], staleTime: 60_000, queryFn: () => new Promise<string>((done) => loads.push(done)) })
    const stop = observer.subscribe(() => {})
    const refreshed = refresh(client)
    loads[0]!('before the change')
    await settle()
    expect(loads).toHaveLength(2)
    loads[1]!('after the change')
    await refreshed
    expect(observer.getCurrentResult().data).toBe('after the change')
    stop()
  })
})

it('does not read a file twice when a reconnect arrives while it loads', async () => {
  const client = new QueryClient()
  const loads: ((value: string) => void)[] = []
  const observer = new QueryObserver(client, { queryKey: ['file', 'photo'], queryFn: () => new Promise<string>((done) => loads.push(done)) })
  const stop = observer.subscribe(() => {})
  const refreshed = refreshAll(client)
  loads[0]!('all of it')
  await refreshed
  expect(loads).toHaveLength(1)
  expect(observer.getCurrentResult()).toMatchObject({ data: 'all of it', isFetching: false })
  stop()
})

it('reads everything again after a reconnect, except a file that is already here', async () => {
  const client = new QueryClient()
  client.setQueryData(['records', 'shipkeeperDocuments', {}], [])
  client.setQueryData(['file', 'loaded'], '# Winter')
  await client.prefetchQuery({ queryKey: ['file', 'failed'], queryFn: () => Promise.reject(new Error('no answer')), retry: false })
  await refreshAll(client)
  const stale = (...key: unknown[]) => client.getQueryState(key)!.isInvalidated
  expect(stale('records', 'shipkeeperDocuments', {})).toBe(true)
  expect(stale('file', 'loaded')).toBe(false)
  expect(stale('file', 'failed')).toBe(true)
  client.clear()
})
