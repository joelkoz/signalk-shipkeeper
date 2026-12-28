// Turns compared changes into writes the API offers, in an order where
// everything a write refers to already exists.
import { LABELS, SERVICE_GROUPS, TERM_GROUPS, inheritedParts, references } from './model.mjs'
import { enteredByHand, recordKey } from './compare.mjs'
import { nameOf } from './dataset.mjs'
import { ToolkitError, fingerprint, pick } from './util.mjs'

const PHASE = {
  shipkeeperSystems: 10,
  shipkeeperLocations: 20,
  shipkeeperParties: 30,
  shipkeeperDocuments: 40,
  shipkeeperModels: 50,
  shipkeeperTemplates: 60,
  shipkeeperMeters: 70,
  shipkeeperComponents: 80,
  shipkeeperDefinitions: 90,
  shipkeeperTasks: 100,
  shipkeeperIncidents: 132,
  shipkeeperIncidentNotes: 134
}
/** After everything else. */
const LAST = 140
const OPEN = { lifecycle: { state: 'pending' } }
const VERBS = {
  create: 'Add', upload: 'Upload', edit: 'Edit', move: 'Move', terms: 'Change terms of', model: 'Change model of', configure: 'Set up',
  baseline: 'Set starting point of', pause: 'Pause', resume: 'Resume', retire: 'Retire', offset: 'Record counter change on', reading: 'Record reading on',
  connect: 'Connect', service: 'Record', followUp: 'Add follow-up', next: 'Create scheduled task', complete: 'Complete', cancel: 'Cancel', undo: 'Reopen',
  correct: 'Correct', addNote: 'Add', changeNote: 'Edit', rewrite: 'Change the text of', link: 'Link document to', unlink: 'Unlink document from'
}
/** What is linked to these in steps of their own, by the API's word for them and the value that lists it. An incident names its documents itself. */
const LINK_OWNERS = { shipkeeperModels: ['model', 'manuals'], shipkeeperTemplates: ['template', 'sources'], shipkeeperComponents: ['component', 'documents'], shipkeeperTasks: ['task', 'evidence'] }

/**
 * @param changes from `compare`
 * @param {object} context
 * @param context.source the proposed records, in destination identifiers
 * @param context.dest   the records as they are
 * @param {boolean} [context.copying] recreating a whole installation in a sandbox, live meters included
 * @returns {{steps: object[], limits: string[], omitted: Map<string, string[] | null>}} with what can't be sent: whole changes, or some of their values
 */
export function buildSteps(changes, { source, dest, copying = false }) {
  const steps = new Map()
  const limits = []
  const omitted = new Map()
  const omit = (change, reason, ...groups) => {
    limits.push(reason)
    omitted.set(change.key, groups.length ? [...(omitted.get(change.key) ?? []), ...groups] : null)
  }
  /** The step after which a record exists. */
  const provides = new Map()
  /** The readings that go to a meter aboard before a counter change, each with the step before it. */
  const early = []
  /** By unit, the step after which it has each of its models. */
  const unitModels = new Map()
  const byKey = new Map(changes.map((c) => [c.key, c]))
  const current = (type, id) => dest.records[type][id] ?? null
  const proposed = (type, id) => source.records[type][id] ?? null

  function add(op, change, intent, { phase = PHASE[change.type], order = '', needs = [], suffix = '' } = {}) {
    const key = `${op}:${change.key}${suffix}`
    const step = { key, op, type: change.type, id: change.id, name: change.name, label: `${VERBS[op]} ${LABELS[change.type][0]} ${change.name}`, intent, phase, order, needs: new Set(needs.filter(Boolean)) }
    steps.set(key, step)
    return key
  }
  const need = (key, ...others) => {
    for (const other of others.flat()) if (key && other && other !== key && steps.has(key)) steps.get(key).needs.add(other)
  }
  const to = (change) => Object.fromEntries(Object.entries(change.values).map(([g, v]) => [g, v.to]))
  const from = (change, groups) => Object.fromEntries(groups.map((g) => [g, change.values[g].from]))

  // Everything that writes to one schedule, so what depends on it can wait.
  const scheduleSteps = new Map()
  const onSchedule = (id, key) => {
    if (key) scheduleSteps.set(id, [...(scheduleSteps.get(id) ?? []), key])
    return key
  }

  for (const change of changes) {
    if (change.type === 'shipkeeperComponents') planUnit(change)
    else if (change.type === 'shipkeeperDefinitions') planSchedule(change)
    else if (change.type === 'shipkeeperMeters') planMeter(change)
    else if (['shipkeeperTasks', 'shipkeeperIncidents'].includes(change.type)) continue
    else planRecord(change)
  }
  planTasks()
  for (const change of changes) if (change.type === 'shipkeeperIncidents') planIncident(change)
  for (const change of changes) planLinks(change)
  planMoves()
  addNeeds()
  return { steps: sort([...steps.values()]), limits, omitted }

  function planRecord(change) {
    const { type, record } = change
    if (type === 'shipkeeperIncidentNotes') return planNote(change)
    const values = to(change)
    delete values.manuals
    delete values.sources
    if (change.add) {
      const op = type === 'shipkeeperDocuments' && record.info.sourceKind !== 'external' ? 'upload' : 'create'
      const intent = { values, ...(type === 'shipkeeperTemplates' ? { modelId: record.info.modelId } : {}), ...(op === 'upload' ? { file: pick(record.info, ['digest', 'length', 'filename', 'mediaType']) } : {}) }
      provides.set(change.key, add(op, change, intent))
      return
    }
    const edited = planEdit(change, ['parent', 'text'])
    if (type !== 'shipkeeperDocuments' || !change.values.text) return
    const { digest, length, filename, mediaType } = record.info
    const rewritten = add('rewrite', change, { values: { text: change.values.text.to }, from: from(change, ['text']), file: { digest, length, filename, mediaType } })
    // It has to be open for changes while its text is written.
    if (edited && current(type, change.id)?.values.readOnly) need(rewritten, edited)
    else if (edited) need(edited, rewritten)
  }

  /** An incident is written once, with everything it names. A task that isn't sent is left out of it. */
  function planIncident(change) {
    const { tasks } = change.add ? change.values : change.sets
    const items = change.add ? tasks?.to : tasks?.add
    const missing = (items ?? []).filter((id) => !current('shipkeeperTasks', id) && !provides.has(recordKey('shipkeeperTasks', id)))
    if (missing.length) {
      const rest = items.filter((id) => !missing.includes(id))
      const reason = `${change.name}: ${missing.map((id) => nameOf([source, dest], 'shipkeeperTasks', id)).join(' and ')} ${missing.length === 1 ? 'is' : 'are'} not sent, so the incident is not linked to ${missing.length === 1 ? 'it' : 'them'}.`
      if (change.add) {
        limits.push(reason)
        change.values.tasks = { ...tasks, to: rest }
      } else if (rest.length || tasks.remove.length) {
        limits.push(reason)
        change.sets.tasks = { ...tasks, add: rest }
      } else omit(change, reason, 'tasks')
    }
    if (change.add) return void provides.set(change.key, add('create', change, { values: to(change) }))
    const sets = Object.fromEntries(Object.entries(change.sets).filter(([, { add, remove }]) => add.some((i) => !missing.includes(i)) || remove.length))
    const values = to(change)
    if (Object.keys(values).length || Object.keys(sets).length) add('edit', change, { values, sets, from: from(change, Object.keys(values)) })
  }
  function planNote(change) {
    const { digest, length, position } = change.record.info
    const file = { digest, length }
    const order = `${change.record.values.incident}|${String(position).padStart(6, '0')}`
    if (change.add) return void provides.set(change.key, add('addNote', change, { values: to(change), file }, { order }))
    const { text, ...values } = change.values
    if (Object.keys(values).length) add('changeNote', change, { values: pick(to(change), Object.keys(values)), from: from(change, Object.keys(values)) }, { order })
    if (text) add('rewrite', change, { values: { text: text.to }, from: { text: text.from }, file }, { order })
  }

  /** Ordinary fields, with the groups other steps handle left out. */
  function planEdit(change, others = []) {
    const groups = Object.keys(change.values).filter((g) => !others.includes(g))
    const terms = groups.filter((g) => TERM_GROUPS.includes(g))
    if (['shipkeeperTemplates', 'shipkeeperDefinitions'].includes(change.type) && terms.length) {
      onSchedule(change.id, add('terms', change, { values: pick(to(change), terms), from: from(change, terms), decision: change.choices.terms ?? null, clears: change.effects.some((e) => e.type === change.type && e.id === change.id) }))
    }
    const rest = groups.filter((g) => !terms.includes(g) || !['shipkeeperTemplates', 'shipkeeperDefinitions'].includes(change.type))
    if (!rest.length) return null
    const op = change.type === 'shipkeeperDefinitions' ? 'configure' : 'edit'
    return add(op, change, { values: pick(to(change), rest), from: from(change, rest) })
  }

  function planMeter(change) {
    const values = to(change)
    const { reading } = values
    const counterChanges = change.add ? (values.offsets ?? []) : (change.values.offsets?.append ?? [])
    let previous = null
    let source = null
    const { periods = [], observations = [] } = change.record.info
    /** Whether a reading was taken before a counter change. At the same moment, only its counter can tell. */
    const precedes = (o, offset) => {
      if (o.observedAt !== offset.effectiveAt) return o.observedAt < offset.effectiveAt
      return o.period !== undefined && periods.findIndex((p) => p.id === o.period) < periods.findIndex((p) => p.effectiveAt === offset.effectiveAt)
    }
    let readings = reading ? [{ ...reading, period: observations.find((o) => o.observedAt === reading.observedAt && o.physical === reading.physical)?.period }] : []
    if (change.add) {
      const { reading: _r, offsets: _o, ...fields } = values
      // A sandbox has no sensors, and a meter that is read from Signal K takes no
      // readings by hand. So the known ones go in before the feed is connected.
      if (fields.source.mode !== 'manual' && (copying || (reading && fields.source.mode === 'signalk'))) source = fields.source
      if (copying) {
        // Only the readings around a counter change matter, and the latest.
        const all = change.record.info.observations
        readings = all.filter((o, i) => !all[i + 1] || counterChanges.some((c) => precedes(o, c) && !precedes(all[i + 1], c)))
      }
      // A unit that a replacement in this plan creates isn't there yet. Its meter starts on
      // the unit that it replaces, and each replacement hands it on (D17).
      const chain = meterChain(fields.component)
      const home = chain[0] ?? fields.component
      previous = add('create', change, { values: { ...(source ? { ...fields, source: { mode: 'manual', path: null } } : fields), component: home } })
      for (const unit of chain.slice(0, -1)) need(`retire:${recordKey('shipkeeperComponents', unit)}`, previous)
    } else {
      if (change.values.source?.to.mode === 'signalk') source = values.source
      previous = planEdit(change, ['reading', 'offsets', ...(source ? ['source'] : [])])
    }
    // In the order things happened.
    const events = counterChanges.map((offset) => ({ at: offset.effectiveAt, offset }))
    for (const o of readings) {
      const next = events.findIndex((e) => (e.offset ? precedes(o, e.offset) : e.at > o.observedAt))
      events.splice(next < 0 ? events.length : next, 0, { at: o.observedAt, reading: { physical: o.physical, observedAt: o.observedAt } })
    }
    // Each is sent only while the counter history before it is the reviewed one.
    let known = change.add ? [] : current(change.type, change.id).values.offsets
    for (const event of events) {
      event.from = { offsets: known }
      if (event.offset) known = [...known, event.offset]
    }
    const latest = events.at(-1)?.reading ? events.pop() : null
    for (const event of events) {
      const before = previous
      previous = addEvent(change, event, previous)
      if (event.reading && !change.add) early.push({ meter: change.id, key: previous, before })
    }
    // Schedules and services need to know its counters.
    if (change.add) provides.set(change.key, previous)
    // The latest reading can make work due that a service in this plan has done already.
    if (latest) previous = addEvent(change, latest, previous, LAST)
    if (source) add('connect', change, { values: { source }, ...(change.add ? {} : { from: from(change, ['source']) }) }, { phase: LAST + 1, needs: [previous] })
  }
  /**
   * The units a meter passes through on its way to `id`: the first that exists
   * or is added on its own, then each that replaces it, ending with `id`.
   */
  function meterChain(id) {
    const chain = [id]
    while (provides.get(recordKey('shipkeeperComponents', chain[0]))?.startsWith('retire:')) {
      const before = (proposed('shipkeeperComponents', chain[0]) ?? current('shipkeeperComponents', chain[0]))?.info.replacesId
      if (!before || chain.includes(before)) break
      chain.unshift(before)
    }
    return chain
  }
  function addEvent(change, event, previous, phase = 75) {
    // The waiting readings that the plan shows, so that no other is decided on.
    const reviewed = enteredByHand(current(change.type, change.id)).map((o) => o.id)
    return add(event.offset ? 'offset' : 'reading', change, { ...(event.offset ? { ...event.offset, reviewed } : event.reading), from: event.from }, { suffix: `@${event.at}${event.reading ? `:${event.reading.physical}` : ''}`, order: event.at, phase, needs: [previous] })
  }

  function planUnit(change) {
    const { record, id } = change
    if (!change.add) {
      planEdit(change, ['parent', 'model', 'lifecycle'])
      if (change.values.model) {
        const { from: aboard, to: last } = change.values.model
        const left = (m) => Object.values(dest.records.shipkeeperDefinitions).some((d) => d.info.target?.id === id && modelOf(d) === m)
        planModels(change, null, [aboard, ...pastModels(record).filter((m) => m !== aboard && !left(m)), last], change.choices.model?.tasks)
      }
      if (change.sets.systems) add('edit', change, { sets: { systems: change.sets.systems } }, { suffix: '+systems' })
      if (change.values.lifecycle) {
        const { from: was, to: now } = change.values.lifecycle
        if (was.status === 'installed' && now.status === 'retired') planRetirement(record, change.effects, now)
        else if (now.status === 'retired') add('edit', change, { values: { lifecycle: now }, from: { lifecycle: was } }, { suffix: '+removal' })
        else omit(change, `${change.name} is retired aboard. A retired unit can't be installed again.`, 'lifecycle')
      }
      return
    }
    const { lifecycle, documents: _linkedLater, ...values } = to(change)
    const replaces = record.info.replacesId
    const past = pastModels(record)
    if (replaces && current('shipkeeperComponents', replaces)?.values.lifecycle.status !== 'retired' && retiring(replaces)) {
      // Created by retiring the unit it replaced, which records the succession.
      const key = `retire:${recordKey(change.type, replaces)}`
      provides.set(change.key, key)
      const inherited = (proposed(change.type, replaces) ?? current(change.type, replaces)).values.parent ?? null
      if ((values.parent ?? null) !== inherited) add('move', change, { values: { parent: values.parent ?? null }, from: { parent: inherited } }, { phase: 86 })
    } else {
      if (replaces) limits.push(`${change.name} can't be recorded as a replacement, because the unit it replaced is already retired`)
      provides.set(change.key, add('create', change, { values: { ...values, model: past[0] ?? values.model ?? null } }))
    }
    planModels(change, provides.get(change.key), past.length ? [...past, values.model ?? null] : [values.model ?? null])
    if (lifecycle?.status === 'retired') planRetirement(record)
    return id
  }
  /**
   * Takes a unit through its models, the first of which it has after `previous`.
   * The schedules of each get their settings before the unit leaves it, because
   * a retired schedule can't change.
   */
  function planModels(change, previous, models, cancelTasks = []) {
    const reached = new Map([[models[0], previous]])
    unitModels.set(change.id, reached)
    models.slice(1).forEach((model, i) => {
      const left = models[i]
      previous = add(left === null ? 'edit' : 'model', change, { values: { model }, from: { model: left }, cancelTasks: i ? [] : cancelTasks }, { suffix: `#${model}`, phase: 95, needs: [previous] })
      steps.get(previous).leaves = left
      reached.set(model, previous)
    })
  }
  function modelOf({ info: { templateId } }) {
    return templateId && (proposed('shipkeeperTemplates', templateId) ?? current('shipkeeperTemplates', templateId))?.info.modelId
  }
  function retiring(id) {
    const change = byKey.get(recordKey('shipkeeperComponents', id))
    return change?.values.lifecycle?.to.status === 'retired'
  }
  function planRetirement(record, effects = null, lifecycle = record.values.lifecycle) {
    const { type, id } = record
    const successor = Object.values(source.records[type]).find((c) => c.info.replacesId === id && byKey.get(recordKey(type, c.id))?.add)
    const unit = successor && pick({ ...successor.values, model: pastModels(successor)[0] ?? successor.values.model ?? null }, ['name', 'model', 'serialNumber', 'installedOn', 'location', 'systems', 'notes', 'links'])
    add('retire', byKey.get(recordKey(type, id)), { removedOn: lifecycle.removedOn ?? null, replacement: successor ? { id: successor.id, values: unit } : null, effects: effects && effects.filter((e) => ['cancel', 'transfer', 'detach'].includes(e.action)).map(({ type, id, action }) => ({ type, id, action })) }, { phase: 98 })
  }
  /** Models a new unit had before, known from the retired schedules they left. */
  function pastModels(record) {
    const models = Object.values(source.records.shipkeeperDefinitions)
      .filter((d) => d.info.templateId && d.info.target.id === record.id && d.info.retired !== undefined)
      .map((d) => proposed('shipkeeperTemplates', d.info.templateId)?.info.modelId)
      .filter((m) => m && m !== record.values.model)
    return [...new Set(models)].sort()
  }

  function planSchedule(change) {
    const { record, id } = change
    const parts = inheritedParts(id)
    const values = to(change)
    if (!change.add) {
      planEdit(change, ['start', 'paused']) && onSchedule(id, `configure:${change.key}`)
    } else if (!parts) {
      const { start, paused, ...fields } = values
      provides.set(change.key, onSchedule(id, add('create', change, { values: fields, target: record.info.target })))
    } else {
      if (!proposed('shipkeeperTemplates', parts.templateId)) {
        const credited = Object.values(source.records.shipkeeperTasks).filter((t) => t.info.definitionId === id && t.values.lifecycle.state === 'completed').length
        omit(change, `${change.name} came from a recommendation that was removed.${credited ? ` Its ${credited} services are kept, but not under a schedule.` : ''}`)
        change.unavailable = true
        return
      }
      const { start, paused, title, description, recurrence, ...fields } = values
      const usual = { meter: null, calendarLeadDays: 0, usageLead: 0, readMeter: null, reminder: false, category: null, severity: null, priority: 'normal' }
      const different = Object.keys(fields).filter((g) => fingerprint(fields[g] ?? null) !== fingerprint(usual[g]))
      const { componentId, templateId } = parts
      const key = different.length ? add('configure', change, { values: pick(fields, different), from: pick(usual, different) }) : null
      onSchedule(id, key)
      // The unit only has this schedule while it has the model that recommends it.
      const model = proposed('shipkeeperTemplates', templateId).info.modelId
      change.after = modelStep(componentId, model)
      need(key, change.after)
    }
    // The server gives a new reminder a starting point of its own, from the last reading.
    const started = change.add && values.reminder === true
    if (values.start && (!change.add || values.start.choice !== 'unresolved')) {
      const key = add('baseline', change, { start: values.start, ...(started ? {} : { from: { start: change.add ? { choice: 'unresolved' } : change.values.start.from } }) }, { phase: 92, needs: [scheduleSteps.get(id)?.at(-1), change.after] })
      onSchedule(id, key)
    }
    if (values.paused !== undefined && values.paused !== (change.values.paused.from ?? false)) {
      const retired = retiring(record.info.target.id) || record.info.retired
      if (!retired) add(values.paused ? 'pause' : 'resume', change, { cancelTask: change.choices.paused?.task ?? null }, { phase: 130 })
    }
  }
  /** The step that gives a unit this model. */
  function modelStep(componentId, model) {
    return unitModels.get(componentId)?.get(model) ?? null
  }

  function planTasks() {
    const added = new Map(changes.filter((c) => c.type === 'shipkeeperTasks' && c.add).map((c) => [c.id, c]))
    const children = (id) => [...added.values()].filter((c) => c.record.values.parent === id)
    const memo = new Map()
    /** Work that can't be written in its final state in one step. */
    const twoSteps = (change) => {
      if (!memo.has(change.id)) {
        memo.set(change.id, false)
        const { values, info } = change.record
        const state = values.lifecycle?.state ?? 'pending'
        const closed = state === 'completed' || state === 'canceled'
        // Finished work is entered without a deadline, so one that had it is added as open work first.
        const hadDeadline = values.deadline && !isOnRetired(change.record)
        memo.set(change.id, closed && !info.definitionId && (state === 'canceled' || Boolean(info.followUpOf) || Boolean(hadDeadline) || children(change.id).some(twoSteps)))
      }
      return memo.get(change.id)
    }
    const isOnRetired = ({ values: { target } }) => target?.kind === 'component' && current('shipkeeperComponents', target.id)?.values.lifecycle.status === 'retired'
    /** Undoing a completion in the sandbox can leave work that no unit aboard can have. */
    const isOpenOnRetired = ({ values: { target, lifecycle } }) => (lifecycle?.state ?? 'pending') === 'pending' && target?.kind === 'component' && proposed('shipkeeperComponents', target.id)?.values.lifecycle?.status === 'retired'
    const unsent = (change) => {
      const state = change?.record.values.lifecycle?.state
      return state === 'returned' || (state === 'canceled' && Boolean(change.record.info.definitionId)) || (change && isOpenOnRetired(change.record))
    }
    const closing = new Map()
    for (const change of added.values()) {
      const { values: v, info } = change.record
      const state = v.lifecycle?.state ?? 'pending'
      const definition = info.definitionId && byKey.get(recordKey('shipkeeperDefinitions', info.definitionId))
      const definitionId = definition?.unavailable ? null : (info.definitionId ?? null)
      const { lifecycle, evidence, serviceDate, reading, performer, serviceNotes, cost, fixedDate, ...ordinary } = to(change)
      const completion = { serviceDate, reading, performer, serviceNotes, cost, fixedDate: definitionId ? fixedDate : undefined, evidence }
      // A step of something that isn't sent stands on its own.
      if (ordinary.parent && unsent(added.get(ordinary.parent))) ordinary.parent = null
      const order = { order: serviceOrder(change.record) }
      if (state === 'canceled' && info.definitionId) {
        omit(change, `${change.name} was canceled. A canceled scheduled task has no effect on service history, so it is not copied.`)
      } else if (isOpenOnRetired(change.record)) {
        omit(change, `${change.name} is an open task on a retired unit, so it is not sent. Finish or cancel it in the sandbox.`)
      } else if (state === 'returned') {
        omit(change, `${change.name} is only a forecast, so it is not copied.`)
      } else if (state === 'completed' && !twoSteps(change)) {
        if (ordinary.deadline && !info.definitionId) {
          omit(change, `${change.name}: its deadline is not sent, because its unit is retired aboard already.`, 'deadline')
          delete ordinary.deadline
        }
        const intent = { values: ordinary, completion, definitionId, resolution: change.choices.outstanding ?? null, newSchedule: Boolean(definition?.add) }
        provides.set(change.key, add('service', change, intent, order))
      } else if (info.definitionId) {
        provides.set(change.key, add('next', change, { values: pick(ordinary, ['parent', 'assignee', 'notes', 'priority', 'category', 'severity', 'readMeter']), definitionId }, { phase: 120 }))
      } else {
        const op = info.followUpOf ? 'followUp' : 'create'
        provides.set(change.key, add(op, change, { values: ordinary, ...(info.followUpOf ? { followUpOf: info.followUpOf } : {}) }, { phase: 105 }))
        if (state === 'completed') closing.set(change.id, add('complete', change, { completion, from: OPEN }, { phase: 115 }))
        if (state === 'canceled') closing.set(change.id, add('cancel', change, { reason: lifecycle.reason ?? null, action: null, from: OPEN }, { phase: 115 }))
      }
    }
    for (const change of changes) {
      if (change.type !== 'shipkeeperTasks' || change.add) continue
      const { lifecycle } = change.values
      const unit = change.record.values.target?.kind === 'component' ? change.record.values.target.id : null
      const before = current(change.type, change.id)
      const oldUnit = before.values.target?.kind === 'component' ? before.values.target.id : null
      // Retiring a unit cancels or hands over its open work in the same step.
      const byRetirement = oldUnit && retiring(oldUnit) && (change.record.info.canceledBy === 'retirement' || unit !== oldUnit)
      // What finished work was for is corrected together with its details.
      const isFinished = !lifecycle && before.values.lifecycle.state === 'completed'
      planEdit(change, ['parent', 'lifecycle', ...SERVICE_GROUPS, ...(byRetirement || isFinished ? ['target'] : [])])
      if (lifecycle && !byRetirement) {
        const { state, action, reason } = lifecycle.to
        if (state === 'completed' && before.values.readMeter) {
          // That would need the time of the reading, which a service does not have.
          const reminds = proposed('shipkeeperDefinitions', before.info.definitionId)?.values.reminder
          omit(change, `${change.name} asks for a meter reading, so it can only be completed in the webapp there. ${reminds ? 'A newer reading of that meter completes it too.' : 'Complete it there, or remove the meter to read first.'}`, 'lifecycle', ...SERVICE_GROUPS)
        } else if (state === 'completed') {
          // Only what the plan shows. New evidence is linked by steps of its own.
          const completion = Object.fromEntries(SERVICE_GROUPS.filter((g) => change.values[g]).map((g) => [g, change.values[g].to]))
          closing.set(change.id, add('complete', change, { completion, from: { lifecycle: lifecycle.from } }, { phase: 110 }))
        } else if (state === 'canceled' && lifecycle.from.state !== 'completed' && (!before.info.scheduled || action)) {
          // The schedule may have been suspended with the task and resumed since.
          const { definitionId } = before.info
          const resumes = action === 'suspend' && proposed('shipkeeperDefinitions', definitionId)?.values.paused === false ? definitionId : null
          closing.set(change.id, add('cancel', change, { action: action ?? null, reason: reason ?? null, resumes, from: { lifecycle: lifecycle.from } }, { phase: 110 }))
        } else if (state === 'pending' && lifecycle.from.state === 'completed') add('undo', change, { from: pick(before.values, ['lifecycle', ...SERVICE_GROUPS, ...(change.sets.evidence?.remove.length ? [] : ['evidence'])]) }, { phase: 110 })
        else omit(change, `${change.name} changed from ${lifecycle.from.state} to ${state}. Make that change aboard.`, 'lifecycle')
      }
      const details = [...(isFinished ? ['target'] : []), ...SERVICE_GROUPS].filter((g) => change.values[g])
      if (details.length && !lifecycle) {
        add('correct', change, { values: pick(to(change), details), from: from(change, details), resolution: change.choices.outstanding ?? null }, { phase: 110 })
      }
    }

    // A reading aboard completes the reminders to read its meter. The service that it
    // was goes first, or it would be there twice. The latest reading comes after all services.
    for (const { meter, key, before } of early) {
      for (const change of changes) {
        const service = `service:${change.key}`
        const definition = proposed('shipkeeperDefinitions', change.record.info?.definitionId)
        if (!steps.has(service) || !current('shipkeeperDefinitions', definition?.id)?.values.reminder || definition.values.readMeter !== meter) continue
        need(key, service)
        need(service, before)
      }
    }
    // A job can only close after its steps.
    for (const [id, key] of closing) {
      for (const child of changes) if (child.type === 'shipkeeperTasks' && child.record.values.parent === id) need(key, provides.get(child.key), closing.get(child.id))
    }
  }
  /**
   * The newest service of a schedule goes first. With it in place, older ones
   * change no due date, so they can't disturb outstanding work.
   */
  function serviceOrder(record) {
    const invert = (text) => [...text].map((c) => (c >= '0' && c <= '9' ? String(9 - Number(c)) : c)).join('')
    const { serviceDate, reading } = record.values
    const fixed = record.values.fixedDate
    const usage = String(Math.round(reading?.cumulative ?? 0)).padStart(15, '0')
    return `${record.info.definitionId ?? ''}|${fixed ? `0${invert(fixed)}` : '1'}|${invert(serviceDate?.date ?? '0000-00-00')}|${invert(usage)}|${record.id}`
  }
  function planLinks(change) {
    const [kind, group] = LINK_OWNERS[change.type] ?? []
    if (!kind) return
    // A service carries its evidence. Open work gets its links afterwards.
    const carried = change.add && change.type === 'shipkeeperTasks' && ['service', 'complete'].some((op) => steps.has(`${op}:${change.key}`))
    const items = change.add ? { add: carried ? [] : (change.values[group]?.to ?? []), remove: [] } : (change.sets[group] ?? { add: [], remove: [] })
    for (const [op, list] of [['unlink', items.remove], ['link', items.add]]) {
      for (const item of list) {
        const link = typeof item === 'string' ? { documentId: item, section: null } : { documentId: item.documentId, section: item.section ?? null }
        add(op, change, { ownerKind: kind, ...link }, { suffix: `>${link.documentId}${link.section ? `#${link.section}` : ''}`, phase: PHASE[change.type] + 5, needs: [provides.get(change.key), `complete:${change.key}`, `undo:${change.key}`].filter((k) => steps.has(k)) })
      }
    }
  }

  /** Reorders moves so that no step puts a record inside itself on the way. */
  function planMoves() {
    for (const type of ['shipkeeperSystems', 'shipkeeperLocations', 'shipkeeperComponents', 'shipkeeperTasks']) {
      const parents = new Map(Object.values(dest.records[type]).map((r) => [r.id, r.values.parent ?? null]))
      let moves = changes.filter((c) => c.type === type && !c.add && c.values.parent)
      let previous = null
      const move = (change, parent, suffix = '') => {
        previous = add('move', change, { values: { parent }, from: { parent: parents.get(change.id) ?? null } }, { suffix, phase: PHASE[type] + 6, needs: [previous] })
        parents.set(change.id, parent)
      }
      const loops = (id, parent) => {
        for (let p = parent, n = 0; p && n <= parents.size; p = parents.get(p) ?? null, n++) if (p === id) return true
        return false
      }
      while (moves.length) {
        const ready = moves.find((c) => !loops(c.id, c.values.parent.to))
        if (ready) {
          move(ready, ready.values.parent.to)
          moves = moves.filter((c) => c !== ready)
        } else move(moves.find((c) => parents.get(c.id) !== null), null, '+free')
      }
    }
  }

  function addNeeds() {
    for (const step of steps.values()) {
      // References in what the step writes.
      for (const [type, id] of references(stepRecord(step))) {
        const provider = provides.get(recordKey(type, id))
        if (provider && provider !== step.key && steps.has(provider)) step.needs.add(provider)
      }
      const own = provides.get(recordKey(step.type, step.id))
      if (own && own !== step.key && steps.has(own) && step.op !== 'create' && !onTheWay(step)) step.needs.add(own)
      const { definitionId } = step.intent
      if (['service', 'next'].includes(step.op) && definitionId) {
        need(step.key, scheduleSteps.get(definitionId), byKey.get(recordKey('shipkeeperDefinitions', definitionId))?.after)
      }
      if (step.op === 'addNote') need(step.key, (byKey.get(recordKey(step.type, step.id)).follows ?? []).map((key) => provides.get(key)))
      // Only finished work can have a follow-up.
      if (step.op === 'followUp') need(step.key, `complete:${recordKey('shipkeeperTasks', step.intent.followUpOf)}`)
      if (step.op === 'service' && definitionId) {
        // Open work that this plan closes must be out of the way of new evidence.
        for (const other of steps.values()) if (['complete', 'cancel'].includes(other.op) && current(other.type, other.id)?.info.definitionId === definitionId) need(step.key, other.key)
      }
      if (step.op === 'next') need(step.key, stepsCrediting(definitionId))
      if (['pause', 'resume'].includes(step.op)) {
        need(step.key, scheduleSteps.get(step.id), stepsCrediting(step.id))
        for (const other of steps.values()) if (other.intent.resumes === step.id) need(step.key, other.key)
      }
      if (step.leaves) {
        // Schedules of the old model take no more changes once it goes.
        for (const d of Object.values(source.records.shipkeeperDefinitions)) {
          if (d.info.target?.id !== step.id || proposed('shipkeeperTemplates', d.info.templateId)?.info.modelId !== step.leaves) continue
          need(step.key, scheduleSteps.get(d.id))
        }
      }
      if (step.op === 'retire') {
        const unit = step.id
        for (const d of Object.values(source.records.shipkeeperDefinitions)) {
          if (d.info.target?.kind === 'component' && d.info.target.id === unit) need(step.key, scheduleSteps.get(d.id), provides.get(recordKey(d.type, d.id)))
        }
        for (const other of steps.values()) {
          if (other.key === step.key) continue
          const record = proposed('shipkeeperComponents', other.id)
          // Edits, earlier models and retired parts come before the unit goes.
          if (other.type === 'shipkeeperComponents' && other.id === unit) need(step.key, other.key)
          if (other.op === 'retire' && record?.values.parent === unit) need(step.key, other.key)
          // Open work can only be entered, finished or canceled while the unit is aboard.
          const target = other.type === 'shipkeeperTasks' && (current(other.type, other.id) ?? proposed(other.type, other.id)).values.target
          if (target?.kind === 'component' && target.id === unit && ['create', 'followUp', 'next', 'complete', 'cancel', 'undo'].includes(other.op)) need(step.key, other.key)
        }
      }
    }
  }
  /** A new meter counts as ready only after its last event. */
  function onTheWay(step) {
    return step.type === 'shipkeeperMeters' && ['offset', 'reading', 'connect'].includes(step.op)
  }
  function stepsCrediting(definitionId) {
    return [...steps.values()].filter((s) => s.op === 'service' && s.intent.definitionId === definitionId).map((s) => s.key)
  }
}

/** A record holding just what a step writes, to find what it refers to. */
function stepRecord(step) {
  const { values = {}, sets = {}, completion = {}, start, definitionId, followUpOf, modelId, documentId, replacement, target } = step.intent
  const all = { ...values, ...completion, ...(start ? { start } : {}) }
  for (const [g, { add }] of Object.entries(sets)) all[g] = add
  if (documentId) all[LINK_OWNERS[step.type][1]] = step.type === 'shipkeeperTemplates' ? [{ documentId }] : [documentId]
  if (replacement) Object.assign(all, replacement.values)
  const given = Object.fromEntries(Object.entries(all).filter(([, v]) => v !== undefined))
  return { type: step.type, id: step.id, values: given, info: { definitionId, followUpOf, modelId, target } }
}

function sort(steps) {
  const waiting = new Map(steps.map((s) => [s.key, s]))
  const known = new Set(waiting.keys())
  const sorted = []
  const rank = (a, b) => a.phase - b.phase || (a.order < b.order ? -1 : a.order > b.order ? 1 : 0)
  const pending = [...steps].sort(rank)
  while (pending.length) {
    const index = pending.findIndex((s) => ![...s.needs].some((n) => known.has(n) && waiting.has(n)))
    if (index < 0) throw new ToolkitError('These changes depend on each other in a circle', pending.map((s) => s.label))
    const [step] = pending.splice(index, 1)
    waiting.delete(step.key)
    sorted.push({ ...step, needs: [...step.needs].filter((n) => known.has(n)) })
  }
  return sorted
}
