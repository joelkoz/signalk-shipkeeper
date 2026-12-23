// The disposable Signal K server where an installation is built and reviewed.
// It listens on this computer only and holds nothing but ShipKeeper.
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { closeSync, openSync, readFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { Client } from './client.mjs'
import { readInstallation } from './dataset.mjs'
import { findServer, prepareConfig } from './server-config.mjs'
import { ToolkitError, until } from './util.mjs'
import { isAlive } from './workspace.mjs'

const RECORD = 'sandbox.json'
const START_TIMEOUT = 90_000

export const sandboxRecord = (workspace) => workspace.read(RECORD, { format: 1, current: null, previous: [] })
const directoryOf = (workspace, sandbox) => workspace.path('sandboxes', sandbox.id)
export const sandboxUrl = (sandbox) => `http://127.0.0.1:${sandbox.port}`

/** A port another program uses on any address counts as taken, even if this one could be shared. */
async function isFree(port) {
  for (const host of ['127.0.0.1', '::1', '0.0.0.0', '::']) {
    const free = await new Promise((done) => {
      const probe = createServer()
      // This computer may not have every kind of address.
      probe.once('error', (error) => done(['EADDRNOTAVAIL', 'EAFNOSUPPORT'].includes(error.code)))
      probe.listen({ port, host, exclusive: true }, () => probe.close(() => done(true)))
    })
    if (!free) return false
  }
  return true
}
async function freePort() {
  for (;;) {
    const probe = createServer()
    await new Promise((done, fail) => probe.once('error', fail).listen(0, '127.0.0.1', done))
    const { port } = probe.address()
    await new Promise((done) => probe.close(done))
    if (await isFree(port)) return port
  }
}

/** Whether a process is the server started for this sandbox, judged by its command line. */
function isSandboxProcess(workspace, sandbox) {
  if (!isAlive(sandbox.pid)) return false
  try {
    const command = execFileSync('ps', ['-ww', '-o', 'command=', '-p', String(sandbox.pid)], { encoding: 'utf8' })
    return command.includes(directoryOf(workspace, sandbox))
  } catch {
    return false
  }
}

/** A client for the running sandbox, after checking that it is the recorded one. */
export async function connectSandbox(workspace) {
  const { current } = sandboxRecord(workspace)
  if (!current) throw new ToolkitError('This workspace has no sandbox yet. Run: shipkeeper-setup sandbox start')
  if (!isSandboxProcess(workspace, current)) throw new ToolkitError('The sandbox is not running. Run: shipkeeper-setup sandbox start')
  const client = new Client(sandboxUrl(current), { name: 'the sandbox' })
  const installation = await readInstallation(client)
  if (installation.id !== current.installationId) throw new ToolkitError(`Port ${current.port} answers for another installation, not for this sandbox`)
  return { client, installation, sandbox: current }
}

async function checkPort(port) {
  if (port === 3000) throw new ToolkitError('Port 3000 belongs to the ordinary Signal K server. Choose another.')
  if (port && !(await isFree(port))) throw new ToolkitError(`Port ${port} is in use`)
}

/** Whether this computer knows a time zone by that name. */
const isTimeZone = (name) => {
  try {
    return Boolean(new Intl.DateTimeFormat('en', { timeZone: name }))
  } catch {
    return false
  }
}

/**
 * `timeZone` should be the vessel's. Both servers decide from their own calendar
 * which day it is, and which counter a reading of that day came from.
 */
export async function startSandbox(workspace, { port, timeZone, vesselTimeZone } = {}) {
  if (timeZone && !isTimeZone(timeZone)) throw new ToolkitError(`${timeZone} is not a time zone. Use a name such as America/New_York or Etc/UTC.`)
  const record = sandboxRecord(workspace)
  if (record.current && isSandboxProcess(workspace, record.current)) {
    if (port && port !== record.current.port) throw new ToolkitError(`The sandbox is already running on port ${record.current.port}. Stop it first.`)
    if (timeZone && timeZone !== record.current.timeZone) throw new ToolkitError('The sandbox is running in another time zone. Stop it first.')
    return { ...(await ready(workspace, record, null)), alreadyRunning: true }
  }
  await checkPort(port)
  const current = record.current ?? { id: randomUUID(), createdAt: new Date().toISOString(), baseline: null, timeZone: vesselTimeZone && isTimeZone(vesselTimeZone) ? vesselTimeZone : undefined }
  if (timeZone) current.timeZone = timeZone
  current.port = port ?? (current.port && (await isFree(current.port)) ? current.port : await freePort())
  const bin = findServer(workspace.root)
  const dir = directoryOf(workspace, current)
  const { configDir, env } = prepareConfig({ dir, port: current.port, timeZone: current.timeZone })
  const log = openSync(workspace.path('sandboxes', `${current.id}.log`), 'a', 0o600)
  const child = spawn(process.execPath, [bin, '-c', configDir], { env, cwd: configDir, detached: true, stdio: ['ignore', log, log] })
  closeSync(log)
  const started = new Promise((done, fail) => child.once('spawn', done).once('error', fail))
  await started.catch((error) => {
    throw new ToolkitError(`Could not start the sandbox: ${error.message}`)
  })
  child.unref()
  record.current = { ...current, pid: child.pid, startedAt: new Date().toISOString() }
  // Recorded before it is ready, so an interrupted start can still be stopped.
  workspace.write(RECORD, record)
  return ready(workspace, record, child)
}

async function ready(workspace, record, child) {
  const sandbox = record.current
  const client = new Client(sandboxUrl(sandbox), { name: 'the sandbox' })
  const installation = await until(
    async () => {
      if (child && (child.exitCode !== null || child.signalCode !== null)) throw new ToolkitError(`The sandbox stopped while starting. See ${workspace.path('sandboxes', `${sandbox.id}.log`)}`, lastLines(workspace, sandbox))
      return readInstallation(client).catch(() => null)
    },
    { timeout: START_TIMEOUT, failure: () => `The sandbox did not answer. See ${workspace.path('sandboxes', `${sandbox.id}.log`)}` }
  )
  if (sandbox.installationId && sandbox.installationId !== installation.id) throw new ToolkitError(`Port ${sandbox.port} answers for another installation, not for this sandbox`)
  if (!sandbox.installationId) {
    sandbox.installationId = installation.id
    workspace.write(RECORD, record)
  }
  return { sandbox, installation }
}
function lastLines(workspace, sandbox) {
  return readFileSync(workspace.path('sandboxes', `${sandbox.id}.log`), 'utf8').trim().split('\n').slice(-10)
}

export async function sandboxStatus(workspace) {
  const { current, previous } = sandboxRecord(workspace)
  if (!current) return { state: 'none', previous: previous.length }
  const details = { id: current.id, port: current.port, directory: directoryOf(workspace, current), installationId: current.installationId ?? null, previous: previous.length }
  if (!isSandboxProcess(workspace, current)) return { state: 'stopped', ...details }
  try {
    const installation = await readInstallation(new Client(sandboxUrl(current), { name: 'the sandbox' }))
    if (installation.id !== current.installationId) return { state: 'unknown', ...details }
    return { state: 'running', ...details, url: `${sandboxUrl(current)}/signalk-shipkeeper/`, generation: installation.generation, version: installation.version }
  } catch {
    return { state: 'starting', ...details }
  }
}

export async function stopSandbox(workspace) {
  const { current } = sandboxRecord(workspace)
  if (!current || !isAlive(current.pid)) return { stopped: false }
  // The process ID may have been given to something else since.
  if (!isSandboxProcess(workspace, current)) return { stopped: false }
  process.kill(current.pid, 'SIGTERM')
  const gone = () => !isSandboxProcess(workspace, current)
  try {
    await until(gone, { timeout: 10_000, failure: 'still running' })
  } catch {
    if (!gone()) process.kill(current.pid, 'SIGKILL')
    await until(gone, { timeout: 10_000, failure: `Could not stop the sandbox (process ${current.pid})` })
  }
  return { stopped: true }
}

/** Starts again in an empty directory. The old one stays on disk. */
export async function rebuildSandbox(workspace, options = {}) {
  // Anything that would stop the new one from starting must come up before the old one goes.
  const { current, previous } = sandboxRecord(workspace)
  findServer(workspace.root)
  if (options.port !== current?.port) await checkPort(options.port)
  await stopSandbox(workspace)
  if (current) {
    const { pid, ...kept } = current
    workspace.write(RECORD, { format: 1, current: null, previous: [...previous, { ...kept, directory: directoryOf(workspace, current) }] })
  }
  return startSandbox(workspace, options)
}
export function updateSandbox(workspace, change) {
  const record = sandboxRecord(workspace)
  Object.assign(record.current, change)
  workspace.write(RECORD, record)
}
