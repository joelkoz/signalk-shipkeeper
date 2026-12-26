import { compiler } from 'markdown-to-jsx'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { imageType, isMarkdown, isPdf, isPlainText, linkAddress, markdownLink, ownAddress, textStart } from '../src/lib/files'

it.each([
  ['text/markdown', 'survey.md', true],
  ['text/x-markdown', 'survey', true],
  ['text/markdown', 'survey.txt', true],
  ['text/plain', 'survey.md', true],
  ['application/octet-stream', 'SURVEY.MD', true],
  ['application/octet-stream', 'survey.markdown', true],
  ['text/plain', 'survey.txt', false],
  ['application/pdf', 'survey.pdf', false],
  ['text/plain', 'survey.md.txt', false],
  ['text/plain', 'md', false],
  [null, null, false]
])('takes %s named %s for Markdown: %s', (mediaType, originalFilename, expected) => expect(isMarkdown({ mediaType, originalFilename })).toBe(expected))

// The server compares the stored type in the same way. test/integration/documents.test.ts checks what it sends.
it.each([
  ['application/pdf', true],
  ['Application/PDF', false],
  ['application/x-pdf', false],
  ['application/octet-stream', false],
  ['text/html', false],
  [null, false]
])('frames a file stored as %s: %s', (mediaType, expected) => expect(isPdf({ mediaType })).toBe(expected))

it.each(['https://yard.example/a', 'http://boat.local/', 'mailto:yard@example.com', 'tel:+15550100'])('links to %s', (href) => expect(linkAddress(href)).toBe(href))
it.each(['javascript:alert(1)', ' javascript:alert(1)', 'data:text/html,x', 'vbscript:x', 'file:///etc/passwd', '//evil.example/x', '../notes.md', ''])('does not link to "%s"', (href) =>
  expect(linkAddress(href)).toBeNull()
)

it.each([
  ['image/jpeg', 'photo.jpg', 'image/jpeg'],
  ['image/jpg', 'photo', 'image/jpeg'],
  ['IMAGE/PNG', 'scan', 'image/png'],
  ['application/octet-stream', 'IMG_0001.JPG', 'image/jpeg'],
  ['', 'plan.svg', 'image/svg+xml'],
  ['', 'IMG_0002.HEIC', 'image/heic'],
  ['application/octet-stream', 'scan.tif', 'image/tiff'],
  ['image/x-canon-cr2', 'raw.cr2', null],
  ['application/pdf', 'manual.pdf', null],
  ['text/plain', 'png', null],
  ['text/plain', 'x.constructor', null],
  [null, null, null]
])('takes %s named %s for the image type %s', (mediaType, originalFilename, expected) => expect(imageType({ mediaType, originalFilename })).toBe(expected))

const APP = 'http://boat.local:3000/signalk-shipkeeper/#/documents/x?search=a'
it.each([
  ['#/tasks', '#/tasks'],
  ['#/documents/3f2504e0-4f89-41d3-9a0c-0305e82c3301', '#/documents/3f2504e0-4f89-41d3-9a0c-0305e82c3301'],
  ['http://boat.local:3000/signalk-shipkeeper/#/tasks?status=due', '#/tasks?status=due'],
  ['HTTP://BOAT.local:3000/signalk-shipkeeper/#/tasks', '#/tasks'],
  // The server opens the app for these too, so they must not pass for other web pages.
  ['http://boat.local:3000/signalk-shipkeeper#/tasks/new', '#/tasks/new'],
  ['http://boat.local:3000/signalk-shipkeeper/index.html#/tasks', '#/tasks'],
  ['http://boat.local:3000/signalk-shipkeeper/?x=1#/tasks', '#/tasks'],
  ['http://boat.local:3000//SignalK-%73hipkeeper//#/tasks', '#/tasks'],
  ['http://boat.local:3000/admin/../signalk-shipkeeper/#/tasks', '#/tasks'],
  ['http://someone@boat.local:3000/signalk-shipkeeper/#/tasks', '#/tasks']
])('takes %s for an address in the app', (href, expected) => expect(ownAddress(href, APP)).toBe(expected))
it.each([
  '#winter', '#', '', '/signalk-shipkeeper/#/tasks', 'signalk-shipkeeper/#/tasks', '//boat.local:3000/signalk-shipkeeper/#/tasks',
  'http://boat.local:3000/signalk-shipkeeper/', 'http://boat.local:3000/signalk-shipkeeper/#tasks', 'http://boat.local:3000/%/#/tasks',
  'http://boat.local:3000/admin/#/tasks', 'http://boat.local:3000/signalk-shipkeeper/../admin/#/tasks', 'http://boat.local:3000/signalk/v1/api#/tasks',
  'http://boat.local/signalk-shipkeeper/#/tasks', 'https://boat.local:3000/signalk-shipkeeper/#/tasks', 'http://evil.example/signalk-shipkeeper/#/tasks',
  'javascript:alert(1)#/tasks', 'data:text/html,x#/tasks'
])('does not take "%s" for one', (href) => expect(ownAddress(href, APP)).toBeNull())
it('takes the same addresses in the panel beside a chart, which has a page of its own (D126)', () => {
  const panel = APP.replace(/(index\.html)?([#?].*)?$/, 'panel.html')
  expect(ownAddress('http://boat.local:3000/signalk-shipkeeper/#/tasks/1', panel)).toBe(ownAddress('http://boat.local:3000/signalk-shipkeeper/#/tasks/1', APP))
})

const ID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301'
const file = { id: ID, title: 'Shaft leak', mediaType: 'image/jpeg', originalFilename: 'leak.jpg' }
it.each([
  ['an image is shown', {}, `![Shaft leak](#/documents/${ID})`],
  ['a photo by its name only is shown', { mediaType: 'application/octet-stream', originalFilename: 'IMG_1.HEIC' }, `![Shaft leak](#/documents/${ID})`],
  ['anything else is linked', { mediaType: 'application/pdf', originalFilename: 'leak.pdf' }, `[Shaft leak](#/documents/${ID})`],
  ['Markdown is linked', { mediaType: 'text/markdown', originalFilename: 'leak.md' }, `[Shaft leak](#/documents/${ID})`],
  ['a document kept elsewhere is linked', { mediaType: null, originalFilename: null }, `[Shaft leak](#/documents/${ID})`],
  ['a title stays on one line', { title: ' Shaft\n leak ' }, `![Shaft leak](#/documents/${ID})`]
])('copies a link to a document: %s', (_, change, expected) => expect(markdownLink({ ...file, ...change })).toBe(expected))
it.each(['Seal [port] *leak*', 'a](https://evil.example) b', 'back\\slash \\] `code`', '~~old~~ <b>x</b> &amp; AT&T', 'https://yard.example/a and www.yard.example', 'port | starboard', '_x_ __y__ #1 !', '![x](y)'])(
  'copies the title "%s" so that it reads the same in the text',
  (title) => {
    for (const mediaType of ['image/png', 'application/pdf']) {
      const shown: string[] = []
      const html = renderToStaticMarkup(compiler(`| a |\n|---|\n| ${markdownLink({ ...file, originalFilename: null, title, mediaType })} |`, {
        disableParsingRawHTML: true,
        overrides: {
          a: ({ href, children }: { href: string; children: unknown }) => (shown.push(href, String(children)), null),
          img: ({ src, alt }: { src: string; alt: string }) => (shown.push(src, alt), null)
        }
      }) as never)
      expect(shown.map((s) => s.replace(/,/g, '')), html).toEqual([`#/documents/${ID}`, title])
    }
  }
)

it.each([
  ['text/plain', 'survey', true],
  ['text/csv', 'log.csv', true],
  ['application/vnd.ms-excel', 'log.csv', true],
  ['application/octet-stream', 'ENGINE.LOG', true],
  [null, 'config.yaml', true],
  ['application/json', 'data', true],
  ['application/gpx+xml', 'track.gpx', true],
  ['text/html', 'page.html', true],
  ['text/markdown', 'notes.txt', false],
  ['image/svg+xml', 'drawing.svg', false],
  ['application/pdf', 'manual.txt', false],
  ['video/mp4', 'clip.txt', false],
  ['image/vnd.dwg', 'plan.txt', false],
  ['text/rtf', 'letter.rtf', false],
  ['application/vnd.ms-excel', 'costs.xls', false],
  ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'costs.xlsx', false],
  ['application/zip', 'all.zip', false],
  ['application/octet-stream', 'firmware.bin', false],
  [null, null, false]
])('takes %s named %s for plain text: %s', (mediaType, originalFilename, expected) => expect(isPlainText({ mediaType, originalFilename })).toBe(expected))

const bytes = (text: string) => new TextEncoder().encode(text)
it.each([
  ['UTF-8', bytes('Größe\r\n5 m'), 'Größe\n5 m'],
  ['UTF-8 with a mark at the start', bytes('\ufeffa'), 'a'],
  ['UTF-16', new Uint8Array([0xff, 0xfe, 0x47, 0, 0xfc, 0]), 'Gü'],
  ['the encoding of old Windows programs', new Uint8Array([0x47, 0xfc, 0x80]), 'Gü€'],
  ['colors in a log', bytes('\u001b[31mfail\u001b[0m'), '\u001b[31mfail\u001b[0m'],
  ['nothing', new Uint8Array(), '']
])('reads a text file with %s', (_, file, text) => expect(textStart(file, false)).toEqual({ text, cut: false }))
it('reads the start of a text file that was cut within a character, and no more than it needs', () => {
  expect(textStart(bytes('aü').subarray(0, 2), true)).toEqual({ text: 'a', cut: true })
  expect(textStart(bytes('a'.repeat(5000)), false)).toEqual({ text: 'a'.repeat(4000), cut: true })
})
it.each([
  ['a zero in it', new Uint8Array([0x50, 0x4b, 0, 1])],
  ['many characters that no text has', new Uint8Array(100).fill(3)]
])('takes a file with %s for no text', (_, file) => expect(textStart(file, false)).toBeNull())
