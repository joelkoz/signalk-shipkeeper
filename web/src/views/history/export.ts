// The choices of one export, and the request they make (D74 to D78). They are kept
// only while services are picked for it (D99), so the next export starts with
// everything included again.
import type { ExportPreview, ExportRequest } from '../../api/types'
import { type HistorySearch, toExportFilters } from './criteria'

export type Scope = ExportRequest['scope']
export type Field = NonNullable<ExportRequest['exclude']>[number]
export const FIELDS: Record<Field, string> = { costs: 'Costs', notes: 'Notes', assignees: 'Assignees', performers: 'Performers' }

export interface ExportChoices {
  format: ExportRequest['format']
  scope: Scope
  exclude: Field[]
  archive: boolean
  /** Documents left out by hand. They stay out when the scope changes (D78). */
  left: ReadonlySet<string>
}
export const startingChoices = (scope: Scope): ExportChoices => ({ format: 'csv', scope, exclude: [], archive: false, left: new Set() })

/** Null when there is nothing to export, so an empty selection can never become everything. */
export function baseRequest({ format, scope, exclude, archive }: ExportChoices, search: HistorySearch, selected: string[]): ExportRequest | null {
  if (scope === 'selected' && selected.length === 0) return null
  return {
    format,
    scope,
    ...(scope === 'filtered' ? { filters: toExportFilters(search) } : {}),
    ...(scope === 'selected' ? { taskIds: selected } : {}),
    ...(archive ? { archive } : {}),
    exclude
  }
}

export type ExportDocument = ExportPreview['documents'][number]
export const chosen = (documents: ExportDocument[], left: ReadonlySet<string>) => documents.filter((d) => !left.has(d.documentId))

/**
 * Asks for exactly what was previewed. It names every document, with or without
 * a ZIP, because a report lists them too. An empty list means none (D76). The
 * server refuses if the services are no longer those counted.
 */
export const finalRequest = (base: ExportRequest, preview: Pick<ExportPreview, 'documents' | 'servicesVersion'>, left: ReadonlySet<string>): ExportRequest => ({
  ...base,
  documentIds: chosen(preview.documents, left).map((d) => d.documentId),
  servicesVersion: preview.servicesVersion
})

export function countDocuments(documents: ExportDocument[]) {
  const files = documents.filter((d) => d.sourceKind !== 'external' && d.available)
  return {
    files: files.length,
    bytes: files.reduce((sum, d) => sum + (d.byteLength ?? 0), 0),
    references: documents.filter((d) => d.sourceKind === 'external').length,
    missing: documents.filter((d) => d.sourceKind !== 'external' && !d.available).length
  }
}
