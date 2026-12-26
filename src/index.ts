import type { Plugin, ServerAPI } from '@signalk/server-api'
import type { IRouter } from 'express'
import { type HttpHost, type SecurityStrategy, registerRoutes } from './api/http.js'
import { PLUGIN_ID, buildOpenApi } from './api/openapi.js'
import { offerPanel } from './api/plotter.js'
import { publishChanges, publishGenerationChange, registerResources } from './api/resources.js'
import { Telemetry, unitsOf } from './api/telemetry.js'
import { FileStore } from './files/store.js'
import { McpEndpoint } from './mcp/server.js'
import type { GenerationWarning } from './service/generation.js'
import { Services } from './service/services.js'
import { type Database, openDatabase } from './storage/database.js'

const { version } = require('../package.json') as { version: string }

interface Running {
  db: Database
  services: Services
  telemetry: Telemetry
}

/** Where an error came from, and what caused it. */
function traceOf(error: unknown): string {
  if (!(error instanceof Error)) return String(error)
  const trace = error.stack ?? String(error)
  return error.cause === undefined ? trace : `${trace}\nCaused by: ${traceOf(error.cause)}`
}

export = (app: ServerAPI): Plugin => {
  let running: Running | null = null

  function publishWarning(warning: GenerationWarning | null) {
    const value = warning
      ? { state: 'warn', method: ['visual'], message: warning.message }
      : { state: 'normal', method: [], message: 'ShipKeeper is checking every maintenance schedule again.' }
    app.handleMessage(PLUGIN_ID, {
      context: 'vessels.self',
      updates: [{ values: [{ path: 'notifications.shipkeeper.taskGeneration', value }] }]
    } as never)
  }

  const host: HttpHost = {
    services: () => running?.services ?? null,
    security: () => (app as unknown as { securityStrategy?: SecurityStrategy }).securityStrategy,
    logError: (error) => app.error(traceOf(error))
  }

  const mcp = new McpEndpoint(host, version)

  return {
    id: PLUGIN_ID,
    name: 'ShipKeeper',
    description: 'Boat maintenance planning and service history',
    schema: () => ({ type: 'object', properties: {} }),

    start() {
      const db = openDatabase(app.getDataDirPath(), host.logError)
      try {
        db.onCallbackError = host.logError
        const services: Services = new Services(db, {
          version,
          onWarning: publishWarning,
          onGenerationChange: () => publishGenerationChange(app, PLUGIN_ID, new Date().toISOString()),
          unitsOf: (path) => unitsOf(app, path),
          readMeters: () => telemetry.readAll(),
          latestSample: (meterId) => telemetry.latest(meterId),
          files: new FileStore(
            app.getDataDirPath(),
            (key) => db.get('SELECT 1 AS found FROM documents WHERE file_key = ?', key) !== undefined
          ),
          vesselName: () => (app.getSelfPath('name') as string | undefined) ?? null
        })
        services.core.onChanges((changes) => publishChanges(app, PLUGIN_ID, changes))
        const telemetry: Telemetry = new Telemetry(app, services)
        running = { db, services, telemetry }
        registerResources(app, () => services, PLUGIN_ID)
        offerPanel(app, PLUGIN_ID, version, () => running !== null)
        telemetry.start()
        services.generation.start()
        void mcp.loadSkills()
        app.setPluginStatus('Running')
      } catch (error) {
        running = null
        db.close()
        throw error
      }
    },

    stop() {
      const stopping = running
      running = null
      if (!stopping) return
      stopping.telemetry.stop()
      stopping.services.generation.stop()
      stopping.services.texts.stop()
      stopping.services.pictures.stop()
      stopping.db.close()
    },

    registerWithRouter(router: IRouter) {
      registerRoutes(router, host)
      mcp.register(router)
    },

    getOpenApi: () => buildOpenApi(version)
  }
}
