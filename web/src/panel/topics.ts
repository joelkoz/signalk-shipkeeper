// What the pages of ShipKeeper in a chart plotter tell each other, over the plotter's bus.

/** Tasks changed, so the number on the button may be old. */
export const CHANGED = 'signalk-shipkeeper.changed'
/** The window has loaded and listens. What was sent before that went unheard. */
export const READY = 'signalk-shipkeeper.ready'
/** Show an address in the window that is open already. */
export const SHOW = 'signalk-shipkeeper.show'
/** An address inside the full app, such as `#/tasks/…`. */
export const isAddress = (value: unknown): value is string => typeof value === 'string' && value.startsWith('#/')
