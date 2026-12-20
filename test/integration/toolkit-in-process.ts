// The toolkit's own functions against light servers in this process, so that a
// test can afford many runs. `populate`, `plan`, `apply` and `verify` are the real ones.
import { spawn } from 'node:child_process'
import fs, { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { join } from 'node:path'
import { load } from '../unit/toolkit.js'
import { type LightVessel, startLightVessel } from './light-vessel.js'
import { Api, cleanUp, scratch } from './toolkit-helpers.js'

export type Harness = Awaited<ReturnType<typeof startHarness>>
export async function startHarness() {
  const homes = { sandbox: scratch('in-process'), fresh: scratch('in-process-fresh') }
  const flush = fs.fsyncSync
  // Nothing here has to outlive a power cut.
  fs.fsyncSync = () => {}
  syncBuiltinESMExports()
  const modules = await Promise.all(['populate', 'transfer', 'client', 'workspace', 'input', 'dataset'].map(load))
  const toolkit = Object.assign({}, ...modules)
  const boats: Record<'sandbox' | 'fresh' | 'vessel', LightVessel> = { sandbox: await startLightVessel(), fresh: await startLightVessel(), vessel: await startLightVessel() }
  // The toolkit knows its sandbox by the command line of the process.
  const posing = spawn(process.execPath, ['-e', 'process.stdin.resume().on("end", () => process.exit())', ...Object.values(homes).map((d) => join(fs.realpathSync(d), '.shipkeeper/sandboxes/posing'))], { stdio: ['pipe', 'ignore', 'ignore'] })

  return {
    toolkit,
    boats,
    /** An empty sandbox that the toolkit takes for its own. */
    async begin(name: 'sandbox' | 'fresh' = 'sandbox', keys?: unknown) {
      const home = homes[name]
      rmSync(home, { recursive: true, force: true })
      mkdirSync(home)
      for (const f of ['a', 'b', 'c']) writeFileSync(join(home, `${f}.txt`), `file ${f}`)
      const workspace = new toolkit.Workspace(home)
      if (keys) workspace.write('keys.json', keys)
      const api = new Api(boats[name].origin)
      const session = {
        workspace,
        api,
        home,
        /** Like `sandbox rebuild`: empty again, with the workspace as it was. */
        async rebuild() {
          boats[name].clear()
          const { installationId } = await api.settings()
          workspace.write('sandbox.json', { format: 1, current: { id: 'posing', port: Number(new URL(boats[name].origin).port), pid: posing.pid, installationId, createdAt: '2026-01-01T00:00:00.000Z', baseline: null }, previous: [] })
        },
        async populate(input: Record<string, any>) {
          writeFileSync(join(home, 'setup.json'), JSON.stringify(input))
          return toolkit.populate(workspace, () => {})
        }
      }
      await session.rebuild()
      return session
    },
    async close() {
      posing.kill()
      for (const b of Object.values(boats)) await b.close()
      await cleanUp()
      fs.fsyncSync = flush
      syncBuiltinESMExports()
    }
  }
}
