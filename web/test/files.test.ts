import { expect, it } from 'vitest'
import { isMarkdown, linkAddress } from '../src/lib/files'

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

it.each(['https://yard.example/a', 'http://boat.local/', 'mailto:yard@example.com', 'tel:+15550100'])('links to %s', (href) => expect(linkAddress(href)).toBe(href))
it.each(['javascript:alert(1)', ' javascript:alert(1)', 'data:text/html,x', 'vbscript:x', 'file:///etc/passwd', '//evil.example/x', '../notes.md', ''])('does not link to "%s"', (href) =>
  expect(linkAddress(href)).toBeNull()
)
