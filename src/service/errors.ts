/** A refusal a client can act on. `code` is stable, and the message is for people. */
export class ServiceError extends Error {
  constructor(
    readonly status: 400 | 403 | 404 | 409 | 503,
    readonly code: string,
    message: string,
    /** Problems by input field, so a form can show each beside its control. */
    readonly fields?: Record<string, string>,
    readonly details?: unknown
  ) {
    super(message)
  }
}

export const invalid = (field: string, message: string, code = 'invalidInput') =>
  new ServiceError(400, code, message, { [field]: message })

export const notFound = (what: string, id: string) =>
  new ServiceError(404, 'notFound', `No ${what} with ID ${id}`)

export const conflict = (code: string, message: string, details?: unknown) =>
  new ServiceError(409, code, message, undefined, details)
