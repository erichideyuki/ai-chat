/**
 * Inline graphics (raw <svg> markup in assistant markdown) — streaming helpers.
 *
 * An LLM delivers a chart/diagram as text: an <svg> streamed over many deltas.
 * Rendering the half-received markup flickers (shapes popping in one by one, a
 * default 300x150 empty viewport before viewBox arrives, half-parsed
 * attributes), so while the live tail contains an unclosed <svg> the fragment
 * is withheld from the projection (the renderer shows a pending skeleton
 * instead) and the graphic lands atomically when the closing tag arrives.
 * The paced typewriter fast-forwards through the region: markup is not prose —
 * revealing it char-by-char would freeze the visible text for seconds on a
 * multi-KB graphic.
 *
 * The scanner is heuristic by design (it runs per paced tick over plain text):
 * backtick parity approximates "inside an inline code span", which covers the
 * common `<svg>` mention in prose. Failure modes are transient — a withheld
 * tail re-renders correctly once the block completes ("full" mode never holds).
 */

import { fenceRegistryVersion, specialFenceLanguagePattern } from "./renderers.js"

const TOKEN = /<svg\b|<\/svg\s*>/gi

/**
 * Raw tag at the live tail that may still become a graphic: an <img …> missing
 * its ">" (rendering it would fire bogus network requests on every token), or
 * a "<" run still short of spelling <svg/<img.
 */
const PARTIAL_TAG_TAIL = /<img\b[^<>]*$|<(?:s(?:v(?:g)?)?|i(?:m(?:g)?)?)?$/i

/** Crude inline-code guard: odd number of backticks before = inside a span. */
function inCodeSpan(text: string, index: number): boolean {
  let count = 0
  for (let i = 0; i < index; i++) if (text[i] === "`") count++
  return count % 2 === 1
}

export interface SvgScan {
  /** Closed `<svg>…</svg>` regions as [start, end) index pairs, in order. */
  closed: Array<[number, number]>
  /** Index of the first `<svg` still unclosed at the end of the text, or -1. */
  openStart: number
}

export function scanSvg(text: string): SvgScan {
  const closed: Array<[number, number]> = []
  let openStart = -1
  let depth = 0
  let backticks = 0
  let scanned = 0
  TOKEN.lastIndex = 0
  for (let match = TOKEN.exec(text); match; match = TOKEN.exec(text)) {
    // incremental backtick parity up to this match (single pass overall)
    for (let i = scanned; i < match.index; i++) if (text[i] === "`") backticks++
    scanned = match.index
    if (backticks % 2 === 1) continue
    if (match[0][1] === "/") {
      if (depth === 0) continue // stray close — ignore
      depth--
      if (depth === 0) {
        closed.push([openStart, match.index + match[0].length])
        openStart = -1
      }
    } else {
      if (depth === 0) openStart = match.index
      depth++
    }
  }
  return { closed, openStart: depth > 0 ? openStart : -1 }
}

export interface GraphicHold {
  /** Text safe to render now (unfinished graphic markup removed). */
  text: string
  /** true when an unclosed <svg> was withheld (render a skeleton in place). */
  pending: boolean
}

/**
 * Removes an unfinished trailing graphic from live text: an unclosed <svg>
 * region (skeleton shown until it closes) or a partial raw <svg>/<img> tag
 * still being spelled out (just chopped — resolves within a few tokens).
 */
export function stripPendingGraphic(text: string): GraphicHold {
  const { openStart } = scanSvg(text)
  if (openStart >= 0) return { text: text.slice(0, openStart), pending: true }
  const tail = text.match(PARTIAL_TAG_TAIL)
  if (tail?.index !== undefined && !inCodeSpan(text, tail.index))
    return { text: text.slice(0, tail.index), pending: false }
  return { text, pending: false }
}

let cachedFenceRegex: RegExp | undefined
let cachedFenceRegexVersion = -1

/**
 * ```lang / ~~~lang fence opener for a SPECIAL language (```chart, plus any
 * host-registered renderer language — see markdown/renderers.ts). Rebuilt
 * only when the registry actually changes (this runs on every paced tick
 * while text is revealing, so it stays memoized rather than rebuilding a
 * RegExp 60×/sec).
 */
function specialFenceOpenRegex(): RegExp {
  const version = fenceRegistryVersion()
  if (cachedFenceRegexVersion !== version) {
    cachedFenceRegex = new RegExp(
      `^[ \\t]{0,3}(\`{3,}|~{3,})[ \\t]*(?:${specialFenceLanguagePattern()})\\b[^\\n]*\\n?`,
      "gim",
    )
    cachedFenceRegexVersion = version
  }
  return cachedFenceRegex!
}

/**
 * Regions occupied by SPECIAL fences (```chart and any host-registered
 * renderer language, e.g. ```mermaid — their body is data/diagram source, not
 * prose, same non-prose treatment as <svg> markup). Returns closed [start,
 * end) pairs plus the start of a still-open fence, if any.
 */
export function scanSpecialFences(text: string): SvgScan {
  const closed: Array<[number, number]> = []
  let openStart = -1
  const re = specialFenceOpenRegex()
  re.lastIndex = 0
  for (let match = re.exec(text); match; match = re.exec(text)) {
    const mark = match[1]!
    const bodyStart = match.index + match[0].length
    const closeRe = new RegExp(`^[ \\t]{0,3}${mark[0]}{${mark.length},}[ \\t]*$`, "m")
    const closeAt = closeRe.exec(text.slice(bodyStart))
    if (!closeAt) {
      openStart = match.index
      break
    }
    let stop = bodyStart + closeAt.index + closeAt[0].length
    if (text[stop] === "\r") stop++
    if (text[stop] === "\n") stop++
    closed.push([match.index, stop])
    re.lastIndex = stop
  }
  return { closed, openStart }
}

/**
 * Paced-reveal hook: when the reveal cursor lands inside an <svg> region or a
 * special fence (```chart, ```mermaid, …), jump past the markup — to the
 * region end, or to everything received so far while the region is still
 * open (a skeleton is on screen; there is nothing to "type"). Cursor at or
 * before the region start is untouched, so the text leading up to a graphic
 * still types at the configured pace.
 */
export function fastForwardGraphic(text: string, end: number): number {
  let result = end
  for (const scan of [scanSvg(text), scanSpecialFences(text)]) {
    for (const [start, stop] of scan.closed) if (result > start && result < stop) result = stop
    if (scan.openStart >= 0 && result > scan.openStart) result = text.length
  }
  return result
}
