import type { Plugin, ServerAPI } from '@signalk/server-api'
import type { IRouter, Request, Response } from 'express'

const PLUGIN_ID = 'signalk-shipkeeper'

interface AccessRegistrar {
  get(path: string, ...handlers: Array<(req: Request, res: Response) => void>): AccessRegistrar
}
type AccessRouter = IRouter & { access(level: 'readonly' | 'readwrite'): AccessRegistrar }

const { version } = require('../package.json') as { version: string }

export = (app: ServerAPI): Plugin => {
  let running = false

  return {
    id: PLUGIN_ID,
    name: 'ShipKeeper',
    description: 'Boat maintenance planning and service history',
    schema: () => ({ type: 'object', properties: {} }),

    start() {
      running = true
      app.setPluginStatus('Started')
    },

    stop() {
      running = false
    },

    registerWithRouter(router: IRouter) {
      ;(router as AccessRouter).access('readonly').get('/status', (_req, res) => {
        res.status(running ? 200 : 503).json({ running, version })
      })
    }
  }
}
