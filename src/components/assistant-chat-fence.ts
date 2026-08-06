/**
 * <assistant-chat-fence> — renders a fenced code block through a
 * HOST-REGISTERED renderer (see internal/markdown/renderers.ts, e.g.
 * Mermaid). INTERNAL element (not documented as public API), mounted by
 * <assistant-chat-markdown> once a fence in a registered language closes.
 *
 * `source` is always the COMPLETE fence body — the parent keeps the block a
 * pending skeleton while the fence is still open. The render itself is async
 * (a host renderer may dynamically import its tool on first use), so this
 * element owns pending/ready/fallback states plus a small module-level cache
 * keyed by language+source, so revisiting the same diagram (re-render,
 * scroll, remount) does not re-invoke the renderer. No renderer registered, a
 * thrown error, or a declined (`null`) result all fall back to a plain
 * highlighted code block — same "never break the chat" stance as an invalid
 * ```chart spec.
 */
import { css, html, LitElement, type PropertyValues } from "lit"
import { unsafeHTML } from "lit/directives/unsafe-html.js"
import { fenceRendererFor } from "../internal/markdown/renderers.js"
import { renderCodeHtml, sanitizeFenceOutput } from "../internal/markdown/render.js"

interface CacheEntry {
  status: "ready" | "fallback"
  html: string
}

const CACHE_MAX = 50
const cache = new Map<string, CacheEntry>()

function cacheKey(language: string, source: string): string {
  return `${language}\u0000${source}`
}

function touchCache(key: string, entry: CacheEntry) {
  cache.delete(key)
  cache.set(key, entry)
  if (cache.size <= CACHE_MAX) return
  const first = cache.keys().next().value
  if (first !== undefined) cache.delete(first)
}

export class AssistantChatFence extends LitElement {
  static override properties = {
    language: { attribute: false },
    source: { attribute: false },
  }

  declare language: string
  declare source: string

  #state: CacheEntry | { status: "pending" } = { status: "pending" }
  #key = ""

  constructor() {
    super()
    this.language = ""
    this.source = ""
  }

  protected override willUpdate(changed: PropertyValues) {
    if (changed.has("language") || changed.has("source")) this.#run()
  }

  #run() {
    const key = cacheKey(this.language, this.source)
    if (key === this.#key) return
    this.#key = key

    const cached = cache.get(key)
    if (cached) {
      this.#state = cached
      return
    }

    const renderer = fenceRendererFor(this.language)
    if (!renderer) {
      this.#fallback(key)
      return
    }

    this.#state = { status: "pending" }
    // wrapping in an already-resolved Promise also catches a SYNCHRONOUS
    // throw from the renderer, not just a rejected async one
    Promise.resolve()
      .then(() => renderer(this.source, { language: this.language }))
      .then((result) => {
        if (this.#key !== key) return // superseded by a newer language/source
        if (!result || typeof result.html !== "string") {
          this.#fallback(key)
          return
        }
        const entry: CacheEntry = { status: "ready", html: sanitizeFenceOutput(result.html) }
        touchCache(key, entry)
        this.#state = entry
        this.requestUpdate()
      })
      .catch(() => {
        if (this.#key === key) this.#fallback(key)
      })
  }

  #fallback(key: string) {
    const entry: CacheEntry = { status: "fallback", html: renderCodeHtml(this.source, this.language) }
    touchCache(key, entry)
    this.#state = entry
    this.requestUpdate()
  }

  protected override render() {
    const state = this.#state
    if (state.status === "pending") return html`<div class="pending" aria-hidden="true"></div>`
    if (state.status === "fallback") return html`<div class="fallback">${unsafeHTML(state.html)}</div>`
    return html`<div class="content">${unsafeHTML(state.html)}</div>`
  }

  static override styles = css`
    :host {
      display: block;
    }
    .content {
      overflow-x: auto;
    }
    .content svg {
      max-width: 100%;
      height: auto;
      display: block;
    }
    .pending {
      height: 120px;
      max-width: 360px;
      border-radius: 6px;
      margin: 12px 0;
      background: color-mix(in srgb, var(--_text, currentColor) 7%, transparent);
      animation: fence-pending-pulse 1.4s ease-in-out infinite;
    }
    @keyframes fence-pending-pulse {
      50% {
        opacity: 0.4;
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .pending {
        animation: none;
      }
    }
    .fallback pre {
      background: var(--_code-bg, light-dark(#f6f8fa, #14161a));
      color: var(--_code-text, light-dark(#24292f, #d4d7dd));
      border: 1px solid var(--_border, light-dark(#e5e7eb, #33373e));
      border-radius: 6px;
      padding: 12px;
      font-size: 13px;
      margin: 0;
      overflow: auto;
      scrollbar-width: none;
    }
    .fallback pre::-webkit-scrollbar {
      display: none;
    }
    .fallback pre code {
      font-family: var(--_font-mono, ui-monospace, SFMono-Regular, Consolas, monospace);
      background: none;
      padding: 0;
      line-height: 1.5;
    }
  `
}
