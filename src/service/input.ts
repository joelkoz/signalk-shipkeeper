// Checks shared by the services. Request shapes are validated against the API
// contract first, so these cover what a schema cannot say.
import { isLocalDate } from '../domain/dates.js'
import type { Instant, LocalDate } from '../domain/types.js'
import { ServiceError, invalid } from './errors.js'

export function requireText(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw invalid(field, 'This is required')
  return value.trim()
}

export function requireDate(value: unknown, field: string): LocalDate {
  if (!isLocalDate(value)) throw invalid(field, 'Enter a valid date as YYYY-MM-DD')
  return value
}

/** Normalizes to UTC. A timestamp without a zone would depend on the server, so it is refused. */
export function requireInstant(value: unknown, field: string): Instant {
  const time = typeof value === 'string' && /T.*(Z|[+-]\d{2}:?\d{2})$/i.test(value) ? Date.parse(value) : NaN
  if (Number.isNaN(time)) throw invalid(field, 'Enter a date and time with a time zone')
  return new Date(time).toISOString()
}

export function requireAmount(value: unknown, field: string, { whole = false, positive = false } = {}): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw invalid(field, 'Enter a number')
  if (positive ? value <= 0 : value < 0) throw invalid(field, positive ? 'Must be more than zero' : 'Cannot be negative')
  if (whole && !Number.isInteger(value)) throw invalid(field, 'Must be a whole number')
  return value
}

/** Accepts managed or derived fields only as an unchanged echo of the record. */
export function rejectManaged(input: object, current: object | null, fields: readonly string[]) {
  const given = input as Record<string, unknown>
  const known = (current ?? {}) as Record<string, unknown>
  for (const field of fields) {
    if (given[field] === undefined) continue
    if (JSON.stringify(given[field]) !== JSON.stringify(known[field] ?? null)) {
      throw new ServiceError(400, 'managedField', `${field} is managed by ShipKeeper`, {
        [field]: 'Managed by ShipKeeper'
      })
    }
  }
}
