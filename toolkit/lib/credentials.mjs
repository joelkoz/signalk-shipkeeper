// Reads the vessel's access token. It is held in memory only: never accepted as
// an argument, never printed and never written to the workspace.
import { readFileSync, realpathSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { ToolkitError, isInside } from './util.mjs'

export function readToken(workspace, { tokenFile = process.env.SHIPKEEPER_TOKEN_FILE, env = process.env } = {}) {
  if (!tokenFile) return check(env.SHIPKEEPER_TOKEN, 'SHIPKEEPER_TOKEN')
  let path
  try {
    path = realpathSync(resolve(tokenFile))
  } catch {
    // Someone may have given the token itself, so never repeat this.
    throw new ToolkitError('There is no file at the path given for the access token. Give the path of a file, not the token.')
  }
  if (isInside(workspace.root, path)) throw new ToolkitError('Keep the token file outside the workspace')
  const details = statSync(path)
  if (!details.isFile()) throw new ToolkitError(`${tokenFile} is not a file`)
  if (process.platform !== 'win32' && details.mode & 0o077) {
    throw new ToolkitError(`Other users can read ${tokenFile}. Run: chmod 600 ${JSON.stringify(path)}`)
  }
  return check(readFileSync(path, 'utf8'), tokenFile)
}

function check(text, source) {
  const token = text?.trim()
  if (!token) {
    if (source === 'SHIPKEEPER_TOKEN') return null
    throw new ToolkitError(`${source} is empty`)
  }
  // A header can't carry anything else, and an error must never repeat the value.
  if (!/^[\x21-\x7e]+$/.test(token)) throw new ToolkitError(`${source} does not hold a single access token`)
  return token
}
