import type { Component } from '../../api/types'
import { LINK_KINDS } from '../../lib/links'
import classes from './Links.module.css'

/** What is worth knowing about a unit, whole. Nothing when there is nothing. */
export const UnitNotes = ({ notes }: { notes: string | null }) =>
  notes && (
    <section className={classes.known} aria-label="Notes">
      <h3>Notes</h3>
      <p>{notes}</p>
    </section>
  )

/** Where else a unit is found. They are not followed here, so one that leads nowhere is no error. */
export const UnitLinks = ({ links }: { links: Component['links'] }) =>
  links.length > 0 && (
    <section className={classes.known}>
      <h3 id="unit-links">Links</h3>
      <ul aria-labelledby="unit-links">
        {links.map(({ kind, target, label }) => (
          <li key={`${kind} ${target}`}>
            {label ?? target} <span>{LINK_KINDS[kind].name}{label && `, ${target}`}</span>
          </li>
        ))}
      </ul>
    </section>
  )
