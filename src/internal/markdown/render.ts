/**
 * Markdown block rendering: marked → DOMPurify → citation decoration → LRU cache.
 *
 * Sanitizer config ported from opencode/session-ui/markdown-cache.tsx: <style>
 * forbidden, svg/path allowed, hook forcing rel="noopener noreferrer" on
 * target=_blank. Complete blocks render ONCE for the life of the conversation
 * (cache hit requires raw + citeKey equality), which keeps the strings passed
 * to unsafeHTML stable — only the trailing live block re-renders per token.
 */
import DOMPurify from "dompurify"
import hljs from "highlight.js/lib/common"
import { marked, type Tokens } from "marked"
import type { Citation } from "../../types.js"
import { heal, type Block } from "./stream.js"

const SANITIZE_CONFIG = {
  USE_PROFILES: { html: true },
  SANITIZE_NAMED_PROPS: true,
  FORBID_TAGS: ["style"],
  FORBID_CONTENTS: ["style", "script"],
  ADD_TAGS: ["svg", "path"],
  ADD_ATTR: ["d", "viewBox", "preserveAspectRatio", "xmlns", "target"],
}

let hooked = false
function ensureHook() {
  if (hooked || typeof window === "undefined" || !DOMPurify.isSupported) return
  hooked = true
  DOMPurify.addHook("afterSanitizeAttributes", (node) => {
    if (!(node instanceof HTMLAnchorElement)) return
    if (node.target !== "_blank") return
    const rel = node.getAttribute("rel") ?? ""
    const set = new Set(rel.split(/\s+/).filter(Boolean))
    set.add("noopener")
    set.add("noreferrer")
    node.setAttribute("rel", Array.from(set).join(" "))
  })
}

function sanitize(html: string): string {
  if (!DOMPurify.isSupported) return ""
  ensureHook()
  return DOMPurify.sanitize(html, SANITIZE_CONFIG)
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}

/**
 * Code block → HTML with syntax highlight (highlight.js, synchronous).
 * Used both by fences inside complete markdown (marked renderer) and by live
 * "code" blocks during streaming. Unknown/absent language falls back to
 * escaped text (no auto-detect: expensive and noisy).
 */
function renderCodeHtml(src: string, language?: string): string {
  const lang = language?.trim().split(/\s+/, 1)[0] || undefined
  let body: string
  if (lang && hljs.getLanguage(lang)) {
    try {
      body = hljs.highlight(src, { language: lang, ignoreIllegals: true }).value
    } catch {
      body = escapeHtml(src)
    }
  } else {
    body = escapeHtml(src)
  }
  const attr = lang ? ` data-language="${escapeHtml(lang)}"` : ""
  return `<pre${attr}><code class="hljs">${body}</code></pre>`
}

let markedConfigured = false
function ensureMarked() {
  if (markedConfigured) return
  markedConfigured = true
  marked.use({
    renderer: {
      code({ text, lang }: Tokens.Code): string {
        return renderCodeHtml(text, lang)
      },
    },
  })
}

/** Numbered citation (message-level aggregate index) ready for the marker pass. */
export interface NumberedCitation {
  citation: Citation
  /** 1-based, stable within the message. */
  index: number
}

/**
 * Decorates marker literals (`citation.marker`, e.g. "[1]") in the sanitized
 * fragment. Exact-literal matching over text nodes — never offsets, which do
 * not survive the markdown→HTML projection. Skips pre/code/a/sup. A partial
 * marker at the stream tail ("[1") simply does not match and stays plain text
 * until complete.
 */
function decorateMarkers(root: HTMLElement, citations: NumberedCitation[], citationLabel: string) {
  const marked = citations.filter((c) => c.citation.marker)
  if (marked.length === 0) return

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement
      if (!parent) return NodeFilter.FILTER_REJECT
      if (parent.closest("pre, code, a, sup[data-citation-id]")) return NodeFilter.FILTER_REJECT
      return NodeFilter.FILTER_ACCEPT
    },
  })
  const textNodes: Text[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) textNodes.push(node as Text)

  for (const textNode of textNodes) {
    const value = textNode.nodeValue ?? ""
    type Hit = { start: number; end: number; cite: NumberedCitation }
    const hits: Hit[] = []
    for (const cite of marked) {
      const literal = cite.citation.marker!
      let from = 0
      for (;;) {
        const at = value.indexOf(literal, from)
        if (at < 0) break
        hits.push({ start: at, end: at + literal.length, cite })
        from = at + literal.length
      }
    }
    if (hits.length === 0) continue
    hits.sort((a, b) => a.start - b.start)

    const fragment = document.createDocumentFragment()
    let cursor = 0
    for (const hit of hits) {
      if (hit.start < cursor) continue // overlap (nested markers) — skip
      if (hit.start > cursor) fragment.appendChild(document.createTextNode(value.slice(cursor, hit.start)))
      const { citation, index } = hit.cite
      const sup = document.createElement("sup")
      sup.setAttribute("data-citation-id", citation.id)
      const link = document.createElement("a")
      link.setAttribute("role", "link")
      link.setAttribute("tabindex", "0")
      link.setAttribute("data-citation-id", citation.id)
      link.setAttribute("aria-label", `${citationLabel} ${index}: ${citation.title ?? citation.url ?? citation.id}`)
      link.textContent = String(index)
      sup.appendChild(link)
      fragment.appendChild(sup)
      cursor = hit.end
    }
    if (cursor < value.length) fragment.appendChild(document.createTextNode(value.slice(cursor)))
    textNode.replaceWith(fragment)
  }
}

// ---- LRU cache shared across instances ----

interface CacheEntry {
  raw: string
  citeKey: string
  html: string
}

const CACHE_MAX = 200
const cache = new Map<string, CacheEntry>()

function touchCache(key: string, entry: CacheEntry) {
  cache.delete(key)
  cache.set(key, entry)
  if (cache.size <= CACHE_MAX) return
  const first = cache.keys().next().value
  if (first !== undefined) cache.delete(first)
}

export function citeKeyOf(citations: NumberedCitation[], citationLabel: string): string {
  if (citations.length === 0) return ""
  // citationLabel is part of the key: it is interpolated into the cached HTML aria-label
  return (
    citations
      .map((c) => `${c.citation.id}\u0000${c.citation.marker ?? ""}\u0000${c.index}`)
      .join("\u0001") + `\u0002${citationLabel}`
  )
}

/**
 * Renders a block to sanitized HTML (a cache-stable string).
 * `uid` identifies the message/part pair (cache key across re-renders).
 */
export function renderBlock(
  uid: string,
  index: number,
  block: Block,
  citations: NumberedCitation[],
  citationLabel: string,
): string {
  const citeKey = block.mode === "code" ? "" : citeKeyOf(citations, citationLabel)
  const key = `${uid}:${index}:${block.mode}`
  const hit = cache.get(key)
  if (hit && hit.raw === block.raw && hit.citeKey === citeKey) {
    touchCache(key, hit)
    return hit.html
  }

  let html: string
  if (block.mode === "code") {
    // Fence (complete or open): direct highlight, no marked — no healing.
    html = renderCodeHtml(block.src, block.language)
  } else {
    ensureMarked()
    const src = block.mode === "live" ? heal(block.raw) : block.src
    const parsed = marked.parse(src, { async: false })
    html = sanitize(parsed)
    if (citations.some((c) => c.citation.marker)) {
      const template = document.createElement("template")
      template.innerHTML = html
      const holder = document.createElement("div")
      holder.appendChild(template.content)
      decorateMarkers(holder, citations, citationLabel)
      html = holder.innerHTML
    }
  }

  touchCache(key, { raw: block.raw, citeKey, html })
  return html
}
