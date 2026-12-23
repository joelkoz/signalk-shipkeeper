// Who is signed in, according to the server. The readable skLoginInfo cookie
// only prompts a recheck. It is never taken as proof of anything.
import { request } from '../api/client'
import { ConnectionError } from '../api/errors'
import { Store, useStore } from '../lib/store'

export interface Session {
  /** Null until the server has answered once. */
  identity: string | null
  /** The signed-in user, or null for a guest or a server without security. */
  user: string | null
  /** False when the server has security turned off, so everyone shares access. */
  secured: boolean
  canRead: boolean
  canWrite: boolean
}
interface LoginStatus {
  status?: string
  username?: string
  userLevel?: string
  readOnlyAccess?: boolean
  authenticationRequired?: boolean
}

export function toSession(s: LoginStatus): Session {
  if (s.authenticationRequired === false) return { identity: 'open', user: null, secured: false, canRead: true, canWrite: true }
  const user = s.status === 'loggedIn' ? (s.username ?? '') : null
  return {
    identity: user === null ? 'guest' : `user:${user}`,
    user,
    secured: true,
    canRead: user !== null || s.readOnlyAccess === true,
    canWrite: user !== null && (s.userLevel === 'admin' || s.userLevel === 'readwrite')
  }
}

const UNKNOWN: Session = { identity: null, user: null, secured: true, canRead: false, canWrite: false }
export const session = new Store<Session>(UNKNOWN)
export const useSession = () => useStore(session)

const cookie = () => /(?:^|;\s*)skLoginInfo=([^;]*)/.exec(document.cookie)?.[1] ?? ''
/** The cookie that went with the last answer. */
let seenCookie = cookie()
let checking: Promise<Session> | null = null

/** Asks the server who is signed in. A failed request changes nothing, since it does not prove a logout. */
export function checkSession(): Promise<Session> {
  checking ??= ask().finally(() => (checking = null))
  return checking
}
async function ask(): Promise<Session> {
  for (let tries = 0; ; tries++) {
    const before = cookie()
    const { status, body } = await request('/skServer/loginStatus')
    if (status !== 200 || typeof body !== 'object' || body === null) throw new ConnectionError(`HTTP ${status}`)
    // Someone signed in or out meanwhile, so this answer may be about the account before.
    if (cookie() !== before && tries < 5) continue
    seenCookie = before
    const next = toSession(body as LoginStatus)
    const current = session.get()
    const same = current.identity === next.identity && current.canWrite === next.canWrite && current.canRead === next.canRead
    if (!same) session.set(next)
    return session.get()
  }
}

/** The current identity, asking again first if the session cookie changed. */
export async function confirmIdentity(): Promise<string> {
  while (checking || session.get().identity === null || cookie() !== seenCookie) await checkSession()
  return session.get().identity!
}

/** Watches for a login, logout or account change made in another tab or app. */
export function watchSession(): () => void {
  let lastCheck = Date.now()
  const quietly = () => {
    lastCheck = Date.now()
    checkSession().catch(() => {})
  }
  const look = () => {
    if (cookie() !== seenCookie) quietly()
  }
  const returned = () => {
    if (document.visibilityState === 'visible' && (cookie() !== seenCookie || Date.now() - lastCheck > 60_000)) quietly()
  }
  const timer = setInterval(look, 2000)
  document.addEventListener('visibilitychange', returned)
  window.addEventListener('focus', returned)
  return () => {
    clearInterval(timer)
    document.removeEventListener('visibilitychange', returned)
    window.removeEventListener('focus', returned)
  }
}

/** Ends the session of this browser, for every Signal K app in it. */
export async function signOut(): Promise<void> {
  const { status } = await request('/signalk/v1/auth/logout', { method: 'PUT' })
  if (status !== 200) throw new ConnectionError(`HTTP ${status}`)
}

/** The server's own login page, which comes back here afterwards. `ask` keeps single sign-on from choosing the same person again. */
export const loginUrl = (hash: string, ask = false) =>
  `/admin/#/login?${ask ? 'noAutoLogin=true&' : ''}redirect=${encodeURIComponent(`${window.location.pathname}${hash}`)}`
