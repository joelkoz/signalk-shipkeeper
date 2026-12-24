// One document at a time. Reading a PDF or a picture can take hundreds of megabytes
// for a moment, and a Raspberry Pi has room for one of those beside Signal K.
import { ServiceError } from '../service/errors.js'

export const busy = () => new ServiceError(409, 'documentReaderBusy', 'Other documents are being read. Try again in a minute.')
export const stopped = () => new ServiceError(409, 'documentReaderBusy', 'ShipKeeper is stopping')

export class Turns {
  #turn: Promise<unknown> = Promise.resolve()
  #waiting = 0
  /** `limit` is how many may wait. The rest are turned away at once. */
  constructor(private readonly limit: number) {}

  async take<T>(work: () => Promise<T>): Promise<T> {
    if (this.#waiting > this.limit) throw busy()
    this.#waiting++
    const run = this.#turn.then(work)
    this.#turn = run.catch(() => {})
    try {
      return await run
    } finally {
      this.#waiting--
    }
  }
}
