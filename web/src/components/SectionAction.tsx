// The button in the heading of a section that adds to it. It is there, and looks the same,
// in every section, also while that is closed (D118).
import { Button, Menu } from '@mantine/core'
import { IconChevronDown } from '@tabler/icons-react'
import { type ReactNode, type Ref, useEffect, useRef, useState } from 'react'
import { setClosed } from '../lib/closed-sections'

interface Named {
  /** Its full name, which says what it adds, such as "Add task". It starts with what is seen. */
  label: string
}
const LOOK = { variant: 'subtle', px: 'xs' } as const

/** For one way to add something: another page, a dialog or a form in the section. */
export function SectionAction({ label, children = 'Add', ...does }: Named & { children?: ReactNode } & ({ href: string } | { onClick?(): void; ref?: Ref<HTMLButtonElement> })) {
  return 'href' in does ? (
    <Button {...LOOK} component="a" href={does.href} aria-label={label}>{children}</Button>
  ) : (
    <Button {...LOOK} ref={does.ref} onClick={does.onClick} aria-label={label}>{children}</Button>
  )
}

/** For several ways. Each is a `Menu.Item` with `mih={44}`. */
export function SectionMenu({ label, disabled, ref, children }: Named & { disabled?: boolean; ref: Ref<HTMLButtonElement>; children: ReactNode }) {
  return (
    <Menu position="bottom-end" width={240}>
      <Menu.Target>
        <Button {...LOOK} ref={ref} disabled={disabled} aria-label={label} rightSection={<IconChevronDown size={16} aria-hidden />}>Add</Button>
      </Menu.Target>
      <Menu.Dropdown>{children}</Menu.Dropdown>
    </Menu>
  )
}

/**
 * Where the keyboard goes on after something that the button opened is gone, such as a dialog that
 * is only there while it is open. Call `back` when it goes. Someone who has done anything else by
 * then stays where they are.
 */
export function useBackToButton<T extends HTMLButtonElement | HTMLInputElement = HTMLButtonElement>() {
  const button = useRef<T>(null)
  const wanted = useRef(false)
  // Often nothing else changes, as when a question was answered with no.
  const [, look] = useState(0)
  useEffect(() => {
    const drop = () => void (wanted.current = false)
    for (const event of ['pointerdown', 'keydown']) window.addEventListener(event, drop, true)
    return () => {
      for (const event of ['pointerdown', 'keydown']) window.removeEventListener(event, drop, true)
    }
  }, [])
  useEffect(() => {
    // It can be off until a change is saved, or until the boat can be reached again.
    if (!wanted.current || !button.current || button.current.disabled) return
    wanted.current = false
    const at = document.activeElement
    // A question about closing the dialog still has the focus while it fades out.
    if (at === document.body || at?.closest('[role=dialog]')) button.current.focus({ preventScroll: true })
  })
  return {
    button,
    back() {
      wanted.current = true
      look((n) => n + 1)
    }
  }
}

/**
 * Something to fill in within a section, which its heading's button opens. `show` opens the section
 * too, and takes the keyboard to the first field, also when it was there already.
 */
export function useSectionEntry(fold: string) {
  const { button, back } = useBackToButton()
  const [open, setOpen] = useState(false)
  const [asked, setAsked] = useState(0)
  /** Around the fields. */
  const box = useRef<HTMLDivElement>(null)
  // After the menu, which gives the focus back to its button first.
  useEffect(() => box.current?.querySelector('input')?.focus(), [asked])
  return {
    open, button, back, box,
    show() {
      setClosed(fold, false)
      setOpen(true)
      setAsked((n) => n + 1)
    },
    hide() {
      back()
      setOpen(false)
    }
  }
}
