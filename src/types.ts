/**
 * Host-facing data vocabulary of assistant-chat.
 *
 * Streaming contract (dual channel, semantics ported from opencode):
 * - Snapshots (`el.messages = [...]`) are idempotent full replaces.
 * - Deltas (`el.appendDelta(...)`) are append-only, transient and DROPPABLE:
 *   any missed delta is healed by the next full snapshot.
 */

export type ChatRole = "user" | "assistant"

export type ChatStatus = "streaming" | "complete" | "error"

export interface ChatMessage {
  /** MUST sort lexicographically in creation order (e.g. `newId()`, ULID). */
  id: string
  role: ChatRole
  parts: ChatPart[]
  /** Absent = "complete". "streaming" enables pacing, shimmer and derives `busy`. */
  status?: ChatStatus
  /** Short text shown as an error card when `status === "error"`. */
  error?: string
  /** ms epoch; not displayed in v1 (reserved). */
  createdAt?: number
}

/** Open union — parts with an unknown type are ignored in v1 (v2 seam). */
export type ChatPart = TextPart | UnknownPart

export interface PartBase {
  /** Sortable within the message. */
  id: string
  type: string
}

export interface TextPart extends PartBase {
  type: "text"
  /** Markdown (snapshot value — the durable channel). */
  text: string
  citations?: Citation[]
}

export interface UnknownPart extends PartBase {
  [key: string]: unknown
}

export interface Citation {
  /** Stable key; the per-message footer dedupes by it. */
  id: string
  /** When present, the default click action opens it in a new tab. */
  url?: string
  /** Pill label; falls back to hostname(url), then id. */
  title?: string
  /** Tooltip. */
  snippet?: string
  /**
   * Exact literal to decorate inline in the rendered text, e.g. `"[1]"`.
   * Without a marker the citation only shows up in the "Sources" footer.
   */
  marker?: string
}

/** Live-channel payload (`appendDelta`). */
export interface TextDelta {
  messageId: string
  /** Omitted: targets the message's last `type:"text"` part. */
  partId?: string
  delta: string
}

// ---- event payloads ----

export interface ChatSendDetail {
  text: string
}

export interface ChatStopDetail {
  /** Assistant message streaming at the moment of the stop; null when unknown. */
  messageId: string | null
}

export interface ChatRewindDetail {
  messageId: string
}

export interface ChatCopyDetail {
  messageId: string
  text: string
  ok: boolean
}

export interface ChatCitationClickDetail {
  messageId: string
  partId: string
  citation: Citation
}

export type ChartDownloadFormat = "html" | "png" | "pdf"

/**
 * Cancelable: `preventDefault()` suppresses the built-in download and lets the
 * host produce/store the artifact itself. Every format reflects the chart's
 * CURRENT state (hidden legend entries stay out of the export).
 */
export interface ChatChartDownloadDetail {
  /** Absent when the chart renders outside the root list (defensive). */
  messageId?: string
  partId?: string
  format: ChartDownloadFormat
  spec: import("./internal/chart/spec.js").ChartSpec
  /** Legend entries toggled off (series indexes; slice indexes for pie). */
  hiddenEntries: number[]
  filename: string
}

export function isTextPart(part: ChatPart): part is TextPart {
  return part.type === "text" && typeof (part as TextPart).text === "string"
}
