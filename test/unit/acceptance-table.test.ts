// Keeps docs/acceptance.md honest: every scenario is listed, and every test it names exists.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const root = join(__dirname, '..', '..')
const read = (path: string) => readFileSync(join(root, path), 'utf8')
const rows = read('docs/acceptance.md').split('\n').filter((l) => /^\| \d+ \|/.test(l))

it('lists every acceptance scenario in order', () => {
  const scenarios = read('REQUIREMENTS.md')
    .split('## Acceptance scenarios')[1]!
    .split('\n')
    .filter((l) => /^\| D\d+/.test(l))
    .map((l) => l.split(' | ')[0]!.slice(2))
  expect(rows.map((l) => l.split(' | ')[1])).toEqual(scenarios)
})

it('names only tests that exist', () => {
  const named = rows.flatMap((l) => [...l.matchAll(/`((?:unit|integration|browser|web)\/[\w/.-]+)`: (.*?)(?=<br>| \| )/g)])
  expect(named.length).toBeGreaterThan(200)
  const missing = named.filter(([, file, name]) => {
    const path = `${file!.startsWith('web/') ? '' : 'test/'}${file}.test.ts`
    const title = name!.replaceAll('\\|', '|')
    return !existsSync(join(root, path)) || ![title, title.replaceAll("'", "\\'")].some((t) => read(path).includes(t))
  })
  expect(missing.map(([text]) => text)).toEqual([])
})
