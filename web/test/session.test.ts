import { beforeEach, describe, expect, it, vi } from 'vitest'

const cookies = { value: '' }
vi.stubGlobal('document', { get cookie() { return cookies.value } })
vi.stubGlobal('window', { location: { hash: '' } })
const signIn = (user: string) => (cookies.value = `skLoginInfo=${user}`)
const status = (username: string) => new Response(JSON.stringify({ status: 'loggedIn', authenticationRequired: true, username, userLevel: 'readwrite' }))

let answers: ((r: Response) => void)[]
beforeEach(() => {
  answers = []
  vi.resetModules()
  vi.stubGlobal('fetch', (_: string, { signal }: RequestInit) => new Promise((done, fail) => {
    signal!.addEventListener('abort', () => fail(new DOMException('Aborted', 'AbortError')))
    answers.push(done)
  }))
})
const next = () => vi.waitUntil(() => answers.length > 0).then(() => answers.shift()!)

describe('who is signed in', () => {
  it('asks again when the account changes before the answer comes', async () => {
    signIn('ann')
    const { confirmIdentity, checkSession } = await import('../src/session/session')
    const first = checkSession()
    const answer = await next()
    signIn('bob')
    const confirmed = confirmIdentity()
    answer(status('ann'))
    ;(await next())(status('bob'))
    expect(await confirmed).toBe('user:bob')
    expect((await first).identity).toBe('user:bob')
  })
  it('never vouches for the earlier account while a new check is under way', async () => {
    signIn('ann')
    const { confirmIdentity, checkSession } = await import('../src/session/session')
    const first = checkSession()
    ;(await next())(status('ann'))
    await first
    signIn('bob')
    void checkSession()
    const confirmed = confirmIdentity()
    ;(await next())(status('bob'))
    expect(await confirmed).toBe('user:bob')
  })
})

describe('the oldest supported browsers', () => {
  it('can read and cancel without AbortSignal.any', async () => {
    const any = AbortSignal.any
    delete (AbortSignal as { any?: unknown }).any
    try {
      const { request } = await import('../src/api/client')
      const read = request('/x', { signal: new AbortController().signal })
      ;(await next())(new Response('{"ok":true}'))
      expect((await read).body).toEqual({ ok: true })
      const controller = new AbortController()
      const canceled = request('/x', { signal: controller.signal })
      controller.abort()
      await expect(canceled).rejects.toThrow('Aborted')
    } finally {
      AbortSignal.any = any
    }
  })
})
