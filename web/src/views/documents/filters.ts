// What the list of documents shows, apart from how it looks (D96, D98).
import type { Document } from '../../api/types'
import { capitalized } from '../../lib/files'

export interface Filters {
  search?: string
  /** A document of any of these is listed. */
  type?: string[]
  /** Who it is from or with, by ID. `NOBODY` lists those that name nobody. */
  person?: string
}
export const NOBODY = 'none'
export interface TypeChoice {
  key: string
  name: string
  /** How many documents of this type match the search text. */
  count: number
}
type Typed = Pick<Document, 'type'>
type Named = Pick<Document, 'partyId'>
/** What the search text is looked for in, the type and the person. */
export type Described = Typed & Named & Pick<Document, 'title' | 'originalFilename' | 'locator' | 'documentRevision'>

/** "Invoice" and "invoice" are one type. */
const keyOf = (type: string) => type.trim().toLowerCase()

function matchesText(d: Described, search = '') {
  const text = [d.title, d.type, d.originalFilename, d.locator, d.documentRevision].filter(Boolean).join(' ').toLocaleLowerCase()
  return search.toLocaleLowerCase().split(/\s+/).every((word) => text.includes(word))
}
export const hasType = (d: Typed, types: string[] = []) => types.length === 0 || types.some((t) => keyOf(t) === keyOf(d.type))
export const hasPerson = (d: Named, person?: string) => person === undefined || d.partyId === (person === NOBODY ? null : person)
export const isListed = (d: Described, { search, type, person }: Filters) => matchesText(d, search) && hasType(d, type) && hasPerson(d, person)

/** Why a document is not listed, to follow its name. */
export function whyLeftOut(d: Described, { type, person }: Filters): string {
  if (!hasType(d, type)) return 'has another type'
  if (!hasPerson(d, person)) return person === NOBODY ? 'names someone' : d.partyId === null ? 'names nobody' : 'names someone else'
  return 'does not match the search'
}

/** The types in the address, each once and as the documents spell it. `used` is false if no document has it. */
export function chosenTypes(documents: Typed[], types: string[] = []) {
  return [...new Set(types.map(keyOf))].map((key) => {
    const used = documents.find((d) => keyOf(d.type) === key)
    return { key, name: capitalized(used?.type ?? types.find((t) => keyOf(t) === key)!), used: used !== undefined }
  })
}

/** The types to choose from: those that the other filters find, and those in `keep`, which can find nothing. */
export function typeChoices(documents: Described[], { search, person }: Omit<Filters, 'type'>, keep: string[] = []): TypeChoice[] {
  const found = documents.filter((d) => isListed(d, { search, person }))
  return chosenTypes(documents, [...found.map((d) => d.type), ...keep])
    .map(({ key, name }) => ({ key, name, count: found.filter((d) => keyOf(d.type) === key).length }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** How many documents the other filters find for each person that documents name, and for nobody. */
export function personCounts(documents: Described[], { search, type }: Omit<Filters, 'person'>): Map<string, number> {
  const counts = new Map<string, number>([[NOBODY, 0]])
  for (const d of documents) {
    const key = d.partyId ?? NOBODY
    counts.set(key, (counts.get(key) ?? 0) + (isListed(d, { search, type }) ? 1 : 0))
  }
  return counts
}

/** The filters without those that would leave out this document, so that one just added is in the list. */
export const showing = (d: Described, { search, type, person }: Filters): Filters => ({
  search: matchesText(d, search) ? search : undefined,
  type: hasType(d, type) ? type : undefined,
  person: hasPerson(d, person) ? person : undefined
})
