// The README promises Safari 16.4, Chrome 111 and Firefox 114, over plain HTTP.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

/** Newer than those browsers, or missing without HTTPS. Type checks and the build let these through. */
const TOO_NEW =
  /AbortSignal\.any|light-dark\(|crypto\.randomUUID|Promise\.(withResolvers|try)|(Object|Map)\.groupBy|Array\.fromAsync|@starting-style|:has\(|\.(union|intersection|difference|isSubsetOf)\(/
/** Only the space below a row of tools. */
const HARMLESS = ['.tools:has(+ .active) {']
const isComment = (line: string) => /^\s*(\/\/|\*|\/\*)/.test(line)

it('uses nothing the oldest supported browsers lack', () => {
  const root = 'web'
  // The pages have scripts and styles of their own, which the build leaves as they are.
  const files = [...readdirSync(root).filter((f) => f.endsWith('.html')), ...readdirSync(join(root, 'src'), { recursive: true }).map((f) => join('src', String(f))).filter((f) => /\.(tsx?|css)$/.test(f))]
  expect(files.filter((f) => f.endsWith('.css')).length).toBeGreaterThan(5)
  const found = files.flatMap((f) =>
    readFileSync(join(root, f), 'utf8').split('\n').filter((line) => TOO_NEW.test(line) && !isComment(line) && !HARMLESS.includes(line)).map((line) => `${f}: ${line.trim()}`)
  )
  expect(found).toEqual([])
})
