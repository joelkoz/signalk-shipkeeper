import type { ErrorBody } from './types'

/** The server answered and refused. `code` is stable, and `fields` names the inputs at fault. */
export class ApiError extends Error {
  readonly code: string
  readonly fields: Record<string, string>
  readonly details: Record<string, unknown>
  constructor(
    /** 0 when nothing was asked of the server. */
    readonly status: number,
    body: ErrorBody
  ) {
    super(body.message)
    this.code = body.code
    this.fields = body.fields ?? {}
    this.details = body.details ?? {}
  }
}

/** A refusal in which ShipKeeper had no say, such as one from Signal K or a proxy. */
export class OutsideRefusal extends ApiError {}

/** No usable answer arrived. For a write, this says nothing about whether it was saved. */
export class ConnectionError extends Error {
  constructor(cause?: unknown) {
    super('No answer from the server', { cause })
  }
}

/** Something was sent, and nobody can say whether it was saved. */
export class UnverifiedError extends ApiError {
  constructor(message = 'This page could not find out whether the change was saved. Try again without changing anything, and it checks first.') {
    super(0, { code: 'unverified', message })
  }
}

/** What to tell a person about any failure. */
export function explain(error: unknown): string {
  if (error instanceof ApiError || error instanceof ConnectionError) return error.message
  return 'Something went wrong in this page. Reload it and try again.'
}

/** What a failed save means for the change itself. Only `unsaved` may be called "not saved". */
export function outcomeOf(error: Error): 'unsaved' | 'unknown' | 'saved' {
  if (error instanceof UnverifiedError) return 'unknown'
  if (error instanceof ApiError && (error.code === 'alreadyStored' || error.code === 'alreadyExists')) return 'saved'
  return 'unsaved'
}
