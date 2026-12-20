import { useSyncExternalStore } from 'react'

/** A value outside React that components can follow. */
export class Store<T> {
  #value: T
  readonly #listeners = new Set<(value: T, previous: T) => void>()
  constructor(initial: T) {
    this.#value = initial
  }
  get = () => this.#value
  set(value: T) {
    const previous = this.#value
    if (Object.is(previous, value)) return
    this.#value = value
    for (const listener of [...this.#listeners]) listener(value, previous)
  }
  subscribe = (listener: (value: T, previous: T) => void) => {
    this.#listeners.add(listener)
    return () => void this.#listeners.delete(listener)
  }
}
export const useStore = <T>(store: Store<T>): T => useSyncExternalStore(store.subscribe, store.get)
