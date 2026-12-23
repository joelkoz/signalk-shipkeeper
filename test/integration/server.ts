// Starts a real Signal K server in its own configuration directory for a test.
import { type ChildProcess, spawn } from 'node:child_process'
import { createHmac, randomBytes } from 'node:crypto'
import { rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { prepareConfig, serverBin } from '../../scripts/sandbox-lib.mjs'

export const USERS = ['admin', 'writer', 'second', 'reader'] as const
export type User = (typeof USERS)[number]
const TYPES: Record<User, string> = {
  admin: 'admin',
  writer: 'readwrite',
  second: 'readwrite',
  reader: 'readonly'
}
/** Everyone's, for the login page. */
export const PASSWORD = 'only for this test'

export interface TestServer {
  origin: string
  configDir: string
  /** Output so far, for failure messages. */
  log(): string
  token(user: User): string
  request(path: string, options?: RequestOptions): Promise<{ status: number; body: any; headers: Headers }>
  /** Stops the server cleanly, keeping its configuration directory. */
  stop(): Promise<void>
  /** Starts it again on the same directory and port. */
  start(): Promise<void>
  /** Stops the server and deletes its directory. */
  dispose(): Promise<void>
}
export interface RequestOptions {
  as?: User
  method?: string
  body?: unknown
  headers?: Record<string, string>
}

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')

async function freePort(): Promise<number> {
  const probe = createServer()
  await new Promise<void>((done) => probe.listen(0, '127.0.0.1', done))
  const { port } = probe.address() as AddressInfo
  await new Promise((done) => probe.close(done))
  return port
}

/** `extra` is read at each start. With `start: false`, the caller prepares the directory and starts the server. */
export async function startServer({
  secure = true,
  env: extra = {} as Record<string, string>,
  preload = [] as string[],
  start = true
} = {}): Promise<TestServer> {
  const port = await freePort()
  const secret = randomBytes(32).toString('hex')
  const password = secure ? createRequire(serverBin())('bcryptjs').hashSync(PASSWORD, 4) : undefined
  const { configDir, env } = prepareConfig({
    port,
    secure,
    stopWith: process.pid,
    security: {
      allow_readonly: false,
      expiration: 'NEVER',
      users: USERS.map((username) => ({ username, type: TYPES[username], password })),
      devices: []
    }
  })
  const origin = `http://127.0.0.1:${port}`
  let child: ChildProcess | undefined
  let output = ''

  const token = (user: User) => {
    const unsigned = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ id: user, iat: Math.floor(Date.now() / 1000) })}`
    return `${unsigned}.${createHmac('sha256', secret).update(unsigned).digest('base64url')}`
  }

  const server: TestServer = {
    origin,
    configDir,
    log: () => output,
    token,
    async request(path, { as, method = 'GET', body, headers = {} } = {}) {
      const response = await fetch(origin + path, {
        method,
        headers: {
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(as && secure ? { authorization: `Bearer ${token(as)}` } : {}),
          ...headers
        },
        body: body === undefined ? undefined : JSON.stringify(body)
      })
      const text = await response.text()
      let parsed: unknown = text
      try {
        parsed = JSON.parse(text)
      } catch {
        // Not JSON, so keep the text.
      }
      return { status: response.status, body: parsed, headers: response.headers }
    },
    async start() {
      const proc = spawn(process.execPath, [serverBin(), '-c', configDir], {
        env: {
          ...env,
          NODE_OPTIONS: [env.NODE_OPTIONS, ...preload.map((file) => `--require ${JSON.stringify(file)}`)].join(' '),
          SECRETKEY: secret,
          ...extra
        },
        stdio: ['ignore', 'pipe', 'pipe']
      })
      child = proc
      proc.stdout.on('data', (chunk) => (output += chunk))
      proc.stderr.on('data', (chunk) => (output += chunk))
      const deadline = Date.now() + 45_000
      for (;;) {
        if (proc.exitCode !== null || proc.signalCode !== null) throw new Error(`Server exited early:\n${output}`)
        if (Date.now() > deadline) throw new Error(`Server did not become ready:\n${output}`)
        try {
          const { status } = await server.request('/plugins/signalk-shipkeeper/status', { as: 'admin' })
          if (status === 200) return
        } catch {
          // Not listening yet.
        }
        await new Promise((done) => setTimeout(done, 100))
      }
    },
    async stop() {
      const proc = child
      child = undefined
      if (!proc || proc.exitCode !== null || proc.signalCode !== null) return
      const exited = new Promise((done) => proc.once('exit', done))
      proc.kill('SIGTERM')
      const force = setTimeout(() => proc.kill('SIGKILL'), 10_000)
      await exited
      clearTimeout(force)
    },
    async dispose() {
      await server.stop()
      rmSync(configDir, { recursive: true, force: true })
    }
  }
  try {
    if (start) await server.start()
  } catch (error) {
    await server.dispose()
    throw error
  }
  return server
}
