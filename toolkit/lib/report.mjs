// Writes results for people to read.
import { GROUPS, LABELS, TYPES, targetType } from './model.mjs'
import { nameOf } from './dataset.mjs'
import { say } from './units.mjs'
import { plural, same } from './util.mjs'

/**
 * A value in words. `named(type, id)` gives the name behind an ID, and
 * `named.quantity(type, id)` what a meter or schedule counts.
 */
export function describeValue(type, group, value, named, id) {
  if (value === null || value === undefined) return 'none'
  const list = (items, show) => (items.length ? items.map(show).join(', ') : 'none')
  const meter = (v) => (v.meterId ? ` on ${named('shipkeeperMeters', v.meterId)}` : '')
  const amount = (v, meterId) => say(meterId ? named.quantity('shipkeeperMeters', meterId) : named.quantity(type, id), v)
  const quality = (q) => (q === 'estimated' ? ' (estimated)' : '')
  if (typeof value === 'string' && GROUPS[type]?.[group]?.ids) {
    const refs = { parent: type, model: 'shipkeeperModels', location: 'shipkeeperLocations', meter: 'shipkeeperMeters', readMeter: 'shipkeeperMeters', assignee: 'shipkeeperParties', performer: 'shipkeeperParties', party: 'shipkeeperParties', incident: 'shipkeeperIncidents' }
    return named(refs[group], value)
  }
  switch (group) {
    case 'systems': return Array.isArray(value) ? list(value, (id) => named('shipkeeperSystems', id)) : String(value)
    case 'links': if (Array.isArray(value)) return list(value, (l) => (l.label ? `${l.label} (${l.target})` : l.target)); break
    case 'involved': if (Array.isArray(value)) return list(value, (t) => named(targetType(t.kind), t.id)); break
    case 'tasks': if (type === 'shipkeeperIncidents' && Array.isArray(value)) return list(value, (id) => named('shipkeeperTasks', id)); break
    case 'cause': if (value.certainty) return value.text === null ? 'unknown' : `${value.certainty}: ${value.text}`; break
    case 'documents': case 'manuals': case 'evidence': return list(value, (id) => named('shipkeeperDocuments', id))
    case 'sources': return list(value, (s) => `${named('shipkeeperDocuments', s.documentId)}${s.section ? `, ${s.section}` : ''}`)
    case 'cost': if (value.amount !== undefined) return `${value.amount} ${value.currency ?? ''}`.trim(); break
    case 'serviceDate': if (value.quality) return value.date ? `${value.date}${quality(value.quality)}` : 'unknown date'; break
    case 'reading':
      if (value.quality) {
        const total = value.cumulative === null ? ', without a total' : value.cumulative === undefined || same(value.cumulative, value.physical) ? '' : `, ${amount(value.cumulative, value.meterId)} in total`
        return `${amount(value.physical, value.meterId)} on the counter${quality(value.quality)}${meter(value)}${total}`
      }
      if (value.observedAt) return `${amount(value.physical)} at ${value.observedAt}`
      break
    case 'target': if (value.kind) return value.kind === 'vessel' ? 'the vessel' : named(targetType(value.kind), value.id); break
    case 'lifecycle':
      if (value.status) return value.status === 'retired' ? `retired${value.removedOn ? ` on ${value.removedOn}` : ', date unknown'}` : value.status
      if (value.state) return [[value.state, value.reason].filter(Boolean).join(': '), value.corrected && `corrected ${describeValue(type, null, value.corrected, named, id)}`].filter(Boolean).join('; ')
      break
    case 'recurrence': {
      const { calendar, usage } = value
      const parts = []
      if (calendar) parts.push(calendar.kind === 'elapsed' ? `every ${plural(calendar.interval, calendar.unit)}` : `${calendar.kind === 'fixedAnnual' ? 'every year' : 'every month'} from ${calendar.firstDate}`)
      if (usage) parts.push(`every ${say(usage.quantity, usage.interval)}`)
      return parts.join(' or ')
    }
    case 'start':
      if (type === 'shipkeeperIncidents') return value.at ?? value.on
      if (value.choice === 'baseline') return [value.date && `${value.date}${quality(value.dateQuality)}`, value.usage != null && `${amount(value.usage, value.meterId)} in total${quality(value.usageQuality)}${meter(value)}`].filter(Boolean).join(', ')
      if (value.choice) return value.choice === 'dueNow' ? 'due now' : value.choice
      break
    case 'quantity': if (value.kind) return value.name ?? value.kind; break
    case 'source': if (value.mode) return value.path ? `${value.mode} ${value.path}` : value.mode; break
    case 'due': return [value.date, value.usage != null && `${amount(value.usage, value.meterId)}${meter(value)}`, value.dueNow && 'now'].filter(Boolean).join(' or ') || 'at no known time'
    case 'deadline': return [value.date, value.usage != null && `${amount(value.usage, value.meterId)}${meter(value)}`].filter(Boolean).join(' or ')
    case 'offsets': if (Array.isArray(value)) return list(value, (o) => `${o.kind} at ${o.effectiveAt} (${o.kind === 'adjustment' ? `${amount(o.offset)} added` : `${amount(o.finalCumulative)} in total before it, ${amount(o.initialPhysical)} on the counter after it`}, ${o.reason})`); break
    case 'usageLead': return amount(value)
    case 'fixedDate': return String(value)
    case 'paused': return value ? 'paused' : 'active'
    case 'reminder': case 'readOnly': return value ? 'yes' : 'no'
    case 'text': return `a text with the fingerprint ${String(value).slice(0, 8)}`
  }
  const any = (k, v) => (Array.isArray(v) && !GROUPS[type]?.[k] ? v.map((x) => any(null, x)).join(' and ') : describeValue(type, k, v, named, id))
  if (Array.isArray(value)) return list(value, (v) => any(null, v))
  if (typeof value === 'object') {
    // IDs and fingerprints tell the toolkit what was asked, and the owner nothing.
    const shown = Object.entries(value).filter(([k, v]) => v !== null && v !== false && !['id', 'task', 'content'].includes(k))
    return shown.map(([k, v]) => (k === 'name' ? String(v) : `${WORDS[k] ?? GROUPS[type]?.[k]?.label ?? k} ${any(k, v)}`)).join(', ')
  }
  return String(value)
}

const WORDS = { due: 'due', cause: 'because of a', changed: 'changed', work: 'open tasks', details: 'with', scheduleMeter: 'schedule measured by', newReadings: 'new readings', waiting: 'waiting for review:' }

/** Looks up names and quantities in several datasets, the first that knows wins. */
export function namesIn(...datasets) {
  const named = (type, id) => nameOf(datasets, type, id)
  const find = (type, id) => datasets.map((d) => d.records[type]?.[id]).find(Boolean)
  named.quantity = (type, id) => {
    const record = find(type, id)
    if (type !== 'shipkeeperDefinitions') return record?.values.quantity
    const terms = record && (record.values.recurrence ?? find('shipkeeperTemplates', record.info.templateId)?.values.recurrence)
    return terms?.usage?.quantity
  }
  return named
}
/** The three versions of a conflict in words. */
export const inWords = (c, named) =>
  Object.fromEntries(['original', 'vessel', 'sandbox'].map((side) => [side, describeValue(c.type, c.group, c[side], named, c.recordId)]))

/** Two calendars can disagree about the day of a service, and so about its counter. */
export const timeZoneWarning = ({ source, destination }) =>
  source.timeZone === destination.timeZone
    ? null
    : `The sandbox keeps its calendar in ${source.timeZone} and the vessel in ${destination.timeZone}. Near midnight they can disagree about a date. To make them agree, run: sandbox stop, then sandbox start --time-zone ${destination.timeZone}`

// Names come from the owner's records, so keep them from breaking the layout.
const safe = (text) => String(text).replace(/[\r\n]+/g, ' ').replace(/([|`<>*_[\]])/g, '\\$1')

const READINGS = ['trialReading', 'correctedReading', 'otherQuantity']
/** What to know about the readings of a plan, which are easy to miss. */
export const readingNotes = (plan, named) =>
  plan.notes.filter((n) => READINGS.includes(n.kind)).map((n) => `${n.name}: ${NOTES[n.kind]} (${describeValue(n.type, 'reading', n.reading, named, n.id)})`)

export function renderPlan(plan, named) {
  const show = (type, group, value, id) => safe(describeValue(type, group, value, named, id))
  const open = plan.conflicts.filter((c) => !c.decision)
  const settled = plan.conflicts.filter((c) => c.decision)
  const adds = plan.changes.filter((c) => c.add)
  const edits = plan.changes.filter((c) => !c.add)
  const merged = edits.filter((c) => c.merged)
  const lines = [
    `# Transfer plan ${plan.id}`,
    '',
    'Nothing has been written to either server.',
    '',
    '| | Sandbox | Vessel |',
    '|---|---|---|',
    `| Installation | ${plan.source.installationId} | ${plan.destination.id} |`,
    `| Address | this computer | ${safe(plan.destination.address)} |`,
    `| ShipKeeper | ${plan.source.version} | ${plan.destination.version} |`,
    `| Automatic generation | not transferred | ${plan.destination.generation ? 'on' : 'off'}, stays as it is |`,
    '',
    ...(timeZoneWarning(plan) ? [safe(timeZoneWarning(plan)), ''] : []),
    ...(plan.destination.generation ? ['The vessel creates due tasks by itself, so some may appear as soon as schedules are written. One that appears while the history of a new schedule is still being entered is canceled again.', ''] : []),
    '## Totals',
    '',
    '| Record | Sandbox | Vessel now | To add | To change |',
    '|---|---|---|---|---|',
    ...TYPES.map((t) => `| ${LABELS[t][1]} | ${plan.counts.sandbox[t]} | ${plan.counts.vessel[t]} | ${adds.filter((c) => c.type === t).length} | ${edits.filter((c) => c.type === t).length} |`),
    '',
    `Files and texts to send: ${plan.attachments.count} (${plan.attachments.bytes} bytes). Already the same on both sides: ${plural(plan.satisfied, 'changed value')}.`,
    ''
  ]
  const section = (title, items, none) => {
    if (!items.length && !none) return
    lines.push(`## ${title}`, '', ...(items.length ? items : [none]), '')
  }
  section('Left over from an earlier run', plan.interrupted.map((i) => `- ${safe(i)}`))
  section('Left out of the sandbox when setup.json was entered, so not in this plan', plan.leftOut.map((l) => `- ${safe(l)}`))
  section('Waiting for a decision aboard', plan.underReview.map((n) => `- ${safe(n)}: service evidence contradicts an outstanding task. Settle it in the webapp aboard.`))
  section('Readings waiting for review aboard', plan.waitingReadings.map((m) => `- ${safe(m.name)}: ${safe(m.readings.join(', '))}`))
  section('Conflicts to settle', open.flatMap((c) => [
    `### ${safe(c.name)}: ${safe(c.label)}`, '', safe(c.reason), '',
    `- Original: ${safe(c.shown.original)}`, `- Vessel now: ${safe(c.shown.vessel)}`, `- Sandbox: ${safe(c.shown.sandbox)}`,
    `- Choices: ${c.choices.join(', ') || 'none. Correct it, then plan again.'}`, ...(c.badAnswer ? [`- The answer in decisions.json was not used. ${safe(c.badAnswer)}`] : []), `- Answer in decisions.json under \`${c.id}\``, ''
  ]), 'None.')
  section('Held back until those are settled', plan.held.map((h) => `- ${safe(h.name)}, because of ${safe(h.because)}`))
  section('Settled conflicts', settled.map((c) => `- ${safe(c.name)}, ${safe(c.label)}: ${c.decision.choose}${c.decision.choose === 'value' ? ` (${show(c.type, c.group, c.decision.value, c.recordId)})` : ''}`))
  section('Changes', edits.flatMap((c) => [
    `- ${LABELS[c.type][0]} **${safe(c.name)}**`,
    ...Object.entries(c.values).map(([g, v]) => `  - ${GROUPS[c.type][g].label}: ${show(c.type, g, v.from, c.id)} → ${show(c.type, g, v.to, c.id)}`),
    ...Object.entries(c.sets).map(([g, { add, remove }]) => `  - ${GROUPS[c.type][g].label}:${add.length ? ` add ${show(c.type, g, add)}` : ''}${remove.length ? ` remove ${show(c.type, g, remove)}` : ''}`),
    ...c.effects.map((e) => `  - also ${EFFECTS[e.action]}: ${safe(e.name)}`)
  ]), 'None.')
  section('Automatic merges', merged.map((c) => `- ${safe(c.name)}: the vessel changed other details of this record, and they are kept`), 'None.')
  section('New records', TYPES.flatMap((t) => {
    const some = adds.filter((c) => c.type === t)
    return some.flatMap((c) => [
      `- ${LABELS[t][0]} **${safe(c.name)}**`,
      ...Object.entries(c.values).filter(([g, v]) => worthShowing(t, g, v.to)).map(([g, v]) => `  - ${GROUPS[t][g].label}: ${show(t, g, v.to, c.id)}`)
    ])
  }), 'None.')
  section('Files and texts', plan.attachments.files.map((f) => `- ${safe(f.name)} (${f.length} bytes, SHA-256 ${f.digest})`))
  section('Vessel changes kept', plan.kept.map((k) => `- ${safe(k.name)}, ${safe(k.label)}: ${show(k.type, k.group, k.vessel, k.id)}`))
  section('Not transferred', [
    ...plan.notes.map((n) => `- ${safe(n.name)}: ${NOTES[n.kind]}${READINGS.includes(n.kind) ? ` (${show(n.type, 'reading', n.reading, n.id)})` : ''}`),
    ...plan.limits.map((l) => `- ${safe(l)}`),
    '- Credentials, sandbox settings and the automatic generation switch'
  ])
  section('Order of writing', plan.steps.map((s, i) => {
    const after = s.needs.map((n) => plan.steps.findIndex((x) => x.key === n) + 1).filter(Boolean)
    return `${i + 1}. ${safe(s.label)}${after.length ? ` (after ${after.sort((a, b) => a - b).join(', ')})` : ''}`
  }), 'Nothing to write.')
  return `${lines.join('\n').trimEnd()}\n`
}
/** The name stands above, and what every new record starts with says nothing. */
const worthShowing = (type, group, value) =>
  value !== null && value !== undefined && !['name', 'title'].includes(group) && !same(value, GROUPS[type][group].fallback) && !(group === 'lifecycle' && value.state === 'completed')
const EFFECTS = {
  cancel: 'cancels', transfer: 'hands over to the new unit', detach: 'detaches', erase: 'erases', retireSchedule: 'retires, keeping its history',
  unbind: 'takes the meter from', clearNotice: 'clears the notice of',
  discardReading: 'discards the waiting reading, taken before the counter change', countReading: 'moves to the new counter, if it fits, the waiting reading',
  settleFeed: 'settles the waiting readings from Signal K', settleTotal: 'settles the reading, and so the total, of the service',
  completeReminder: 'completes the open reminder',
  returnPaused: 'brings back a paused schedule, which creates no tasks until it is resumed'
}
export const NOTES = {
  missingFromSource: 'removed in the sandbox, but kept aboard. Remove it aboard if that is what you want.',
  trialReading: 'a reading entered only in the sandbox counts as a trial',
  correctedReading: 'setup.json has another reading now, which is sent instead of the one in the sandbox',
  otherQuantity: 'setup.json has this meter measure something else now, so no reading is sent',
  readOnlyMeter: 'this meter is read only from Signal K aboard, so no reading is sent'
}
