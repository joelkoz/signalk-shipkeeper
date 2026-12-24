import type { Document } from '../../api/types'
import { capitalized, formatBytes } from '../../lib/files'

const COMMON = ['invoice', 'manual', 'report', 'photo', 'certificate', 'drawing', 'receipt']
/** Types to offer: the usual ones and any already in use, each once. */
export function knownTypes(documents: Pick<Document, 'type'>[] = []): string[] {
  const used = documents.map((d) => d.type)
  const extra = used.filter((t, i) => !COMMON.includes(t.toLowerCase()) && used.findIndex((u) => u.toLowerCase() === t.toLowerCase()) === i)
  return [...COMMON, ...extra].map(capitalized).sort((a, b) => a.localeCompare(b))
}
export const sameType = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()
/** "Invoice" and "invoice" are one type, so an existing spelling is reused. */
export function typeToStore(typed: string, documents: Pick<Document, 'type'>[] = []): string {
  const text = typed.trim()
  const same = (t: string) => t.toLowerCase() === text.toLowerCase()
  return documents.find((d) => same(d.type))?.type ?? COMMON.find(same) ?? text
}
export const kept = (d: Document) =>
  d.sourceKind === 'external' ? 'Kept elsewhere' : `${d.originalFilename} · ${formatBytes(d.byteLength ?? 0)}`
