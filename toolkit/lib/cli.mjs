// The shipkeeper-setup command line.
import { parseArgs } from 'node:util'
import { ApiError, Client } from './client.mjs'
import { readToken } from './credentials.mjs'
import { findGaps } from './gaps.mjs'
import { loadInput, validateInput } from './input.mjs'
import { LABELS, TYPES } from './model.mjs'
import { populate, seed } from './populate.mjs'
import { privateDocuments } from './private.mjs'
import { timeZoneWarning } from './report.mjs'
import { rebuildSandbox, sandboxStatus, startSandbox, stopSandbox } from './sandbox.mjs'
import { apply, latestBaseline, loadPlan, plan, pull, pulledTimeZone, verify } from './transfer.mjs'
import { ToolkitError, plural } from './util.mjs'
import { Workspace } from './workspace.mjs'

const HELP = `Usage: shipkeeper-setup <command> [options]

Set up a vessel in a private sandbox, review it, then send it to the vessel.

  sandbox start [--port n] [--time-zone name]
                              Start the sandbox, creating it if needed
  sandbox status              Show whether it is running and where
  sandbox stop                Stop it
  sandbox rebuild             Start an empty one and keep the old one
  validate                    Check setup.json without writing anything
  populate                    Apply setup.json to the sandbox
  populate --baseline         Load the pulled vessel records into an empty sandbox
  gaps                        List what is missing or doubtful
  pull --from <address>       Copy the vessel's records and files
  plan --to <address>         Show what would change aboard. Writes nothing there.
  apply --to <address> --plan <id> --confirm <installation>
                              Carry out an approved plan
  verify --to <address> [--plan <id>]
                              Read the vessel back and compare it with the last
                              plan applied, or the one named

Options
  --workspace <directory>     Your private working directory (default: current)
  --json                      Print results as JSON
  --token-file <path>         File holding the vessel access token, outside the
                              workspace and readable only by you. Or set
                              SHIPKEEPER_TOKEN_FILE or SHIPKEEPER_TOKEN.
  --ca-file <path>            The boat's own certificate, for https with a
                              certificate this computer does not know
  --trusted-network           Allow the token over plain HTTP on your own network
  --partial                   Apply a plan that still has unsettled conflicts

Exit status: 0 done, 1 failed, 2 finished with something for you to settle.`

const OPTIONS = {
  workspace: { type: 'string' }, json: { type: 'boolean', default: false }, help: { type: 'boolean', short: 'h', default: false },
  port: { type: 'string' }, 'time-zone': { type: 'string' }, baseline: { type: 'boolean', default: false }, from: { type: 'string' }, to: { type: 'string' },
  plan: { type: 'string' }, confirm: { type: 'string' }, partial: { type: 'boolean', default: false },
  'token-file': { type: 'string' }, 'ca-file': { type: 'string' }, 'trusted-network': { type: 'boolean', default: false }
}

function parse(args) {
  try {
    return parseArgs({ args, options: OPTIONS, allowPositionals: true })
  } catch (error) {
    // The message can repeat what was typed, which might be a credential.
    if (/token/i.test(args.join(' ')) && !args.some((a) => a.startsWith('--token-file'))) throw new ToolkitError('A token is never accepted as an argument. Use --token-file or SHIPKEEPER_TOKEN.')
    throw new ToolkitError(error.code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION' ? 'Unknown option. Run with --help.' : 'These options are not valid. Run with --help.')
  }
}

export async function main(args, print = console.log, warn = console.error) {
  let json = args.includes('--json')
  try {
    const { values, positionals } = parse(args)
    json = values.json
    const [command, action, ...rest] = positionals
    if (values.help || !command) {
      print(HELP)
      return 0
    }
    if (rest.length || (action && command !== 'sandbox')) throw new ToolkitError('Too many arguments. Run with --help.')
    const handler = COMMANDS[command === 'sandbox' ? `sandbox ${action}` : command]
    if (!handler) throw new ToolkitError(`There is no such command. Run with --help.`)
    const workspace = new Workspace(values.workspace ?? process.env.SHIPKEEPER_WORKSPACE ?? process.cwd())
    const vessel = (address, option) => {
      if (!address) throw new ToolkitError(`Give the vessel's address with --${option}`)
      return new Client(address, { token: readToken(workspace, { tokenFile: values['token-file'] ?? process.env.SHIPKEEPER_TOKEN_FILE }), trustedNetwork: values['trusted-network'], caFile: values['ca-file'] })
    }
    const report = (line) => json || warn(line)
    const run = () => handler({ workspace, values, vessel, report })
    const { result, lines, code = 0 } = READ_ONLY.has(handler) ? await run() : await workspace.exclusively(run)
    print(json ? JSON.stringify(result, plainErrors, 2) : lines.join('\n'))
    return code
  } catch (error) {
    const details = Array.isArray(error.details) ? error.details : []
    if (!(error instanceof ToolkitError)) {
      // A fault in the toolkit. Say where, and keep the output readable.
      details.push(...String(error?.stack ?? '').split('\n').slice(1, 4).map((l) => l.trim()))
      error = new ToolkitError(`Something went wrong inside the toolkit: ${error?.message ?? error}`)
    }
    const { written } = error
    if (json) print(JSON.stringify({ error: error.message, ...(error instanceof ApiError ? { code: error.code } : {}), details, ...written }, null, 2))
    else warn([error.message, ...details.map((d) => `  ${d}`), ...(written ? [writtenSoFar(written)] : [])].join('\n'))
    return 1
  }
}
const plainErrors = (key, value) => (value instanceof Error ? value.message : value)

const tally = (counts) => TYPES.filter((t) => counts[t]).map((t) => `  ${String(counts[t]).padStart(5)} ${LABELS[t][1]}`)
const failures = ({ failed = [], skipped = [] }) => [
  ...failed.map(({ step, error }) => `Failed: ${step.label}. ${error.message}`),
  ...skipped.map(({ step, because }) => `Not attempted: ${step.label}, because this failed: ${because}`)
]
/** Steps hold planning details that mean nothing outside the toolkit. */
const brief = ({ failed = [], skipped = [], ...rest }) => ({
  ...rest,
  failed: failed.map(({ step, error }) => ({ step: step.label, error: error.message, code: error.code ?? null })),
  skipped: skipped.map(({ step, because }) => ({ step: step.label, because }))
})
/** What a run has written, in words that hold however it ended. */
function writtenSoFar({ done, partial, unknown }) {
  const parts = [
    ...(done ? [`${plural(done, 'change')} ${done === 1 ? 'was' : 'were'} written`] : []),
    ...partial.map((label) => `"${label}" was written in part`),
    ...(unknown ? [`no answer came for "${unknown}", so it may have been written too`] : [])
  ]
  if (!parts.length) return 'Nothing was written.'
  const text = parts.join(', and ')
  return `${text[0].toUpperCase()}${text.slice(1)}.`
}
/** A new sandbox keeps the calendar of the vessel it is for, as far as that is known. */
const startOptions = (workspace, values) => ({ ...chosenPort(values), timeZone: values['time-zone'], vesselTimeZone: pulledTimeZone(workspace) })
function chosenPort(values) {
  const port = values.port === undefined ? undefined : Number(values.port)
  if (port !== undefined && !(Number.isInteger(port) && port > 1023 && port < 65536)) throw new ToolkitError('Choose a port from 1024 to 65535')
  return { port }
}

const COMMANDS = {
  async 'sandbox start'({ workspace, values }) {
    const { sandbox, installation, alreadyRunning = false } = await startSandbox(workspace, startOptions(workspace, values))
    return started(sandbox, installation, alreadyRunning ? 'The sandbox is already running.' : 'The sandbox is running.')
  },
  async 'sandbox rebuild'({ workspace, values }) {
    const { sandbox, installation } = await rebuildSandbox(workspace, startOptions(workspace, values))
    return started(sandbox, installation, 'An empty sandbox is running. The old one is kept on disk.')
  },
  async 'sandbox status'({ workspace }) {
    const status = await sandboxStatus(workspace)
    const lines = { none: ['There is no sandbox yet.'], stopped: ['The sandbox is stopped.'], starting: ['The sandbox is starting, or not answering.'], unknown: [`Port ${status.port} answers for something else.`], running: [`The sandbox is running at ${status.url}`, `Automatic generation is ${status.generation ? 'on' : 'off'}.`] }[status.state]
    return { result: status, lines }
  },
  async 'sandbox stop'({ workspace }) {
    const result = await stopSandbox(workspace)
    return { result, lines: [result.stopped ? 'The sandbox is stopped. Its records are kept.' : 'The sandbox was not running.'] }
  },

  async validate({ workspace }) {
    const problems = validateInput(loadInput(workspace), workspace)
    // A mark counts from the first time it is read, if there can be a copy.
    if (Object.keys(workspace.read('keys.json', { keys: {} }).keys).length) await privateDocuments(workspace).catch((error) => {
      if (!(error instanceof ToolkitError)) throw error
    })
    const lines = problems.length ? [`${plural(problems.length, 'problem')} in setup.json:`, ...problems.map((p) => `  ${p.key}${p.field ? ` · ${p.field}` : ''}: ${p.message}`)] : ['setup.json is valid.']
    return { result: { valid: !problems.length, problems }, lines, code: problems.length ? 1 : 0 }
  },

  async populate({ workspace, values, report }) {
    if (values.baseline) {
      const baseline = latestBaseline(workspace)
      const result = await seed(workspace, baseline, report)
      const lines = [
        result.already ? 'The sandbox already holds this copy.' : `The sandbox holds the vessel records pulled at ${baseline.pulledAt}.`, ...tally(result.counts), ...failures(result),
        ...result.limits.map((l) => `Note: ${l}`),
        ...(result.differences.length ? [`${plural(result.differences.length, 'value')} could not be copied exactly. They are not treated as your changes.`] : [])
      ]
      return { result: brief(result), lines, code: result.failed.length ? 2 : 0 }
    }
    const result = await populate(workspace, report)
    const attention = result.conflicts.length + result.failed.length
    const lines = [
      result.requests ? writtenSoFar(result) : result.failed.length || result.conflicts.length ? 'Nothing was written.' : 'Nothing needed to change.', ...tally(result.counts), ...failures(result),
      ...result.conflicts.flatMap((c) => [`Conflict: ${c.key ?? c.name}, ${c.label}. ${c.reason}`, `  setup.json: ${c.shown.sandbox}`, `  sandbox:    ${c.shown.vessel}`]),
      ...result.held.map((h) => `Held back: ${h.name}, because of ${h.because}`), ...result.limits.map((l) => `Note: ${l}`),
      ...(result.notInInput.length ? [`In the sandbox but no longer in setup.json, left alone: ${result.notInInput.join('; ')}`] : [])
    ]
    return { result: brief(result), lines, code: attention ? 2 : 0 }
  },

  async gaps({ workspace }) {
    const result = await findGaps(workspace)
    const kinds = { identification: 'Incomplete identification', meter: 'Meters', baseline: 'Missing starting points', conflict: 'Conflicts', duplicate: 'Possible duplicates', history: 'Service history', document: 'Document links', file: 'Files', input: 'Problems in setup.json', question: 'Open questions', severity: 'Severity, to go through with the owner', liveData: 'Expected in a sandbox' }
    const lines = result.gaps.length ? [] : ['Nothing is missing.']
    for (const [kind, title] of Object.entries(kinds)) {
      const some = result.gaps.filter((g) => g.kind === kind)
      if (some.length) lines.push(`${title}:`, ...some.map((g) => `  ${g.name === null ? '' : `${g.name}: `}${g.message}`))
    }
    return { result, lines }
  },

  async pull({ workspace, values, vessel }) {
    const result = await pull(workspace, vessel(values.from, 'from'))
    return { result, lines: [`Copied installation ${result.installation.id}, with ${plural(result.files, 'file')} checked.`, ...tally(result.counts), ...(result.restored ? ['Records from the last transfer are gone, or older than they were, as after restoring a backup. After rebuilding the sandbox and loading this copy, run populate to apply setup.json again. Edits made only in the old sandbox have to be made again.'] : []), ...(result.changedWhileReading ? ['The vessel changed while it was being read, so it was read again.'] : []), 'Next: sandbox rebuild, then populate --baseline'] }
  },

  async plan({ workspace, values, vessel }) {
    return planned(await plan(workspace, vessel(values.to, 'to')), values)
  },

  async apply({ workspace, values, vessel, report }) {
    const client = vessel(values.to, 'to')
    const outcome = await apply(workspace, client, { planId: values.plan, confirm: values.confirm, partial: values.partial, report })
    if (outcome.state === 'replanned') {
      const next = planned(outcome.plan, values)
      const { plan: _plan, ...rest } = outcome
      return { result: { ...rest, plan: next.result }, lines: [`The vessel changed after the plan was approved. Before that: ${writtenSoFar(outcome)} Review the new plan.`, ...next.lines], code: 2 }
    }
    let checked
    try {
      checked = await verify(workspace, client, { planId: values.plan })
    } catch (error) {
      if (!(error instanceof ToolkitError)) throw error
      const { done, requests, partial, unknown } = outcome
      const what = outcome.state === 'applied' ? 'Everything in the plan was written' : 'Not everything was written'
      throw Object.assign(new ToolkitError(`${what}, but the vessel could not be checked afterwards. ${error.message} Run verify to check it.`, [...(error.details ?? []), ...failures(outcome)]), { written: { done, requests, partial, unknown } })
    }
    const complete = outcome.state === 'applied' && checked.ok
    const { leftOut = [] } = loadPlan(workspace, values.plan).summary
    const lines = [!outcome.requests && !outcome.unknown && complete ? 'The vessel already had everything. Nothing was written.' : writtenSoFar(outcome), ...failures(outcome), ...verified(checked), ...notSent({ leftOut })]
    return { result: { ...brief(outcome), leftOut, verification: checked }, lines, code: complete ? 0 : 2 }
  },

  async verify({ workspace, values, vessel }) {
    const client = vessel(values.to, 'to')
    const result = await verify(workspace, client, { planId: values.plan })
    return { result, lines: verified(result), code: result.ok ? 0 : 2 }
  }
}
const READ_ONLY = new Set([COMMANDS.validate, COMMANDS['sandbox status'], COMMANDS.gaps])

const started = (sandbox, installation, message) => {
  const url = `http://127.0.0.1:${sandbox.port}/signalk-shipkeeper/`
  return { result: { state: 'running', url, port: sandbox.port, installationId: installation.id, generation: installation.generation }, lines: [message, `Open ${url}`] }
}
/** A command the owner can copy, with the options this one needed. */
const command = (values, ...parts) => {
  const quote = (text) => (/^[\w@%+=:,./~-]+$/.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`)
  const options = ['workspace', 'token-file', 'ca-file'].flatMap((o) => (values[o] ? [`--${o}`, values[o]] : []))
  return ['shipkeeper-setup', ...parts, ...options, ...(values['trusted-network'] ? ['--trusted-network'] : [])].map(quote).join(' ')
}
const planned = (p, values) => ({
  result: { id: p.id, path: p.path, destination: p.destination, changes: p.changes.length, steps: p.steps.length, conflicts: p.conflicts, held: p.held, kept: p.kept, interrupted: p.interrupted, underReview: p.underReview, leftOut: p.leftOut, notes: p.notes, limits: p.limits, attachments: p.attachments, merged: p.changes.filter((c) => c.merged).map((c) => c.name), unresolved: p.unresolved, satisfied: p.satisfied, warning: timeZoneWarning(p) },
  lines: [
    `Plan ${p.id}: ${plural(p.changes.filter((c) => c.add).length, 'new record')}, ${plural(p.changes.filter((c) => !c.add).length, 'changed record')}, ${plural(p.attachments.count, 'file or text', 'files and texts')}. Planning writes nothing.`,
    `Read it at ${p.path}`,
    ...(timeZoneWarning(p) ? [timeZoneWarning(p)] : []),
    ...p.interrupted.map((i) => `Left over from an earlier run: ${i}`),
    ...p.underReview.map((n) => `Waiting for a decision aboard: ${n}`),
    ...notSent(p),
    ...p.readings.map((r) => `Note: ${r}`),
    ...p.limits.map((l) => `Note: ${l}`),
    ...p.conflicts.filter((c) => c.badAnswer).map((c) => `Answer not used: ${c.name}, ${c.label}. ${c.badAnswer}`),
    ...(p.unresolved ? [`${plural(p.unresolved, 'conflict')} to settle. Answer in decisions.json, then plan again.`] : [`To approve it: ${command(values, 'apply', '--to', p.destination.address, '--plan', p.id, '--confirm', p.destination.id)}`])
  ],
  code: p.unresolved || p.interrupted.length || p.underReview.length ? 2 : 0
})
/** What the last populate did not enter. The plan compares only the sandbox, so it can't show this otherwise. */
const notSent = ({ leftOut }) => (leftOut?.length ? ['In setup.json, but left out of the sandbox, so not sent:', ...leftOut.map((l) => `  ${l}`)] : [])
const verified = (v) => [
  v.ok ? `Verified: every planned value, ${plural(v.forecasts, 'forecast')} and ${plural(v.files, 'file')} match.` : `${plural(v.problems.length, 'difference')}:`,
  ...v.problems.map((p) => `  ${p}`),
  ...(v.keptAboard.length ? [`Kept as the vessel has it: ${v.keptAboard.join('; ')}`] : []),
  ...(v.changedAboard.length ? [`Not compared, because tasks or history differ aboard: the forecasts of ${v.changedAboard.join('; ')}`] : []),
  `Automatic generation aboard is ${v.generation ? 'on' : 'off'}.`
]
