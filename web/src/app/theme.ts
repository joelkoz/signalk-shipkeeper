import { type CSSVariablesResolver, type MantineColorsTuple, createTheme } from '@mantine/core'

const sea: MantineColorsTuple = [
  '#eaf4f8', '#d5e6ed', '#a7ccdb', '#76b0c8', '#4f99b8', '#348aaf', '#1f7396', '#0b5f7f', '#0b4f6c', '#073c53'
]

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
  primaryColor: 'sea',
  primaryShade: { light: 7, dark: 5 },
  colors: { sea, dark },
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
    Button: { defaultProps: { h: 44 } },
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

/** Status colors are for text and marks on the page background, at 4.5:1 or better in both schemes. */
export const variables: CSSVariablesResolver = () => ({
  variables: { '--mantine-line-height': '1.45' },
  light: {
    '--mantine-color-body': '#ffffff',
    '--mantine-color-text': '#15242c',
    '--mantine-color-dimmed': '#52646e',
    '--mantine-color-placeholder': '#5d6f79',
    '--page': '#f3f6f7',
    '--line': '#d5dde1',
    '--branch': '#7f929d',
    '--warning': '#fff1d6',
    '--warning-line': '#d9a441',
    '--hover': '#eaf1f4',
    '--selected': '#dcebf2',
    '--status-overdue': '#b3261e',
    '--status-due': '#8a4b00',
    '--status-uncertain': '#5d4b8a',
    '--status-upcoming': '#0b5f7f',
    '--status-undated': '#52646e'
  },
  dark: {
    '--mantine-color-body': '#17222a',
    '--mantine-color-text': '#dde6ea',
    '--mantine-color-dimmed': '#9db0ba',
    '--mantine-color-placeholder': '#92a5af',
    '--mantine-color-default': '#1e2c35',
    '--mantine-color-default-hover': '#263741',
    '--mantine-color-default-border': '#3b4d58',
    '--page': '#0f181e',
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
