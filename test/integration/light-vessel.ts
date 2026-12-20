// A vessel without Signal K around it: the built plugin behind a plain HTTP
// server in this process. It starts in milliseconds, can be put back to a saved
// state, and can lose the connection before or after it handles a request.
import { cpSync, readdirSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import express from 'express'
import { RESOURCE_BASE } from '../../src/api/openapi.js'
import { ROOT, scratch } from './toolkit-helpers.js'

export interface Fault {
  /** Which write to disturb, counted from 1. */
  at: number
  when: 'before' | 'after'
  /** Runs just before the connection is dropped. */
  then?: () => void
}

export async function startLightVessel() {
  const data = scratch('light-vessel')
  const errors: string[] = []
  let providers: Record<string, any> = {}
  const app = {
    getDataDirPath: () => data,
    getSelfPath: () => undefined,
    getMetadata: () => undefined,
    handleMessage() {},
    setPluginStatus() {},
    error: (message: string) => void errors.push(message),
    subscriptionmanager: { subscribe() {} },
    registerResourceProvider: ({ type, methods }: any) => void (providers[type] = methods)
  }
  const plugin = require(join(ROOT, 'dist/index.js'))(app)
  let fault: Fault | null = null
  /** Drops every so many reads. 0 drops none. */
  let flaky = 0
  let reads = 0
  /** Every write that arrived, in order. */
  const writes: string[] = []

  const host = express()
  host.use((req, res, next) => {
    const isWrite = req.method === 'PUT' || (req.method === 'POST' && !/\/(validate|review|preview)/.test(req.path))
    if (!isWrite) {
      if (flaky && ++reads % flaky === 0) return void req.socket.destroy()
      return next()
    }
    writes.push(`${req.method} ${req.path}`)
    if (!fault || writes.length !== fault.at) return next()
    const { when, then } = fault
    fault = null
    const drop = () => {
      then?.()
      req.socket.destroy()
    }
    if (when === 'before') return drop()
    // The request is carried out, and its answer is lost.
    res.end = ((..._: unknown[]) => (drop(), res)) as never
    next()
  })
  host.use(express.json({ limit: '5mb' }))
  const answer = (run: (type: any, req: express.Request) => Promise<unknown>) => async (req: express.Request, res: express.Response) => {
    try {
      res.json(await run(providers[req.params.type!], req))
    } catch (error) {
      // Signal K hides the reason too, so the toolkit has to ask for it.
      res.status((error as any).code === 'ENOENT' ? 404 : ((error as any).status ?? 500)).json({ message: 'Refused' })
    }
  }
  host.get(`${RESOURCE_BASE}/:type`, answer((type, req) => type.listResources(req.query)))
  host.get(`${RESOURCE_BASE}/:type/:id`, answer((type, req) => type.getResource(req.params.id)))
  host.put(`${RESOURCE_BASE}/:type/:id`, answer(async (type, req) => (await type.setResource(req.params.id, req.body), { state: 'COMPLETED' })))
  const router = express.Router()
  plugin.registerWithRouter(router)
  host.use('/plugins/signalk-shipkeeper', router)
  const server = createServer(host)
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  plugin.start({})

  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    writes,
    errors,
    /** Loses the connection around one of the next writes. */
    disturb(next: Fault | null) {
      writes.length = 0
      fault = next
    },
    isDisturbed: () => fault !== null,
    /** Loses the connection on every so many reads, until called with 0. */
    dropReads(every: number) {
      flaky = every
      reads = 0
    },
    /** Keeps the records as they are now. Returns a function that puts them back. */
    save() {
      const copy = join(scratch('light-vessel-copy'), 'data')
      const reload = (swap: () => void) => {
        plugin.stop()
        swap()
        providers = {}
        plugin.start({})
      }
      reload(() => cpSync(data, copy, { recursive: true }))
      return () => reload(() => (rmSync(data, { recursive: true }), cpSync(copy, data, { recursive: true })))
    },
    /** Starts over as a new, empty installation. */
    clear() {
      plugin.stop()
      for (const f of readdirSync(data)) rmSync(join(data, f), { recursive: true })
      providers = {}
      plugin.start({})
    },
    async close() {
      plugin.stop()
      server.closeAllConnections()
      await new Promise((done) => server.close(done))
    }
  }
}
export type LightVessel = Awaited<ReturnType<typeof startLightVessel>>
