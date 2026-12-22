import { Button } from '@mantine/core'
import { useLayout } from '../../app/layout'
import { chooseScreen, link } from '../../app/router'
import classes from './Equipment.module.css'

/**
 * Chooses what the list beside the details holds. The choice not shown has no
 * background or border of its own. The one shown is marked like a tab, which
 * a tint alone does not do in the dark theme.
 */
export function Switcher({ at }: { at: 'equipment' | 'models' }) {
  const layout = useLayout()
  const choice = (to: 'equipment' | 'models', label: string) => (
    <Button
      component="a" href={link(to)} variant={at === to ? 'light' : 'subtle'} aria-current={at === to ? 'page' : undefined}
      className={at === to ? classes.shown : undefined} onClick={(event) => chooseScreen(event, link(to), at === to, layout !== 'compact')}
    >
      {label}
    </Button>
  )
  return (
    <Button.Group aria-label="Show">
      {choice('equipment', 'Equipment list')}
      {choice('models', 'Equipment types')}
    </Button.Group>
  )
}
