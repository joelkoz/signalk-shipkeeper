import type { Excerpt } from '../api/types'
import rows from './Row.module.css'

const FIELD: Record<string, string> = { description: 'Description', notes: 'Notes', 'completion.notes': 'Service notes' }

/** Why a search lists a row, when its words are not in what the row shows (D100). */
export function FoundIn({ excerpts = [] }: { excerpts?: Excerpt[] }) {
  return excerpts.filter(({ field }) => field in FIELD).map(({ field, text }) => (
    <span key={field} className={rows.found}>{FIELD[field]}: {text}</span>
  ))
}
