// Serves ordinary records through the Signal K resources API and announces
// every other committed change as a v2 delta (D44).
import type { ServerAPI } from '@signalk/server-api'
import { type Change, RESOURCE_TYPES, type ResourceType } from '../service/core.js'
import { ServiceError } from '../service/errors.js'
import type { Services } from '../service/services.js'
import { uuid } from './schema.js'
import { checkValue, listQuery, resourceInput } from './validate.js'

/** The server treats ENOENT as an absent resource, and anything else as a failure. */
const absent = (id: string) => Object.assign(new Error(`No record with ID ${id}`), { code: 'ENOENT' })

export function registerResources(app: ServerAPI, services: () => Services, pluginId: string) {
  const provider = (type: ResourceType) => ({
    async listResources(query: Record<string, unknown>) {
      return Object.fromEntries(services().list(type, listQuery(type, query ?? {})).map((r) => [r.id, r]))
    },
    async getResource(id: string, property?: string) {
      const record = services().core.read(type, id) as Record<string, unknown> | null
      if (!record) throw absent(id)
      if (!property) return record
      const value = property.split('.').reduce<unknown>((v, key) => (v as Record<string, unknown> | undefined)?.[key], record)
      if (value === undefined) throw absent(`${id}/${property}`)
      return { value, $source: pluginId }
    },
    async setResource(id: string, value: Record<string, any>) {
      const s = services()
      checkValue('resourceId', uuid(), id)
      const record = resourceInput(type, value)
      s.core.writeFromResourceApi(type, id, () => s.put(type, id, record))
    },
    async deleteResource() {
      throw new ServiceError(409, 'useRemoveRecord', 'Use the removeRecord operation, which checks the revision')
    }
  })
  for (const type of RESOURCE_TYPES) {
    app.registerResourceProvider({ type, methods: provider(type) as never })
  }
}

/**
 * Tells clients that the generation status changed. It is not a resource, so the
 * delta only says when: clients read getGenerationStatus for the rest.
 */
export function publishGenerationChange(app: ServerAPI, pluginId: string, at: string) {
  const values = [{ path: 'resources.shipkeeperGeneration.status', value: { changedAt: at } }]
  app.handleMessage(pluginId, { updates: [{ values }] } as never, 'v2' as never)
}

export function publishChanges(app: ServerAPI, pluginId: string, changes: Change[]) {
  const values = changes
    .filter((c) => !c.publishedByServer)
    .map(({ type, id, value }) => ({ path: `resources.${type}.${id}`, value }))
  if (!values.length) return
  app.handleMessage(pluginId, { updates: [{ values }] } as never, 'v2' as never)
}
