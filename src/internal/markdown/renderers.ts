/**
 * Fence renderer registry — lets a HOST teach the component extra fenced-code
 * dialects (Mermaid, PlantUML, Graphviz…) WITHOUT the library ever bundling
 * or fetching those tools itself. The host loads its renderer however it
 * wants (npm dependency, dynamic CDN import, its own bundle) and registers a
 * function; assistant-chat only ever holds that reference.
 *
 * A fence in a registered language is pulled out as its own block (same
 * treatment as ```chart — see markdown/stream.ts) and mounted into
 * <assistant-chat-fence>, which awaits the renderer and sanitizes its output
 * through the same DOMPurify config as the rest of the markdown pipeline. No
 * renderer registered, a thrown error, or a declined (null) result all fall
 * back to a regular highlighted code block — the fence never breaks the chat.
 */
import { isChartLanguage } from "../chart/spec.js"

export interface FenceRenderContext {
  language: string
}

export interface FenceRenderResult {
  /** Run through the SAME sanitizer as the rest of the markdown (html+svg+svgFilters profiles). */
  html: string
}

/**
 * `source` is always the COMPLETE fence body — never a streaming partial (the
 * block stays a pending skeleton until the fence closes). Return `null` to
 * decline (falls back to a highlighted code block).
 */
export type FenceRenderer = (
  source: string,
  ctx: FenceRenderContext,
) => FenceRenderResult | null | Promise<FenceRenderResult | null>

const renderers = new Map<string, FenceRenderer>()
let version = 0

function normalize(language: string): string {
  return language.trim().toLowerCase()
}

/** Registers (or replaces) the renderer for a fence language, e.g. `"mermaid"`. */
export function registerFenceRenderer(language: string, renderer: FenceRenderer): void {
  renderers.set(normalize(language), renderer)
  version++
}

export function unregisterFenceRenderer(language: string): void {
  if (renderers.delete(normalize(language))) version++
}

export function fenceRendererFor(language: string | undefined): FenceRenderer | undefined {
  return language ? renderers.get(normalize(language)) : undefined
}

export function hasFenceRenderer(language: string | undefined): boolean {
  return fenceRendererFor(language) !== undefined
}

/** `"chart"` (built-in) plus every host-registered language. */
export function isSpecialFenceLanguage(language: string | undefined): boolean {
  return isChartLanguage(language) || hasFenceRenderer(language)
}

/** Bumped on every register/unregister — lets callers memoize derived regexes. */
export function fenceRegistryVersion(): number {
  return version
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

let cachedPattern = ""
let cachedPatternVersion = -1

/** Regex alternation of every special language (e.g. `"chart|mermaid"`), memoized. */
export function specialFenceLanguagePattern(): string {
  if (cachedPatternVersion !== version) {
    cachedPattern = ["chart", ...Array.from(renderers.keys())].map(escapeRegExp).join("|")
    cachedPatternVersion = version
  }
  return cachedPattern
}
