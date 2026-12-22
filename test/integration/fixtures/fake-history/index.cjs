// A small Signal K history provider. history.json maps a path to [time, value]
// pairs. It is read again for every query, so a test can change it.
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

module.exports = (app) => ({
  id: 'shipkeeper-test-history',
  name: 'Test history',
  schema: () => ({ type: 'object', properties: {} }),
  start() {
    app.registerHistoryApiProvider({
      async getValues({ from, to, resolution, pathSpecs }) {
        const [start, end] = [from.epochMilliseconds, to.epochMilliseconds]
        const samples = JSON.parse(readFileSync(join(app.config.configPath, 'history.json'), 'utf8'))[pathSpecs[0].path] ?? []
        const buckets = new Map()
        for (const [time, value] of samples) {
          const at = Date.parse(time)
          if (at < start || at > end) continue
          const bucket = Math.floor(at / 1000 / resolution) * resolution * 1000
          buckets.set(bucket, [...(buckets.get(bucket) ?? []), value])
        }
        return {
          context: 'vessels.self',
          range: { from: from.toString(), to: to.toString() },
          values: [{ path: pathSpecs[0].path, method: 'last' }],
          // Averages the long buckets, as some providers do.
          data: [...buckets].map(([at, values]) => [
            new Date(at).toISOString(),
            resolution < 5 ? values.at(-1) : values.reduce((a, b) => a + b) / values.length
          ])
        }
      },
      getContexts: async () => ['vessels.self'],
      getPaths: async () => []
    })
  },
  stop() {}
})
