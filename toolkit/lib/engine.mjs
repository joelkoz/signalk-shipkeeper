// Compares two sides, and works out and carries out the writes between them.
// Populating, seeding and transferring all come down to this.
import { compare, recordKey } from './compare.mjs'
import { allRecords, nameOf, translate } from './dataset.mjs'
import { GROUPS, tidied } from './model.mjs'
import { buildSteps } from './steps.mjs'
import { fingerprint, same } from './util.mjs'

const merge = (a, b) => {
  const result = { ...a }
  for (const [type, ids] of Object.entries(b)) result[type] = { ...result[type], ...ids }
  return result
}

/** Open scheduled work has a different ID on each server, so match it by its schedule. */
function linkOpenWork(source, dest, links) {
  const open = (t) => t.info.scheduled && ['pending', 'returned'].includes(t.values.lifecycle.state)
  const moved = translate(source, links)
  const found = {}
  for (const task of Object.values(moved.records.shipkeeperTasks).filter(open)) {
    if (dest.records.shipkeeperTasks[task.id]) continue
    const twin = Object.values(dest.records.shipkeeperTasks).find((t) => open(t) && t.info.definitionId === task.info.definitionId)
    if (twin) found[task.sourceId] = twin.id
  }
  return merge(links, { shipkeeperTasks: found })
}

/**
 * Scheduled dates that the server chose for services whose step was cut short
 * before it could clear them. Nobody meant those, so they give way.
 */
export function stopgaps(units, dest) {
  const found = {}
  for (const { step } of units) {
    if (step.op !== 'service' || step.intent.completion.fixedDate !== null) continue
    const record = dest.records[step.type][step.id]
    if (record?.revision === 1 && record.info.backfilled && record.values.fixedDate) found[`${recordKey(step.type, step.id)}/fixedDate`] = record.values.fixedDate
  }
  return found
}

/**
 * @param {object} o
 * @param o.source @param o.sourceBase in their own identifiers
 * @param o.dest @param o.destBase in the destination's
 * @param o.journal the round this work belongs to
 * @param o.before what was agreed before this round, where that still counts
 */
export function work({ source, sourceBase, dest, destBase, links, decisions, journal, before = {}, realReading = null, givenReadings = null, copying = false }) {
  const agreed = { ...before }
  for (const [record, values] of Object.entries(journal.agreed)) agreed[record] = { ...agreed[record], ...values }
  const passing = { ...journal.passing }
  for (const [place, v] of Object.entries(stopgaps(journal.units?.values() ?? [], dest))) passing[place] = [...(passing[place] ?? []), v]
  let all = linkOpenWork(source, dest, merge(links, journal.links))
  for (;;) {
    const moved = translate(source, all)
    const result = compare({ source: moved, sourceBase: translate(sourceBase, all), dest, destBase, decisions, agreed, passing, created: journal.created, moot: journal.moot, realReading, givenReadings })
    // One at a time, so that a second record can't take the place of the first.
    const match = result.conflicts.find((c) => c.decision?.choose === 'match')
    if (match) {
      all = merge(all, { [match.type]: { [moved.records[match.type][match.recordId].sourceId]: match.vessel.id } })
      continue
    }
    const { steps, limits, omitted } = buildSteps(result.changes, { source: moved, dest, copying })
    return { ...result, changes: withoutOmitted(result.changes, omitted), steps, limits: [...result.limits, ...limits], links: all, source: moved }
  }
}

/** The changes that are really written. What can't be sent is listed as a limit instead. */
function withoutOmitted(changes, omitted) {
  return changes.flatMap((change) => {
    if (!omitted.has(change.key)) return [change]
    const groups = omitted.get(change.key)
    if (!groups) return []
    const [values, sets] = [change.values, change.sets].map((all) => Object.fromEntries(Object.entries(all).filter(([g]) => !groups.includes(g))))
    return Object.keys(values).length || Object.keys(sets).length ? [{ ...change, values, sets }] : []
  })
}

/** What an owner approves: each record, value and target. Not how or in what order it is written. */
export function approvals(changes) {
  const approved = new Set()
  for (const { key: here, type, record, add: isNew, values, sets, effects = [] } of changes) {
    // By its ID in the sandbox, because the vessel may give it another one on the way.
    const key = recordKey(type, record.sourceId ?? record.id)
    if (isNew) for (const k of new Set([key, here])) approved.add(`${k}|new`)
    for (const [group, { to }] of Object.entries(values)) {
      approved.add(`${key}|${group}|${fingerprint(to ?? null)}`)
      // What is left of a new record's list after an interruption counts item by item.
      if (Array.isArray(to)) for (const item of to) approved.add(`${key}|${group}|+${fingerprint(item)}`)
    }
    for (const [group, { add, remove }] of Object.entries(sets)) {
      for (const item of add) approved.add(`${key}|${group}|+${fingerprint(item)}`)
      for (const item of remove) approved.add(`${key}|${group}|-${fingerprint(item)}`)
    }
    for (const { type, id, action } of effects) approved.add(`${key}|also|${action}|${recordKey(type, id)}`)
  }
  return approved
}
/** Changes the owner has not seen. Effects on records this same plan creates are part of creating them. */
export function unseen(changes, approved) {
  return [...approvals(changes)].filter((a) => {
    const [, also, , other] = a.split('|')
    return !approved.has(a) && !a.endsWith('|new') && !(also === 'also' && approved.has(`${other}|new`))
  })
}

/** Only the values that setup.json gives, out of records that were filled in. */
export function onlyGiven(source, given) {
  const records = {}
  for (const [type, all] of Object.entries(source.records)) {
    records[type] = Object.fromEntries(Object.values(all).map((r) => [r.id, { ...r, values: Object.fromEntries(Object.keys(given.records[type][r.sourceId ?? r.id].values).map((g) => [g, r.values[g]])) }]))
  }
  return { ...source, records }
}

/** Values both sides hold now, to remember as their last agreement. `source` is without leftovers already. */
export function agreement(source, dest) {
  dest = tidied(dest)
  const agreed = {}
  for (const record of allRecords(source)) {
    const other = dest.records[record.type][record.id]
    if (!other) continue
    const values = {}
    for (const group of Object.keys(GROUPS[record.type])) {
      const mine = record.values[group]
      if (mine === undefined || other.values[group] === undefined) continue
      if (same(mine, other.values[group])) values[group] = mine
    }
    agreed[recordKey(record.type, record.id)] = values
  }
  return agreed
}

/** Every value of one dataset that another doesn't hold, named for a person. */
export function differencesBetween(wanted, actual) {
  const found = []
  for (const record of allRecords(wanted)) {
    const other = actual.records[record.type][record.id]
    const name = nameOf([wanted, actual], record.type, record.id)
    if (!other) found.push({ type: record.type, id: record.id, name, label: 'missing' })
    else {
      for (const [group, { label }] of Object.entries(GROUPS[record.type])) {
        if (record.values[group] !== undefined && !same(record.values[group], other.values[group])) {
          found.push({ type: record.type, id: record.id, name, label, group, wanted: record.values[group], actual: other.values[group] ?? null })
        }
      }
    }
  }
  return found
}
