/**
 * PacedTextController — reveals streamed text at a configurable rate
 * (characters per second) as a Lit ReactiveController.
 *
 * Time-based, so the tick rate only affects smoothness, not speed: each tick
 * advances `shown` toward `target` by cps × elapsed seconds. It keeps ticking
 * until it catches up — even after the source turn completes — so the speed is
 * honored whether the host streams gradually or dumps the whole answer at once.
 * A cps at/above INSTANT_CPS (speed ~100) reveals immediately; backtracking (a
 * shorter target) snaps instantly.
 */
import type { ReactiveController, ReactiveControllerHost } from "lit"
import { INSTANT_CPS } from "./speed.js"

const TICK_MS = 1000 / 60 // ~60fps; wall-clock elapsed drives the amount, not this
const SNAP = /[\s.,!?;:)\]]/

/** Extend `end` up to a few chars to land on a word/punctuation boundary. */
function snap(text: string, end: number): number {
  const max = Math.min(text.length, end + 6)
  for (let i = end; i < max; i++) {
    if (SNAP.test(text[i] ?? "")) return i + 1
  }
  return end
}

export class PacedTextController implements ReactiveController {
  #host: ReactiveControllerHost
  #target = ""
  #shown = ""
  #cps = INSTANT_CPS
  #timeout: ReturnType<typeof setTimeout> | undefined
  #lastTick = 0
  #skip: ((text: string, end: number) => number) | undefined

  /**
   * `skip` may push the reveal end forward past non-prose regions (e.g. inline
   * <svg> markup, which paints as a graphic — typing through it would stall
   * the visible text). It must return an index ≥ `end` and ≤ `text.length`.
   */
  constructor(host: ReactiveControllerHost, skip?: (text: string, end: number) => number) {
    this.#host = host
    this.#skip = skip
    host.addController(this)
  }

  /** Currently visible text (the template renders this value). */
  get value(): string {
    return this.#shown
  }

  /** true while there is still buffered text left to reveal. */
  get revealing(): boolean {
    return this.#shown.length < this.#target.length
  }

  /** Update the target text and reveal rate; schedules paced catch-up. */
  set(target: string, cps: number) {
    this.#target = target
    this.#cps = cps
    // instant, backtrack, or already caught up → sync now
    if (
      cps >= INSTANT_CPS ||
      !target.startsWith(this.#shown) ||
      target.length <= this.#shown.length
    ) {
      this.#sync(target)
      return
    }
    if (!this.#timeout) {
      this.#lastTick = performance.now()
      this.#timeout = setTimeout(() => this.#run(), TICK_MS)
    }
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
    if (!text.startsWith(this.#shown) || text.length <= this.#shown.length) {
      this.#sync(text)
      return
    }
    const now = performance.now()
    const elapsed = now - this.#lastTick
    this.#lastTick = now
    const advance = Math.max(1, Math.round((this.#cps * elapsed) / 1000))
    let end = snap(text, Math.min(text.length, this.#shown.length + advance))
    if (this.#skip) end = Math.min(text.length, Math.max(end, this.#skip(text, end)))
    this.#shown = text.slice(0, end)
    this.#host.requestUpdate()
    if (this.#shown.length < text.length) this.#timeout = setTimeout(() => this.#run(), TICK_MS)
  }

  #clear() {
    if (!this.#timeout) return
    clearTimeout(this.#timeout)
    this.#timeout = undefined
  }

  hostDisconnected() {
    this.#clear()
  }

  /** Element reconnected (moved in the DOM): resumes an interrupted reveal. */
  hostReconnected() {
    if (this.revealing && !this.#timeout) {
      this.#lastTick = performance.now()
      this.#timeout = setTimeout(() => this.#run(), TICK_MS)
    }
  }
}
