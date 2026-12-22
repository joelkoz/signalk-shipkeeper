import { expect, it } from 'vitest'
import { imageType, isMarkdown, linkAddress } from '../src/lib/files'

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
