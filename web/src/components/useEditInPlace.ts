import { useEffect, useRef, useState } from 'react'

/**
 * Editing that replaces the details in place. The first field gets the focus,
 * and the Edit button gets it back afterwards.
 */
export function useEditInPlace() {
  const [editing, setEditing] = useState(false)
  const form = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const was = useRef(editing)
  useEffect(() => {
    if (was.current === editing) return
    was.current = editing
    if (editing) form.current?.querySelector<HTMLElement>('input, select, textarea')?.focus()
    else button.current?.focus()
  }, [editing])
  return { editing, start: () => setEditing(true), stop: () => setEditing(false), form, button }
}
