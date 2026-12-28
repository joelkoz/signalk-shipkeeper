// Carries out planned steps through the API. Every request is safe to repeat:
// records are created under an ID chosen beforehand, edits name the revision
// that was read, and other operations carry a request ID.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { ATTEMPTS, ApiError, Uncertain } from './client.mjs'
import { readRecord, readSchedulesOf, scheduleNames } from './dataset.mjs'
import { GROUPS, LABELS, SERVICE_GROUPS, TERM_GROUPS, has, inheritedId, serviceUnderReview, setDifference, setUnion, targetType } from './model.mjs'
import { enteredByHand, recordKey } from './compare.mjs'
import { stopgaps } from './engine.mjs'
import { ToolkitError, digestFile, pick, same } from './util.mjs'

/** The destination changed in a way that matters, so compare again before writing more. */
export class Outdated extends ToolkitError {}
/** The connection was lost. What was confirmed is recorded, so the same command continues. */
export class Interrupted extends ToolkitError {}

const REASON_OBSOLETE = 'Replaced by service history entered during setup'

/**
 * What was really written, counted as each answer arrives, so it is right
 * however a run ends. `partial` names steps that stopped halfway, and `unknown`
 * the one that never got an answer.
 */
export const newTally = () => ({ done: 0, requests: 0, partial: [], unknown: null })

/** Values the server changes along with a step's own, all of them shown in the plan. */
const ALONG = {
  service: ['fixedDate'],
  complete: ['lifecycle', 'fixedDate', ...SERVICE_GROUPS],
  undo: ['lifecycle', ...SERVICE_GROUPS],
  cancel: ['lifecycle'],
  retire: ['lifecycle'],
  baseline: ['start'],
  pause: ['paused'],
  resume: ['paused'],
  offset: ['offsets']
}
/** These don't raise a record's revision, so someone else may change them at any time. */
const UNGUARDED = { shipkeeperMeters: ['reading'], shipkeeperModels: ['manuals'], shipkeeperTemplates: ['sources'], shipkeeperComponents: ['documents'], shipkeeperTasks: ['evidence'] }

/** Steps that take more than one request. The plan approves each as a whole. */
const UNITS = new Set(['service', 'correct', 'next'])

const changedSince = (step, client) => new Outdated(`${step.name} changed on ${client.name} after the plan was reviewed`)

export class Executor {
  /**
   * @param {object} o
   * @param o.client the destination
   * @param o.journal @param o.workspace
   * @param o.dest the destination's records, kept current as steps run
   * @param o.source the proposed records, in destination identifiers
   * @param {string} o.planId
   * @param {(line: string) => void} [o.report]
   * @param o.tally counts what is written, across runs if it is shared
   */
  constructor({ client, journal, workspace, dest, source, planId, report = () => {}, tally = newTally() }) {
    Object.assign(this, { client, journal, workspace, live: dest, source, planId, report, tally })
    /** Records the server numbered itself, by the ID used in the plan. */
    this.aliases = {}
    /** Open work that a settled review has closed. */
    this.closed = new Set()
    /** Values this run wrote, by record and group, as opposed to changes by the crew. */
    this.written = new Map()
    /** The revisions that the server's answers to the current step named. */
    this.returned = new Map()
    /** Steps that set a starting point which services had set already. */
    this.moot = new Set()
  }

  async run(steps) {
    const failed = new Map()
    const skipped = []
    const { tally } = this
    for (const step of steps) {
      const blocker = step.needs.find((n) => failed.has(n))
      if (blocker) {
        failed.set(step.key, null)
        skipped.push({ step, because: steps.find((s) => s.key === blocker)?.label ?? blocker })
        continue
      }
      const before = tally.requests
      try {
        await this.#carryOut(step)
      } catch (error) {
        if (tally.requests > before && !error.complete && !tally.partial.includes(step.label)) tally.partial.push(step.label)
        const unit = this.journal.units?.get(step.key)
        // Nothing of it was done, so there is nothing to continue.
        if (unit && !Object.keys(unit.answers).length && !this.#waits(step)) this.#close(step)
        // The server may have refused because something new is in the way.
        if (error.code === 'outstandingTask' || error.code === 'conflictUnresolved') await this.#stopIfNew(step, error)
        if (!(error instanceof ToolkitError) || error instanceof Outdated || error instanceof Interrupted || error.code === 'denied') throw error
        failed.set(step.key, error)
      }
    }
    if (!failed.size) {
      // A fresh comparison found nothing left to do for these either.
      tally.done += tally.partial.length
      tally.partial = []
    }
    return { failed: steps.filter((s) => failed.get(s.key)).map((step) => ({ step, error: failed.get(step.key) })), skipped }
  }

  async #carryOut(step) {
    const { tally } = this
    const before = tally.requests
    this.sentFrom = null
    this.returned.clear()
    // Earlier steps read this record again, so a change by the crew shows here and not in a refusal.
    if (!this.journal.units?.has(step.key) && !this.#isAsReviewed(step)) throw changedSince(step, this.client)
    if (UNITS.has(step.op) && !this.journal.units.has(step.key)) this.journal.write({ planId: this.planId, step: step.key, state: 'begun', unit: step })
    await this[step.op](step)
    for (const [g, v] of Object.entries(step.intent.values ?? {})) this.#hasWritten(step.type, this.id(step.type, step.id), g, this.#local(step.type, g, v))
    this.journal.write({ planId: this.planId, step: step.key, state: 'verified', agreed: this.#agreedBy(step) })
    // It may also be the rest of a step that an earlier run left halfway.
    if (tally.requests > before || tally.partial.includes(step.label)) {
      tally.done++
      tally.partial = tally.partial.filter((p) => p !== step.label)
      this.report(step.label)
    }
    this.#nothingElseChanged(step)
  }
  #close(step) {
    const unit = this.journal.units.get(step.key)
    this.journal.write({ planId: this.planId, step: step.key, state: 'closed', passing: stopgaps([unit], this.live) })
  }
  #hasWritten = (type, id, group, v) => this.written.set(`${recordKey(type, id)}/${group}`, v)
  /** Whether the values that a step replaces are still the ones the owner approved replacing. */
  #isAsReviewed(step) {
    const now = this.live.records[step.type]?.[this.id(step.type, step.id)]
    const { from, values = {}, start } = step.intent
    if (!from || !now) return true
    return Object.entries(from).every(([g, v]) => {
      const aboard = now.values[g] ?? null
      const place = `${recordKey(step.type, now.id)}/${g}`
      const wanted = g === 'start' ? start : values[g]
      return same(aboard, this.#local(step.type, g, v) ?? null) || (wanted !== undefined && same(aboard, this.#local(step.type, g, wanted))) || (this.written.has(place) && same(aboard, this.written.get(place)))
    })
  }
  /** Whether a request of this step got no answer. */
  #waits = (step) => [...this.journal.unsettled.keys()].some((slot) => slot.startsWith(`${step.key}|`))

  /**
   * Continues the steps that an earlier run left halfway. Those of another plan
   * are not continued, unless `anyPlan` says that nobody had to approve them.
   * Returns what could not be done.
   */
  async finishUnits({ anyPlan = false } = {}) {
    const problems = []
    for (const { step, planId, answers } of [...this.journal.units.values()]) {
      const begun = Object.keys(answers).length > 0
      // A step that never began is compared and planned again like any other.
      if ((planId !== this.planId && !anyPlan) || (!begun && !this.#arrived(step))) {
        this.#close(step)
        continue
      }
      try {
        await this.#carryOut(step)
      } catch (error) {
        if (!(error instanceof ToolkitError) || error instanceof Interrupted || error.code === 'denied') throw error
        // Only a refused request can still be sent. Anything else is compared again.
        if (!(error instanceof ApiError)) this.#close(step)
        problems.push({ step, error })
      }
    }
    return problems
  }
  /** Whether the first request of a step took effect, although its answer was lost. */
  #arrived(step) {
    const record = this.live.records[step.type][step.id]
    if (step.op === 'service') return Boolean(record) || this.live.records.shipkeeperDefinitions[step.intent.definitionId]?.info.reviewOf === step.id
    const [request] = [...this.journal.unsettled].filter(([slot]) => slot.startsWith(`${step.key}|`)).map(([, r]) => r)
    return Boolean(request) && (step.op !== 'correct' || record?.revision !== request.body.expectedRevision)
  }

  /** Whether a record is exactly as this step's write left it. Anything later is someone else's. */
  #isOurs(record) {
    return Boolean(record) && record.revision === this.returned.get(recordKey(record.type, record.info.actualId ?? record.id))
  }
  #returns(result) {
    if (!result || typeof result !== 'object') return
    if (result.type && result.id && result.revision) this.returned.set(recordKey(result.type, result.id), result.revision)
    else for (const part of Object.values(result)) this.#returns(part)
  }
  /** Looks for values that this very write changed without being asked to. */
  #nothingElseChanged(step) {
    const before = this.sentFrom
    const now = before && this.live.records[before.type][before.id]
    if (!now || before.type !== step.type || before.id !== this.id(step.type, step.id) || !this.#isOurs(now)) return
    const { values = {}, sets = {}, clears } = step.intent
    const expected = new Set([...Object.keys(values), ...Object.keys(sets), ...(ALONG[step.op] ?? []), ...(UNGUARDED[step.type] ?? []), ...(clears ? ['meter', 'usageLead', 'calendarLeadDays'] : [])])
    const others = Object.entries(GROUPS[step.type]).filter(([g]) => !expected.has(g) && !same(before.values[g], now.values[g]))
    if (others.length) {
      const error = new ToolkitError(`${step.label}: the server also changed ${others.map(([, { label }]) => label).join(', ')}, which the plan did not show. Check this record aboard.`)
      throw Object.assign(error, { complete: true })
    }
  }
  /** Counts a request the server has carried out. */
  #wrote() {
    this.tally.requests++
    this.tally.unknown = null
  }
  /** Remembers what a request is based on, just before it is sent, if it names that revision. */
  #sending(step, namesRevision = false) {
    this.sentFrom = namesRevision ? (this.live.records[step.type]?.[this.id(step.type, step.id)] ?? null) : null
    this.tally.unknown = step.label
  }

  // Looking things up

  record(type, id) {
    const found = this.live.records[type][this.id(type, id)]
    if (!found) throw new ToolkitError(`There is no ${LABELS[type][0]} ${id} on ${this.client.name}`)
    return found
  }
  /** The ID used here for a planned record. */
  id = (type, id) => this.aliases[type]?.[id] ?? id
  /** The destination's own ID, for use in a request. */
  wire = (type, id) => {
    const here = this.id(type, id)
    return type === 'shipkeeperDefinitions' ? (this.live.records[type][here]?.info.actualId ?? here) : here
  }
  /** Replaces planned IDs inside a value with the destination's. */
  mapped(type, group, v) {
    const { ids } = GROUPS[type][group]
    return v === undefined || v === null || !ids ? v : ids(v, this.wire)
  }
  async refresh(type, id) {
    const here = this.id(type, id)
    const record = await this.#reading(() => readRecord(this.client, type, this.wire(type, id), scheduleNames(this.live)))
    if (record) this.live.records[type][record.id] = record
    else delete this.live.records[type][here]
    return record
  }
  async refreshSchedules(componentId) {
    const found = await this.#reading(() => readSchedulesOf(this.client, componentId))
    for (const d of found) this.live.records.shipkeeperDefinitions[d.id] = d
  }

  // Sending

  /** A read that failed for good ends the run, which the same command can continue. */
  async #reading(read) {
    try {
      return await read()
    } catch (error) {
      throw error instanceof Uncertain ? this.#interrupted(error) : error
    }
  }
  #interrupted = (error) =>
    new Interrupted(
      error.status
        ? `${error.message}. It may be a fault on ${this.client.name}, so check its server log. Run the same command again to continue where it stopped.`
        : `The connection to ${this.client.name} was lost (${error.message}). Run the same command again to continue where it stopped.`
    )
  async #reconnect(attempt, error) {
    if (attempt >= ATTEMPTS || !(await this.client.returns())) throw this.#interrupted(error)
  }
  /** Work that appeared since the comparison needs a new one, not a failed step. */
  async #stopIfNew(step, error) {
    const definitionId = step.type === 'shipkeeperDefinitions' ? step.id : step.intent.definitionId
    const before = definitionId && this.live.records.shipkeeperDefinitions[definitionId]
    if (!before) return
    const task = await this.#outstanding(definitionId)
    const now = await this.refresh('shipkeeperDefinitions', definitionId)
    if ((task && !this.live.records.shipkeeperTasks[task.id]) || (now?.info.underReview && !before.info.underReview)) {
      throw new Outdated(`${step.name}: ${error.message}`)
    }
  }

  /**
   * Runs a specialized operation at most once. A request whose answer was lost
   * is sent again unchanged, so the server can recognize it, but only while it
   * still says what this step means to say. `body` is called again for each new
   * attempt, because a refusal may call for fresh revisions. In a step of several
   * requests, one that was answered before is not sent again.
   */
  async once(step, path, body, { creates, names = creates && { [creates[0]]: step.name } } = {}) {
    const slot = `${step.key}|${path}`
    const entry = { planId: this.planId, step: step.key, slot, label: step.label }
    let request = null
    const unit = this.journal.units.get(step.key)
    if (unit?.answers[slot]) {
      this.#returns(unit.answers[slot])
      return unit.answers[slot]
    }
    const earlier = this.journal.unsettled.get(slot)
    if (earlier) {
      if (unit || sameIntent(earlier.body, await body())) request = earlier
      else this.journal.write({ ...entry, state: 'settled' })
    }
    const resent = request
    for (let attempt = 1, sent = 0; ; attempt++) {
      if (!request) {
        request = { requestId: randomUUID(), body: await body() }
        sent++
      }
      if (request !== resent || attempt === 1) this.journal.write({ ...entry, state: 'submitted', operation: path, requestId: request.requestId, body: request.body, creates, names })
      this.#sending(step, request !== resent && request.body.expectedRevision !== undefined)
      try {
        const result = await this.client.post(path, { ...request.body, requestId: request.requestId })
        this.journal.write({ ...entry, state: 'accepted', ...(unit ? { result } : {}) })
        this.#wrote()
        this.#returns(result)
        return result
      } catch (error) {
        if (error instanceof Uncertain) {
          await this.#reconnect(attempt, error)
          continue
        }
        if (!(error instanceof ApiError)) throw error
        this.journal.write({ ...entry, state: 'refused', code: error.code })
        this.tally.unknown = null
        const wasResent = request === resent
        request = null
        if (sent >= 3 || error.code === 'denied') throw error
        // An old request that never took effect. Start over with current facts.
        if (wasResent) {
          if (unit && step.intent.from) await this.#recheck(step)
          continue
        }
        if (error.code === 'staleRevision' || error.code === 'reviewOutdated') await this.#recheck(step)
        else throw error
      }
    }
  }

  /** Creates or edits an ordinary record, reading it back after any doubt. */
  async put(step, type, id, fields, { create = false, values }) {
    for (let attempt = 1; ; attempt++) {
      const revision = create ? 0 : this.record(type, id).revision
      this.journal.write({ planId: this.planId, step: step.key, label: step.label, slot: `${step.key}|put`, state: 'submitted', operation: 'put', expectedRevision: revision, body: fields, creates: [...(create ? [recordKey(type, id)] : []), ...this.#newSchedules(type, id, values)], names: { [recordKey(type, id)]: step.name } })
      this.#sending({ type, id, label: step.label }, true)
      this.returned.set(recordKey(type, this.wire(type, id)), revision + 1)
      try {
        await this.client.put(type, this.wire(type, id), { ...fields, revision })
        break
      } catch (error) {
        if (error instanceof Uncertain) {
          await this.#reconnect(attempt, error)
          const now = await this.refresh(type, id)
          if (now && this.#holds(type, now, values)) break
          if (create ? now : now?.revision !== revision) throw new Outdated(`${step.name} changed while it was being written`)
          continue
        }
        this.journal.write({ planId: this.planId, step: step.key, label: step.label, slot: `${step.key}|put`, state: 'refused', code: error.code ?? null })
        this.tally.unknown = null
        if (error.code === 'staleRevision' && attempt < ATTEMPTS) await this.#recheck(step)
        else if (create && error.code === 'alreadyExists') {
          // Either our own earlier request arrived after all, or someone took the ID.
          const now = await this.refresh(type, id)
          if (now && this.#holds(type, now, values)) break
          throw new Outdated(`Another record already has the ID of ${step.name}`)
        } else throw error
      }
    }
    this.journal.write({ planId: this.planId, step: step.key, label: step.label, slot: `${step.key}|put`, state: 'accepted' })
    this.#wrote()
    const saved = await this.refresh(type, id)
    this.#confirm(step, type, saved, values)
    return saved
  }

  /** The schedules a unit inherits as soon as it has a model. They start with the defaults. */
  #newSchedules(type, id, values) {
    if (type !== 'shipkeeperComponents' || !values.model) return []
    return Object.values(this.live.records.shipkeeperTemplates).filter((t) => t.info.modelId === this.id('shipkeeperModels', values.model)).map((t) => recordKey('shipkeeperDefinitions', inheritedId(id, t.id)))
  }

  /** After a stale revision: go on only if the values this step replaces are still the reviewed ones. */
  async #recheck(step) {
    const before = this.record(step.type, step.id)
    const now = await this.refresh(step.type, step.id)
    const unchanged = now && (step.intent.from ? this.#isAsReviewed(step) : same(now.values, before.values))
    if (!unchanged) throw changedSince(step, this.client)
  }
  #holds(type, record, values) {
    return Object.entries(values).every(([g, v]) => v === undefined || has(record, g, this.#local(type, g, v)))
  }
  /** A planned value with the IDs this copy of the records uses. */
  #local(type, group, v) {
    const { ids, set } = GROUPS[type][group]
    if (v === undefined || v === null || !ids) return v
    const moved = ids(v, this.id)
    return set ? setUnion(moved, []) : moved
  }
  /** Checks what was stored, as long as nobody has changed the record since. */
  #confirm(step, type, record, values) {
    if (!this.#isOurs(record)) return
    const wrong = Object.entries(values).filter(([g, v]) => v !== undefined && !(record && has(record, g, this.#local(type, g, v))))
    if (wrong.length) {
      throw new ToolkitError(`${step.label}: the server stored ${wrong.map(([g]) => GROUPS[type][g].label).join(', ')} differently from what was sent`)
    }
  }

  /** What both sides hold once a step is done. */
  #agreedBy(step) {
    // Work that the vessel numbered itself is known by that ID once it was recorded.
    const all = this.source.records[step.type]
    const record = all[step.id] ?? Object.values(all).find((r) => r.sourceId === step.id)
    if (!record) return {}
    const { values = {}, sets = {}, completion, start, replacement } = step.intent
    const groups = { ...values, ...(completion ?? {}), ...(start && !this.moot.has(step.key) ? { start } : {}) }
    // A link that could not be made is not agreed on, so that it is made once it can be.
    const now = this.live.records[step.type][this.id(step.type, step.id)]
    for (const g of Object.keys(sets)) if (now && !setDifference(this.#local(step.type, g, record.values[g]), now.values[g]).length) groups[g] = record.values[g]
    if (['complete', 'cancel', 'undo', 'retire', 'service'].includes(step.op)) groups.lifecycle = record.values.lifecycle
    if (step.op === 'pause' || step.op === 'resume') groups.paused = step.op === 'pause'
    if (step.op === 'reading') groups.reading = { physical: step.intent.physical, observedAt: step.intent.observedAt }
    const key = recordKey(step.type, this.id(step.type, step.id))
    // Stopgap values were recorded as such when they were written.
    const real = Object.fromEntries(Object.entries(groups).filter(([g, v]) => v !== undefined && (record?.values[g] === undefined || same(v, record.values[g]))))
    const agreed = { [key]: real }
    if (replacement) agreed[recordKey(step.type, replacement.id)] = pick(this.source.records[step.type][replacement.id].values, Object.keys(replacement.values))
    return agreed
  }
  #passing(step, values) {
    const record = this.source.records[step.type][step.id]
    const stopgaps = Object.entries(values).filter(([g, v]) => record?.values[g] !== undefined && !same(v, record.values[g]))
    if (!stopgaps.length) return
    const key = recordKey(step.type, this.id(step.type, step.id))
    this.journal.write({ planId: this.planId, step: step.key, state: 'passing', passing: Object.fromEntries(stopgaps.map(([g, v]) => [`${key}/${g}`, v])) })
  }

  // Ordinary records

  async create(step) {
    const { type, id, intent } = step
    this.#passing(step, intent.values)
    await this.put(step, type, id, this.fields(type, intent.values, intent), { create: true, values: intent.values })
    if (type === 'shipkeeperComponents') await this.refreshSchedules(id)
    if (type === 'shipkeeperTemplates') {
      const units = Object.values(this.live.records.shipkeeperComponents).filter((c) => c.values.model === intent.modelId && c.values.lifecycle.status === 'installed')
      for (const unit of units) await this.refreshSchedules(unit.id)
    }
  }
  async edit(step) {
    const { type, id, intent } = step
    const current = this.record(type, id)
    const values = { ...intent.values }
    for (const [g, { add, remove }] of Object.entries(intent.sets ?? {})) {
      const local = (items) => this.#local(type, g, items)
      values[g] = setDifference(setUnion(current.values[g], local(add)), local(remove))
    }
    if (this.#holds(type, current, values)) return
    this.#passing(step, values)
    await this.put(step, type, id, this.fields(type, values, intent, current), { values })
    if (type === 'shipkeeperComponents' && values.model) await this.refreshSchedules(id)
  }
  move = (step) => this.edit(step)
  connect = (step) => this.edit(step)
  async configure(step) {
    if (!this.live.records.shipkeeperDefinitions[step.id]) {
      throw new ToolkitError(`${step.name}: the unit does not have this schedule on ${this.client.name}. Its model or status is different there.`)
    }
    await this.edit(step)
  }

  /** The API's names and shapes for a set of values. */
  fields(type, values, { modelId, target } = {}, current = null) {
    const v = Object.fromEntries(Object.entries(values).map(([g, x]) => [g, this.mapped(type, g, x)]))
    const named = {
      shipkeeperSystems: { name: v.name, parentSystemId: v.parent },
      shipkeeperLocations: { name: v.name, parentLocationId: v.parent },
      shipkeeperParties: { kind: v.kind, displayName: v.name },
      shipkeeperDocuments: { title: v.title, type: v.documentType, documentRevision: v.edition, partyId: v.party, locator: v.locator, readOnly: v.readOnly ?? undefined },
      shipkeeperModels: pick(v, ['manufacturer', 'modelNumber', 'variant']),
      shipkeeperMeters: { displayName: v.name, componentId: v.component, quantity: v.quantity, sourceMode: v.source?.mode, path: v.source?.path, maxAgeSeconds: v.maxAge },
      shipkeeperComponents: {
        displayName: v.name, modelId: v.model, parentComponentId: v.parent, locationId: v.location, systemIds: v.systems,
        serialNumber: v.serialNumber, installedOn: v.installedOn, notes: v.notes, links: v.links, removedOn: v.lifecycle?.removedOn
      },
      shipkeeperDefinitions: { meterId: v.meter, readingMeterId: v.readMeter, completedByReading: v.reminder, ...pick(v, ['calendarLeadDays', 'usageLead', 'category', 'severity', 'priority']) },
      shipkeeperTasks: {
        ...pick(v, ['title', 'description', 'target', 'category', 'severity', 'priority', 'notes']),
        parentTaskId: v.parent, assigneeId: v.assignee, readingMeterId: v.readMeter, due: v.deadline
      },
      // The server works out the day of a moment itself, by its own calendar.
      shipkeeperIncidents: {
        ...pick(v, ['title', 'status', 'summary']), ...(v.start === undefined ? {} : v.start?.at ? { startedAt: v.start.at } : { startedAt: null, startedOn: v.start?.on ?? null }),
        causeCertainty: v.cause?.certainty, cause: v.cause?.text, targets: v.involved, taskIds: v.tasks, documentIds: v.documents
      }
    }[type]
    if (type === 'shipkeeperTemplates') return { modelId: this.wire('shipkeeperModels', modelId), procedure: this.procedure(v, current) }
    if (type === 'shipkeeperDefinitions' && target) {
      named.target = target.id ? { kind: target.kind, id: this.wire(targetType(target.kind), target.id) } : { kind: target.kind }
      named.ownProcedure = this.procedure(v, current)
    }
    return Object.fromEntries(Object.entries(named).filter(([, x]) => x !== undefined))
  }
  procedure(v, current) {
    const { title, description, recurrence } = { ...(current ? pick(current.values, TERM_GROUPS) : {}), ...pick(v, TERM_GROUPS) }
    return { title, description: description ?? null, calendar: recurrence.calendar, usage: recurrence.usage }
  }

  // Documents

  async upload(step) {
    const { values, file } = step.intent
    const { id, type } = step
    const partyId = this.mapped(type, 'party', values.party)
    const metadata = { title: values.title, type: values.documentType, originalFilename: file.filename, mediaType: file.mediaType, ...(values.edition ? { documentRevision: values.edition } : {}), ...(partyId ? { partyId } : {}), ...(values.readOnly === false ? { readOnly: 'false' } : {}) }
    for (let attempt = 1; ; attempt++) {
      await checkFile(this.workspace, file, values.title)
      this.journal.write({ planId: this.planId, step: step.key, label: step.label, slot: step.key, state: 'submitted', operation: 'uploadDocument', body: { ...metadata, digest: file.digest }, creates: [recordKey(type, id)], names: { [recordKey(type, id)]: step.name } })
      this.#sending(step)
      try {
        this.#returns(await this.client.upload(id, metadata, this.workspace.file(file.digest)))
        break
      } catch (error) {
        if (!(error instanceof Uncertain)) throw error
        await this.#reconnect(attempt, error)
        const now = await this.refresh(type, id)
        if (now?.info.digest === file.digest) break
        if (now) throw new Outdated(`Another document already has the ID of ${step.name}`)
      }
    }
    this.journal.write({ planId: this.planId, step: step.key, slot: step.key, state: 'accepted' })
    this.#wrote()
    const saved = await this.refresh(type, id)
    if (saved?.info.digest !== file.digest) throw new ToolkitError(`${step.label}: the stored file does not match the original`)
    this.#confirm(step, type, saved, pick(values, ['title', 'documentType', 'edition', 'party', 'text', ...(values.readOnly === undefined ? [] : ['readOnly'])]))
  }

  // Notes of incidents

  async addNote(step) {
    const { type, id } = step
    const { values, file } = step.intent
    const { incident, title, notedOn, text } = this.#mappedAll(type, values)
    await checkFile(this.workspace, file, step.name)
    const content = readFileSync(this.workspace.file(file.digest), 'utf8')
    try {
      await this.once(step, `/incidents/${incident}/notes`, () => ({ id, title, notedOn, content }), { creates: [recordKey(type, id)] })
    } catch (error) {
      if (error.code !== 'alreadyExists') throw error
      // Either our own earlier request arrived after all, or someone took the ID.
      const now = await this.refresh(type, id)
      if (now && this.#holds(type, now, values)) return
      throw new Outdated(`Another note already has the ID of ${step.name}`)
    }
    this.returned.set(recordKey(type, id), 1)
    const saved = await this.refresh(type, id)
    if (saved?.revision === 1 && saved.values.text !== text) throw new ToolkitError(`${step.label}: the stored text does not match the original`)
    this.#confirm(step, type, saved, values)
  }
  /** Changes the title, the day or the incident of a note. */
  async changeNote(step) {
    const { type, id } = step
    const { values } = step.intent
    const body = async () => {
      // This request names no revision, so look at the note right before it.
      const now = await this.refresh(type, id)
      if (!now || !this.#isAsReviewed(step)) throw changedSince(step, this.client)
      const { incident, ...rest } = this.#mappedAll(type, values)
      return { ...rest, incidentId: incident }
    }
    if (this.#holds(type, this.record(type, id), values)) return
    await this.once(step, `/incident-notes/${id}`, body)
    const saved = await this.refresh(type, id)
    if (!saved || !this.#holds(type, saved, values)) throw changedSince(step, this.client)
  }
  #mappedAll = (type, values) => Object.fromEntries(Object.entries(values).map(([g, v]) => [g, this.mapped(type, g, v)]))
  /** Saves a text as a new version, which keeps the ones before it (D112). */
  async rewrite(step) {
    const { type, id } = step
    const { file, values } = step.intent
    const now = this.record(type, id)
    if (this.#holds(type, now, values)) return
    await checkFile(this.workspace, file, step.name)
    const { memoId } = now.info
    const content = readFileSync(this.workspace.file(file.digest), 'utf8')
    await this.once(step, `/memos/${memoId}/edit`, async () => {
      const [latest] = await this.client.get(`/memos/${memoId}/revisions`)
      if (latest.contentDigest !== this.record(type, id).values.text) throw changedSince(step, this.client)
      return { expectedRevision: latest.revision, content, comment: 'Written by the setup toolkit' }
    })
    // The answer names no revision of the document, so nothing else would compare what was stored.
    const saved = await this.refresh(type, id)
    if (saved?.values.text !== values.text) throw changedSince(step, this.client)
  }
  link = (step) => this.#relink(step, '')
  unlink = (step) => this.#relink(step, '/remove')
  async #relink(step, action) {
    const { ownerKind, documentId, section } = step.intent
    const owner = this.wire(step.type, step.id)
    await this.once(step, `/links/${ownerKind}/${owner}${action}`, () => ({ documentId: this.wire('shipkeeperDocuments', documentId), section }))
    await this.refresh(step.type, step.id)
  }

  // Meters

  async offset(step) {
    const { kind, effectiveAt, reason, reviewed, from: _from, ...rest } = step.intent
    const meter = this.wire(step.type, step.id)
    const body = () => ({ expectedRevision: this.record(step.type, step.id).revision, effectiveAt, reason, ...(kind === 'adjustment' ? pick(rest, ['offset']) : { kind, ...pick(rest, ['finalCumulative', 'initialPhysical']), reviewedIds: reviewed }) })
    try {
      await this.once(step, `/meters/${meter}/${kind === 'adjustment' ? 'offset' : 'reset'}`, body)
    } catch (error) {
      if (error.code === 'newerReading') throw new Outdated(`Someone entered another reading of ${step.name} after the plan was reviewed`)
      throw error
    }
    await this.refresh(step.type, step.id)
    // Services completed with a waiting reading may have their total now.
    const waited = Object.values(this.live.records.shipkeeperTasks).filter((t) => t.values.reading?.cumulative === null && t.values.reading.meterId === this.id(step.type, step.id))
    for (const t of waited) {
      await this.refresh(t.type, t.id)
      if (t.info.definitionId) await this.refresh('shipkeeperDefinitions', t.info.definitionId)
    }
  }
  async reading(step) {
    const meter = this.wire(step.type, step.id)
    const { physical, observedAt } = step.intent
    const body = async () => {
      // This request names no revision, so look at the meter right before it.
      const now = await this.refresh(step.type, step.id)
      // One from before a counter change aboard is stored as an earlier reading, which overtakes nothing.
      const isEarlier = now?.values.offsets.some((o) => o.kind !== 'adjustment' && o.effectiveAt > observedAt)
      const isOvertaken = (now?.info.observedAt ?? '') > observedAt || (!isEarlier && ((now?.info.physical ?? 0) > physical || enteredByHand(now).length > 0))
      if (!now || isOvertaken || !this.#isAsReviewed(step)) throw changedSince(step, this.client)
      return { physicalReading: physical, observedAt }
    }
    const result = await this.once(step, `/meters/${meter}/readings`, body)
    await this.refresh(step.type, step.id)
    if (result.status === 'held') throw new ToolkitError(`${step.label}: the reading is lower than the current one, so it waits for review on ${this.client.name}`)
  }

  // Schedules

  /** Stops if outstanding work differs from what the owner decided about. */
  #only(step, approved, found) {
    const ids = found.map((t) => t.taskId ?? t.id)
    if (ids.length !== (approved ?? []).length || ids.some((id) => !approved.includes(id))) {
      throw new Outdated(`The outstanding tasks of ${step.name} changed after the plan was reviewed`)
    }
  }

  async #change(step, path, refreshed) {
    const { values, decision } = step.intent
    const current = this.record(step.type, step.id)
    if (this.#holds(step.type, current, values)) return
    const body = async () => {
      // From the record as it is now, so terms changed aboard meanwhile are not put back.
      const procedure = this.procedure(values, this.record(step.type, step.id))
      const impacts = await this.#reading(() => this.client.ask(`${path}/review`, { procedure }))
      const affected = impacts.flatMap((i) => (i.task ? [i.task] : []))
      this.#only(step, decision?.tasks, affected)
      return { expectedRevision: this.record(step.type, step.id).revision, procedure, tasks: affected.map((t) => ({ taskId: t.taskId, revision: t.revision, action: decision.choose })) }
    }
    await this.once(step, `${path}/procedure`, body)
    this.#confirm(step, step.type, await this.refresh(step.type, step.id), values)
    const others = refreshed()
    for (const d of others) await this.refresh(d.type, d.id)
    // The server cleared what the new terms have no use for, as the plan showed.
    for (const d of [...(step.intent.clears ? [step] : []), ...others]) {
      for (const g of ['meter', 'usageLead', 'calendarLeadDays']) this.#hasWritten('shipkeeperDefinitions', d.id, g, GROUPS.shipkeeperDefinitions[g].fallback ?? null)
    }
  }
  terms(step) {
    const definitions = Object.values(this.live.records.shipkeeperDefinitions)
    return step.type === 'shipkeeperTemplates'
      ? this.#change(step, `/templates/${this.wire(step.type, step.id)}`, () => definitions.filter((d) => d.info.templateId === step.id))
      : this.#change(step, `/schedules/${this.wire(step.type, step.id)}`, () => [])
  }

  async baseline(step) {
    const { start } = step.intent
    const schedule = this.wire(step.type, step.id)
    const body = () => ({
      expectedRevision: this.record(step.type, step.id).revision,
      choice: start.choice,
      ...(start.date ? { date: start.date, dateQuality: start.dateQuality } : {}),
      ...(start.usage != null ? { cumulativeReading: start.usage, usageQuality: start.usageQuality } : {})
    })
    const before = this.record(step.type, step.id)
    try {
      await this.once(step, `/schedules/${schedule}/baseline`, body)
    } catch (error) {
      if (error.code !== 'historyExists') throw error
      // It would change no due date, so nothing that follows has to wait for it.
      this.journal.write({ planId: this.planId, step: step.key, state: 'moot', moot: { [`${recordKey(step.type, step.id)}/start`]: { from: before.values.start, to: start } } })
      this.moot.add(step.key)
      return
    }
    this.#confirm(step, step.type, await this.refresh(step.type, step.id), { start })
  }
  async pause(step) {
    if (this.record(step.type, step.id).values.paused) return
    const schedule = this.wire(step.type, step.id)
    if (step.intent.cancelTask) {
      const task = await this.#outstanding(step.id)
      this.#only(step, [step.intent.cancelTask], task ? [task] : [])
      if (task) {
        await this.once(step, `/tasks/${task.id}/cancel`, () => ({ expectedRevision: task.revision, action: 'suspend', reason: 'Paused during setup review' }))
        await this.refresh('shipkeeperTasks', task.id)
        return void (await this.refresh(step.type, step.id))
      }
    }
    await this.once(step, `/schedules/${schedule}/suspend`, () => ({ expectedRevision: this.record(step.type, step.id).revision }))
    await this.refresh(step.type, step.id)
  }
  async resume(step) {
    if (!this.record(step.type, step.id).values.paused) return
    await this.once(step, `/schedules/${this.wire(step.type, step.id)}/resume`, () => ({ expectedRevision: this.record(step.type, step.id).revision }))
    await this.refresh(step.type, step.id)
  }
  /** The open task of a schedule as it is right now. */
  async #outstanding(definitionId) {
    const tasks = await this.#reading(() => this.client.list('shipkeeperTasks', { definitionId: this.wire('shipkeeperDefinitions', definitionId) }))
    return Object.values(tasks).find((t) => ['pending', 'returned'].includes(t.state) && t.occurrenceId) ?? null
  }

  // Equipment

  async model(step) {
    const { values, cancelTasks = [] } = step.intent
    const unit = this.wire(step.type, step.id)
    const modelId = values.model && this.wire('shipkeeperModels', values.model)
    const body = async () => {
      const review = await this.#reading(() => this.client.ask(`/components/${unit}/model/review`, { modelId }))
      const tasks = review.retiring.flatMap((r) => (r.task ? [r.task] : []))
      this.#only(step, cancelTasks, tasks)
      return { expectedRevision: this.record(step.type, step.id).revision, modelId, tasks: tasks.map((t) => ({ taskId: t.taskId, revision: t.revision, action: 'cancel' })) }
    }
    this.#passing(step, values)
    await this.once(step, `/components/${unit}/model`, body, { creates: this.#newSchedules(step.type, this.id(step.type, step.id), values) })
    await this.refresh(step.type, step.id)
    await this.refreshSchedules(step.id)
    for (const t of this.#tasksOn([step.id])) await this.refresh('shipkeeperTasks', t.id)
  }
  #tasksOn(units) {
    return Object.values(this.live.records.shipkeeperTasks).filter((t) => t.values.target.kind === 'component' && units.includes(t.values.target.id) && ['pending', 'returned'].includes(t.values.lifecycle.state))
  }

  async retire(step) {
    const { removedOn, replacement, effects } = step.intent
    const { type, id } = step
    const path = `/components/${this.wire(type, id)}`
    const planned = (t, i) => this.source.records[t][i]
    const body = async () => {
      const review = await this.#reading(() => this.client.get(`${path}/retirement`))
      const children = review.descendants.filter((c) => c.parentComponentId === this.wire(type, id))
      // Parts stay installed, and keep their own work.
      const onPart = ({ taskId }) => review.descendants.some((c) => c.id === this.live.records.shipkeeperTasks[taskId]?.values.target?.id)
      const open = review.tasks.filter((t) => !onPart(t))
      const unit = replacement && this.fields(type, replacement.values)
      if (unit) delete unit.parentComponentId
      // Canceling or detaching something the owner never saw would be a surprise.
      const seen = (t, i) => (effects ? effects.some((e) => e.type === t && e.id === i) : Boolean(planned(t, i)))
      // As the plan says. Only for a unit this same plan created is there no such list.
      const action = (t, i, placeOf, otherwise) => effects?.find((e) => e.type === t && e.id === i)?.action ?? (replacement && placeOf(planned(t, i)) === replacement.id ? 'transfer' : otherwise)
      if (children.some((c) => !seen(type, c.id)) || open.some((t) => !seen('shipkeeperTasks', t.taskId))) {
        throw new Outdated(`${step.name} gained tasks or parts after the plan was reviewed`)
      }
      return {
        expectedRevision: this.record(type, id).revision,
        removedOn,
        children: children.map((c) => ({ componentId: c.id, revision: c.revision, action: action(type, c.id, (r) => r?.values.parent, 'detach') })),
        tasks: open.map((t) => ({ taskId: t.taskId, revision: t.revision, action: action('shipkeeperTasks', t.taskId, (r) => r?.values.target?.id, 'cancel') })),
        ...(replacement ? { replacement: { id: replacement.id, ...unit } } : {})
      }
    }
    const tasks = this.#tasksOn([id])
    if (replacement) {
      const was = this.record(type, id).values.parent ?? null
      this.#passing({ ...step, id: replacement.id }, { parent: was, model: replacement.values.model ?? null })
    }
    const creates = replacement ? [recordKey(type, replacement.id), ...this.#newSchedules(type, replacement.id, replacement.values)] : []
    const result = await this.once(step, `${path}/retire`, body, { creates, names: replacement ? { [creates[0]]: replacement.values.name } : {} })
    for (const { id: unit } of result.units) await this.refresh(type, unit)
    for (const unit of [...result.retired, ...(result.replacementId ? [result.replacementId] : [])]) await this.refreshSchedules(unit)
    for (const t of tasks) await this.refresh('shipkeeperTasks', t.id)
  }

  // Work and service history

  completion(type, c) {
    const v = Object.fromEntries(Object.entries(c).map(([g, x]) => [g, this.mapped(type, g, x)]))
    const reading = v.reading && { meterId: v.reading.meterId, quality: v.reading.quality, physicalReading: v.reading.physical, ...this.#counterOf(c.reading, v.serviceDate?.date) }
    return {
      serviceDate: v.serviceDate?.date ?? null,
      dateQuality: v.serviceDate?.quality ?? 'unknown',
      ...(reading ? { reading } : {}),
      performerId: v.performer ?? null,
      notes: v.serviceNotes ?? null,
      cost: v.cost?.amount ?? null,
      currency: v.cost?.currency ?? null,
      documentIds: v.evidence ?? []
    }
  }
  /**
   * The counter a reading came from, as the server numbers it. Always named when
   * the meter was ever changed: a server in another time zone would count the
   * days differently, and settle on another counter without asking.
   */
  #counterOf(reading, date) {
    const { info: { periods }, values: { name } } = this.record('shipkeeperMeters', reading.meterId)
    if (reading.cumulative == null) throw new ToolkitError(`The reading of ${name} has no total, so it was not sent`)
    const all = [{ id: null, offset: 0, effectiveAt: '' }, ...periods].map((p, i) => ({ ...p, until: periods[i]?.effectiveAt ?? '9999' }))
    const matching = all.filter((p) => same(reading.physical + p.offset, reading.cumulative))
    if (!matching.length) throw new ToolkitError(`The reading of ${name} belongs to a counter that ${this.client.name} does not know. Compare the meter's counter changes.`)
    if (!periods.length) return {}
    const day = date ?? ''
    return { offsetId: (matching.find((p) => p.effectiveAt.slice(0, 10) <= day && day <= p.until.slice(0, 10)) ?? matching.at(-1)).id }
  }

  async service(step) {
    const { values, completion, definitionId, resolution, newSchedule } = step.intent
    const schedule = definitionId && this.live.records.shipkeeperDefinitions[definitionId]
    if (definitionId && !schedule) throw new ToolkitError(`${step.name}: its schedule does not exist on ${this.client.name}`)
    const { fixedDate, reading } = completion
    const sent = this.completion(step.type, completion)
    const { target, due: _due, ...fields } = this.fields(step.type, values)
    const body = async () => {
      if (schedule && !newSchedule) await this.#sameWork(schedule, resolution)
      return {
        id: step.id,
        ...fields,
        ...(definitionId ? { definitionId: this.wire('shipkeeperDefinitions', definitionId), ...(fixedDate ? { fixedDate } : {}) } : { target }),
        completion: sent
      }
    }
    let recorded = step.id
    const result = await this.once(step, '/history', body, { creates: [recordKey(step.type, step.id)] })
    if (result.outcome === 'reviewRequired') {
      // The work a new schedule created while its history was still being entered is nobody's decision.
      const choice = resolution?.choose ?? (newSchedule ? 'cancelObsolete' : null)
      if (!choice) throw new Outdated(`${step.name} contradicts a task that appeared after the plan was reviewed, so it waits for a decision on ${this.client.name}`)
      const settled = await this.#resolve(step, definitionId, choice, { service: step.id, task: resolution?.task })
      // Recorded just now, unless it completed the work that was open.
      if (settled.serviceTaskId === step.id) this.returned.set(recordKey(step.type, step.id), 1)
      else {
        recorded = settled.serviceTaskId
        this.#alias(step.type, step.id, recorded)
      }
    }
    if (definitionId) await this.refresh('shipkeeperDefinitions', definitionId)
    let saved = await this.refresh(step.type, recorded)
    const correction = `/tasks/${this.wire(step.type, recorded)}/correct`
    if (fixedDate === null && saved && (this.#isBegun(step, correction) || (saved.values.fixedDate && saved.info.backfilled && this.#isOurs(saved)))) {
      // The server credits the next date by itself unless told that none is meant.
      await this.once(step, correction, () => ({ expectedRevision: this.live.records[step.type][recorded].revision, fixedDate: null }))
      saved = await this.refresh(step.type, recorded)
    }
    const own = recorded === step.id ? pick(values, ['title', 'notes', 'assignee', 'parent']) : {}
    const { serviceDate, performer, cost, evidence } = completion
    this.#confirm(step, step.type, saved, { ...own, serviceDate, reading, performer, cost, evidence, ...(definitionId && saved?.info.backfilled ? { fixedDate } : {}) })
  }
  /** Whether a request of this step was sent before, whatever became of it. */
  #isBegun(step, path) {
    const slot = `${step.key}|${path}`
    return Boolean(this.journal.units.get(step.key)?.answers[slot]) || this.journal.unsettled.has(slot)
  }
  /**
   * New evidence can contradict open work, so that must be the work the owner
   * decided about, if any. A review that is open already belongs to the crew.
   */
  async #sameWork(schedule, resolution) {
    const task = await this.#outstanding(schedule.id)
    const expected = resolution && !this.closed.has(resolution.task) ? resolution.task : null
    if ((task?.id ?? null) !== expected) throw new Outdated(`The outstanding task of ${schedule.info.title} changed after the plan was reviewed`)
    const now = await this.refresh('shipkeeperDefinitions', schedule.id)
    if (now?.info.underReview) throw new Outdated(`${schedule.info.title} waits for a decision aboard`)
  }
  /** Applies the owner's choice to the review that this step raised, and to no other. */
  async #resolve(step, definitionId, resolution, { service, task: approved }) {
    const body = async () => {
      const schedule = await this.#reading(() => this.client.read('shipkeeperDefinitions', this.wire('shipkeeperDefinitions', definitionId)))
      const review = schedule?.schedule.conflict
      if (!review || serviceUnderReview(review) !== service || (approved && review.taskId !== approved)) {
        throw new Outdated(`The review of ${step.name} was settled or replaced by someone else`)
      }
      const task = await this.#reading(() => this.client.read('shipkeeperTasks', review.taskId))
      return { expectedRevision: schedule.revision, taskRevision: task.revision, resolution, ...(resolution === 'cancelObsolete' ? { reason: REASON_OBSOLETE } : {}) }
    }
    const result = await this.once(step, this.#resolvePath(definitionId), body)
    if (resolution !== 'reschedule') this.closed.add(result.task.id)
    await this.refresh('shipkeeperDefinitions', definitionId)
    await this.refresh('shipkeeperTasks', result.task.id)
    return result
  }
  #resolvePath = (definitionId) => `/schedules/${this.wire('shipkeeperDefinitions', definitionId)}/resolve`
  #alias(type, planned, actual, more = {}) {
    this.aliases[type] = { ...this.aliases[type], [planned]: actual }
    const sourceId = this.source.records[type][planned]?.sourceId ?? planned
    this.journal.write({ planId: this.planId, state: 'linked', links: { [type]: { [sourceId]: actual } }, ...more })
  }

  async followUp(step) {
    const { values, followUpOf } = step.intent
    const { due, ...fields } = this.fields(step.type, values)
    await this.once(step, `/tasks/${this.wire(step.type, followUpOf)}/follow-up`, () => ({ id: step.id, ...fields, due }), { creates: [recordKey(step.type, step.id)] })
    this.#confirm(step, step.type, await this.refresh(step.type, step.id), pick(values, ['title', 'notes', 'target']))
  }
  async next(step) {
    const { values, definitionId } = step.intent
    const { assigneeId, notes, parentTaskId } = this.fields(step.type, values)
    const result = await this.once(step, `/schedules/${this.wire('shipkeeperDefinitions', definitionId)}/next`, () => ({ assigneeId, notes, parentTaskId }))
    const key = recordKey(step.type, result.task.id)
    this.#alias(step.type, step.id, result.task.id, { creates: [key], names: { [key]: step.name } })
    await this.refresh('shipkeeperDefinitions', definitionId)
    const task = await this.refresh(step.type, result.task.id)
    const rest = pick(values, ['priority', 'category', 'severity', 'readMeter'])
    if (this.#holds(step.type, task, rest)) return
    if (!this.#isOurs(task)) throw new Outdated(`${step.name} changed on ${this.client.name} just after it was created`)
    await this.put(step, step.type, step.id, this.fields(step.type, rest), { values: rest })
  }
  async complete(step) {
    const { completion } = step.intent
    const sent = this.completion(step.type, completion)
    await this.once(step, `/tasks/${this.wire(step.type, step.id)}/complete`, () => ({ expectedRevision: this.record(step.type, step.id).revision, completion: sent }))
    const saved = await this.refresh(step.type, step.id)
    this.#confirm(step, step.type, saved, pick(completion, ['serviceDate', 'reading', 'performer', 'cost']))
    if (saved.info.definitionId) await this.refresh('shipkeeperDefinitions', saved.info.definitionId)
  }
  async cancel(step) {
    const { action, reason, resumes } = step.intent
    const { definitionId } = this.record(step.type, step.id).info
    // Suspending goes with the task here. The plan's next step resumes the schedule.
    if (resumes) this.journal.write({ planId: this.planId, step: step.key, state: 'passing', passing: { [`${recordKey('shipkeeperDefinitions', resumes)}/paused`]: true } })
    await this.once(step, `/tasks/${this.wire(step.type, step.id)}/cancel`, () => ({ expectedRevision: this.record(step.type, step.id).revision, ...(action ? { action } : {}), reason }))
    await this.refresh(step.type, step.id)
    if (definitionId) await this.refresh('shipkeeperDefinitions', definitionId)
  }
  async undo(step) {
    await this.once(step, `/tasks/${this.wire(step.type, step.id)}/undo`, () => ({ expectedRevision: this.record(step.type, step.id).revision }))
    await this.refresh(step.type, step.id)
  }

  async correct(step) {
    const { values, resolution } = step.intent
    const { definitionId } = this.record(step.type, step.id).info
    const path = `/tasks/${this.wire(step.type, step.id)}/correct`
    const schedule = definitionId && this.live.records.shipkeeperDefinitions[definitionId]
    const body = async () => {
      if (schedule && ['serviceDate', 'reading', 'fixedDate'].some((g) => g in values)) await this.#sameWork(schedule, resolution)
      const now = this.record(step.type, step.id)
      const date = values.serviceDate ?? now.values.serviceDate
      const full = this.completion(step.type, { ...values, serviceDate: date })
      // A new date makes the server work out the scheduled date and the counter again.
      // Unless the plan changes those too, name the ones the service has aboard.
      const { reading, fixedDate } = now.values
      const keep = values.serviceDate && now.info.backfilled && !('fixedDate' in values) ? { fixedDate } : {}
      const counter = values.serviceDate && !('reading' in values) && reading && !now.info.observation ? this.#counterOf(reading, date.date) : {}
      return {
        expectedRevision: now.revision,
        ...('target' in values ? pick(this.fields(step.type, values), ['target']) : {}),
        ...(values.serviceDate ? pick(full, ['serviceDate', 'dateQuality']) : {}),
        ...('reading' in values ? { reading: full.reading ?? null } : {}),
        ...('offsetId' in counter ? { reading: { meterId: reading.meterId, quality: reading.quality, physicalReading: reading.physical, ...counter } } : {}),
        ...('performer' in values ? { performerId: full.performerId } : {}),
        ...('serviceNotes' in values ? { notes: full.notes } : {}),
        ...('cost' in values ? { cost: full.cost, currency: full.currency } : {}),
        ...keep,
        ...('fixedDate' in values ? { fixedDate: values.fixedDate } : {})
      }
    }
    const { revision } = await this.once(step, path, body)
    if (definitionId && resolution) await this.#settle(step, definitionId, resolution, revision)
    this.#confirm(step, step.type, await this.refresh(step.type, step.id), values)
  }
  /** Applies the owner's choice if this correction raised a review, and not a later one by the crew. */
  async #settle(step, definitionId, resolution, revision) {
    const service = this.id(step.type, step.id)
    if (!this.#isBegun(step, this.#resolvePath(definitionId))) {
      const schedule = await this.refresh('shipkeeperDefinitions', definitionId)
      if (!schedule?.info.underReview) return
      const now = await this.refresh(step.type, step.id)
      if (schedule.info.reviewOf !== service || now?.revision !== revision) throw new Outdated(`Someone aboard has to decide about ${schedule.info.title}`)
    }
    await this.#resolve(step, definitionId, resolution.choose, { service, task: resolution.task })
  }
}

/** Revisions move on their own. Everything else in a request is what it means. */
const REVISIONS = new Set(['expectedRevision', 'taskRevision', 'revision'])
const meaning = (v) =>
  Array.isArray(v) ? v.map(meaning) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => !REVISIONS.has(k)).map(([k, x]) => [k, meaning(x)])) : v
const sameIntent = (a, b) => same(meaning(a), meaning(b))

/** A file is sent only if it is still the one that was reviewed. Once stored, it can't be replaced. */
export async function checkFile(workspace, { digest, length }, title) {
  let found = null
  try {
    found = await digestFile(workspace.file(digest))
  } catch {
    throw new ToolkitError(`The reviewed file of "${title}" is missing from the workspace, so it was not sent. Make a new plan.`)
  }
  if (found.digest !== digest || found.length !== length) {
    throw new ToolkitError(`The workspace copy of "${title}" is no longer the file that was reviewed, so it was not sent. Make a new plan.`)
  }
}
