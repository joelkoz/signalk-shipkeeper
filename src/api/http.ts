// Serves the operations as plugin routes.
import { pipeline } from 'node:stream/promises'
import type { IRouter, Request, RequestHandler, Response } from 'express'
import type { Caller } from '../service/core.js'
import type { Download } from '../export/export.js'
import { ServiceError, invalid } from '../service/errors.js'
import { type Services, errorBody } from '../service/services.js'
import { OPERATIONS, type Operation } from './operations.js'
import { parseArguments } from './validate.js'

type Register = Record<'get' | 'post', (path: string, handler: RequestHandler) => unknown>
interface AccessRouter {
  access?(level: 'readonly' | 'readwrite'): Register
}
export interface SecurityStrategy {
  shouldAllowPut?(req: Request, context: string, source: string | null, path: string): boolean
}
export interface HttpHost {
  /** Null while the plugin is stopped. */
  services(): Services | null
  security(): SecurityStrategy | undefined
  logError(error: unknown): void
}

/** The identity the server verified. Read-only guests share one that names nobody. */
export function callerOf(req: Request): Caller {
  const identifier = (req as { skPrincipal?: { identifier?: string } }).skPrincipal?.identifier
  return { principal: identifier && identifier !== 'AUTO' ? identifier : null }
}
/** Applies the server's own rule for writing resources, so both write paths agree. */
export const mayWrite = (host: HttpHost, req: Request) =>
  host.security()?.shouldAllowPut?.(req, 'vessels.self', null, 'resources') ?? true

export const forbidden = () => new ServiceError(403, 'forbidden', 'You do not have permission to change ShipKeeper records')

export function sendError(host: HttpHost, res: Response, error: unknown) {
  if (error instanceof ServiceError) res.status(error.status).json(errorBody(error))
  else {
    host.logError(error)
    res.status(500).json({ code: 'internalError', message: 'ShipKeeper could not complete this. See the server log.' })
  }
}

export function perform(
  operation: Operation,
  services: Services,
  caller: Caller,
  args: Record<string, any>,
  content?: AsyncIterable<Uint8Array>
): unknown {
  const run = () => operation.run({ services, caller, content }, args)
  if (!operation.once) return run()
  const { requestId, ...intent } = args
  return services.core.once(caller, operation.id, requestId, intent, () => run() as object)
}

/** Registers a handler at the least privilege that may call it. */
export function route(router: IRouter, access: Operation['access'], method: 'get' | 'post', path: string, handler: RequestHandler) {
  const scoped: Register = (router as AccessRouter).access?.(access === 'read' ? 'readonly' : 'readwrite') ?? (router as Register)
  scoped[method](path, handler)
}

/** Types a browser may show in place. Anything else, such as HTML, could run scripts as ShipKeeper. */
const SHOWN_INLINE = /^(application\/pdf|image\/(png|jpeg|gif|webp|heic|avif)|text\/plain)$/

async function sendDownload(res: Response, { filename, mediaType, content }: Download) {
  const disposition = SHOWN_INLINE.test(mediaType) ? 'inline' : 'attachment'
  const ascii = filename.replace(/[^\x20-\x7e]|["\\]/g, '_')
  // Without a charset, browsers guess, and accents come out wrong.
  res.setHeader('Content-Type', /^text\/[^;]+$/.test(mediaType) ? `${mediaType}; charset=utf-8` : mediaType)
  res.setHeader('Content-Disposition', `${disposition}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`)
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Cache-Control', 'private, no-store')
  // Chrome's PDF viewer does not load inside a sandbox.
  if (mediaType !== 'application/pdf') res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src 'self'")
  if (Buffer.isBuffer(content)) res.end(content)
  else await pipeline(content, res)
}

export function registerRoutes(router: IRouter, host: HttpHost) {
  for (const operation of OPERATIONS) {
    const path = operation.path.replace(/\{(\w+)\}/g, ':$1')
    route(router, operation.access, operation.method, path, async (req, res) => {
      try {
        const services = host.services()
        if (!services) return void res.status(503).json({ code: 'stopped', message: 'ShipKeeper is not running' })
        if (operation.access === 'write' && !mayWrite(host, req)) throw forbidden()
        const args = parseArguments(operation, req.params, req.query as Record<string, unknown>, req.body)
        if (operation.upload && !req.is('application/octet-stream')) {
          throw invalid('content', 'Send the file as application/octet-stream')
        }
        const result = await perform(operation, services, callerOf(req), args, operation.upload ? req : undefined)
        if (operation.download) await sendDownload(res, result as Download)
        else res.json(result)
      } catch (error) {
        // Too late to report a problem once bytes are on their way.
        if (res.headersSent) {
          // A canceled download is the client's choice, not a fault.
          if ((error as { code?: string }).code !== 'ERR_STREAM_PREMATURE_CLOSE') host.logError(error)
          res.destroy()
        } else sendError(host, res, error)
      }
    })
  }
}
