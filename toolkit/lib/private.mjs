// Which documents have to stay in the workspace. Once setup.json marked one as
// private, that holds until setup.json lists the same document without it. Taking
// its entry out, or giving it another key, doesn't make it public.
import { existsSync } from 'node:fs'
import { attachment, loadInput } from './input.mjs'
import { ToolkitError, digestFile } from './util.mjs'

const MEMORY = 'private.json'
const plain = (text) => (typeof text === 'string' ? text.trim().toLowerCase().replace(/\s+/g, ' ') : null)
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)

/** The documents in setup.json, or null if there is no such file. One that can't be read could hide a mark. */
async function entries(workspace) {
  if (!existsSync(workspace.inputFile)) return null
  let problem = 'documents has to be a list'
  try {
    const data = loadInput(workspace)
    const documents = isObject(data) ? (data.documents ?? []) : null
    if (Array.isArray(documents) && documents.every(isObject)) {
      const keys = new Map(Object.entries(workspace.read('keys.json', { keys: {} }).keys))
      return Promise.all(documents.map(async (d) => {
        const file = typeof d.file === 'string' ? attachment(workspace, d.file).path : null
        const known = keys.get(d.key)
        return {
          key: d.key, isPrivate: Boolean(d.private), title: plain(d.title), type: plain(d.type),
          id: d.id ?? (known?.type === 'shipkeeperDocuments' ? known.id : null),
          digest: file ? (await digestFile(file)).digest : null
        }
      }))
    }
  } catch (error) {
    if (!(error instanceof ToolkitError)) throw error
    problem = error.message
  }
  throw new ToolkitError("setup.json can't be read, so it is not certain which documents are private. Nothing was written. Correct it, then run this again.", [problem])
}

/**
 * Looks for copies of private documents among records. Each is found by its ID,
 * or by its contents. Without contents to compare, the title and type have to do.
 * @returns {Promise<(records: object) => {record: object, twin: string | null}[]>} `twin` is the private entry
 * with the same file as a copy that setup.json lists without the mark
 */
export async function privateDocuments(workspace) {
  // Before there was a memory of its own, only the IDs were kept.
  let marks = workspace.read(MEMORY, null)?.documents ?? (workspace.read('input.json', {}).private ?? []).map((id) => ({ key: null, ids: [id], digests: [], title: null, type: null }))
  const listed = await entries(workspace)
  const open = (listed ?? []).filter((d) => !d.isPrivate)
  if (listed) {
    // The same file under a new key is that document again. Entries that had it all along say nothing about this one.
    marks = marks.filter((m) => !open.some((d) => d.key === m.key || m.ids.includes(d.id) || (m.digests.includes(d.digest) && !m.others?.includes(d.key))))
    for (const { key, id, digest, title, type } of listed.filter((d) => d.isPrivate)) {
      const earlier = marks.find((m) => m.key === key || m.ids.includes(id))
      const add = (list, v) => [...new Set([...(list ?? []), ...(v ? [v] : [])])]
      const digests = add(earlier?.digests, digest)
      const others = [...new Set([...(earlier?.others ?? []), ...open.filter((d) => digests.includes(d.digest)).map((d) => d.key)])]
      marks = [...marks.filter((m) => m !== earlier), { key, ids: add(earlier?.ids, id), digests, others, title, type }]
    }
    if (marks.length || workspace.read(MEMORY, null)) workspace.write(MEMORY, { format: 1, documents: marks })
  }
  const isCopy = (m, { id, values, info }) =>
    m.ids.includes(id) || m.digests.includes(info.digest) ||
    (!open.some((d) => d.id === id) && !(m.digests.length && info.digest) && m.title !== null && m.title === plain(values.title) && m.type === plain(values.documentType))
  const isInNote = ({ info }) => marks.some((m) => m.digests.includes(info.digest)) && !open.some((d) => d.digest === info.digest)
  return ({ shipkeeperDocuments: copies, shipkeeperIncidentNotes: notes }) => [
    ...Object.values(copies).flatMap((record) => {
      const mark = marks.find((m) => isCopy(m, record))
      return mark ? [{ record, twin: open.some((d) => d.id === record.id) ? mark.key : null }] : []
    }),
    // The text of a note can be that of a private document too.
    ...Object.values(notes).filter(isInNote).map((record) => ({ record, twin: null }))
  ]
}
