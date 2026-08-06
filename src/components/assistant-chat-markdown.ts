/**
 * <assistant-chat-markdown> — renders markdown with streaming support.
 * INTERNAL element (not documented as public API).
 *
 * Per-update pipeline: pacing (PacedTextController) → block projection
 * (unclosed-fence fast path, no re-lex) → per-block render with LRU cache →
 * keyed repeat() + unsafeHTML (cache-stable strings ⇒ only the trailing live
 * block re-renders per token).
 */
import { css, html, LitElement, type PropertyValues } from "lit"
import { repeat } from "lit/directives/repeat.js"
import { unsafeHTML } from "lit/directives/unsafe-html.js"
import { PacedTextController } from "../internal/paced.js"
import { INSTANT_CPS } from "../internal/speed.js"
import { isChartLanguage, parseChartSpec, type ChartSpec } from "../internal/chart/spec.js"
import { fastForwardGraphic } from "../internal/markdown/graphics.js"
import { hasFenceRenderer } from "../internal/markdown/renderers.js"
import { project, type Projection } from "../internal/markdown/stream.js"
import { renderBlock, type NumberedCitation } from "../internal/markdown/render.js"
import type { Citation } from "../types.js"

let uidCounter = 0

/** Memoized ```chart parses (specs re-render often; JSON.parse only once). */
const specCache = new Map<string, ChartSpec | null>()
function cachedChartSpec(source: string): ChartSpec | null {
  const hit = specCache.get(source)
  if (hit !== undefined) {
    return hit
  }
  const spec = parseChartSpec(source)
  specCache.set(source, spec)
  if (specCache.size > 50) {
    const first = specCache.keys().next().value
    if (first !== undefined) specCache.delete(first)
  }
  return spec
}

export class AssistantChatMarkdown extends LitElement {
  static override properties = {
    text: { attribute: false },
    live: { type: Boolean },
    cps: { type: Number },
    citations: { attribute: false },
    citationLabel: { attribute: false },
    language: { attribute: false },
    messageId: { attribute: false },
    partId: { attribute: false },
  }

  /** Target text (markdown). Assigned by the root template and the delta fast path. */
  declare text: string
  /** true while the message is streaming (enables "live" blocks). */
  declare live: boolean
  /** Reveal rate (chars/sec); INSTANT_CPS = no typewriter. Set from the root's speed. */
  declare cps: number
  /** Numbered citations (message-level aggregate numbering, computed in the root). */
  declare citations: NumberedCitation[]
  declare citationLabel: string
  /** Resolved language (charts: number formatting + labels). */
  declare language: string | undefined
  /** Context stamped on chart download events. */
  declare messageId: string | undefined
  declare partId: string | undefined

  // the reveal cursor skips <svg> markup — it paints as a graphic, not prose
  #paced = new PacedTextController(this, fastForwardGraphic)
  #projection: Projection | undefined
  #uid = `md${++uidCounter}`

  constructor() {
    super()
    this.text = ""
    this.live = false
    this.cps = INSTANT_CPS
    this.citations = []
    this.citationLabel = "Fonte"
    this.language = undefined
    this.messageId = undefined
    this.partId = undefined
  }

  protected override willUpdate(changed: PropertyValues) {
    if (changed.has("text") || changed.has("cps")) {
      this.#paced.set(this.text ?? "", this.cps)
    }
  }

  #onCitationEvent = (event: Event) => {
    if (event instanceof KeyboardEvent && event.key !== "Enter" && event.key !== " ") return
    const target = event.composedPath()[0]
    if (!(target instanceof Element)) return
    const anchor = target.closest("a[data-citation-id]")
    if (!anchor) return
    const id = anchor.getAttribute("data-citation-id")
    const numbered = this.citations.find((c) => c.citation.id === id)
    if (!numbered) return
    event.preventDefault()
    this.dispatchEvent(
      new CustomEvent<Citation>("markdown-citation", {
        detail: numbered.citation,
        bubbles: true,
        composed: true,
      }),
    )
  }

  protected override render() {
    const shown = this.#paced.value
    // still typing → treat the tail as live so half-revealed markdown is healed
    const live = this.live || this.#paced.revealing
    this.#projection = project(this.#projection, shown, live)
    const blocks = this.#projection.blocks
    return html`
      <div
        class="markdown"
        aria-live="off"
        @click=${this.#onCitationEvent}
        @keydown=${this.#onCitationEvent}
      >
        ${repeat(
          blocks,
          (block, index) => {
            if (block.mode !== "code") return `${index}:${block.mode}`
            if (isChartLanguage(block.language)) return `${index}:${block.mode}:chart`
            if (hasFenceRenderer(block.language)) return `${index}:${block.mode}:fence:${block.language}`
            return `${index}:${block.mode}`
          },
          (block, index) => {
            // ```chart fences: open → skeleton; closed + valid JSON → the
            // interactive chart element; invalid → regular highlighted code.
            if (block.mode === "code" && isChartLanguage(block.language)) {
              if (!block.complete) {
                return html`<div class="block" data-mode="chart">
                  <div class="graphic-pending" aria-hidden="true"></div>
                </div>`
              }
              const spec = cachedChartSpec(block.src)
              if (spec) {
                return html`<div class="block" data-mode="chart">
                  <assistant-chat-chart
                    .spec=${spec}
                    .language=${this.language}
                    .messageId=${this.messageId}
                    .partId=${this.partId}
                  ></assistant-chat-chart>
                </div>`
              }
            }
            // fences in a HOST-REGISTERED language (e.g. ```mermaid): open →
            // skeleton; closed → <assistant-chat-fence> (async render, own
            // fallback-to-code-block on error/decline).
            if (block.mode === "code" && hasFenceRenderer(block.language)) {
              if (!block.complete) {
                return html`<div class="block" data-mode="fence">
                  <div class="graphic-pending" aria-hidden="true"></div>
                </div>`
              }
              return html`<div class="block" data-mode="fence">
                <assistant-chat-fence .language=${block.language} .source=${block.src}></assistant-chat-fence>
              </div>`
            }
            return html`<div class="block" data-mode=${block.mode}>
              ${unsafeHTML(renderBlock(this.#uid, index, block, this.citations, this.citationLabel))}
            </div>`
          },
        )}
      </div>
    `
  }

  static override styles = css`
    /* Metrics ported from opencode/session-ui/markdown.css */
    :host {
      display: block;
    }
    .markdown {
      min-width: 0;
      max-width: 100%;
      line-height: 160%;
      overflow-wrap: break-word;
    }
    .block {
      contain: content;
    }
    /* only the first/last block zero their outer margins (as in opencode) */
    .markdown > .block:first-child > *:first-child {
      margin-top: 0;
    }
    .markdown > .block:last-child > *:last-child {
      margin-bottom: 0;
    }
    .block h1 {
      font-size: 17px;
      font-weight: 600;
      margin: 28px 0 12px;
      line-height: 150%;
    }
    .block h2 {
      font-size: 15px;
      font-weight: 600;
      margin: 24px 0 10px;
      line-height: 150%;
    }
    .block h3 {
      font-size: 13px;
      font-weight: 500;
      margin: 20px 0 8px;
      line-height: 150%;
    }
    .block h4,
    .block h5,
    .block h6 {
      font-size: 13px;
      font-weight: 500;
      color: var(--_text-muted);
      margin: 20px 0 8px;
      line-height: 150%;
    }
    .block strong,
    .block b {
      font-weight: 500;
    }
    .block p {
      margin: 0 0 12px;
    }
    .block a {
      color: var(--_accent);
      text-decoration: none;
    }
    .block a:hover {
      text-decoration: underline;
      text-underline-offset: 2px;
    }
    .block ul,
    .block ol {
      margin: 8px 0 12px;
      padding-inline-start: 32px;
      list-style-position: outside;
    }
    .block ol {
      padding-inline-start: 2.25rem;
    }
    .block li {
      margin-bottom: 8px;
    }
    .block li::marker {
      color: var(--_text-muted);
    }
    .block li > ul,
    .block li > ol {
      margin: 0.25rem 0;
      padding-inline-start: 1rem;
    }
    .block li > ol {
      padding-inline-start: 1.75rem;
    }
    .block blockquote {
      border-inline-start: 1px solid var(--_border);
      margin: 1rem 0;
      padding-inline-start: 0.5rem;
      color: var(--_text-muted);
    }
    .block hr {
      border: none;
      height: 0;
      margin: 32px 0;
    }
    .block pre {
      background: var(--_code-bg);
      color: var(--_code-text);
      border: 1px solid var(--_border);
      border-radius: 6px;
      padding: 12px;
      font-size: 13px;
      margin: 12px 0 24px;
      overflow: auto;
      scrollbar-width: none;
    }
    .block pre::-webkit-scrollbar {
      display: none;
    }
    .block pre code {
      font-family: var(--_font-mono);
      background: none;
      padding: 0;
      line-height: 1.5;
    }
    .block :not(pre) > code {
      font-family: var(--_font-mono);
      font-weight: 500;
      padding: 2px 4px;
      border-radius: 4px;
      background: color-mix(in srgb, var(--_text) 8%, transparent);
    }
    .block table {
      width: 100%;
      border-collapse: collapse;
      margin: 16px 0;
      display: block;
      overflow-x: auto;
    }
    .block th,
    .block td {
      border-bottom: 1px solid var(--_border);
      padding: 12px;
      text-align: start;
      vertical-align: top;
    }
    .block th {
      font-weight: 500;
    }
    .block img {
      max-width: 100%;
      height: auto;
      border-radius: 4px;
      margin: 1.5rem 0;
      display: block;
    }
    /* inline graphics (raw <svg> in the answer) — responsive, theme-following */
    .block svg {
      max-width: 100%;
    }
    .block svg[viewBox] {
      height: auto;
    }
    /* no width attribute would mean 100% of the column — cap unsized graphics
       at a chat-friendly scale (authors keep control via width/height attrs) */
    .block svg:not([width]) {
      width: min(100%, 420px);
    }
    /* skeleton shown while an <svg> is still streaming (see graphics.ts) */
    .block .graphic-pending {
      height: 120px;
      max-width: 360px;
      border-radius: 6px;
      margin: 12px 0;
      background: color-mix(in srgb, var(--_text) 7%, transparent);
      animation: graphic-pending-pulse 1.4s ease-in-out infinite;
    }
    @keyframes graphic-pending-pulse {
      50% {
        opacity: 0.4;
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .block .graphic-pending {
        animation: none;
      }
    }

    /* ---- syntax highlight (highlight.js, github light/dark palette) ---- */
    .hljs-comment,
    .hljs-quote {
      color: light-dark(#6a737d, #8b949e);
    }
    .hljs-keyword,
    .hljs-selector-tag,
    .hljs-doctag,
    .hljs-template-tag,
    .hljs-deletion {
      color: light-dark(#d73a49, #ff7b72);
    }
    .hljs-string,
    .hljs-regexp,
    .hljs-addition,
    .hljs-symbol,
    .hljs-bullet,
    .hljs-link {
      color: light-dark(#032f62, #a5d6ff);
    }
    .hljs-number,
    .hljs-literal,
    .hljs-attr,
    .hljs-attribute,
    .hljs-variable,
    .hljs-template-variable,
    .hljs-property,
    .hljs-selector-attr,
    .hljs-selector-class,
    .hljs-selector-id,
    .hljs-selector-pseudo {
      color: light-dark(#005cc5, #79c0ff);
    }
    .hljs-title,
    .hljs-section {
      color: light-dark(#6f42c1, #d2a8ff);
    }
    .hljs-type,
    .hljs-built_in,
    .hljs-meta {
      color: light-dark(#e36209, #ffa657);
    }
    .hljs-name,
    .hljs-tag {
      color: light-dark(#22863a, #7ee787);
    }
    .hljs-emphasis {
      font-style: italic;
    }
    .hljs-strong {
      font-weight: 600;
    }
    /* inline citation chips */
    .block sup[data-citation-id] {
      line-height: 0;
    }
    .block sup[data-citation-id] a {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 1.4em;
      height: 1.4em;
      padding: 0 0.3em;
      margin: 0 0.1em;
      border-radius: 999px;
      background: color-mix(in srgb, var(--_accent) 14%, transparent);
      color: color-mix(in srgb, var(--_accent) 50%, transparent);
      font-size: 0.72em;
      font-weight: 600;
      text-decoration: none;
      cursor: pointer;
      vertical-align: baseline;
    }
    .block sup[data-citation-id] a:hover,
    .block sup[data-citation-id] a:focus-visible {
      background: color-mix(in srgb, var(--_accent) 24%, transparent);
    }
    .block sup[data-citation-id] a:focus-visible {
      outline: 2px solid color-mix(in srgb, var(--_accent) 50%, transparent);
      outline-offset: 1px;
    }
  `
}
