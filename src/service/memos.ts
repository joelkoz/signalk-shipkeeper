// Markdown texts that can be changed, with every version of them (D112). A memo
// has no title and does not know what it is for. The record that uses it names
// it, and it is deleted together with that record.
import { createHash } from 'node:crypto'
import type { Instant, MemoRevision } from '../domain/types.js'
import { MAX_MEMO_BYTES } from '../files/text.js'
import type { Row } from '../storage/database.js'
import type { Caller, Core, ResourceType } from './core.js'
import { ServiceError, conflict, invalid, notFound } from './errors.js'

/** One passage to replace. */
export interface Edit {
  oldText: string
  newText: string
}
export interface Change {
  /** The whole new text, or else `edits`. */
  content?: string
  edits?: Edit[]
  /** The text as it was, with only its formatting tidied. Stored first, as a revision of its own. */
  tidied?: string
  comment?: string | null
}
/** The record that a memo belongs to. */
interface Owner {
  type: ResourceType
  id: string
  readOnly: boolean
}

const text = (value: unknown) => (value === null || value === undefined ? null : String(value))
/** Everything but the text, which can be long. */
const ABOUT = 'number, saved_at, saved_by, by_agent, formatting_only, comment, byte_length, digest'
const toRevision = (row: Row): MemoRevision => ({
  revision: Number(row.number),
  savedAt: text(row.saved_at),
  savedBy: text(row.saved_by),
  byAgent: row.by_agent === 1,
  formattingOnly: row.formatting_only === 1,
  comment: text(row.comment),
  byteLength: Number(row.byte_length),
  contentDigest: String(row.digest)
})

export class Memos {
  constructor(private readonly core: Core) {}

  /** Stores the first version, which can be an uploaded file with nothing but spaces. The caller links the memo to its record in the same write. */
  create(caller: Caller, content: string, needsText = false): string {
    return this.core.write(() => {
      const id = this.core.newId()
      const at = this.core.instant()
      this.core.db.run('INSERT INTO memos (id, created_at) VALUES (?, ?)', id, at)
      this.#add(id, 1, at, caller, (needsText ? checked : storable)(content))
      return id
    })
  }

  /** All versions, the latest first. */
  revisions(memoId: string): MemoRevision[] {
    const found = this.core.db.all(`SELECT ${ABOUT} FROM memo_revisions WHERE memo_id = ? ORDER BY number DESC`, memoId)
    if (!found.length) throw notFound('memo', memoId)
    return found.map(toRevision)
  }

  /** One version with its text. The latest, unless another is asked for. */
  read(memoId: string, revision?: number): MemoRevision & { content: string; latestRevision: number; createdAt: Instant | null; readOnly: boolean } {
    const latest = this.#latest(memoId)
    const row = this.core.db.get(`SELECT ${ABOUT}, content FROM memo_revisions WHERE memo_id = ? AND number = ?`, memoId, revision ?? latest)
    if (!row) throw notFound('version of the memo', String(revision))
    const memo = this.core.db.get('SELECT created_at FROM memos WHERE id = ?', memoId)!
    return { ...toRevision(row), content: String(row.content), latestRevision: latest, createdAt: text(memo.created_at), readOnly: this.#owner(memoId).readOnly }
  }

  /** Adds a version. Earlier ones never change. A text that stays the same adds none. */
  save(caller: Caller, memoId: string, expectedRevision: number, { content, edits, tidied, comment }: Change): { memoId: string; revision: number } {
    if ((content === undefined) === (edits === undefined)) throw invalid('content', 'Send either the whole content or a list of edits')
    if (tidied !== undefined && content === undefined) throw invalid('tidied', 'This goes only with the whole content')
    return this.core.write(() => {
      const current = this.read(memoId)
      const owner = this.#owner(memoId)
      if (owner.readOnly) {
        throw conflict('readOnly', 'This document is read only. Its owner can turn that off, and then it can be edited.', { memoId, type: owner.type, id: owner.id })
      }
      if (current.revision !== expectedRevision) {
        throw conflict('staleRevision', 'This text changed since it was read. Read it again before you save.', { memoId, expectedRevision, currentRevision: current.revision })
      }
      const next = checked(content ?? applied(current.content, edits!), content === undefined ? 'edits' : 'content')
      const at = this.core.instant()
      let revision = current.revision
      if (next !== current.content) {
        // Kept apart, so that comparing versions shows only what somebody changed.
        if (tidied !== undefined && tidied !== current.content && tidied !== next) {
          this.#add(memoId, ++revision, at, caller, checked(tidied, 'tidied'), { formattingOnly: true })
        }
        this.#add(memoId, ++revision, at, caller, next, { comment: comment?.trim() || null })
        this.core.touch(owner.type, owner.id)
      }
      return { memoId, revision }
    })
  }

  /** Whether this was ever the first version of a memo, for an upload that is sent again. */
  startedAs(memoId: string, digest: string): boolean {
    return this.core.db.get('SELECT 1 AS found FROM memo_revisions WHERE memo_id = ? AND number = 1 AND digest = ?', memoId, digest) !== undefined
  }

  remove(memoId: string) {
    this.core.db.run('DELETE FROM memos WHERE id = ?', memoId)
  }

  #latest(memoId: string): number {
    const latest = this.core.db.get('SELECT max(number) AS number FROM memo_revisions WHERE memo_id = ?', memoId)?.number
    if (latest === null || latest === undefined) throw notFound('memo', memoId)
    return Number(latest)
  }

  #owner(memoId: string): Owner {
    const document = this.core.db.get('SELECT id, read_only FROM documents WHERE memo_id = ?', memoId)
    if (!document) {
      const note = this.core.db.get('SELECT incident_id FROM incident_notes WHERE memo_id = ?', memoId)
      if (!note) throw notFound('memo', memoId)
      // A note is there to be kept up to date (D115).
      return { type: 'shipkeeperIncidents', id: String(note.incident_id), readOnly: false }
    }
    return { type: 'shipkeeperDocuments', id: String(document.id), readOnly: document.read_only === 1 }
  }

  #add(memoId: string, number: number, at: Instant, caller: Caller, content: string, { comment = null, formattingOnly = false }: { comment?: string | null; formattingOnly?: boolean } = {}) {
    this.core.db.run(
      `INSERT INTO memo_revisions (memo_id, number, saved_at, saved_by, by_agent, formatting_only, comment, byte_length, digest, content)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      memoId,
      number,
      at,
      caller.principal,
      caller.agent ? 1 : 0,
      formattingOnly ? 1 : 0,
      comment,
      Buffer.byteLength(content),
      createHash('sha256').update(content).digest('hex'),
      content
    )
  }
}

function checked(content: string, field?: string): string {
  if (!content.trim()) throw invalid(field ?? 'content', 'The text cannot be empty')
  return storable(content, field)
}
function storable(content: string, field = 'content'): string {
  if (content.includes('\0') || !content.isWellFormed()) throw invalid(field, 'The text has characters that cannot be stored')
  if (Buffer.byteLength(content) > MAX_MEMO_BYTES) throw invalid(field, 'The text is larger than 1 MB', 'textTooLarge')
  return content
}

/** Every passage has to be there exactly once, so that none can end up in the wrong place. */
function applied(content: string, edits: Edit[]): string {
  if (!edits.length) throw invalid('edits', 'Give at least one edit')
  return edits.reduce((now, { oldText, newText }, i) => {
    const at = oldText ? now.indexOf(oldText) : -1
    const problem = !oldText ? 'needs the passage to replace' : at < 0 ? 'was not found in the text' : now.includes(oldText, at + 1) ? 'occurs more than once. Give more of the text around it' : null
    if (problem) {
      throw new ServiceError(400, 'editNotApplied', 'Nothing was saved, because a passage could not be replaced.', { [`edits.${i}.oldText`]: `This passage ${problem}` })
    }
    return now.slice(0, at) + newText + now.slice(at + oldText.length)
  }, content)
}
