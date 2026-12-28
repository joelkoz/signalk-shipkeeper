// The three-way comparison behind every write (D51). It is pure: it reads no
// server and no files, and decides what to change, what to keep and what only
// the owner can settle.
//
// `source` holds the proposed values and `dest` the records that would change.
// `sourceBase` and `destBase` are the same two sides when they last agreed. All
// four use the destination's identifiers.
import { GROUPS, LABELS, SERVICE_GROUPS, SETTINGS, TERM_GROUPS, has, inheritedParts, references, setDifference, setUnion, targetType, usableFixedDate, withoutLeftovers } from './model.mjs'
import { shapeProblem, takesValue } from './shapes.mjs'
import { allRecords, nameOf } from './dataset.mjs'
import { say } from './units.mjs'
import { fingerprint, pick, same } from './util.mjs'

/**
 * A service reading has no total while it waits for review, or once it was
 * discarded. No request can say that, so it is never sent: the server would
 * work out a total that nobody has confirmed.
 */
const lacksTotal = (type, group, v) => type === 'shipkeeperTasks' && group === 'reading' && v?.cumulative === null
const isDone = (lifecycle) => lifecycle?.state === 'completed'
const OPEN = { state: 'pending' }

/** Links that the server fixes when a record is made, with what each points to. */
const FIXED_LINKS = {
  shipkeeperTasks: { definitionId: ['its schedule', 'shipkeeperDefinitions'], followUpOf: ['the service it follows', 'shipkeeperTasks'] },
  shipkeeperComponents: { replacesId: ['the unit it replaced', 'shipkeeperComponents'] },
  shipkeeperTemplates: { modelId: ['its model', 'shipkeeperModels'] },
  shipkeeperDefinitions: { target: ['what it is for', null] }
}
const isReset = (o) => o.kind !== 'adjustment'
/** When a counter last showed the number of a reading. The server goes by this too. */
const seenAt = (o) => o.confirmedAt ?? o.observedAt
/** Waiting readings that someone entered, as opposed to samples from a live feed. */
export const enteredByHand = (meter) => (meter?.info.waiting ?? []).filter((o) => o.source === 'manual')
export const sayReading = (meter, o) => `${say(meter.values.quantity, o.physical)} at ${o.observedAt}`

export const recordKey = (type, id) => `${type}/${id}`
const isOpen = (task) => ['pending', 'returned'].includes(task.values.lifecycle?.state)
const PARENTS = {
  shipkeeperSystems: 'parent system',
  shipkeeperLocations: 'parent location',
  shipkeeperComponents: 'parent unit',
  shipkeeperTasks: 'parent job'
}

/**
 * @param {object} input
 * @param {object} input.source @param {object} input.sourceBase
 * @param {object} input.dest   @param {object} input.destBase
 * @param {Record<string, {about?: string, choose: string, value?: unknown}>} [input.decisions] the owner's, by conflict
 * @param {Record<string, Record<string, unknown>>} [input.agreed] values both sides held after an earlier run, by record
 * @param {Record<string, unknown[]>} [input.passing] stopgap values this transfer wrote on the way, by record and group
 * @param {Set<string>} [input.created] records this transfer created itself, so their values began as the defaults
 * @param {Record<string, object>} [input.moot] starting points that had no effect aboard when they were sent, by record and group
 * @param {((record: object) => object | null) | null} [input.realReading] the reading known to be real, or null when all are
 * @param {((record: object) => object[]) | null} [input.givenReadings] when filling the sandbox: the readings that setup.json ever gave for a meter
 */
export function compare({ source, sourceBase, dest, destBase, decisions = {}, agreed = {}, passing = {}, created = new Set(), moot = {}, realReading = null, givenReadings = null }) {
  const changes = new Map()
  const conflicts = []
  const kept = []
  const notes = []
  const limits = []
  let satisfied = 0
  const name = (type, id) => nameOf([source, dest, destBase, sourceBase], type, id)
  const at = (dataset, type, id) => dataset.records[type][id] ?? null

  /** What a side held when the two last agreed. Undefined if it was never known there. */
  const was = (base, type, id, group) => {
    const last = agreed[recordKey(type, id)]?.[group]
    if (last !== undefined) return last
    const before = at(base, type, id)
    const value = before?.values[group]
    if (type !== 'shipkeeperDocuments' || value !== undefined || !at(dest, type, id)?.values.text) return value
    // It was read only if nobody said otherwise. Before texts could be edited it was a file, which nobody could change.
    return group === 'readOnly' ? true : group === 'text' ? before?.info.digest : value
  }
  const wasAboard = (type, id) => Boolean(at(destBase, type, id) || agreed[recordKey(type, id)])

  /**
   * Whether nobody knows what the vessel held before. Without that, an empty
   * value could be one the crew cleared, so a difference is never settled here.
   */
  const isUnknown = (type, id, group) => {
    if (was(destBase, type, id, group) !== undefined || at(destBase, type, id) || created.has(recordKey(type, id))) return false
    const parts = type === 'shipkeeperDefinitions' && inheritedParts(id)
    return !(parts && (created.has(recordKey('shipkeeperComponents', parts.componentId)) || created.has(recordKey('shipkeeperTemplates', parts.templateId))))
  }

  const changeFor = (record) => {
    const key = recordKey(record.type, record.id)
    if (!changes.has(key)) {
      const current = at(dest, record.type, record.id)
      changes.set(key, { key, type: record.type, id: record.id, name: name(record.type, record.id), add: !current, record, values: {}, sets: {}, merged: false, choices: {}, effects: [] })
    }
    return changes.get(key)
  }

  /** Whether a value is one this transfer wrote on the way to another. */
  const isPassing = (key, group, v) => (passing[`${key}/${group}`] ?? []).some((p) => same(p, v))
  const known = (type, id) => Boolean(at(dest, type, id) || at(source, type, id))

  /** Reports a conflict and returns the owner's decision on exactly these values, if there is a usable one. */
  function ask(record, group, { kind = 'values', original = null, vessel = null, sandbox = null, reason, label, soft = false, linkedId = null, choices = ['vessel', 'sandbox', ...(takesValue(record.type, group) ? ['value'] : [])] }) {
    // Several rules can ask about one value, and each needs an answer of its own.
    const id = `${recordKey(record.type, record.id)}/${group}${kind !== 'values' && GROUPS[record.type][group] ? `-${kind}` : ''}`
    const about = fingerprint({ kind, original, vessel, sandbox, choices })
    const answer = decisions[id]
    // The values shown with this question hold a reading each, so a copy of one does too.
    const given = kind === 'meterBinding' && answer?.value?.reading ? { ...answer, value: answer.value.reading } : answer
    let badAnswer = null
    if (given?.choose) {
      if (!choices.includes(given.choose)) badAnswer = `"${given.choose}" is not one of the choices: ${choices.join(', ')}`
      else if (given.about !== about) badAnswer = 'The values changed since this was answered'
      else if (given.choose === 'value') {
        const problem = shapeProblem(record.type, group, given.value, known)
        if (problem) badAnswer = `The value can't be used. ${problem}.`
      }
    }
    const decision = given?.choose && !badAnswer ? given : null
    conflicts.push({
      id,
      about,
      kind,
      type: record.type,
      recordId: record.id,
      name: name(record.type, record.id),
      label: label ?? GROUPS[record.type][group]?.label ?? group,
      group,
      original,
      vessel,
      sandbox,
      reason,
      choices,
      badAnswer,
      /** It concerns only this question, so the rest of the record can go. */
      soft,
      linkedId,
      /** The answer was typed for these very values, so it only needs correcting. */
      correctable: Boolean(badAnswer && given.about === about),
      decision: decision && { choose: decision.choose, ...(decision.choose === 'value' ? { value: decision.value } : {}) }
    })
    return decision
  }
  /** What tells a record apart, for a question about the whole of it. */
  const details = (record) => Object.fromEntries(Object.entries(record.values).filter(([g, v]) => v !== null && v !== undefined && !same(v, GROUPS[record.type][g].fallback)))
  const brief = (record) => ({ id: record.id, name: name(record.type, record.id), details: details(record) })

  /** Whether this fills the sandbox from setup.json, rather than a vessel from the sandbox. */
  const isPopulating = givenReadings !== null
  /** The terms a schedule will have once the changes found so far are made. Recommendations come first. */
  const termsAfter = ({ type, id, info }) => {
    const [t, i] = info.templateId ? ['shipkeeperTemplates', info.templateId] : [type, id]
    return changes.get(recordKey(t, i))?.values.recurrence?.to ?? (at(dest, t, i) ?? at(source, t, i))?.values.recurrence
  }
  /**
   * The meter that the server will find for a schedule of a unit (D84), once the
   * changes found so far are made: the closest one of its kind. Units and meters
   * come before schedules.
   */
  const meterToFind = ({ info: { target } }, recurrence) => {
    if (target?.kind !== 'component' || !recurrence?.usage) return null
    const after = (type, id, group) => {
      const change = changes.get(recordKey(type, id))?.values[group]
      return (change ? change.to : at(dest, type, id)?.values[group]) ?? null
    }
    const meters = new Map([...Object.values(dest.records.shipkeeperMeters), ...Object.values(source.records.shipkeeperMeters).filter((m) => changes.get(recordKey(m.type, m.id))?.add)].map((m) => [m.id, m]))
    const seen = new Set()
    for (let unit = target.id; unit && !seen.has(unit); unit = after('shipkeeperComponents', unit, 'parent')) {
      seen.add(unit)
      for (const id of meters.keys()) if (after('shipkeeperMeters', id, 'component') === unit && same(after('shipkeeperMeters', id, 'quantity'), recurrence.usage.quantity)) return id
    }
    return null
  }
  const LEFTOVERS = { meter: 'meter', calendarLeadDays: 'days of notice', usageLead: 'usage notice', start: 'starting point' }
  function listLeftovers(record, usable, current) {
    const parts = SETTINGS.filter((g) => record.values[g] !== undefined && !same(record.values[g], usable[g]) && (isPopulating || !same(record.values[g], current?.values[g])))
    if (!parts.length) return
    const names = parts.map((g) => (g === 'start' && usable.start.choice === 'baseline' ? 'a part of its starting point' : `its ${LEFTOVERS[g]}`))
    limits.push(`${name(record.type, record.id)}: its present terms and meter have no use for ${names.join(' and ')}, so that ${isPopulating ? 'has no effect' : 'is not sent'}.`)
  }

  /** The date that a service satisfied, as it can be entered under the terms of its schedule. */
  function usableDate(record, date, serviceDate) {
    const schedule = record.info.definitionId && (at(source, 'shipkeeperDefinitions', record.info.definitionId) ?? at(dest, 'shipkeeperDefinitions', record.info.definitionId))
    return schedule ? usableFixedDate(date, serviceDate?.date, termsAfter(schedule)) : date
  }

  const quantityOf = (meterId) => (at(source, 'shipkeeperMeters', meterId) ?? at(dest, 'shipkeeperMeters', meterId))?.values.quantity
  const withhold = (record, { meterId, physical }) =>
    limits.push(`${name(record.type, record.id)}: its reading of ${say(quantityOf(meterId), physical)} has no total where it was entered, because it waits for review there or was discarded. It is not sent.`)

  /**
   * Work aboard that a question is about. `content` changes when someone edits
   * the task, but not when this transfer does what it has in store for it. The
   * task's revision can't tell the two apart.
   */
  const workAboard = (t) => {
    const planned = at(source, t.type, t.id)?.values ?? {}
    const content = Object.entries(GROUPS[t.type]).map(([g, spec]) => {
      const now = t.values[g]
      if (now === undefined || planned[g] === undefined) return [g, now]
      const before = at(destBase, t.type, t.id)?.values[g] ?? spec.fallback ?? null
      if (spec.set) return [g, setUnion(setDifference(now, setDifference(planned[g], before)), setDifference(before, planned[g]))]
      return [g, same(now, planned[g]) || isPassing(recordKey(t.type, t.id), g, now) ? before : now]
    })
    return { task: t.id, name: name(t.type, t.id), due: t.info.due ?? null, content: fingerprint(Object.fromEntries(content)) }
  }

  const applyDecision = (decision, record, group, from, to) => {
    if (!decision || decision.choose === 'vessel') return
    changeFor(record).values[group] = { from, to: decision.choose === 'value' ? decision.value : to }
  }

  for (const record of allRecords(source)) {
    const { type, id } = record
    const current = at(dest, type, id)
    if (current) compareRecord(record, current)
    else if (isGoneWithIncident(record)) compareGone(record)
    else if (wasAboard(type, id)) compareRemoved(record)
    else proposeNew(record)
  }
  const once = new Set([...allRecords(sourceBase).map((r) => recordKey(r.type, r.id)), ...Object.keys(agreed)])
  for (const key of once) {
    const type = key.slice(0, key.indexOf('/'))
    const id = key.slice(type.length + 1)
    // Absence alone never means a deletion.
    const current = at(dest, type, id)
    // The incident stands for all its notes.
    const isPart = type === 'shipkeeperIncidentNotes' && current && !at(source, 'shipkeeperIncidents', current.values.incident) && once.has(recordKey('shipkeeperIncidents', current.values.incident))
    if (!at(source, type, id) && current && !isPart) notes.push({ kind: 'missingFromSource', type, id, name: name(type, id) })
  }

  function proposeNew(record) {
    const twin = findTwin(record)
    const earlier = decisions[`${recordKey(record.type, record.id)}/match`]
    if (!twin && earlier?.choose === 'match' && at(source, record.type, earlier.vessel?.id)) {
      const decision = ask(record, 'match', {
        kind: 'duplicate',
        label: 'possible duplicate',
        vessel: earlier.vessel,
        sandbox: brief(record),
        reason: 'Another sandbox record is already matched to this one aboard, so this would be lost. Remove one of the two in the sandbox, or add it.',
        choices: ['add']
      })
      if (!decision) return
    }
    if (twin) {
      const decision = ask(record, 'match', {
        kind: 'duplicate',
        label: 'possible duplicate',
        original: null,
        vessel: brief(twin),
        sandbox: brief(record),
        reason: 'Both sides have this record under different IDs. Match them if they are the same thing.',
        choices: ['match', 'add']
      })
      if (decision?.choose !== 'add') return
    }
    const change = changeFor(record)
    let { values } = record
    if (record.type === 'shipkeeperDefinitions') {
      const terms = termsAfter(record)
      values = withoutLeftovers(values, terms, quantityOf, values.meter === undefined ? meterToFind(record, terms) : values.meter)
      listLeftovers(record, values)
    }
    if (values.fixedDate) {
      const date = usableDate(record, values.fixedDate, values.serviceDate)
      if (date !== values.fixedDate) {
        limits.push(`${name(record.type, record.id)}: it satisfied ${values.fixedDate}, which is no date of its schedule any more. ${date ? `It is sent as the one for ${date}, with the same next date.` : 'It is sent without that date.'}`)
        values = { ...values, fixedDate: date }
      }
    }
    for (const [group, v] of Object.entries(values)) if (v !== undefined) change.values[group] = { from: null, to: v }
    if (record.values.reading && record.type === 'shipkeeperMeters') {
      const reading = readingToSend(record)
      if (reading && !isBeyond(reading, record.values.offsets ?? [])) change.values.reading.to = reading
      else {
        if (reading) listBeyond(record, reading)
        delete change.values.reading
      }
    }
    if (lacksTotal(record.type, 'reading', record.values.reading)) {
      delete change.values.reading
      withhold(record, record.values.reading)
    } else if (realReading && record.type === 'shipkeeperTasks' && record.values.reading && !hadCounter(record.values)) {
      const decision = ask(record, 'reading', { kind: 'otherCounter', sandbox: record.values.reading, choices: ['vessel'], reason: "It counts for a counter that was not in use on that date, so the vessel would refuse it. Correct this service in the sandbox's webapp, then plan again. Or choose vessel to enter it without its reading." })
      if (decision) delete change.values.reading
    }
  }

  /** Whether the total of a service fits a counter that its meter had then. Two calendars can disagree by a day. */
  function hadCounter({ reading, serviceDate }) {
    if (!serviceDate?.date) return true
    const offsets = at(source, 'shipkeeperMeters', reading.meterId)?.values.offsets ?? []
    const day = (o, shift) => new Date(Date.parse(o.effectiveAt) + shift * 86_400_000).toISOString().slice(0, 10)
    return [null, ...offsets].some((o, i) => {
      const until = offsets[i]
      const offset = !o ? 0 : isReset(o) ? o.finalCumulative - o.initialPhysical : o.offset
      return (!o || day(o, -1) <= serviceDate.date) && (!until || serviceDate.date <= day(until, 1)) && Math.abs(reading.physical + offset - reading.cumulative) <= 1e-6 * Math.max(1, reading.cumulative)
    })
  }

  /** An incident that is gone aboard stands for its notes, so there is one question about all of them. */
  function isGoneWithIncident({ type, values: { incident } }) {
    return type === 'shipkeeperIncidentNotes' && !at(dest, 'shipkeeperIncidents', incident) && wasAboard('shipkeeperIncidents', incident)
  }
  function compareGone(note) {
    if (changes.get(recordKey('shipkeeperIncidents', note.values.incident))?.add) proposeNew(note)
  }
  function compareRemoved(record) {
    const editsOf = ({ type, id, values }) => Object.keys(values).filter((g) => values[g] !== undefined && !same(values[g], was(sourceBase, type, id, g) ?? GROUPS[type][g].fallback))
    const edited = editsOf(record)
    const notes = record.type === 'shipkeeperIncidents' ? Object.values(source.records.shipkeeperIncidentNotes).filter((n) => n.values.incident === record.id && (!wasAboard(n.type, n.id) || editsOf(n).length)) : []
    if (edited.length || notes.length) {
      const decision = ask(record, 'removed', {
        kind: 'removed',
        label: 'removed aboard',
        original: 'present',
        vessel: 'removed',
        sandbox: { ...(edited.length ? { changed: pick(record.values, edited) } : {}), ...(notes.length ? { notes: notes.map((n) => n.values.title).sort() } : {}) },
        reason: 'It was removed on one side and changed on the other.',
        choices: ['vessel', 'sandbox']
      })
      if (decision?.choose === 'sandbox') proposeNew(record)
    } else kept.push({ type: record.type, id: record.id, name: name(record.type, record.id), group: null, label: 'removed', original: 'present', vessel: 'removed', sandbox: 'present' })
  }

  function compareRecord(record, current) {
    const { type, id, values } = record
    let vesselChanged = false
    compareLinks(record, current)
    const skip = new Set(type === 'shipkeeperTasks' ? compareReopening(record, current) : [])
    if (type === 'shipkeeperMeters' && !same(values.quantity ?? null, current.values.quantity) && values.quantity !== undefined) {
      const isEdit = !same(values.quantity, was(sourceBase, type, id, 'quantity') ?? null)
      if (isEdit ? isUsed(dest, id) : isUsed(source, id)) {
        ask(record, 'quantity', { kind: 'quantity', vessel: current.values.quantity, sandbox: values.quantity, reason: "The meter measures something else here, and that can't change once it is used. None of its numbers are sent, because they would mean something else aboard. Put it back in the sandbox, or enter the right one there as another meter.", choices: [] })
        return
      }
    }
    if (type === 'shipkeeperMeters' && values.component !== undefined && values.component !== current.values.component) {
      // Only a replacement moves a meter (D17). One whose unit is replaced in this plan gets there by itself.
      const chain = new Set()
      for (let unit = values.component; unit && !chain.has(unit); unit = (at(source, 'shipkeeperComponents', unit) ?? at(dest, 'shipkeeperComponents', unit))?.info.replacesId) chain.add(unit)
      if (chain.has(current.values.component)) skip.add('component')
      else {
        ask(record, 'component', { kind: 'meterHome', vessel: current.values.component, sandbox: values.component, reason: 'A meter stays with the equipment it measures, and only a replacement moves it.', choices: [] })
        return
      }
    }
    const usable = {}
    for (const [group, spec] of Object.entries(GROUPS[type])) {
      let proposed = values[group]
      let actual = current.values[group]
      // Completion details arrive with the completion itself.
      if (proposed === undefined || actual === undefined || skip.has(group)) continue
      // Work that completed an occurrence keeps the date of that occurrence.
      if (group === 'fixedDate' && !current.info.backfilled) continue
      let s = was(sourceBase, type, id, group) ?? spec.fallback
      let d = was(destBase, type, id, group) ?? spec.fallback
      // Wanted as high, or agreed on as high before, and raised to that by ShipKeeper.
      if (group === 'priority') [proposed, d] = [proposed, d].map((v) => (has(current, group, v) ? actual : v))
      if (type === 'shipkeeperDefinitions' && SETTINGS.includes(group)) {
        // Judged by the terms and the meter it will have, which are settled before these.
        const recurrence = termsAfter(current)
        const fit = (v, bound = null) => withoutLeftovers({ [group]: v }, recurrence, quantityOf, bound)[group]
        const change = changes.get(recordKey(type, id))?.values.meter
        let meter = change ? change.to : withoutLeftovers({ meter: current.values.meter }, recurrence, quantityOf).meter
        // setup.json can bring the meter in the same run, and the server then binds it before the starting point is set.
        if (isPopulating && group === 'start') meter ??= meterToFind(record, recurrence)
        // A new starting reading for the meter it has here is a question, if the meters differ.
        proposed = fit(proposed, group === 'start' && !same(proposed, s) ? (values.meter ?? meter) : meter)
        ;[actual, s, d] = [fit(actual, meter), fit(s, meter), fit(d, meter)]
        usable[group] = proposed
        if (group === 'start') {
          listLeftovers(record, usable, current)
          const refused = moot[`${recordKey(type, id)}/start`]
          if (refused && !same(proposed, actual) && same(refused.to, proposed) && same(refused.from, current.values.start) && hasServices(id)) {
            if (isPopulating) ask(record, 'start', { kind: 'history', vessel: current.values.start, sandbox: proposed, soft: true, choices: ['vessel'], reason: 'Services set the starting point already.' })
            else limits.push(`${name(type, id)}: its new starting point is not sent, because its services aboard set one already.`)
            continue
          }
        }
      }
      if (group === 'fixedDate' && !same(proposed, actual)) {
        ;[proposed, actual, s, d] = [[proposed, values], [actual, current.values], [s, values], [d, current.values]].map(([v, { serviceDate }]) => usableDate(current, v, serviceDate))
      }
      // What is aboard once the steps before this one are done.
      let here = actual
      if (type === 'shipkeeperTasks' && group === 'evidence' && values.lifecycle) {
        // Reopening work unlinks its evidence. Nobody chose to remove those.
        if (wasReopened(values.lifecycle, sourceBase, id)) s = withoutEvidence(s, at(sourceBase, type, id))
        if (wasReopened(current.values.lifecycle, destBase, id)) d = withoutEvidence(d, at(destBase, type, id))
        else if (isDone(current.values.lifecycle) && wasReopened(values.lifecycle, sourceBase, id)) here = withoutEvidence(actual, current)
      }
      // One is a text and the other a file or a place, which is a question about the whole document below.
      if (type === 'shipkeeperDocuments' && ['text', 'readOnly'].includes(group) && Boolean(values.text) !== Boolean(current.values.text)) continue
      const sourceChanged = !same(proposed, s)
      const stopgap = isPassing(recordKey(type, id), group, actual)
      const destChanged = !same(actual, d) && !stopgap
      if (destChanged) vesselChanged = true

      if ((lacksTotal(type, group, proposed) || lacksTotal(type, group, actual)) && !same(proposed, actual)) {
        if (lacksTotal(type, group, proposed)) {
          if (sourceChanged) withhold(record, proposed)
          if (destChanged) keep(record, group, d, actual, proposed)
          continue
        }
        if (sourceChanged && proposed) {
          const decision = ask(record, group, { original: d ?? null, vessel: actual, sandbox: proposed, reason: 'The reading aboard has no total, because it waits for review there or was discarded. Settle that review first if you can.' })
          applyDecision(decision, record, group, actual, proposed)
          continue
        }
      }
      if (!['reading', 'offsets'].includes(group) || type !== 'shipkeeperMeters') {
        const differs = spec.set ? setDifference(proposed, actual).length > 0 : !same(proposed, actual)
        if (differs && !stopgap && isUnknown(type, id, group) && !carriedOut(record, group, proposed, actual)) {
          const decision = ask(record, group, { vessel: actual, sandbox: proposed, reason: 'Nothing here shows what this was before, so either side may have changed it.', ...(spec.set ? { choices: ['vessel', 'sandbox'] } : {}) })
          if (!spec.set) applyDecision(decision, record, group, actual, proposed)
          else if (decision?.choose === 'sandbox') changeFor(record).sets[group] = { add: setDifference(proposed, actual), remove: [] }
          continue
        }
      }
      if (type === 'shipkeeperMeters' && group === 'reading') {
        if (sourceChanged && proposed) compareReading(record, current, d)
      } else if (type === 'shipkeeperMeters' && group === 'offsets') {
        if (sourceChanged) compareOffsets(record, s, d, proposed, actual)
      } else if (spec.set) {
        const add = setDifference(setDifference(proposed, s ?? []), here)
        const remove = setDifference(s ?? [], proposed).filter((i) => setDifference([i], here).length === 0)
        if (add.length || remove.length) changeFor(record).sets[group] = { add, remove }
        else if (sourceChanged) satisfied++
        if (destChanged && !same(proposed, actual)) keep(record, group, d, actual, proposed)
      } else if (same(proposed, actual) || carriedOut(record, group, proposed, actual)) {
        if (sourceChanged) satisfied++
      } else if (!sourceChanged && !stopgap) {
        if (destChanged) keep(record, group, d, actual, proposed)
      } else if (!destChanged) changeFor(record).values[group] = { from: current.values[group], to: proposed }
      else {
        const decision = ask(record, group, { original: d ?? null, vessel: actual, sandbox: proposed, reason: 'Both sides changed this to different values.' })
        applyDecision(decision, record, group, current.values[group], proposed)
      }
    }
    const document = type === 'shipkeeperDocuments' && changes.get(recordKey(type, id))
    const rewritten = document && document.values.text
    if (rewritten && current.values.readOnly && (document.values.readOnly?.to ?? true)) {
      delete document.values.text
      if (!Object.keys(document.values).length) changes.delete(document.key)
      ask(record, 'text', { kind: 'protected', vessel: rewritten.from, sandbox: rewritten.to, reason: 'This text is read only, so it cannot be replaced. Set readOnly to false for it if it is meant to be edited. Otherwise add the new file as another document.', choices: ['vessel'] })
    }
    // A stored file never changes, so different contents are a different document.
    if (type === 'shipkeeperDocuments' && !same(record.info.digest, current.info.digest) && !(values.text && current.values.text)) {
      ask(record, 'file', { label: 'file', vessel: current.info.digest ?? 'kept elsewhere', sandbox: record.info.digest ?? 'kept elsewhere', reason: 'The contents of an indexed document cannot be replaced. Add the new file as another document.', choices: ['vessel'] })
    } else if (type === 'shipkeeperDocuments' && isPopulating && record.info.digest) {
      if (record.info.givenMediaType && !same(record.info.mediaType, current.info.mediaType)) {
        ask(record, 'mediaType', { kind: 'file', label: 'media type', vessel: current.info.mediaType, sandbox: record.info.mediaType, soft: true, reason: 'The media type of a stored file cannot be changed.', choices: ['vessel'] })
      }
      if (!same(record.info.filename, current.info.filename)) limits.push(`${name(type, id)}: the stored file keeps its name ${current.info.filename}`)
    }
    if (record.info.shouldBeOpen && isDone(current.values.lifecycle)) {
      ask(record, 'lifecycle', { kind: current.info.backfilled ? 'entered' : 'finished', vessel: current.values.lifecycle, sandbox: OPEN, reason: 'It was entered as a service before.', choices: ['vessel'] })
    }
    const credited = record.info.openFixedDate && current.info.backfilled && isDone(current.values.lifecycle) ? current.values.fixedDate : undefined
    if (credited && values.fixedDate !== null && !(values.serviceDate?.date >= credited)) {
      limits.push(`${name(type, id)}: it still counts for the scheduled date ${credited}, although ${values.serviceDate?.date ? 'it was done before' : 'nobody knows when it was done'}. Give the entry that fixedDate if that is right, or null if not.`)
    }
    if (credited === null) {
      // The server credits the next date when a service is entered, and never afterwards.
      const next = at(dest, 'shipkeeperDefinitions', current.info.definitionId)?.info.nextFixedDate
      if (next && values.serviceDate?.date >= next) limits.push(`${name(type, id)}: it counts for no date of its schedule, which is still due on ${next}. Give the entry that fixedDate if it was done for it, or null if not.`)
    }
    const change = changes.get(recordKey(type, id))
    if (!change) return
    change.merged = vesselChanged
    if (type !== 'shipkeeperTasks' || !change.values.lifecycle) return
    if (change.values.lifecycle.to.state === 'completed') {
      // Completing a job writes its service details too, so they belong in the plan.
      for (const g of SERVICE_GROUPS) {
        if (g === 'fixedDate' || values[g] == null) continue
        if (lacksTotal(type, g, values[g])) withhold(record, values[g])
        else change.values[g] = { from: null, to: values[g] }
      }
      // Reopening it aboard took the links to its documents away. Otherwise they were compared above.
      const missing = skip.has('lifecycle') ? setDifference(values.evidence ?? [], current.values.evidence) : []
      if (missing.length) change.sets.evidence = { add: missing, remove: [] }
    } else if (current.values.lifecycle.state === 'completed') {
      const unlinked = setDifference(current.values.evidence, withoutEvidence(current.values.evidence, current)).map((d) => name('shipkeeperDocuments', d))
      change.effects.push({ type, id, action: 'erase', name: `its service details${unlinked.length ? `, and the links to ${unlinked.join(', ')}` : ''}` })
    }
  }
  /** Whether a meter has readings, or anything refers to it. */
  function isUsed({ records }, id) {
    const { observations = [], waiting = [] } = records.shipkeeperMeters[id]?.info ?? {}
    return observations.length + waiting.length > 0 || Object.values(records.shipkeeperDefinitions).some((d) => d.values.meter === id) ||
      Object.values(records.shipkeeperTasks).some((t) => [t.values.reading, t.values.deadline, t.info.due].some((v) => v?.meterId === id))
  }
  function hasServices(definitionId) {
    return Object.values(dest.records.shipkeeperTasks).some((t) => t.info.definitionId === definitionId && isDone(t.values.lifecycle))
  }
  /** Links that can't be changed. A different one means that a new record is needed. */
  function compareLinks({ type, id, info, values }, current) {
    for (const [field, [label, linked]] of Object.entries(FIXED_LINKS[type] ?? {})) {
      const [mine, theirs] = [info[field], current.info[field]]
      if (mine === undefined || (field === 'target' ? same(pick(mine, ['kind', 'id']), pick(theirs, ['kind', 'id'])) : same(mine, theirs))) continue
      if (field === 'target' && (info.templateId || current.info.templateId)) continue
      if (field === 'definitionId') {
        // Open work that moves to a replacement leaves its schedule, and so does work whose recommendation was removed.
        const { templateId } = at(source, 'shipkeeperDefinitions', mine)?.info ?? {}
        if (!isDone(values.lifecycle) || !isDone(current.values.lifecycle) || (templateId && !at(source, 'shipkeeperTemplates', templateId))) continue
      }
      const say = (v) => (v === null ? 'none' : linked ? name(linked, v) : v.kind === 'vessel' ? 'the vessel' : name(targetType(v.kind), v.id))
      if (field === 'replacesId') askWithoutLink({ type, id }, mine, say(theirs), true)
      else ask({ type, id }, `link-${field}`, { kind: 'link', label, vessel: say(theirs), sandbox: say(mine), soft: true, choices: ['vessel'], reason: "This link can't be changed on the vessel. Choose vessel to keep it as it is there." })
    }
  }
  /** The same question before and after the unit is entered, so that one answer counts for both. */
  function askWithoutLink(record, replacesId, vessel, soft) {
    return ask(record, 'link-replacesId', {
      kind: 'link', label: FIXED_LINKS.shipkeeperComponents.replacesId[0], vessel, sandbox: name('shipkeeperComponents', replacesId), soft, linkedId: replacesId, choices: ['withoutLink'],
      reason: 'The vessel retired the old unit already, so it can no longer record what replaced it. Choose withoutLink to have the unit there without this link.'
    })
  }
  function wasReopened(lifecycle, base, id) {
    const type = 'shipkeeperTasks'
    return !isDone(lifecycle) && (isDone(was(base, type, id, 'lifecycle')) || isDone(at(base, type, id)?.values.lifecycle))
  }
  /** The documents that stay linked when this work is reopened: those linked before it was done. */
  function withoutEvidence(documents, record) {
    const all = record?.values.evidence ?? []
    const staying = setDifference(all, record?.info.evidenceIds ?? all)
    return documents.filter((d) => staying.includes(d))
  }
  /**
   * Reopening a job erases its service details. If they were corrected on the
   * other side, the two belong to one decision. Returns the values that this
   * settles, so they are not compared again.
   */
  function compareReopening(record, current) {
    const { type, id, values } = record
    const [mine, theirs] = [values.lifecycle, current.values.lifecycle]
    const before = was(sourceBase, type, id, 'lifecycle')
    if (!mine || isDone(mine) === isDone(theirs) || !isDone(before)) return []
    const corrected = (side, base) =>
      [...SERVICE_GROUPS, 'evidence'].filter((g) => side[g] !== undefined && !same(side[g], was(base, type, id, g) ?? GROUPS[type][g].fallback))
    const reopenedHere = !isDone(mine)
    const edits = reopenedHere ? corrected(current.values, destBase) : corrected(values, sourceBase)
    const settled = ['lifecycle', 'evidence', ...SERVICE_GROUPS]
    if (!edits.length) return []
    const decision = ask(record, 'lifecycle', {
      kind: 'reopened',
      original: before,
      vessel: reopenedHere ? { ...theirs, corrected: pick(current.values, edits) } : theirs,
      sandbox: reopenedHere ? mine : { ...mine, corrected: pick(values, edits) },
      reason: reopenedHere ? 'The sandbox reopened this job while its service details were corrected aboard. Reopening it erases them.' : 'The job was reopened aboard while its service details were corrected in the sandbox.',
      choices: ['vessel', 'sandbox']
    })
    if (decision?.choose === 'sandbox') changeFor(record).values.lifecycle = { from: theirs, to: mine }
    return settled
  }

  function keep(record, group, original, vessel, sandbox) {
    kept.push({ type: record.type, id: record.id, name: name(record.type, record.id), group, label: GROUPS[record.type][group].label, original: original ?? null, vessel, sandbox })
  }

  /** Whether the vessel already holds what the owner chose for this same proposal, as after an earlier run. */
  function carriedOut(record, group, proposed, actual) {
    const place = `${recordKey(record.type, record.id)}/${group}`
    return [decisions[place], decisions[`${place}-meterBinding`]].some((given) => settles(given, record, group, proposed, actual))
  }
  function settles(answer, record, group, proposed, actual) {
    if (!answer?.choose || !same(answer.sandbox?.reading ?? answer.sandbox, proposed)) return false
    // The values shown with that question hold a reading each, so a copy of one does too.
    const given = answer.value?.reading ? { ...answer, value: answer.value.reading } : answer
    return given.choose === 'value' ? !shapeProblem(record.type, group, given.value, known) && same(given.value, actual) : given.choose === 'vessel' && Boolean(given.sandbox?.reading) && same(given.vessel?.reading, actual)
  }

  /** The reading to send. One entered to try out the sandbox must never pass for a real one. */
  function readingToSend(record) {
    const { reading, quantity } = record.values
    const real = realReading ? realReading(record) : reading
    if (same(reading, real)) return reading
    if (realReading.isOtherQuantity?.(record)) {
      notes.push({ kind: 'otherQuantity', type: record.type, id: record.id, name: name(record.type, record.id), reading, quantity })
      return null
    }
    if (realReading.wasCorrected?.(record)) {
      notes.push({ kind: 'correctedReading', type: record.type, id: record.id, name: name(record.type, record.id), reading, quantity })
      return real
    }
    const id = `${recordKey(record.type, record.id)}/reading`
    const about = fingerprint(reading)
    const answer = decisions[id]?.about === about ? decisions[id].choose : null
    if (answer === 'sandbox') return reading
    notes.push({ kind: 'trialReading', type: record.type, id: record.id, name: name(record.type, record.id), reading, quantity, decisionId: id, about, declined: answer === 'vessel' })
    return real
  }
  /** Whether a reading counts for more than the next counter change says the meter had in total. */
  function isBeyond({ physical, observedAt }, offsets) {
    const before = offsets.findLast((o) => o.effectiveAt <= observedAt)
    const next = offsets.find((o) => isReset(o) && o.effectiveAt > observedAt)
    const offset = !before ? 0 : isReset(before) ? before.finalCumulative - before.initialPhysical : before.offset
    return Boolean(next) && physical + offset - next.finalCumulative > 1e-6 * Math.max(1, next.finalCumulative)
  }
  function listBeyond(record, reading) {
    limits.push(`${name(record.type, record.id)}: its reading of ${sayReading(record, reading)} is more than the total of the counter change after it, so it is not sent. Correct one of the two.`)
  }
  function compareReading(record, current, original) {
    if (same(record.values.reading, current.values.reading)) return void satisfied++
    const reading = readingToSend(record)
    // The question about its counter changes comes first.
    if (!reading) return
    if (conflicts.some((c) => c.type === record.type && c.recordId === record.id && c.group === 'offsets')) {
      if (isPopulating) limits.push(`${name(record.type, record.id)}: its reading of ${sayReading(record, reading)} is not entered until the question about its counter changes is settled.`)
      return
    }
    // What the meter will show then, with the counter changes that this plan confirms before.
    const append = changes.get(recordKey(record.type, record.id))?.values.offsets?.append ?? []
    const then = meterAt(current, append, reading.observedAt)
    // The vessel already knows something as recent.
    const given = givenReadings?.(record).filter((o) => !same(o, reading)) ?? []
    const isKnown = current.info.observations?.some((o) => o.observedAt === reading.observedAt && same(o.physical, reading.physical))
    if (then.observedAt !== null && then.observedAt >= reading.observedAt) {
      // Filled from the same file, the sandbox has another one only because that was corrected.
      if (!isPopulating || (isKnown && !given.some((o) => same(o, current.values.reading)))) return void satisfied++
      return void ask(record, 'reading', { kind: 'overtaken', original, vessel: current.values.reading, sandbox: reading, reason: 'The sandbox has another reading from then, or from later.', soft: true, choices: ['vessel'] })
    }
    if (current.values.source.mode === 'signalk') {
      return void notes.push({ kind: 'readOnlyMeter', type: record.type, id: record.id, name: name(record.type, record.id) })
    }
    // A number says nothing without the counter that showed it. At the moment of a
    // change, only the period of the reading tells which one that was.
    const offsets = record.values.offsets ?? was(sourceBase, record.type, record.id, 'offsets') ?? []
    const period = record.info.observations?.find((o) => o.observedAt === reading.observedAt && same(o.physical, reading.physical))?.period
    const isBefore = (o) => o.effectiveAt <= reading.observedAt
    const here = (period === undefined ? offsets.filter(isBefore) : offsets.slice(0, record.info.periods.findIndex((p) => p.id === period) + 1)).filter(isReset)
    const resets = current.values.offsets.filter(isReset)
    const aboard = [...resets.filter(isBefore), ...append.filter((o) => here.some((h) => same(h, o)))]
    if (!same(here, aboard)) {
      return void ask(record, 'reading', { kind: 'counter', original, vessel: { changed: { offsets: aboard } }, sandbox: reading, reason: 'The vessel has other counter changes, so this reading may come from another counter than it would count on there. Choose vessel to leave it out.', choices: ['vessel'] })
    }
    if (isBeyond(reading, [...current.values.offsets, ...append])) {
      if (!isPopulating) return listBeyond(record, reading)
      return void ask(record, 'reading', { kind: 'beyond', original, vessel: { changed: { offsets: current.values.offsets } }, sandbox: reading, soft: true, reason: 'This reading is more than the total of the counter change after it.', choices: ['vessel'] })
    }
    if (resets.some((o) => !isBefore(o))) {
      // It belongs to the counter before. The vessel stores it as an earlier reading.
      const last = current.values.reading
      if (last && last.observedAt <= reading.observedAt && reading.physical < last.physical) {
        return void ask(record, 'reading', { kind: 'lower', original, vessel: last, sandbox: reading, reason: 'This reading is lower than an earlier one of the same counter. Choose vessel to leave it out.', choices: ['vessel'] })
      }
      changeFor(record).values.reading = { from: current.values.reading, to: reading }
      return
    }
    if (then.waiting.length) {
      return void ask(record, 'reading', { kind: 'waiting', original, vessel: { waiting: then.waiting.map((o) => sayReading(current, o)) }, sandbox: reading, reason: 'Another reading waits for review aboard, so this one would have to wait too. Settle that one there first.', choices: ['vessel'] })
    }
    if (then.physical !== null && reading.physical < then.physical) {
      const reason = then.changedAt ? 'This reading is lower than what the new counter showed before.' : 'The newer reading is lower. Settle a counter change aboard first.'
      return void ask(record, 'reading', { kind: 'lower', original, vessel: { physical: then.physical, observedAt: then.changedAt ?? then.observedAt }, sandbox: reading, reason, choices: ['vessel'] })
    }
    changeFor(record).values.reading = { from: current.values.reading, to: reading }
  }
  /**
   * What a meter aboard shows at a moment, once these counter changes are
   * confirmed. The server then accepts the waiting readings of the new counter
   * in order, up to one that is lower than the one before it. With readings
   * waiting there is only one change, because more are held back.
   */
  function meterAt({ info }, append, moment) {
    const { physical, observedAt, waiting = [] } = info
    const byHand = (list) => list.filter((o) => o.source === 'manual')
    const change = append.findLast((o) => isReset(o) && o.effectiveAt <= moment)
    if (!change) return { physical, observedAt, changedAt: null, waiting: byHand(waiting) }
    const { effectiveAt, initialPhysical } = change
    const later = waiting.filter((o) => seenAt(o) >= effectiveAt)
    const misfit = later.findIndex((o, i) => o.physical < (i ? later[i - 1].physical : initialPhysical))
    const last = (misfit < 0 ? later : later.slice(0, misfit)).at(-1)
    return { physical: last?.physical ?? initialPhysical, observedAt: last ? seenAt(last) : observedAt, changedAt: last ? seenAt(last) : effectiveAt, waiting: misfit < 0 ? [] : byHand(later.slice(misfit)) }
  }
  function compareOffsets(record, s, d, proposed, actual) {
    const key = (o) => `${o.kind}|${o.effectiveAt}`
    const missing = (list, from) => list.filter((o) => !from.some((x) => key(x) === key(o) && same(x, o)))
    const add = missing(missing(proposed, s), actual)
    // One that setup.json gave before, or that it now leaves out of its list.
    const withdrawn = isPopulating ? missing(s.filter((o) => !missing([o], actual).length), proposed) : []
    if (withdrawn.length) return void ask(record, 'offsets', { kind: 'withdrawn', original: d, vessel: actual, sandbox: proposed, reason: 'A counter change cannot be taken back.', soft: !add.length, choices: ['vessel'] })
    if (!add.length) return void satisfied++
    const aboard = missing(missing(actual, d), proposed)
    const last = actual.at(-1)
    const meter = at(dest, record.type, record.id)
    const reset = add.find(isReset)
    // A reading counts for the counter it was accepted on, so a counter change can't go in before it.
    const newest = (meter.info.observations ?? []).reduce((a, o) => (a && seenAt(a) > seenAt(o) ? a : o), undefined)
    const observedAt = newest && seenAt(newest)
    const total = newest?.total
    const counted = last && isReset(last) && !(observedAt >= last.effectiveAt) ? last.finalCumulative : total
    if (!aboard.length && reset && (observedAt > reset.effectiveAt || (reset === add[0] && counted > reset.finalCumulative))) {
      ask(record, 'offsets', { kind: 'late', original: d, vessel: meter.values.reading, sandbox: add, reason: observedAt > reset.effectiveAt ? 'The vessel has a reading from after this counter change, so the change can no longer be entered. Enter it aboard with a later time.' : 'The vessel counts more than the total of this counter change, so the change can no longer be entered. Correct it.', choices: ['vessel'] })
    } else if (aboard.length || (last && add[0].effectiveAt <= last.effectiveAt)) {
      ask(record, 'offsets', { original: d, vessel: actual, sandbox: proposed, reason: 'The counter history differs, and changes can only be added in order. Correct it aboard.', choices: ['vessel'] })
    } else if (add.length > 1 && meter.info.waiting?.length) {
      ask(record, 'offsets', { kind: 'waiting', original: d, vessel: { waiting: meter.info.waiting.filter((o, i) => o.source === 'manual' || i === 0).map((o) => sayReading(meter, o)) }, sandbox: add, reason: 'A reading waits for review aboard, and it is not certain which of these counter changes it belongs to. Settle it aboard first, then plan again.', choices: ['vessel'] })
    } else {
      const change = changeFor(record)
      change.values.offsets = { from: actual, to: [...actual, ...add], append: add }
      if (reset) change.effects.push(...effectsOfReset(meter, reset))
    }
  }
  /** Confirming a counter change also decides about the readings that wait for it. */
  function effectsOfReset(meter, { effectiveAt }) {
    const waiting = meter.info.waiting ?? []
    const feed = waiting.filter((o) => o.source !== 'manual')
    const services = Object.values(dest.records.shipkeeperTasks).filter((t) => waiting.some((o) => o.id === t.info.observation))
    return [
      ...enteredByHand(meter).map((o) => ({ type: 'reading', id: o.id, action: seenAt(o) < effectiveAt ? 'discardReading' : 'countReading', name: sayReading(meter, o) })),
      // A feed keeps sending new ones, so they count as one.
      ...(feed.length ? [{ type: meter.type, id: meter.id, action: 'settleFeed', name: feed.map((o) => sayReading(meter, o)).join(', ') }] : []),
      ...services.map((t) => ({ type: t.type, id: t.id, action: 'settleTotal', name: name(t.type, t.id) }))
    ]
  }

  /** A record on the other side that looks like the same thing under another ID. */
  function findTwin(record) {
    const identities = identitiesOf(record, source)
    if (!identities.length) return null
    return (
      Object.values(dest.records[record.type]).find(
        (other) => !at(source, other.type, other.id) && identitiesOf(other, dest).some((i) => identities.includes(i))
      ) ?? null
    )
  }

  checkSchedules()
  checkUnits()
  checkClosedWork()
  checkRetiredUnits()
  checkPassingModels()
  checkReferences()
  checkTrees()
  checkReminders()
  checkNoteOrder()
  const held = holdBack()
  if (isPopulating) checkFoundMeters()
  return { changes: [...changes.values()], conflicts, kept, notes, limits, satisfied, held }

  // Rules that span records

  /** A question can hold back the move or the meter by which a schedule was to find one. The rest of its starting point still counts. */
  function checkFoundMeters() {
    for (const change of [...changes.values()]) {
      const { start, meter } = change.values
      if (change.type !== 'shipkeeperDefinitions' || !start?.to.meterId || (meter?.to ?? at(dest, change.type, change.id)?.values.meter)) continue
      const terms = termsAfter(change.record)
      const usable = withoutLeftovers({ start: start.to }, terms, quantityOf, meterToFind(change.record, terms))
      if (same(usable.start, start.to)) continue
      listLeftovers({ ...change.record, values: { start: start.to } }, usable)
      if (same(usable.start, start.from ?? { choice: 'unresolved' })) drop(change, 'start')
      else start.to = usable.start
    }
  }

  /** A reading completes the reminder to read its meter that is open aboard, unless a service covers that day. */
  function checkReminders() {
    const tasks = Object.values(dest.records.shipkeeperTasks)
    const childless = (task) => !tasks.some((t) => t.values.parent === task.id && isOpen(t))
    for (const { id, values } of Object.values(dest.records.shipkeeperDefinitions)) {
      const change = values.reminder && changes.get(recordKey('shipkeeperMeters', values.readMeter))
      const taken = change && !change.add && change.values.reading?.to
      const task = taken && tasks.find((t) => t.info.definitionId === id && t.info.scheduled && isOpen(t))
      if (!task || !childless(task)) continue
      const day = new Intl.DateTimeFormat('sv-SE', { timeZone: dest.installation.timeZone, dateStyle: 'short' }).format(new Date(taken.observedAt))
      const services = [...tasks, ...[...changes.values()].filter((c) => c.add).map((c) => c.record)]
      if (services.some((t) => t.type === 'shipkeeperTasks' && t.info.definitionId === id && t.values.lifecycle?.state === 'completed' && t.values.serviceDate?.date >= day)) continue
      change.effects.push({ type: task.type, id: task.id, action: 'completeReminder', name: name(task.type, task.id) })
    }
  }
  function checkSchedules() {
    const openTasks = allRecords(dest).filter((t) => t.type === 'shipkeeperTasks' && t.info.scheduled && isOpen(t))
    /** Work aboard that asks for a reading can't be completed by a plan, so its completion here is not sent. */
    const staysOpen = (change) => change?.values.lifecycle?.to.state === 'completed' && Boolean(dest.records.shipkeeperTasks[change.id]?.values.readMeter)
    /** Outstanding work aboard on a schedule, unless this plan closes it. */
    const outstanding = (definitionId) =>
      openTasks.find((t) => {
        const change = changes.get(recordKey(t.type, t.id))
        return t.info.definitionId === definitionId && (!change?.values.lifecycle || staysOpen(change))
      })
    /** What new or corrected evidence says, since that decides when work is due. */
    const evidenceOf = (c) => ({ name: c.name, ...Object.fromEntries(['serviceDate', 'reading', 'fixedDate'].filter((g) => c.values[g]?.to != null).map((g) => [g, c.values[g].to])) })
    const proposedValues = (change) => Object.fromEntries(Object.entries(change.values).map(([g, v]) => [g, v.to]))
    const credited = (definitionId) =>
      [...changes.values()].filter(
        (c) => c.type === 'shipkeeperTasks' && c.record.info.definitionId === definitionId && !staysOpen(c) && (c.add ? c.record.values.lifecycle?.state === 'completed' : c.values.serviceDate || c.values.reading || c.values.fixedDate)
      )

    for (const definition of Object.values(dest.records.shipkeeperDefinitions)) {
      const { id } = definition
      const change = changes.get(recordKey(definition.type, id))
      const oldMeter = was(destBase, definition.type, id, 'meter')
      const rebound = oldMeter !== undefined && oldMeter !== null && !same(definition.values.meter, oldMeter)
      const proposal = at(source, definition.type, id)

      if (change && definition.info.retired) {
        ask(change.record, 'retired', { kind: 'lifecycle', label: 'retired aboard', original: 'active', vessel: 'retired', sandbox: { changed: proposedValues(change) }, reason: 'The vessel retired this schedule, so it can no longer change.', choices: ['vessel'] })
        dropWhen(change, 'retired')
        continue
      }
      // A reading belongs to its meter (D51), so a new binding on one side and a
      // reading for the old meter on the other are one decision.
      if (rebound) {
        for (const c of credited(id)) {
          const reading = c.values.reading?.to
          if (!reading || reading.meterId === definition.values.meter) continue
          const decision = ask(c.record, 'reading', {
            kind: 'meterBinding',
            original: { scheduleMeter: name('shipkeeperMeters', oldMeter), reading: was(destBase, c.type, c.id, 'reading') ?? null },
            vessel: { scheduleMeter: name('shipkeeperMeters', definition.values.meter), reading: at(dest, c.type, c.id)?.values.reading ?? null },
            sandbox: { scheduleMeter: name('shipkeeperMeters', oldMeter), reading },
            reason: 'The vessel moved this schedule to another meter while the sandbox entered a reading for the old one.',
          })
          if (decision?.choose === 'value') c.values.reading.to = decision.value
          else if (decision?.choose === 'vessel') {
            if (c.add) c.values.reading.to = null
            else drop(c, 'reading')
          }
        }
        if (change?.values.start?.to.meterId && change.values.start.to.meterId !== definition.values.meter) {
          const decision = ask(change.record, 'start', { kind: 'meterBinding', original: was(destBase, definition.type, id, 'start') ?? null, vessel: definition.values.start, sandbox: change.values.start.to, reason: 'The vessel moved this schedule to another meter.', choices: ['vessel'] })
          if (decision) drop(change, 'start')
        }
      }
      if (oldMeter && change?.values.meter) {
        const recorded = Object.values(dest.records.shipkeeperTasks).filter((t) => {
          const { reading } = t.values
          return t.info.definitionId === id && reading && reading.meterId !== change.values.meter.to && !same(reading, was(destBase, t.type, t.id, 'reading'))
        })
        if (recorded.length) {
          const decision = ask(change.record, 'meter', {
            kind: 'meterBinding',
            original: oldMeter,
            vessel: { meter: definition.values.meter, newReadings: recorded.map((t) => ({ name: name(t.type, t.id), reading: t.values.reading })) },
            sandbox: change.values.meter.to,
            reason: 'The vessel recorded readings on the old meter while the sandbox moved the schedule to another.',
            choices: ['vessel', 'sandbox']
          })
          if (decision?.choose === 'vessel') drop(change, 'meter')
        }
      }

      const evidence = credited(id)
      // Whatever this transfer raised is settled before comparing, so this one is the crew's.
      if (definition.info.underReview && evidence.length) {
        const decision = ask(proposal ?? definition, 'underReview', { kind: 'review', label: 'evidence under review', vessel: definition.info.review ?? 'waiting for a decision', sandbox: evidence.map(evidenceOf), reason: 'Other evidence for this schedule waits for a decision aboard. Settle it there first.', choices: ['vessel'] })
        if (decision) for (const c of evidence) changes.delete(c.key)
        continue
      }
      const task = outstanding(id)
      if (!task) continue
      if (evidence.length) {
        const isNew = evidence.some((c) => c.add)
        const decision = ask(proposal ?? definition, 'outstanding', {
          kind: 'review',
          label: 'outstanding tasks',
          original: null,
          vessel: workAboard(task),
          sandbox: evidence.map(evidenceOf),
          reason: 'This service evidence may change when the outstanding task is due.',
          choices: ['reschedule', 'cancelObsolete', ...(isNew && evidence.length === 1 ? ['completeExisting'] : []), 'vessel']
        })
        for (const c of evidence) {
          if (decision?.choose === 'vessel') changes.delete(c.key)
          else if (decision) c.choices.outstanding = { choose: decision.choose, task: task.id }
        }
      }
      for (const group of ['meter', 'start']) {
        if (!change?.values[group] || (group === 'meter' && definition.values.meter === null)) continue
        const decision = ask(change.record, group, { kind: 'review', original: was(destBase, definition.type, id, group) ?? null, vessel: workAboard(task), sandbox: change.values[group].to, reason: 'This cannot change while a task is outstanding. Finish or cancel the task aboard first.', choices: ['vessel'] })
        if (decision) drop(change, group)
      }
      if (change?.values.paused?.to === true) {
        const decision = ask(change.record, 'paused', { kind: 'review', original: false, vessel: workAboard(task), sandbox: true, reason: 'Pausing this schedule cancels its outstanding task.', choices: ['cancelTask', 'vessel'] })
        if (decision?.choose === 'vessel') drop(change, 'paused')
        else if (decision) change.choices.paused = { choose: decision.choose, task: task.id }
      }
    }

    // New terms for a recommendation, or for the owner's own schedule (D34).
    for (const change of [...changes.values()]) {
      if (change.add || !['shipkeeperTemplates', 'shipkeeperDefinitions'].includes(change.type)) continue
      if (!TERM_GROUPS.some((g) => change.values[g])) continue
      const uses = (definitionId) => {
        const d = at(dest, 'shipkeeperDefinitions', definitionId)
        return d && !d.info.retired && (change.type === 'shipkeeperDefinitions' ? d.id === change.id : d.info.templateId === change.id)
      }
      // New wording alone moves no due point, so open work needs no decision. It takes the new wording.
      const affected = change.values.recurrence ? openTasks.filter((t) => uses(t.info.definitionId)) : []
      if (affected.length) {
        const now = pick(at(dest, change.type, change.id).values, TERM_GROUPS)
        const decision = ask(change.record, 'terms', { kind: 'review', label: 'outstanding tasks', original: null, vessel: { tasks: affected.map(workAboard), ...now }, sandbox: { ...now, ...pick(proposedValues(change), TERM_GROUPS) }, reason: 'Outstanding tasks use the current terms. Apply the new ones to them, or let them keep theirs.', choices: ['apply', 'keep', 'vessel'] })
        if (decision?.choose === 'vessel') {
          for (const g of TERM_GROUPS) drop(change, g)
          continue
        }
        if (decision) change.choices.terms = { choose: decision.choose, tasks: affected.map((t) => t.id) }
      }
      if (change.values.recurrence) change.effects.push(...effectsOfTerms(Object.values(dest.records.shipkeeperDefinitions).filter((d) => uses(d.id)), change.values.recurrence))
    }

    // A schedule suspended together with its task, and resumed since.
    for (const change of [...changes.values()]) {
      if (change.type !== 'shipkeeperTasks' || change.add || change.values.lifecycle?.to.action !== 'suspend') continue
      const schedule = at(source, 'shipkeeperDefinitions', change.record.info.definitionId)
      if (schedule?.values.paused === false && at(dest, schedule.type, schedule.id)) changeFor(schedule).values.paused ??= { from: true, to: false }
    }
  }

  /** A unit gets the schedules of its model while it is installed, and none after that. */
  function checkRetiredUnits() {
    if (!isPopulating) return
    for (const change of changes.values()) {
      const { target, lifecycle } = change.values
      if (change.type === 'shipkeeperTasks' && change.add && target?.to?.kind === 'component' && !lifecycle && at(dest, 'shipkeeperComponents', target.to.id)?.values.lifecycle.status === 'retired') {
        ask(change.record, 'target', { kind: 'unitRetired', vessel: 'retired', sandbox: target.to, reason: 'A retired unit gets no new tasks.', choices: ['vessel'] })
      }
      // setup.json can leave out that a unit is retired, which still keeps it retired here. It takes no new parts, retired or not.
      const parent = change.type === 'shipkeeperComponents' && change.values.parent?.to
      if (parent && at(dest, 'shipkeeperComponents', parent)?.values.lifecycle.status === 'retired') {
        // A new unit waits. A unit that is there keeps its parent, and the rest of the edit goes ahead.
        ask(change.record, 'parent', { kind: 'unitRetired', vessel: 'retired', sandbox: parent, soft: !change.add, reason: 'A retired unit takes no new parts.', choices: ['vessel'] })
        if (!change.add) drop(change, 'parent')
      }
      const parts = change.type === 'shipkeeperDefinitions' && change.add && inheritedParts(change.id)
      if (!parts || at(dest, 'shipkeeperComponents', parts.componentId)?.values.lifecycle.status !== 'retired') continue
      ask(change.record, 'unit', { kind: 'unitRetired', label: 'retired unit', vessel: 'retired without this schedule', sandbox: 'has it', reason: 'A retired unit gets no new schedules.', choices: ['vessel'] })
    }
  }

  /** When closed work was due, and what it was a step of, is history. Only one-off work that is done can move to other equipment (D122). */
  function checkClosedWork() {
    for (const change of [...changes.values()]) {
      if (change.type !== 'shipkeeperTasks' || change.add || change.values.lifecycle || change.record.info.shouldBeOpen) continue
      const current = at(dest, change.type, change.id)
      if (isOpen(current)) continue
      for (const group of ['target', 'parent', 'deadline']) {
        if (!change.values[group] || (group === 'target' && isDone(current.values.lifecycle) && !current.info.definitionId)) continue
        ask(change.record, group, { kind: 'closed', vessel: current.values[group] ?? null, sandbox: change.values[group].to, soft: true, reason: 'This job is closed aboard, so this can no longer change.', choices: ['vessel'] })
        drop(change, group)
      }
    }
  }

  /** A schedule can't keep a meter, or notice, that its new terms have no use for. The server clears them. */
  function effectsOfTerms(definitions, { from, to }) {
    const keepsMeter = Boolean(from.usage && to.usage && same(from.usage.quantity, to.usage.quantity))
    return definitions.flatMap((d) => [
      ...(d.values.meter !== null && !keepsMeter ? [{ type: d.type, id: d.id, action: 'unbind', name: name(d.type, d.id) }] : []),
      ...((d.values.usageLead && !keepsMeter) || (d.values.calendarLeadDays && !to.calendar) ? [{ type: d.type, id: d.id, action: 'clearNotice', name: name(d.type, d.id) }] : [])
    ])
  }

  function checkUnits() {
    const tasksOn = (unit) =>
      Object.values(dest.records.shipkeeperTasks).filter((t) => t.values.target?.kind === 'component' && t.values.target.id === unit)
    for (const change of [...changes.values()]) {
      if (change.type !== 'shipkeeperComponents') continue
      if (change.add) {
        // Retiring the old unit is what records the succession, so it has to happen in this plan.
        const { replacesId } = change.record.info
        const old = replacesId && at(dest, change.type, replacesId)
        const isRetiring = old?.values.lifecycle.status === 'installed' && changes.get(recordKey(change.type, replacesId))?.values.lifecycle?.to.status === 'retired'
        if (old && !isRetiring) askWithoutLink(change.record, replacesId, 'none', false)
        continue
      }
      const current = at(dest, change.type, change.id)
      if (current.values.lifecycle.status === 'retired') {
        for (const group of ['model', 'parent']) {
          if (!change.values[group] || (group === 'parent' && change.values.parent.to === null)) continue
          ask(change.record, group, { kind: 'retired', vessel: current.values[group], sandbox: change.values[group].to, soft: true, reason: 'The vessel retired this unit, so this can no longer change.', choices: ['vessel'] })
          drop(change, group)
        }
        if (!changes.has(change.key)) continue
      }
      const retires = change.values.lifecycle?.to.status === 'retired' && current.values.lifecycle.status === 'installed'
      if (retires) {
        const added = [
          ...tasksOn(change.id).filter((t) => !wasAboard(t.type, t.id) && !at(source, t.type, t.id)),
          ...partsOf(change.id).filter((c) => !at(source, c.type, c.id))
        ]
        if (added.length) {
          const decision = ask(change.record, 'lifecycle', { kind: 'retiring', original: was(destBase, change.type, change.id, 'lifecycle') ?? null, vessel: added.map(brief), sandbox: change.values.lifecycle.to, reason: 'The vessel added tasks or parts to this unit while the sandbox retired it. Retiring it cancels its open tasks and detaches those parts.', choices: ['vessel', 'sandbox'] })
          if (decision?.choose === 'vessel') drop(change, 'lifecycle')
        }
        if (changes.has(change.key) && change.values.lifecycle) change.effects.push(...effectsOfRetiring(change.id))
      }
      if (change.values.model && current.values.model !== null) {
        // Schedules of the owner's own stay, and so does their work.
        const open = tasksOn(change.id).filter((t) => t.info.scheduled && isOpen(t) && at(dest, 'shipkeeperDefinitions', t.info.definitionId)?.info.templateId)
        if (open.length) {
          const decision = ask(change.record, 'model', { kind: 'review', original: at(destBase, change.type, change.id)?.values.model ?? null, vessel: open.map(workAboard), sandbox: change.values.model.to, reason: 'Changing the model cancels outstanding tasks from its old schedules.', choices: ['cancelTasks', 'vessel'] })
          if (decision?.choose === 'vessel') drop(change, 'model')
          else if (decision) change.choices.model = { choose: decision.choose, tasks: open.map((t) => t.id) }
        }
        if (change.values.model) {
          for (const d of Object.values(dest.records.shipkeeperDefinitions)) {
            if (d.info.templateId && !d.info.retired && d.info.target.id === change.id) change.effects.push({ type: d.type, id: d.id, action: 'retireSchedule', name: name(d.type, d.id) })
          }
        }
      }
      const systems = change.sets.systems
      if (systems && !setDifference(current.values.systems, systems.remove).length && !systems.add.length) {
        const decision = ask(change.record, 'systems', { kind: 'lastSystem', original: at(destBase, change.type, change.id)?.values.systems ?? null, vessel: current.values.systems, sandbox: change.record.values.systems, reason: 'Together the changes would leave this unit without a system.', choices: ['vessel'] })
        if (decision) delete change.sets.systems
      }
    }
  }

  /**
   * Schedules of a model that a unit aboard had only in the sandbox, and gave up
   * for its old one again. The vessel never had them, and no step gives it them.
   */
  function checkPassingModels() {
    for (const change of [...changes.values()]) {
      const parts = change.add && change.type === 'shipkeeperDefinitions' && change.record.info.retired && inheritedParts(change.id)
      const unit = parts && at(dest, 'shipkeeperComponents', parts.componentId)
      const template = parts && at(source, 'shipkeeperTemplates', parts.templateId)
      if (!unit || !template || template.info.modelId === unit.values.model || changes.get(recordKey('shipkeeperComponents', unit.id))?.values.model) continue
      const work = [...changes.values()].filter((c) => c.type === 'shipkeeperTasks' && c.add && c.record.info.definitionId === change.id)
      const services = work.filter((c) => isDone(c.record.values.lifecycle))
      if (services.length) {
        const decision = ask(change.record, 'passingModel', {
          kind: 'passingModel', label: 'schedule of a model it had only in the sandbox', vessel: 'never had it', sandbox: services.map((c) => c.name), choices: ['vessel'],
          reason: "The unit got its old model back, so the vessel never had this schedule and can't take its services. In the sandbox, delete them, and enter them again without this schedule if they took place. Or choose vessel to leave them out."
        })
        if (!decision) continue
      }
      for (const c of [change, ...work]) changes.delete(c.key)
      limits.push(`${change.name} is left out. It came from a model that the unit had only in the sandbox for a while.`)
    }
  }

  function partsOf(unit) {
    return Object.values(dest.records.shipkeeperComponents).filter((c) => c.values.parent === unit && c.values.lifecycle.status === 'installed')
  }
  /** What retiring a unit does to its open work and its parts, so the owner can see it first. */
  function effectsOfRetiring(unit) {
    const successor = Object.values(source.records.shipkeeperComponents).find((c) => c.info.replacesId === unit && changes.get(recordKey(c.type, c.id))?.add)?.id
    const effects = []
    for (const task of Object.values(dest.records.shipkeeperTasks)) {
      if (task.values.target?.kind !== 'component' || task.values.target.id !== unit || !isOpen(task)) continue
      const target = at(source, task.type, task.id)?.values.target?.id
      const ending = changes.get(recordKey(task.type, task.id))?.values.lifecycle?.to
      // Closed by a step of its own before the unit goes.
      if (ending && at(source, task.type, task.id).info.canceledBy !== 'retirement') continue
      effects.push({ type: task.type, id: task.id, name: name(task.type, task.id), action: successor && target === successor ? 'transfer' : 'cancel' })
    }
    for (const part of partsOf(unit)) {
      if (changes.get(recordKey(part.type, part.id))?.values.lifecycle?.to.status === 'retired') continue
      const parent = at(source, part.type, part.id)?.values.parent
      effects.push({ type: part.type, id: part.id, name: name(part.type, part.id), action: successor && parent === successor ? 'transfer' : 'detach' })
    }
    return effects
  }

  /** Something a change refers to may have been removed aboard. */
  function checkReferences() {
    const present = (type, id) => at(dest, type, id) || changes.has(recordKey(type, id))
    for (const change of [...changes.values()]) {
      const missing = references(proposedPart(change)).filter(([type, id]) => !present(type, id) && wasAboard(type, id))
      for (const [type, id] of missing) {
        if (type === 'shipkeeperDefinitions') continue
        if (change.type === 'shipkeeperDocuments' && type === 'shipkeeperParties') {
          // The document is worth having without it, and services may rest on it.
          const reason = `The vessel no longer has this person or organization. Choose vessel to ${change.add ? 'send the document without naming anyone' : 'leave who the document is from as it is there'}.`
          if (ask(change.record, 'party', { kind: 'removed', original: 'present', vessel: 'removed', sandbox: name(type, id), reason, choices: ['vessel'] })) drop(change, 'party')
          continue
        }
        const [what] = LABELS[change.type]
        if (change.type === 'shipkeeperIncidents' || (change.type === 'shipkeeperComponents' && type === 'shipkeeperDocuments')) {
          // What went wrong is worth having without it, and so is a unit, which its schedules and services rest on.
          if (ask(change.record, `needs-${id}`, { kind: 'removed', label: `${LABELS[type][0]} removed aboard`, original: 'present', vessel: 'removed', sandbox: name(type, id), reason: `The vessel no longer has this. Choose vessel to send the ${what} without the link to it.`, choices: ['vessel'] })) unlink(change, id)
          continue
        }
        ask(change.record, `needs-${id}`, { kind: 'removed', label: `${LABELS[type][0]} removed aboard`, original: 'present', vessel: 'removed', sandbox: name(type, id), reason: 'This change refers to a record the vessel no longer has.', choices: ['vessel'] })
        dropWhen(change, `needs-${id}`)
      }
    }
  }

  /** Takes one record out of the lists that a change to an incident or a unit writes. */
  function unlink(change, id) {
    const others = (list) => list.filter((item) => (item.id ?? item) !== id)
    for (const group of ['involved', 'tasks', 'documents']) {
      if (change.values[group]) change.values[group].to = others(change.values[group].to)
      const items = change.sets[group]
      if (!items) continue
      items.add = others(items.add)
      if (!items.add.length && !items.remove.length) delete change.sets[group]
    }
    if (!change.add && !Object.keys(change.values).length && !Object.keys(change.sets).length) changes.delete(change.key)
  }

  /**
   * ShipKeeper keeps the notes of one day in the order they were entered. So each
   * new one waits for those before it, and an order that can't be had is said.
   */
  function checkNoteOrder() {
    const days = new Map()
    for (const note of Object.values(source.records.shipkeeperIncidentNotes)) {
      const day = recordKey(note.values.incident, note.values.notedOn ?? '')
      days.set(day, [...(days.get(day) ?? []), note])
    }
    for (const notes of days.values()) {
      notes.sort((a, b) => a.info.position - b.info.position)
      notes.forEach((note, i) => {
        const change = changes.get(recordKey(note.type, note.id))
        if (change?.add) change.follows = notes.slice(0, i).filter((n) => !at(dest, n.type, n.id)).map((n) => recordKey(n.type, n.id))
      })
      const aboard = (n) => at(dest, n.type, n.id)
      const arriving = notes.filter((n) => aboard(n) && ['notedOn', 'incident'].some((g) => changes.get(recordKey(n.type, n.id))?.values[g]))
      if (arriving.length && notes.length > 1) limits.push(`${name('shipkeeperIncidents', notes[0].values.incident)}: ${arriving.map((n) => n.values.title).join(' and ')} ${arriving.length === 1 ? 'comes' : 'come'} to other notes of that day, and can stand in another place among them than here.`)
      // The place of one that comes from another day or incident is not known.
      const known = notes.filter((n) => (aboard(n) ? same(aboard(n).values.notedOn, n.values.notedOn) && aboard(n).values.incident === n.values.incident : changes.has(recordKey(n.type, n.id))))
      const entered = [...known.filter(aboard).sort((a, b) => aboard(a).info.position - aboard(b).info.position), ...known.filter((n) => !aboard(n))]
      if (entered.every((n, i) => n === known[i])) continue
      const { incident, notedOn } = notes[0].values
      limits.push(`${name('shipkeeperIncidents', incident)}: its notes ${notedOn ? `of ${notedOn}` : 'without a date'} are kept in the order they were entered: ${entered.map((n) => n.values.title).join(', ')}.${isPopulating ? " To change that, delete those that are too early in the sandbox's webapp and give their entries new keys." : ''}`)
    }
  }

  /** Moves made separately on each side can close a loop that neither has alone. */
  function checkTrees() {
    for (const [type, label] of Object.entries(PARENTS)) {
      const moves = () => [...changes.values()].filter((c) => c.type === type && c.values.parent)
      const parentOf = (id) => {
        const change = changes.get(recordKey(type, id))
        return change?.values.parent ? change.values.parent.to : (at(dest, type, id)?.values.parent ?? null)
      }
      for (const move of moves()) {
        const seen = new Set([move.id])
        let next = parentOf(move.id)
        while (next && !seen.has(next)) {
          seen.add(next)
          next = parentOf(next)
        }
        if (next !== move.id) continue
        const vessel = [...seen].map((id) => ({ [name(type, id)]: nameOrNone(type, at(dest, type, id)?.values.parent) }))
        const decision = ask(move.record, 'parent', { kind: 'cycle', label, original: at(destBase, type, move.id)?.values.parent ?? null, vessel, sandbox: move.values.parent.to, reason: 'Together with the moves made aboard, this would put a record inside itself.', choices: ['vessel', 'value'] })
        if (decision?.choose === 'value') {
          move.values.parent.to = decision.value
        } else drop(move, 'parent', decision === null)
      }
    }
  }
  function nameOrNone(type, id) {
    return id ? name(type, id) : 'none'
  }

  function drop(change, group, hold = false) {
    delete change.values[group]
    if (hold) change.incomplete = true
    if (!change.incomplete && !change.add && !Object.keys(change.values).length && !Object.keys(change.sets).length) changes.delete(change.key)
  }
  function dropWhen(change, group) {
    const settled = conflicts.find((c) => c.id === `${change.key}/${group}`)?.decision
    if (settled?.choose === 'vessel') changes.delete(change.key)
  }

  /** Nothing is written for an unsettled record, nor for anything that depends on it. */
  function holdBack() {
    const unsettled = new Set(conflicts.filter((c) => !c.decision && !c.soft).map((c) => recordKey(c.type, c.recordId)))
    const held = []
    for (let again = true; again; ) {
      again = false
      for (const change of [...changes.values()]) {
        const because = unsettled.has(change.key)
          ? change.key
          : [...references(proposedPart(change)).map(([type, id]) => recordKey(type, id)), ...(change.follows ?? [])].find((key) => unsettled.has(key))
        if (!because) continue
        const [type, ...id] = because.split('/')
        held.push({ key: change.key, name: change.name, type: change.type, because: name(type, id.join('/')) })
        changes.delete(change.key)
        unsettled.add(change.key)
        again = true
      }
    }
    return held
  }
}

/** The part of a record that a change writes. A new record writes everything. */
function proposedPart(change) {
  if (change.add) return change.record
  const values = Object.fromEntries(Object.entries(change.values).map(([g, v]) => [g, v.to]))
  for (const [g, { add }] of Object.entries(change.sets)) values[g] = add
  const { definitionId, target } = change.record.info
  return { ...change.record, values, info: { ...(definitionId ? { definitionId } : {}), ...(target ? { target } : {}) } }
}

const plain = (text) => text?.trim().toLowerCase().replace(/\s+/g, ' ') ?? null

/** What makes two records the same thing in the world, whatever their IDs. */
export function identitiesOf(record, dataset) {
  const { type, values: v, info } = record
  const of = (...parts) => (parts.some((p) => p === null || p === undefined || p === '') ? null : JSON.stringify(parts))
  const all = {
    shipkeeperSystems: () => [of(plain(v.name), v.parent ?? 'root')],
    shipkeeperLocations: () => [of(plain(v.name), v.parent ?? 'root')],
    shipkeeperParties: () => [of(plain(v.name))],
    shipkeeperDocuments: () => [
      of('file', info.digest),
      of('place', plain(v.locator)),
      of('title', plain(v.title), plain(v.documentType), plain(v.edition) ?? '-', info.digest ? 'upload' : 'external')
    ],
    shipkeeperModels: () => [of(plain(v.manufacturer), plain(v.modelNumber), plain(v.variant) ?? '-')],
    shipkeeperTemplates: () => [of(info.modelId, plain(v.title))],
    // A unit has one meter of each kind, so the unit and what it counts name it. Two engines may both have "Hours".
    shipkeeperMeters: () => [of('path', v.source?.path), of('measure', v.component, v.quantity?.kind, v.quantity?.unit, plain(v.quantity?.name) ?? '-')],
    shipkeeperComponents: () => [
      of('serial', plain(v.serialNumber), plain(dataset.records.shipkeeperModels[v.model]?.values.modelNumber) ?? '-'),
      v.lifecycle?.status === 'retired' ? null : of('name', plain(v.name))
    ],
    shipkeeperDefinitions: () => (info.templateId ? [] : [of(JSON.stringify(info.target), plain(v.title ?? info.title))]),
    shipkeeperTasks: () => {
      const subject = info.definitionId ?? of(JSON.stringify(v.target), plain(v.title))
      const state = v.lifecycle?.state
      return [state === 'completed' ? of('service', subject, v.serviceDate?.date) : state === 'canceled' ? null : of('work', subject)]
    },
    // The same thing can go wrong twice, so the title alone says too little.
    shipkeeperIncidents: () => [of(plain(v.title), info.day ?? '-')],
    // One that was moved to another incident still has its title and its text.
    shipkeeperIncidentNotes: () => [of('note', v.incident, plain(v.title), v.notedOn ?? '-'), of('text', plain(v.title), v.text)]
  }[type]()
  return all.filter(Boolean)
}
