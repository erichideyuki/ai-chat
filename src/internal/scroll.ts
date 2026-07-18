/**
 * ScrollAnchorController — anchors the scroller to the bottom while content
 * grows (streaming), releases when the user scrolls up and re-anchors when
 * they return to the bottom. opencode pattern (scrollEndThreshold = 80).
 *
 * Programmatic pins are identified by their expected POSITION (not a time
 * window): a scroll event whose scrollTop matches the pin is an echo and is
 * ignored; anything else is a user gesture — even mid pin burst. Upward
 * `wheel` releases the anchor immediately (it never fires for programmatic
 * scrolls, so there are no false positives).
 */
import type { ReactiveController, ReactiveControllerHost } from "lit"

const BOTTOM_THRESHOLD = 80

export class ScrollAnchorController implements ReactiveController {
  #host: ReactiveControllerHost
  #scroller: HTMLElement | null = null
  #observer: ResizeObserver | null = null
  #anchored = true
  #overflowing = false
  /** Expected scrollTop of the last programmatic pin; -1 = none pending. */
  #expectedTop = -1
  /** Programmatic smooth scroll in flight: intermediate events must not unanchor. */
  #smoothing = false

  constructor(host: ReactiveControllerHost) {
    this.#host = host
    host.addController(this)
  }

  /** true when the user scrolled away from the bottom and there is overflow. */
  get showJump(): boolean {
    return this.#overflowing && !this.#anchored
  }

  get anchored(): boolean {
    return this.#anchored
  }

  /** Attaches the scroller/content pair (called from the host firstUpdated). */
  attach(scroller: HTMLElement, content: HTMLElement) {
    this.detach()
    this.#scroller = scroller
    scroller.addEventListener("scroll", this.#onScroll, { passive: true })
    scroller.addEventListener("wheel", this.#onWheel, { passive: true })
    scroller.addEventListener("touchmove", this.#onGesture, { passive: true })
    this.#observer = new ResizeObserver(() => this.#onResize())
    this.#observer.observe(content)
    this.#observer.observe(scroller)
    this.#onResize()
  }

  detach() {
    const scroller = this.#scroller
    if (scroller) {
      scroller.removeEventListener("scroll", this.#onScroll)
      scroller.removeEventListener("wheel", this.#onWheel)
      scroller.removeEventListener("touchmove", this.#onGesture)
    }
    this.#observer?.disconnect()
    this.#observer = null
    this.#scroller = null
  }

  scrollToBottom(behavior: ScrollBehavior = "auto") {
    const scroller = this.#scroller
    if (!scroller) return
    this.#setAnchored(true)
    const reduced =
      typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches
    const top = scroller.scrollHeight - scroller.clientHeight
    if (behavior === "smooth" && !reduced) {
      // intermediate animation events must not unanchor (see #onScroll)
      this.#smoothing = true
      scroller.scrollTo({ top, behavior: "smooth" })
    } else {
      this.#pin(top)
    }
  }

  #distanceFromBottom(scroller: HTMLElement) {
    return scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight
  }

  #onWheel = (event: WheelEvent) => {
    if (event.deltaY < 0) {
      this.#smoothing = false // a user gesture cancels the in-flight smooth scroll
      this.#setAnchored(false)
    }
  }

  #onGesture = () => {
    const scroller = this.#scroller
    if (!scroller) return
    if (this.#distanceFromBottom(scroller) > BOTTOM_THRESHOLD) this.#setAnchored(false)
  }

  #onScroll = () => {
    const scroller = this.#scroller
    if (!scroller) return
    // echo of our own pin? consume and ignore
    if (this.#expectedTop >= 0 && Math.abs(scroller.scrollTop - this.#expectedTop) <= 1) {
      this.#expectedTop = -1
      return
    }
    this.#expectedTop = -1
    const atBottom = this.#distanceFromBottom(scroller) <= BOTTOM_THRESHOLD
    // programmatic smooth animation in flight: only the ARRIVAL event matters
    if (this.#smoothing) {
      if (atBottom) this.#smoothing = false
      return
    }
    this.#setAnchored(atBottom)
  }

  #onResize() {
    const scroller = this.#scroller
    if (!scroller) return
    const overflowing = scroller.scrollHeight > scroller.clientHeight + 1
    if (overflowing !== this.#overflowing) {
      this.#overflowing = overflowing
      this.#host.requestUpdate()
    }
    // Synchronous pin before paint: no visible lag, no fighting the stream.
    if (this.#anchored) this.#pin(scroller.scrollHeight - scroller.clientHeight)
  }

  #pin(top: number) {
    const scroller = this.#scroller
    if (!scroller) return
    if (Math.abs(scroller.scrollTop - top) <= 1) return
    this.#expectedTop = top
    scroller.scrollTop = top
  }

  #setAnchored(anchored: boolean) {
    if (anchored === this.#anchored) return
    this.#anchored = anchored
    this.#host.requestUpdate()
  }

  hostDisconnected() {
    this.detach()
  }
}
