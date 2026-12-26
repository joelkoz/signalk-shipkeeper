// The form pattern. Fields go inside as children. Server problems appear beside
// the inputs they name, and the first one gets focus.
import { Alert, Button, Group, Stack, Text } from '@mantine/core'
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react'
import { ApiError } from '../api/errors'
import { inPanel } from '../lib/embedded'
import { useOffline } from '../session/live'
import { useSession } from '../session/session'
import { useFormDialog, useSaveInDialog, useUnsavedInDialog } from './FormDialog'
import classes from './SaveForm.module.css'
import { SaveNotice } from './SaveNotice'
import type { Draft } from './useDraft'
import type { Save } from './useSave'

export interface SaveFormProps<V extends Record<string, unknown>> {
  draft: Draft<V, any>
  save: Save
  /** Sends the values through `save`. Runs only once they pass the draft's own checks. */
  onSubmit(values: V): void | Promise<void>
  onCancel(): void
  /** Names the action, such as "Add task". */
  action: string
  /** For the other button, where "Cancel" would be unclear. */
  cancelLabel?: string
  /** API field name to form field name, where they differ. */
  fieldNames?: Record<string, string>
  /** Why this cannot be saved yet, such as a record that is still loading. */
  blocked?: boolean
  /** Put the buttons at the bottom of the screen on phones. Not needed in dialogs. */
  sticky?: boolean
  children: ReactNode
}

const CONTROL = 'input:not([type=hidden]):not(:disabled), textarea, select, button'
/** The first control with a problem. A group of choices, such as radios, marks only the group. */
export function firstInvalid(form: HTMLElement): HTMLElement | null {
  const found = form.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid]')
  return !found || found.matches(CONTROL) ? found : found.querySelector<HTMLElement>(CONTROL)
}

export function SaveForm<V extends Record<string, unknown>>(props: SaveFormProps<V>) {
  const { draft, save, onSubmit, onCancel, action, cancelLabel = 'Cancel', fieldNames = {}, blocked = false, sticky = false, children } = props
  const { form } = draft
  const offline = useOffline()
  const { canWrite } = useSession()
  const element = useRef<HTMLFormElement>(null)
  const fields = useRef<HTMLDivElement>(null)
  const dialog = useFormDialog()
  // A save in progress reports its own outcome, so closing then loses nothing.
  useUnsavedInDialog(() => !save.underway() && draft.unsaved())
  useSaveInDialog(save, save.busy)
  const [fieldsShown, setFieldsShown] = useState(false)
  const [focusErrors, setFocusErrors] = useState(0)

  // Before anything is drawn, so that a message never appears both here and beside its field.
  useLayoutEffect(() => {
    if (!(save.error instanceof ApiError)) return
    const known = form.getValues()
    const errors: Record<string, string> = {}
    for (const [field, message] of Object.entries(save.error.fields)) {
      const plain = field.replace(/^(completion|record)\./, '')
      const name = fieldNames[plain] ?? plain
      if (name in known) errors[name] ??= message
    }
    form.setErrors(errors)
    setFieldsShown(false)
    if (Object.keys(errors).length) setFocusErrors((n) => n + 1)
  }, [save.error])
  useLayoutEffect(() => {
    if (focusErrors && element.current) firstInvalid(element.current)?.focus()
    // "Check the marked fields" is true only if each problem can be read beside one. A field can be left out.
    const text = fields.current?.textContent ?? ''
    setFieldsShown(save.error instanceof ApiError && Object.values(save.error.fields).every((message) => text.includes(message)))
  }, [focusErrors])

  // The notice of our own change can arrive before its answer does.
  const outdated = draft.outdated && !save.busy
  return (
    <form
      ref={element}
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        event.stopPropagation()
        save.reset()
        if (form.validate().hasErrors) return setFocusErrors((n) => n + 1)
        void onSubmit(form.getValues())
      }}
    >
      <Stack>
        <Stack ref={fields}>{children}</Stack>
        {outdated && <Outdated draft={draft} />}
        {/* The notice above already explains a refusal for being out of date. */}
        {!(outdated && save.error instanceof ApiError && save.error.code === 'staleRevision') && <SaveNotice save={save} fieldsShown={fieldsShown} />}
        <div className={sticky || inPanel.yes ? classes.sticky : undefined} data-form-actions>
          <Group justify="flex-end">
            <Button variant="default" onClick={dialog ? dialog.close : onCancel} disabled={save.status === 'saving'}>
              {cancelLabel}
            </Button>
            <Button type="submit" loading={save.busy} disabled={offline || blocked || outdated || !canWrite}>
              {action}
            </Button>
          </Group>
        </div>
      </Stack>
    </form>
  )
}

function Outdated({ draft }: { draft: Draft<any, any> }) {
  const { changes } = draft
  return (
    <Alert color="yellow" title={changes ? 'This changed while you were here' : 'This was changed elsewhere'} role="alert">
      <Stack gap="sm">
        {changes?.map(({ label, before, after }) => (
          <div key={label}>
            <strong>{label}:</strong> {after || 'None'} <Text span c="dimmed">(was {before || 'none'})</Text>
          </div>
        ))}
        {changes ? 'Check that your choice still makes sense.' : 'Your edits are still here. Choose before saving.'}
        <Group>
          <Button variant="default" onClick={draft.keepMine}>
            {changes ? 'Continue' : 'Keep my edits'}
          </Button>
          {!changes && (
            <Button variant="default" onClick={draft.takeLatest}>
              Use the new version
            </Button>
          )}
        </Group>
      </Stack>
    </Alert>
  )
}
