// Loads the toolkit's plain JavaScript modules for the unit tests.
import { cpSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll } from 'vitest'

const TOOLKIT = join(__dirname, '../../toolkit')
export const load = (name: string): Promise<any> => import(/* @vite-ignore */ pathToFileURL(join(TOOLKIT, `lib/${name}.mjs`)).href)

const directories: string[] = []
afterAll(() => directories.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })))
export function directory(name = 'unit') {
  const dir = mkdtempSync(join(tmpdir(), `shipkeeper-${name}-`))
  directories.push(dir)
  return dir
}
export function exampleDirectory() {
  const dir = directory('example')
  cpSync(join(TOOLKIT, 'example'), dir, { recursive: true })
  return dir
}
export const example = (): any => JSON.parse(readFileSync(join(TOOLKIT, 'example/setup.json'), 'utf8'))
