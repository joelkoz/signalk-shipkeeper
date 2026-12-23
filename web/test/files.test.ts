import { compiler } from 'markdown-to-jsx'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { imageType, isMarkdown, isPdf, linkAddress, markdownLink, ownAddress } from '../src/lib/files'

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
