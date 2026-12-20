// What the toolkit has written to one installation, kept on disk before and
// after every request. It lets an interrupted run continue without repeating
// itself, and remembers the values both sides last agreed on.
//
// A round is the work done from one sandbox. What was agreed in one round says
// nothing about the next, which starts from a newer copy of the vessel.
import { existsSync, mkdirSync, readFileSync, statSync, truncateSync } from 'node:fs'
import { dirname } from 'node:path'
import { recordKey } from './compare.mjs'
import { ToolkitError, same, storeWhole } from './util.mjs'

export class Journal {
  /** The plan most recently started here. Only that one may be run again. */
  started = null
  /** When the vessel was last found to be restored from a backup. Earlier rounds no longer apply. */
  restoredAt = null
  /** The revision each record had when last seen. It can only be lower again after a restore. */
  #revisions = {}
  /** Records the owner said the crew deleted. */
  #deleted = new Set()
  /** The files that an unfinished check found to be right, with their digests. */
  #checked = new Map()
  #file
  #installationId
  #rounds = new Map()

  constructor(file, installationId) {
    this.#file = file
    this.#installationId = installationId
    let text = ''
    try {
      text = readFileSync(file, 'utf8')
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    const lines = text.split('\n')
    for (const [index, line] of lines.entries()) {
      if (!line) continue
      let entry
      try {
        entry = JSON.parse(line)
      } catch {
        // Only the last line can be cut short, and then nothing was sent for it.
        if (index === lines.length - 1) {
          truncateSync(file, Buffer.byteLength(text.slice(0, text.length - line.length)))
          text = ''
          break
        }
        throw new ToolkitError(`${file} is damaged at line ${index + 1}`, [
          'It records what was sent to this vessel, so it cannot be guessed.',
          'Rename the file, then pull the vessel, rebuild the sandbox and load the copy. That starts a new round from what is aboard.'
        ])
      }
      if (entry.installationId !== installationId) throw new ToolkitError(`${file} belongs to another installation`)
      this.#apply(entry)
    }
    // Only the line ending was lost.
    if (text && !text.endsWith('\n')) this.#append('')
  }

  round(id) {
    if (!this.#rounds.has(id)) this.#rounds.set(id, new Round(id, (entry) => this.write({ round: id, ...entry })))
    return this.#rounds.get(id)
  }
  /** Every record that any round left on the installation since it was last restored. */
  everAgreed() {
    return new Set([...this.#rounds.values()].filter((r) => !r.restored).flatMap((r) => Object.keys(r.agreed)))
  }
  /** Remembers what the vessel held, to recognize an older copy of it later. */
  saw(records) {
    const all = records.map((r) => [recordKey(r.type, r.id), r.revision])
    const news = Object.fromEntries(all.filter(([key, revision]) => this.#revisions[key] !== revision))
    if (Object.keys(news).length) this.write({ state: 'seen', revisions: news })
  }
  wasChecked(document, digest) {
    return this.#checked.get(document) === digest
  }
  /** Whether a round that still counts left this value aboard. */
  valuesOf(key, group) {
    return [...this.#rounds.values()].filter((r) => !r.restored).map((r) => r.agreed[key]?.[group]).filter((v) => v !== undefined)
  }
  /** Whether a record aboard is older than it was, which only a restored backup can cause. */
  isOlder(revisionOf) {
    return Object.entries(this.#revisions).some(([key, revision]) => revisionOf(key) !== null && revisionOf(key) < revision)
  }
  /**
   * Records that a transfer added and that are gone, with their names. A crew
   * that deleted them and a restored backup look the same, so only the owner knows.
   */
  missing(revisionOf) {
    const gone = new Map()
    for (const round of this.#rounds.values()) {
      if (round.restored) continue
      for (const [key, name] of round.created) {
        // An inherited schedule goes with its unit.
        if (key.includes('/inherited:') || this.#deleted.has(key) || revisionOf(key) !== null) continue
        if (this.#revisions[key] || round.agreed[key]) gone.set(key, name)
      }
    }
    return gone
  }
  start(plan) {
    this.write({ state: 'started', plan })
  }

  #append(text) {
    mkdirSync(dirname(this.#file), { recursive: true, mode: 0o700 })
    const before = existsSync(this.#file) ? statSync(this.#file).size : 0
    try {
      storeWhole(this.#file, 'a', `${text}\n`)
    } catch (error) {
      // Half an entry would spoil the next one. Nothing may be sent without its entry.
      if (existsSync(this.#file)) truncateSync(this.#file, before)
      throw new ToolkitError(`The record of what was sent could not be saved, so nothing more is sent: ${error.message}`)
    }
  }
  write(entry) {
    const full = { at: new Date().toISOString(), installationId: this.#installationId, ...entry }
    this.#append(JSON.stringify(full))
    this.#apply(full)
  }
  #apply(entry) {
    if (entry.state === 'started') this.started = entry.plan
    else if (entry.state === 'seen') Object.assign(this.#revisions, entry.revisions)
    else if (entry.state === 'checked') this.#checked.set(entry.document, entry.digest)
    else if (entry.state === 'allChecked') this.#checked.clear()
    else if (entry.state === 'deleted') for (const key of entry.records) this.#deleted.add(key)
    else if (entry.state === 'restored') {
      this.restoredAt = entry.at
      this.#revisions = {}
      this.#checked.clear()
      for (const round of this.#rounds.values()) round.restored = true
    } else if (entry.round) {
      this.round(entry.round).apply(entry)
      // A record created again starts over.
      for (const key of entry.creates ?? []) {
        delete this.#revisions[key]
        this.#deleted.delete(key)
      }
    }
  }
}

class Round {
  /** Requests with no known outcome, by what they were for. */
  unsettled = new Map()
  /**
   * Steps made of several requests that were begun and not finished, with the
   * answers so far. Such a step is approved as a whole, so it is continued.
   */
  units = new Map()
  agreed = {}
  /** Stopgap values written on the way to the agreed one. */
  passing = {}
  /** Starting points the server refused, because services set them already. */
  moot = {}
  links = {}
  /** Records this round asked the server to create, whether or not it answered, with the names known. */
  created = new Map()
  restored = false

  constructor(id, write) {
    this.id = id
    this.write = write
  }

  apply({ state, step, slot, requestId, body, label, planId, agreed, passing, links, creates, names, unit, result, moot }) {
    for (const key of creates ?? []) this.created.set(key, names?.[key] ?? this.created.get(key) ?? null)
    if (state === 'begun') this.units.set(step, { planId, step: unit, answers: {} })
    if (state === 'submitted') this.unsettled.set(slot, { requestId, body, label, planId })
    if (state === 'accepted' || state === 'refused' || state === 'settled') this.unsettled.delete(slot)
    if (state === 'accepted' && this.units.has(step)) this.units.get(step).answers[slot] = result
    if (state === 'verified' || state === 'closed') {
      this.units.delete(step)
      for (const open of [...this.unsettled.keys()]) if (open.startsWith(`${step}|`)) this.unsettled.delete(open)
    }
    for (const [place, value] of Object.entries(passing ?? {})) (this.passing[place] ??= []).push(value)
    for (const [record, values] of Object.entries(agreed ?? {})) {
      this.agreed[record] = { ...this.agreed[record], ...values }
      for (const group of Object.keys(values)) delete this.passing[`${record}/${group}`]
    }
    Object.assign(this.moot, moot)
    for (const [type, ids] of Object.entries(links ?? {})) this.links[type] = { ...this.links[type], ...ids }
  }

  /** What an earlier run may have left half done, in words. */
  interrupted() {
    const isPartOf = (slot) => [...this.units.keys()].some((key) => slot.startsWith(`${key}|`))
    return [
      ...[...this.units.values()].map(({ step, answers }) => `${step.label}: ${Object.keys(answers).length ? 'only a part of it was done' : 'no answer was received'}`),
      ...[...this.unsettled].filter(([slot]) => !isPartOf(slot)).map(([, r]) => `${r.label ?? 'A request'}: no answer was received`)
    ]
  }

  /** Records values both sides now hold, leaving out what is already known. */
  agree(values) {
    const news = {}
    for (const [record, groups] of Object.entries(values)) {
      const known = this.agreed[record]
      const changed = Object.fromEntries(Object.entries(groups).filter(([g, v]) => known?.[g] === undefined || !same(known[g], v) || this.passing[`${record}/${g}`]))
      if (!known || Object.keys(changed).length) news[record] = changed
    }
    if (Object.keys(news).length) this.write({ state: 'agreed', agreed: news })
  }
}
