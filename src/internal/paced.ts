/**
 * PacedTextController — port of opencode's createPacedValue contract
 * (session-ui/message-part.tsx) as a Lit ReactiveController.
 *
 * NO typewriter in the common case: a backlog ≤ 512 chars syncs instantly
 * (normal streaming renders at wire speed). Only catch-up bursts (hydration,
 * reconnects, giant chunks) engage the 24ms stepped reveal, snapping on
 * whitespace/punctuation. Backtracking or end of streaming → instant full sync.
 */
import type { ReactiveController, ReactiveControllerHost } from "lit"

const PACE_MS = 24
const IMMEDIATE = 512
const SNAP = /[\s.,!?;:)\]]/

function step(size: number) {
  if (size <= 12) return 2
  if (size <= 48) return 4
  if (size <= 96) return 8
  return Math.min(256, Math.ceil(size / 4))
}

function next(text: string, start: number) {
  const end = Math.min(text.length, start + step(text.length - start))
  const max = Math.min(text.length, end + 8)
  for (let i = end; i < max; i++) {
    if (SNAP.test(text[i] ?? "")) return i + 1
  }
  return end
}

export class PacedTextController implements ReactiveController {
  #host: ReactiveControllerHost
  #target = ""
  #shown = ""
  #live = false
  #timeout: ReturnType<typeof setTimeout> | undefined

  constructor(host: ReactiveControllerHost) {
    this.#host = host
    host.addController(this)
  }

  /** Currently visible text (the template renders this value). */
  get value(): string {
    return this.#shown
  }

  /** Updates the target text; decides instant sync vs paced catch-up. */
  set(target: string, live: boolean) {
    this.#target = target
    this.#live = live
    if (!live || !target.startsWith(this.#shown) || target.length < this.#shown.length) {
      this.#sync(target)
      return
    }
    if (target.length - this.#shown.length <= IMMEDIATE) {
      this.#sync(target)
      return
    }
    if (this.#timeout) return
    this.#timeout = setTimeout(() => this.#run(), PACE_MS)
  }

  #sync(text: string) {
    this.#clear()
    if (this.#shown === text) return
    this.#shown = text
    this.#host.requestUpdate()
  }

  #run() {
    this.#timeout = undefined
    const text = this.#target
    if (!this.#live || !text.startsWith(this.#shown) || text.length <= this.#shown.length) {
      this.#sync(text)
      return
    }
    if (text.length - this.#shown.length <= IMMEDIATE) {
      this.#sync(text)
      return
    }
    const end = next(text, this.#shown.length)
    this.#shown = text.slice(0, end)
    this.#host.requestUpdate()
    if (end < text.length) this.#timeout = setTimeout(() => this.#run(), PACE_MS)
  }

  #clear() {
    if (!this.#timeout) return
    clearTimeout(this.#timeout)
    this.#timeout = undefined
  }

  hostDisconnected() {
    this.#clear()
  }

  /** Element reconnected (moved in the DOM): resumes an interrupted catch-up. */
  hostReconnected() {
    if (this.#live && this.#shown !== this.#target && !this.#timeout) {
      this.#timeout = setTimeout(() => this.#run(), PACE_MS)
    }
  }
}
