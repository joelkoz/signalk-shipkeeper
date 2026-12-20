// A simulated vessel behind a proxy, and the toolkit commands run against it.
import { expect } from 'vitest'
import { type TestServer, startServer } from './server.js'
import { Api, Workspace, cleanUp, startProxy, surprises } from './toolkit-helpers.js'

export interface Boat {
  server: TestServer
  vessel: Api
  proxy: Awaited<ReturnType<typeof startProxy>>
  installation: string
}
const boats: Boat[] = []
export async function newBoat(env: Record<string, string> = {}): Promise<Boat> {
  const server = await startServer({ env })
  const vessel = new Api(server.origin, server.token('writer'))
  const boat = { server, vessel, proxy: await startProxy(server.origin), installation: (await vessel.settings()).installationId }
  boats.push(boat)
  return boat
}
export async function cleanUpBoats() {
  await cleanUp()
  for (const { server, proxy } of boats.splice(0)) {
    await proxy.close()
    await server.dispose()
  }
}
export const sandboxOf = async (w: Workspace, action = 'start') => new Api(new URL((await w.ok('sandbox', action)).url).origin)
export const toolsFor = (w: Workspace, b: Boat) => ({
  /** What the crew does aboard while a plan is applied, as type and ID. */
  meanwhile: [] as string[],
  plan: () => w.run('plan', '--to', b.proxy.origin),
  /** However it ends, only what the plan showed may have changed aboard. */
  async apply(id: string, ...more: string[]) {
    const before = await b.vessel.everything()
    const result = await w.run('apply', '--to', b.proxy.origin, '--plan', id, '--confirm', b.installation, ...more)
    expect(surprises(before, await b.vessel.everything(), w.read(`.shipkeeper/plans/${id}/plan.json`), this.meanwhile)).toEqual([])
    return result
  },
  verify: (...more: string[]) => w.run('verify', '--to', b.proxy.origin, ...more)
})
export const done = { code: 0, problems: [], failed: [] }
export const outcome = (r: any) => ({ code: r.code, problems: r.out?.verification?.problems, failed: r.out?.failed })
export const open = (r: any) => r.out.conflicts.filter((c: any) => !c.decision)
/** Kills the toolkit the moment it sends a matching request, before the vessel sees it. */
export const killOn = (w: Workspace, b: Boat, suffix: string) =>
  b.proxy.once({ match: (method, path) => method === 'POST' && path.endsWith(suffix), before: () => new Promise((gone) => (w.running!.once('close', () => gone(false)), w.running!.kill('SIGKILL'))) })
export const correct = async (api: Api, id: string, change: object) => api.call('correctService', { taskId: id, expectedRevision: (await api.get('Tasks', id)).revision, ...change })
