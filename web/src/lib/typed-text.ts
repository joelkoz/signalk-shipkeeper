/**
 * Text from a plain box as Markdown, with its lines where they were typed (D126).
 * Markdown would run them together. Lists, headings and empty lines stay as they are.
 */
export const typedText = (text: string): string =>
  text
    .replace(/\r\n?/g, '\n')
    .trim()
    .replace(/([^\s])[ \t]*\n(?=[^\n])/g, '$1  \n')
