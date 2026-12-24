// Most tools are not in the tool list, which every session of an agent has to read
// (D105). These four are, and lead to the rest: one says what a tool does and takes,
// and three run it. There are three so that a client can go on asking its user before
// something is written, or deleted, without asking before every look.
import { type Schema, inputList, obj, opt, str } from '../api/schema.js'
import { checkValue } from '../api/validate.js'
import { forbidden } from '../api/http.js'
import { ServiceError, invalid } from '../service/errors.js'
import { TOOLS, type Tool, standalone } from './tools.js'

export const DESCRIBE = 'describe_tools'
export const RUNNERS = ['run_read_tool', 'run_write_tool', 'run_destructive_tool'] as const
export type Runner = (typeof RUNNERS)[number]
/** Whole descriptions in one answer. Ten of the longest have about 40 KB. */
const MAX_DESCRIBED = 20

export const runnerOf = (tool: Tool): Runner => (tool.access === 'read' ? 'run_read_tool' : tool.destructive ? 'run_destructive_tool' : 'run_write_tool')
/** The access of the tool that is run decides, and never that of the tool that runs it. */
const permitted = (tool: Tool, write: boolean) => write || tool.access === 'read'
export const everyday = (write: boolean): Tool[] => TOOLS.filter((tool) => tool.everyday && permitted(tool, write))
export const onDemand = (write: boolean): Tool[] => TOOLS.filter((tool) => !tool.everyday && permitted(tool, write))
/** An account that may only read has nothing to run with the other two. */
export const runners = (write: boolean): readonly Runner[] => (write ? RUNNERS : ['run_read_tool'])

const byName = new Map(TOOLS.map((tool) => [tool.name, tool]))
function find(name: string, write: boolean): Tool {
  const tool = byName.get(name)
  if (!tool) throw invalid('tool', `There is no tool named ${name}. Call ${DESCRIBE} without names to see them all.`, 'unknownTool')
  if (!permitted(tool, write)) throw forbidden()
  return tool
}

/** What a client shows its user about a tool. A title would only repeat the description, and nothing that only reads can destroy. */
export const annotationsOf = (runner: Runner) =>
  ({ ...(runner === 'run_read_tool' ? { readOnlyHint: true } : { destructiveHint: runner === 'run_destructive_tool' }), openWorldHint: false }) as const
export const descriptionOf = (tool: Tool) => [tool.summary, tool.description].filter(Boolean).join('\n')

export const describeInput: Schema = obj({
  names: opt(inputList(str('The name of a tool.'), `The tools to describe, at most ${MAX_DESCRIBED}. Leave it out for one line about every tool that is not in your list.`))
})
/** The names are here, because this is the one place that every client shows to its agent. */
export function describeText(write: boolean): string {
  const names = (runner: Runner) => onDemand(write).filter((tool) => runnerOf(tool) === runner).map((tool) => tool.name).join(' ')
  return [
    'Describe more ShipKeeper tools: what each does, its arguments and which tool runs it. Ask for all that you need at once. These are not in your tool list:',
    ...runners(write).map((runner) => `${runner}: ${names(runner)}`)
  ].join('\n')
}
/** Whole descriptions of the tools named, or else a line about each one that is not in the list. */
export function describe(args: Record<string, unknown>, write: boolean) {
  checkValue(DESCRIBE, describeInput, args)
  const names = args.names as string[] | undefined
  if (!names?.length) {
    return Object.fromEntries(
      runners(write).map((runner) => [runner, onDemand(write).filter((tool) => runnerOf(tool) === runner).map(({ name, summary }) => ({ name, summary }))])
    )
  }
  if (names.length > MAX_DESCRIBED) throw invalid('names', `At most ${MAX_DESCRIBED} at a time`)
  const wanted = [...new Set(names)]
  const unknown = wanted.filter((name) => !byName.has(name))
  const refused = wanted.filter((name) => byName.has(name) && !permitted(byName.get(name)!, write))
  return {
    // One name that does not work must not cost an agent all the others.
    ...(unknown.length ? { unknown } : {}),
    ...(refused.length ? { needsAccountThatMayWrite: refused } : {}),
    tools: wanted.filter((name) => !unknown.includes(name) && !refused.includes(name)).map((name) => {
      const tool = byName.get(name)!
      return { name, ...(tool.everyday ? { inYourList: true } : { runWith: runnerOf(tool) }), description: descriptionOf(tool), inputSchema: standalone(tool.input) }
    })
  }
}

export const runInput: Schema = obj({
  tool: str('The name of the tool to run.'),
  arguments: opt({ type: 'object', additionalProperties: true, description: `Its arguments, as ${DESCRIBE} gives them.` })
})
export const RUN_TEXT: Record<Runner, string> = {
  run_read_tool: `Run a tool that only reads and is not in your tool list. ${DESCRIBE} names them and gives their arguments.`,
  run_write_tool: `Run a tool that creates or changes records and is not in your tool list. ${DESCRIBE} names them and gives their arguments.`,
  run_destructive_tool: `Run a tool that deletes or overwrites something that cannot simply be entered again. ${DESCRIBE} names them and gives their arguments. Tell the owner first what will be lost.`
}
const DOES: Record<Runner, string> = {
  run_read_tool: 'only reads',
  run_write_tool: 'creates or changes records',
  run_destructive_tool: 'deletes or overwrites something'
}
const wrongTool = (tool: Tool, message: string) => new ServiceError(400, 'wrongTool', message, undefined, { tool: tool.name, runWith: runnerOf(tool) })

/** The tool to run, with its arguments. It is refused where a client was told something else about what would happen. */
export function chosen(runner: Runner, args: Record<string, unknown>, write: boolean): { tool: Tool; args: Record<string, unknown> } {
  // What the arguments hold is for the tool to check, which names its fields as it always does.
  const given = args.arguments
  checkValue('run', runInput, given && typeof given === 'object' && !Array.isArray(given) ? { ...args, arguments: {} } : args)
  const tool = find(args.tool as string, write)
  const right = runnerOf(tool)
  if (right !== runner) throw wrongTool(tool, `${tool.name} ${DOES[right]}. Run it with ${right}.`)
  return { tool, args: (given ?? {}) as Record<string, unknown> }
}
/** For an agent that calls a tool by a name it read somewhere. The client could not know what the tool does. */
export const notListed = (tool: Tool) => wrongTool(tool, `${tool.name} is not in the tool list. Run it with ${runnerOf(tool)}.`)
