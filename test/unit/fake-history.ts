// A history provider that behaves like the awkward ones: it dates each bucket by
// its start, on round multiples of the resolution, and averages the long ones.
import type { HistoryApi, ValuesRequest, ValuesResponse } from '@signalk/server-api/history'

const seconds = (instant: unknown) => (instant as { epochMilliseconds: number }).epochMilliseconds / 1000

export class FakeHistory implements Pick<HistoryApi, 'getValues'> {
  #samples = new Map<string, Array<{ at: number; value: number }>>()
  queries: Array<{ from: number; resolution: number }> = []
  /** Runs before each answer, and can throw or take its time. */
  fail: ((path: string) => unknown) | undefined

  add(path: string, at: number, value: number) {
    this.#samples.set(path, [...(this.#samples.get(path) ?? []), { at, value }])
  }

  async getValues(query: ValuesRequest): Promise<ValuesResponse> {
    const { from, to, resolution, pathSpecs } = query as unknown as { from: unknown; to: unknown; resolution: number; pathSpecs: Array<{ path: string }> }
    const [start, end] = [seconds(from), seconds(to)]
    const { path } = pathSpecs[0]!
    this.queries.push({ from: start * 1000, resolution })
    // Some providers refuse more than 30 days.
    if (end - start > 30 * 86_400) throw new Error('range too long')
    await this.fail?.(path)
    const buckets = new Map<number, number[]>()
    for (const { at, value } of this.#samples.get(path) ?? []) {
      if (at < start * 1000 || at > end * 1000) continue
      const bucket = Math.floor(at / 1000 / resolution) * resolution
      buckets.set(bucket, [...(buckets.get(bucket) ?? []), value])
    }
    const data = [...buckets].map(([at, values]) => [
      new Date(at * 1000).toISOString(),
      resolution >= 5 ? values.reduce((a, b) => a + b) / values.length : values.at(-1)!
    ])
    return { context: 'vessels.self', range: { from: '', to: '' }, values: [], data } as unknown as ValuesResponse
  }
}
