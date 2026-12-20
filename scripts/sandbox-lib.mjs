import { existsSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..')

/** The server launcher in SIGNALK_SERVER_DIR, a built signalk-server checkout or install. */
export function serverBin() {
  const dir = process.env.SIGNALK_SERVER_DIR
  if (!dir) throw new Error('Set SIGNALK_SERVER_DIR to a built signalk-server directory')
  const bin = join(dir, 'bin', 'signalk-server')
  if (!existsSync(bin)) throw new Error(`No signalk-server launcher at ${bin}`)
  return bin
}

/** Creates (or reuses) a configuration directory holding only this plugin. */
export function prepareConfig({ dir, port, secure = false, security } = {}) {
  if (!Number.isInteger(port) || port === 3000) throw new Error('Choose a port other than 3000')
  const configDir = dir ? resolve(dir) : mkdtempSync(join(tmpdir(), 'shipkeeper-'))
  mkdirSync(join(configDir, 'node_modules'), { recursive: true })
  const link = join(configDir, 'node_modules', 'signalk-shipkeeper')
  if (!existsSync(link)) symlinkSync(packageRoot, link, 'dir')
  const write = (name, value) => {
    const file = join(configDir, name)
    if (!existsSync(file)) writeFileSync(file, JSON.stringify(value, null, 2), { mode: 0o600 })
  }
  write('package.json', { name: 'shipkeeper-sandbox', private: true })
  write('settings.json', {
    interfaces: {},
    pipedProviders: [],
    mdns: false,
    ...(secure ? { security: { strategy: './tokensecurity' } } : {})
  })
  write('baseDeltas.json', [
    {
      context: 'vessels.self',
      updates: [{ values: [{ path: '', value: { name: 'Sandbox' } }] }]
    }
  ])
  if (secure && security) write('security.json', security)
  // Drop inherited Signal K variables so a caller's shell can't redirect the sandbox.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([k]) => !/^(SIGNALK_|SECURITYSTRATEGY|PORT|SSLPORT|EXTERNAL)/.test(k)
    )
  )
  return {
    configDir,
    env: {
      ...env,
      PORT: String(port),
      SIGNALK_NODE_CONFIG_DIR: configDir,
      // Signal K listens on every interface and has no setting for it.
      NODE_OPTIONS: `--require ${JSON.stringify(join(packageRoot, 'scripts', 'loopback.cjs'))}`
    }
  }
}
