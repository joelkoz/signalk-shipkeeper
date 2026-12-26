import { type CSSVariablesResolver, type MantineColorsTuple, createTheme, localStorageColorSchemeManager, virtualColor } from '@mantine/core'

/** Until someone chooses (D92). index.html starts with the same one. */
export const DEFAULT_SCHEME = 'dark'

const sea: MantineColorsTuple = [
  '#eaf4f8', '#d5e6ed', '#a7ccdb', '#76b0c8', '#4f99b8', '#348aaf', '#1f7396', '#0b5f7f', '#0b4f6c', '#073c53'
]

/** In Light, behind the name in the menu and on the main buttons. signalk-wiring, which some use beside ShipKeeper, has nearly the same (D92). */
const NAVY = '#212936'
const navy: MantineColorsTuple = [
  '#f1f3f6', '#e3e7ee', '#ccd3df', '#a9b4c6', '#8390a8', '#5f6e89', '#43516b', NAVY, '#1a212c', '#151b25'
]
/** What can be pressed or is selected: navy in Light, blue in Dark. */
const accent = virtualColor({ name: 'accent', light: 'navy', dark: 'sea' })

/** Blue-grey instead of Mantine's neutral greys, so controls match the page at night. */
const dark: MantineColorsTuple = [
  '#dde6ea', '#c3d0d6', '#9db0ba', '#728792', '#3b4d58', '#263741', '#1e2c35', '#17222a', '#111b22', '#0f181e'
]

/** The label takes the touch, so it is as tall as a button. The box lines up with its first line. */
const CHOICE = {
  inner: { alignSelf: 'flex-start', marginTop: 10 },
  labelWrapper: { justifyContent: 'center' },
  label: { minHeight: 44, display: 'flex', alignItems: 'center' }
} as const
/**
 * Fills the field's height without painting over its border. It sits in the
 * field's right section, which lets clicks through to open the list, so the
 * button takes its own clicks back. Otherwise the X looks usable and isn't.
 * It is for the mouse: Mantine hides it from screen readers, and the keyboard
 * clears a field by deleting its text. The label names it for tests.
 */
const CLEAR = {
  size: 44, iconSize: 18, 'aria-label': 'Clear selection',
  style: { border: '1px solid transparent', backgroundClip: 'padding-box', pointerEvents: 'auto' as const }
}

export const theme = createTheme({
  primaryColor: 'accent',
  primaryShade: { light: 7, dark: 5 },
  colors: { sea, navy, accent, dark },
  autoContrast: true,
  respectReducedMotion: true,
  defaultRadius: 'sm',
  cursorType: 'pointer',
  focusRing: 'auto',
  fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
  headings: {
    fontWeight: '650',
    sizes: {
      h1: { fontSize: '1.5rem', lineHeight: '1.25' },
      h2: { fontSize: '1.125rem', lineHeight: '1.3' },
      h3: { fontSize: '1rem', lineHeight: '1.4' }
    }
  },
  components: {
    // Every control is at least 44 px tall, for wet hands and a moving deck.
    // With its color named, a button is drawn in `accent-filled`, and not in the primary color of bars and outlines.
    Button: { defaultProps: { h: 44, color: 'accent' } },
    ActionIcon: { defaultProps: { size: 44, variant: 'subtle' } },
    Input: { defaultProps: { size: 'md' }, vars: () => ({ wrapper: { '--input-height': '44px' } }) },
    InputWrapper: { defaultProps: { size: 'md' } },
    TextInput: { defaultProps: { size: 'md' } },
    Textarea: { defaultProps: { size: 'md' } },
    Select: { defaultProps: { size: 'md', clearButtonProps: CLEAR } },
    MultiSelect: { defaultProps: { size: 'md', clearButtonProps: CLEAR }, styles: { pill: { height: 44, fontSize: '1rem' }, inputField: { height: 44 } } },
    Pill: { defaultProps: { removeButtonProps: { size: 44, iconSize: 16 } }, styles: { remove: { width: 44, minWidth: 44 } } },
    NativeSelect: { defaultProps: { size: 'md' } },
    SegmentedControl: { defaultProps: { size: 'md' }, styles: { label: { minHeight: 44, display: 'grid', placeItems: 'center' } } },
    Collapse: { defaultProps: { transitionDuration: 0 } },
    Checkbox: { defaultProps: { size: 'md' }, styles: CHOICE },
    Radio: { defaultProps: { size: 'md' }, styles: CHOICE },
    Modal: { styles: { title: { fontSize: '1.125rem', fontWeight: 650 } }, defaultProps: { closeButtonProps: { 'aria-label': 'Close', size: 44, iconSize: 20 }, transitionProps: { duration: 100 } } },
    // Mantine's tinted titles are too faint on their own background, yellow above all.
    Alert: { defaultProps: { variant: 'light' }, styles: { title: { color: 'var(--mantine-color-text)' } } }
  }
})

/** Status colors are for text and marks on the page background, at 4.5:1 or better in both schemes. That background is `--page` in index.html, because the page shows it before this has loaded. */
export const variables: CSSVariablesResolver = () => ({
  variables: { '--mantine-line-height': '1.45' },
  light: {
    '--mantine-color-body': '#ffffff',
    '--mantine-color-text': '#22221f',
    '--mantine-color-dimmed': '#5c5b56',
    '--mantine-color-placeholder': '#696862',
    '--mantine-color-anchor': '#185fa5',
    '--mantine-color-error': '#b3261e',
    '--mantine-color-red-filled': '#b3261e',
    '--mantine-color-red-filled-hover': '#97201a',
    '--mantine-color-red-light-color': '#b3261e',
    '--mantine-color-red-light-hover': 'var(--mantine-color-red-1)',
    // Mantine writes a red entry of a menu in the sixth.
    '--mantine-color-red-6': '#b3261e',
    // Only the spinner of a notice is drawn in this.
    '--mantine-color-yellow-filled': '#8a4b00',
    // Navy is too dark to darken further. Buttons without a box are the color of links, or they look like bold text.
    '--mantine-color-accent-filled-hover': '#37445a',
    '--mantine-color-accent-light-hover': '#d8dee8',
    '--mantine-color-accent-light-color': 'var(--mantine-color-anchor)',
    // Warm like the page. Mantine draws the edge of fields, boxes and buttons in the fourth, so that one has 3:1.
    '--mantine-color-gray-0': '#f7f6f3',
    '--mantine-color-gray-1': '#efede9',
    '--mantine-color-gray-2': '#e3e0da',
    '--mantine-color-gray-3': '#d3d0c9',
    '--mantine-color-gray-4': '#8a8983',
    '--mantine-color-gray-5': '#a9a7a1',
    '--mantine-color-gray-6': '#6d6b66',
    '--mantine-color-gray-7': '#4f4e4a',
    '--mantine-color-gray-8': '#373633',
    '--mantine-color-gray-9': '#22221f',
    '--banner': NAVY,
    '--banner-text': '#ffffff',
    '--line': '#d9d6cf',
    '--branch': '#8a8983',
    '--warning': '#fff1d6',
    '--warning-line': '#d9a441',
    '--hover': '#f2f0ec',
    '--selected': '#e3e7ee',
    '--status-overdue': '#b3261e',
    '--status-due': '#8a4b00',
    '--status-uncertain': '#5d4b8a',
    '--status-upcoming': '#0b5f7f',
    '--status-undated': '#5c5b56'
  },
  dark: {
    '--mantine-color-body': '#17222a',
    '--mantine-color-text': '#dde6ea',
    '--mantine-color-dimmed': '#9db0ba',
    '--mantine-color-placeholder': '#92a5af',
    '--mantine-color-default': '#1e2c35',
    '--mantine-color-default-hover': '#263741',
    '--mantine-color-default-border': '#657c89',
    // Behind white text, which needs 4.5:1, while the button still stands out from a panel at 3:1.
    '--mantine-color-accent-filled': '#2d7ea1',
    '--mantine-color-red-filled': '#dc2f2f',
    '--mantine-color-red-filled-hover': '#c92a2a',
    '--mantine-color-red-6': '#ff9b90',
    '--mantine-color-red-light-hover': '#651515',
    // Bars and outlines have no text on them, and mark what is selected better in the lighter shade.
    '--mantine-primary-color-filled': 'var(--mantine-color-sea-5)',
    '--mantine-color-error': '#ff9b90',
    // In Dark the name is on the menu itself.
    '--banner': 'transparent',
    '--banner-text': 'var(--mantine-color-text)',
    '--line': '#2d3d47',
    '--branch': '#5f7683',
    '--warning': '#3a2c0f',
    '--warning-line': '#8a6a20',
    '--hover': '#1f2e37',
    '--selected': '#213a47',
    '--status-overdue': '#ff9b90',
    '--status-due': '#ffbf66',
    '--status-uncertain': '#c3b3ee',
    '--status-upcoming': '#86c5de',
    '--status-undated': '#9db0ba'
  }
})

/** Paper is white, so a page prints in the light theme whichever is on the screen. */
export function printInLight() {
  const root = document.documentElement
  addEventListener('beforeprint', () => void (root.dataset.mantineColorScheme = 'light'))
  // The choice or the device may have changed meanwhile, so this looks again, as index.html does at the start.
  addEventListener('afterprint', () => {
    const chosen = localStorageColorSchemeManager().get(DEFAULT_SCHEME)
    root.dataset.mantineColorScheme = chosen !== 'auto' ? chosen : matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  })
}
