import { sandboxed } from '../../lib/embedded'

/**
 * Whether this browser shows a whole PDF inside a page. An iPhone or iPad says that it
 * shows PDFs, but only the first page appears in a frame, and nothing scrolls. Its
 * browsers are the only ones that know `-webkit-touch-callout`. Chrome on Android says no.
 * No PDF opens in the window of a chart plotter, which is a sandbox (D126).
 */
export const showsPdf = (): boolean => navigator.pdfViewerEnabled === true && !sandboxed() && !CSS.supports('-webkit-touch-callout', 'none')
