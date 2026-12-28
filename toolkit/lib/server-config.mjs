// Prepares and finds an isolated Signal K server. Shared by the toolkit's
// sandbox, `npm run sandbox` and the integration tests.
import { accessSync, constants, existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

/** The launcher in SIGNALK_SERVER_DIR, a built signalk-server checkout or install. */
export function serverBin() {
  const dir = process.env.SIGNALK_SERVER_DIR
  if (!dir) throw new Error('Set SIGNALK_SERVER_DIR to a built signalk-server directory')
  const bin = join(dir, 'bin', 'signalk-server')
  if (!existsSync(bin)) throw new Error(`No signalk-server launcher at ${bin}`)
  return bin
}

/** SIGNALK_SERVER_DIR if set, else a signalk-server installed here or on the PATH. */
export function findServer(from = process.cwd()) {
  if (process.env.SIGNALK_SERVER_DIR) return serverBin()
  for (const base of [from, packageRoot]) {
    try {
      const entry = createRequire(pathToFileURL(join(base, 'index.js'))).resolve('signalk-server/package.json')
      const bin = join(dirname(entry), 'bin', 'signalk-server')
      if (existsSync(bin)) return bin
    } catch {
      // Not installed there.
    }
  }
  for (const dir of (process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
    const bin = join(dir, 'signalk-server')
    try {
      accessSync(bin, constants.X_OK)
      return realpathSync(bin)
    } catch {
      // Not in this directory.
    }
  }
  throw new Error('No signalk-server found. Install one (npm install -g signalk-server), or set SIGNALK_SERVER_DIR to its directory.')
}

/**
 * Creates (or reuses) a configuration directory holding only this plugin. With
 * `stopWith`, the server exits once the process with that ID is gone. With
 * `timeZone`, it keeps its calendar there.
 */
export function prepareConfig({ dir, port, secure = false, security, timeZone, stopWith = process.env.SHIPKEEPER_STOP_WITH } = {}) {
  if (!Number.isInteger(port) || port === 3000) throw new Error('Choose a port other than 3000')
  const configDir = dir ? resolve(dir) : mkdtempSync(join(tmpdir(), 'shipkeeper-'))
  mkdirSync(join(configDir, 'node_modules'), { recursive: true })
  const link = join(configDir, 'node_modules', 'signalk-shipkeeper')
  // An update can put the toolkit elsewhere, such as under another version of
  // Node.js. The old link would then still start the old ShipKeeper, or nothing.
  const found = lstatSync(link, { throwIfNoEntry: false })
  if (found?.isSymbolicLink()) unlinkSync(link)
  if (!found || found.isSymbolicLink()) symlinkSync(packageRoot, link, 'dir')
  const write = (name, value) => {
    const file = join(configDir, name)
    if (!existsSync(file)) writeFileSync(file, JSON.stringify(value, null, 2), { mode: 0o600 })
  }
  write('package.json', { name: 'shipkeeper-sandbox', private: true })
  write('settings.json', {
    // These would open fixed ports, and announce this server to chartplotters.
    interfaces: { 'nmea-tcp': false, tcp: false, mfd_webapp: false },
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
  // Drop inherited Signal K variables so a caller's shell can't redirect the
  // sandbox, and toolkit variables so it never holds a vessel's credentials.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([k]) => !/^(SIGNALK_|SHIPKEEPER_|SECURITYSTRATEGY|PORT|SSLPORT|EXTERNAL)/.test(k)
    )
  )
  return {
    configDir,
    env: {
      ...env,
      PORT: String(port),
      SIGNALK_NODE_CONFIG_DIR: configDir,
      // Otherwise the server asks the npm registry for updates, at start and daily.
      SIGNALK_DISABLE_SERVER_UPDATES: '1',
      ...(timeZone ? { TZ: timeZone } : {}),
      ...(stopWith ? { SHIPKEEPER_STOP_WITH: String(stopWith) } : {}),
      // Signal K listens on every interface and has no setting for it.
      NODE_OPTIONS: `--require ${JSON.stringify(join(packageRoot, 'toolkit', 'lib', 'loopback.cjs'))}`
    }
  }
}
