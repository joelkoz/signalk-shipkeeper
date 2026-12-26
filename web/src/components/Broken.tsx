import { Button, Text } from '@mantine/core'
import { Component, type ErrorInfo, type ReactNode } from 'react'
import classes from '../app/Shell.module.css'

/**
 * Keeps one failed page from taking down navigation. Moving on clears it. The
 * view stays mounted between addresses it serves, so its state survives.
 */
export class Broken extends Component<{ path: string; children: ReactNode }, { failed: boolean; path: string }> {
  override state = { failed: false, path: this.props.path }
  static getDerivedStateFromError = () => ({ failed: true })
  static getDerivedStateFromProps = (props: { path: string }, state: { path: string }) =>
    props.path === state.path ? null : { path: props.path, failed: false }
  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error(error, info.componentStack)
  }
  override render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className={classes.signIn} role="alert">
        <Text>This page could not be shown.</Text>
        <Button onClick={() => window.location.reload()}>Reload</Button>
      </div>
    )
  }
}
