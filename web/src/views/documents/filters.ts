// What the list of documents shows, apart from how it looks (D96).
import type { Document } from '../../api/types'
import { capitalized } from '../../lib/files'

export interface Filters {
  search?: string
  /** A document of any of these is listed. */
  type?: string[]
}
export interface TypeChoice {
  key: string
  name: string
  /** How many documents of this type match the search text. */
  count: number
}
type Typed = Pick<Document, 'type'>
/** What the search text is looked for in, and the type. */
export type Described = Typed & Pick<Document, 'title' | 'originalFilename' | 'locator' | 'documentRevision'>

/** "Invoice" and "invoice" are one type. */
const keyOf = (type: string) => type.trim().toLowerCase()

function matchesText(d: Described, search = '') {
  const text = [d.title, d.type, d.originalFilename, d.locator, d.documentRevision].filter(Boolean).join(' ').toLocaleLowerCase()
  return search.toLocaleLowerCase().split(/\s+/).every((word) => text.includes(word))
}
export const hasType = (d: Typed, types: string[] = []) => types.length === 0 || types.some((t) => keyOf(t) === keyOf(d.type))
export const isListed = (d: Described, { search, type }: Filters) => matchesText(d, search) && hasType(d, type)

/** The types in the address, each once and as the documents spell it. `used` is false if no document has it. */
export function chosenTypes(documents: Typed[], types: string[] = []) {
  return [...new Set(types.map(keyOf))].map((key) => {
    const used = documents.find((d) => keyOf(d.type) === key)
    return { key, name: capitalized(used?.type ?? types.find((t) => keyOf(t) === key)!), used: used !== undefined }
  })
}

/** The types to choose from: those that the search text finds, and those in `keep`, which can find nothing. */
export function typeChoices(documents: Described[], search: string | undefined, keep: string[] = []): TypeChoice[] {
  const found = documents.filter((d) => matchesText(d, search))
  return chosenTypes(documents, [...found.map((d) => d.type), ...keep])
    .map(({ key, name }) => ({ key, name, count: found.filter((d) => keyOf(d.type) === key).length }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** The filters without those that would leave out this document, so that one just added is in the list. */
export const showing = (d: Described, { search, type }: Filters): Filters => ({
  search: matchesText(d, search) ? search : undefined,
  type: hasType(d, type) ? type : undefined
})
