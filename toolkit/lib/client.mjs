// An ordinary client of the public ShipKeeper API. It knows nothing about the
// plugin's storage and makes no decisions about maintenance.
import { X509Certificate, createHash } from 'node:crypto'
import { createReadStream, createWriteStream, readFileSync, rmSync, statSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { pipeline } from 'node:stream/promises'
import { checkServerIdentity } from 'node:tls'
import { ToolkitError, until } from './util.mjs'

export const PLUGIN = '/plugins/signalk-shipkeeper'
const RESOURCES = '/signalk/v2/api/resources'
/** How long a connection may stay silent. A slow one that still delivers is left alone. */
const SILENCE = 60_000
/** A small server needs longer to store and check a large file. */
const FILE_SILENCE = 15 * 60_000
/** How often to try one request. */
export const ATTEMPTS = 4
/** How long to wait for the server to come back, in milliseconds. */
export function patience(seconds = process.env.SHIPKEEPER_RECONNECT_SECONDS) {
  const given = Number(seconds)
  return (seconds && Number.isFinite(given) && given >= 0 ? given : 30) * 1000
}

/** The server refused. Nothing was changed. */
export class ApiError extends ToolkitError {
  constructor(status, body, what) {
    const reason = body?.message ?? body?.error ?? `HTTP ${status}`
    const fields = Object.entries(body?.fields ?? {}).map(([field, problem]) => `${field}: ${problem}`)
    super(`${what}: ${reason}${fields.length ? ` (${fields.join('; ')})` : ''}`)
    this.status = status
    this.code = body?.code ?? null
    this.body = body
  }
}
/** The outcome is unknown: the request may or may not have been carried out. */
export class Uncertain extends ToolkitError {
  constructor(message, status = null) {
    super(message)
    this.status = status
  }
}

export function isLoopback(hostname) {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  return host === 'localhost' || host === '::1' || /^127(\.\d{1,3}){3}$/.test(host)
}

/** What a failed certificate check means, and what to do about it. Nothing was sent. */
function certificateProblem(error, host, hasFile) {
  const advice = 'Copy the certificate from the server itself, not over this connection, and name it with --ca-file. Signal K keeps its own in ssl-cert.pem, in its configuration directory.'
  switch (error.code) {
    case 'DEPTH_ZERO_SELF_SIGNED_CERT':
    case 'SELF_SIGNED_CERT_IN_CHAIN':
    case 'UNABLE_TO_VERIFY_LEAF_SIGNATURE':
    case 'UNABLE_TO_GET_ISSUER_CERT':
    case 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY':
      return hasFile
        ? `${host} uses a certificate other than the one in --ca-file. It may have been renewed, or this may be another server. ${advice}`
        : `${host} uses a certificate this computer does not know, so it can't prove that it is your boat. ${advice}`
    case 'ERR_TLS_CERT_ALTNAME_INVALID':
      return `The certificate of ${host} is for a different name. Use the name it was made for. If it is the server's own certificate: ${advice}`
    case 'CERT_HAS_EXPIRED':
      return `The certificate of ${host} has expired. Renew it on the server, and check the date on both computers.`
    case 'CERT_NOT_YET_VALID':
      return `The certificate of ${host} is not valid yet. Check the date on both computers.`
    default:
      return null
  }
}

/** Reads the certificates to trust, in PEM form. */
function readCertificates(file) {
  let pem
  try {
    pem = readFileSync(file, 'utf8')
  } catch {
    throw new ToolkitError(`There is no certificate file at ${file}`)
  }
  const blocks = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? []
  try {
    if (blocks.length) return { pem: blocks, known: new Set(blocks.map((b) => new X509Certificate(b).fingerprint256)) }
  } catch {
    // Not readable as a certificate.
  }
  throw new ToolkitError(`${file} does not hold a certificate in PEM form`)
}

export class Client {
  #token
  #tls = {}
  #hasFile
  #silence
  /** Whether it ever answered. A wrong address should fail at once. */
  #answered = false
  constructor(address, { token = null, trustedNetwork = false, caFile = null, name = 'the vessel', silence = SILENCE } = {}) {
    this.#silence = silence
    let url
    try {
      url = new URL(address)
    } catch {
      throw new ToolkitError('Give the server address as a URL, for example https://signalk.local:3443')
    }
    if (!/^https?:$/.test(url.protocol)) throw new ToolkitError('The server address must start with https:// or http://')
    if (url.username || url.password) throw new ToolkitError('Leave credentials out of the server address')
    if (token && url.protocol === 'http:' && !isLoopback(url.hostname) && !trustedNetwork) {
      throw new ToolkitError(
        `${url.host} uses plain HTTP, so anyone on the network could copy the access token. Use https, or add --trusted-network if you trust every device on it.`
      )
    }
    this.url = url
    this.origin = url.origin
    this.name = name
    this.#token = token
    this.#hasFile = Boolean(caFile)
    if (caFile) {
      const { pem, known } = readCertificates(caFile)
      this.#tls = {
        ca: pem,
        // Signal K makes its certificate for "localhost". This exact certificate proves
        // which server it is, whatever the name. Any other must also match the name.
        checkServerIdentity: (host, certificate) => (known.has(certificate.fingerprint256) ? undefined : checkServerIdentity(host, certificate))
      }
    }
  }

  /** Sends one request and returns the response once its headers arrived. Never follows a redirect. */
  #open(method, path, { body, headers = {}, timeout }) {
    return new Promise((done, fail) => {
      const send = this.url.protocol === 'https:' ? httpsRequest : httpRequest
      const request = send(
        this.origin + path,
        {
          method,
          headers: { ...headers, ...(this.#token ? { authorization: `Bearer ${this.#token}` } : {}) },
          timeout,
          ...this.#tls,
          // An environment variable could otherwise switch certificate checks off.
          rejectUnauthorized: true
        },
        done
      )
      request.on('timeout', () => request.destroy(Object.assign(new Error('The connection went silent'), { code: 'ETIMEDOUT' })))
      request.on('error', fail)
      if (typeof body === 'string' || !body) request.end(body)
      // A refusal can arrive before the whole file is sent. Then the answer counts.
      else pipeline(body, request).catch(fail)
    })
  }
  async #send(method, path, { timeout = this.#silence, ...options } = {}) {
    const what = `${method} ${path.split('?')[0]}`
    let response
    try {
      response = await this.#open(method, path, { timeout, ...options })
    } catch (error) {
      const problem = certificateProblem(error, this.url.host, this.#hasFile)
      if (problem) throw new ToolkitError(problem)
      throw new Uncertain(`No answer from ${this.name} at ${this.origin}: ${error.code ?? error.name}`)
    }
    const { statusCode: status } = response
    if (status < 500) this.#answered = true
    if (status >= 200 && status < 300) return response
    if (status >= 300 && status < 400) {
      response.resume()
      // Following it could carry the token or the vessel's records to another host.
      throw new ToolkitError(`${this.url.host} redirects to another address. Use that address directly, often the one with https.`)
    }
    let failure = null
    try {
      failure = JSON.parse(await textOf(response))
    } catch {
      // The status says enough.
    }
    if (status === 401 || status === 403) {
      throw new ApiError(status, { code: 'denied', message: `${this.name} refused access. Check the token and its permissions.` }, what)
    }
    if (status >= 500) throw new Uncertain(`${what}: the server answered with an error, HTTP ${status}${failure?.message ? `: ${failure.message}` : ''}`, status)
    throw new ApiError(status, failure, what)
  }
  async #json(method, path, options) {
    const response = await this.#send(method, path, options)
    let text
    try {
      text = await textOf(response)
    } catch {
      throw new Uncertain(`${this.name} closed the connection before finishing its answer`)
    }
    try {
      return JSON.parse(text)
    } catch {
      throw new ToolkitError(`${this.url.host} did not answer like a Signal K server with ShipKeeper. Check the address.`)
    }
  }

  /** Waits until the server answers again. Returns whether it did. */
  async returns() {
    const isUp = () => this.#json('GET', `${PLUGIN}/status`).then((s) => s.running, () => false)
    return until(isUp, { timeout: patience(), every: 250, failure: 'No answer' }).catch(() => false)
  }
  /** Repeats a read when the connection drops. Reading twice does no harm. */
  async #patiently(read) {
    for (let attempt = 1; ; attempt++) {
      try {
        return await read()
      } catch (error) {
        if (!(error instanceof Uncertain) || !this.#answered || attempt >= ATTEMPTS || !(await this.returns())) throw error
      }
    }
  }

  get(path, query) {
    return this.#patiently(() => this.#json('GET', `${PLUGIN}${path}${query ? `?${new URLSearchParams(query)}` : ''}`))
  }
  post(path, body) {
    return this.#json('POST', PLUGIN + path, { body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })
  }
  /** A question that takes a body and changes nothing. */
  ask(path, body) {
    return this.#patiently(() => this.post(path, body))
  }

  // Ordinary records

  async list(type, query) {
    const records = await this.#patiently(() => this.#json('GET', `${RESOURCES}/${type}${query ? `?${new URLSearchParams(query)}` : ''}`))
    if (!records || typeof records !== 'object' || Array.isArray(records)) {
      throw new ToolkitError(`${this.name} did not return the list of ${type}`)
    }
    return records
  }
  async read(type, id) {
    try {
      return await this.#patiently(() => this.#json('GET', `${RESOURCES}/${type}/${id}`))
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null
      throw error
    }
  }
  /** Signal K hides a provider's reason for refusing, so ask for it. */
  async put(type, id, record) {
    try {
      await this.#json('PUT', `${RESOURCES}/${type}/${id}`, {
        body: JSON.stringify(record),
        headers: { 'content-type': 'application/json' }
      })
    } catch (error) {
      if (!(error instanceof ApiError) || error.code === 'denied') throw error
      const { error: reason } = await this.ask(`/validate/${type}/${id}`, { record })
      throw new ApiError(error.status, reason ?? { code: 'refused', message: 'The server refused this record without a reason' }, `PUT ${type}/${id}`)
    }
  }

  // Document contents

  async upload(id, metadata, file) {
    return this.#json('POST', `${PLUGIN}/documents/${id}/content?${new URLSearchParams(metadata)}`, {
      body: createReadStream(file),
      headers: { 'content-type': 'application/octet-stream', 'content-length': String(statSync(file).size) },
      timeout: FILE_SILENCE
    })
  }
  /** Reads a stored file, returning its digest and length. Saves it if given a path. */
  download(id, file) {
    return this.#patiently(() => {
      if (file) rmSync(file, { force: true })
      return this.#download(id, file)
    })
  }
  async #download(id, file) {
    const response = await this.#send('GET', `${PLUGIN}/documents/${id}/content`)
    const hash = createHash('sha256')
    let length = 0
    const measure = async function* (source) {
      for await (const chunk of source) {
        hash.update(chunk)
        length += chunk.length
        yield chunk
      }
    }
    try {
      const source = measure(response)
      if (file) await pipeline(source, createWriteStream(file, { flags: 'wx', mode: 0o600 }))
      else for await (const _ of source);
    } catch (error) {
      throw new Uncertain(`The download of document ${id} was interrupted (${error.code ?? error.message})`)
    }
    return { digest: hash.digest('hex'), length }
  }
}

async function textOf(response) {
  const chunks = []
  for await (const chunk of response) chunks.push(chunk)
  if (!response.complete) throw new Error('cut short')
  return Buffer.concat(chunks).toString('utf8')
}
