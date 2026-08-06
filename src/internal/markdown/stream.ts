/**
 * Streaming markdown decomposition, ported from
 * opencode/packages/session-ui/src/components/markdown-stream.ts (MIT).
 *
 * - `stream(text, live)`: lexes with marked and partitions into complete
 *   blocks ("full"), code blocks ("code") and a trailing partial block
 *   ("live", healed with remend).
 * - `project(prev, text, live)`: fast path — when the text only grew inside an
 *   unclosed code fence, appends the suffix to the pending block with NO re-lex.
 * - `refs()`: reference-style link definitions (`[x]: url`) force a single
 *   "live" block so they are never split mid-stream.
 */
import { marked, type Tokens } from "marked"
import remend from "remend"
import { isSpecialFenceLanguage, specialFenceLanguagePattern } from "./renderers.js"

export type BlockMode = "full" | "live" | "code"

export type Block = {
  raw: string
  src: string
  mode: BlockMode
  language?: string
  complete?: boolean
}

export type Projection = {
  text: string
  blocks: Block[]
}

function refs(text: string) {
  if (!text.includes("]:")) return false
  return /^[ \t]{0,3}\[[^\]]+\]:[ \t]*(?:\S+|\r?\n[ \t]+\S+)/m.test(text)
}

function language(value: string | undefined) {
  return value?.trim().split(/\s+/, 1)[0] || undefined
}

/** Quick probe: does the text contain a special fence (```chart, a registered renderer language) at a line start? */
function hasSpecialFence(text: string): boolean {
  return new RegExp(
    `^[ \\t]{0,3}(?:\`{3,}|~{3,})[ \\t]*(?:${specialFenceLanguagePattern()})\\b`,
    "im",
  ).test(text)
}

/**
 * Static (non-live) decomposition: normally the whole text is ONE "full"
 * block (marked resolves reference links document-wide), but "special"
 * fences (```chart and any host-registered renderer language, e.g.
 * ```mermaid — see markdown/renderers.ts) must surface as their own "code"
 * blocks so the renderer can mount the matching element. Runs of ordinary
 * tokens stay merged into single "full" blocks; when the text uses
 * reference-link definitions the split is skipped entirely (same stance as
 * the live `refs()` rule) and the fence degrades to highlighted code.
 */
function staticBlocks(text: string): Block[] {
  if (!hasSpecialFence(text) || refs(text)) return [{ raw: text, src: text, mode: "full" }]
  const tokens = marked.lexer(text)
  const result: Block[] = []
  let buffer = ""
  const flush = () => {
    if (buffer === "") return
    result.push({ raw: buffer, src: buffer, mode: "full" })
    buffer = ""
  }
  for (const token of tokens) {
    const lang = token.type === "code" ? language((token as Tokens.Code).lang) : undefined
    if (token.type === "code" && isSpecialFenceLanguage(lang)) {
      flush()
      const code = token as Tokens.Code
      result.push({ raw: token.raw, src: code.text, mode: "code", language: lang, complete: true })
      continue
    }
    buffer += token.raw
  }
  flush()
  return result.length > 0 ? result : [{ raw: text, src: text, mode: "full" }]
}

/** Content of an open fence: everything after the first line (the ``` line). */
function openCode(raw: string) {
  const newline = raw.indexOf("\n")
  return newline < 0 ? "" : raw.slice(newline + 1)
}

/** Is the block fence still open? (last line is not a closing fence) */
function open(raw: string) {
  const match = raw.match(/^[ \t]{0,3}(`{3,}|~{3,})/)
  if (!match) return false
  const mark = match[1]
  if (!mark) return false
  const char = mark[0]
  const size = mark.length
  const last = raw.trimEnd().split("\n").at(-1)?.trim() ?? ""
  return !new RegExp(`^[\\t ]{0,3}${char}{${size},}[\\t ]*$`).test(last)
}

/** Does the newly arrived suffix close the pending block fence? */
function closesFence(raw: string, suffix: string) {
  const mark = raw.match(/^[ \t]{0,3}(`{3,}|~{3,})/)?.[1]
  if (!mark) return suffix.includes("```") || suffix.includes("~~~")
  return `${raw.slice(-(mark.length - 1))}${suffix}`.includes(mark)
}

/** Heals incomplete markdown (half-typed links/emphasis/fences) before parsing. */
export function heal(text: string) {
  return remend(text, { linkMode: "text-only" })
}

export function stream(text: string, live: boolean): Block[] {
  if (!live) return staticBlocks(text)
  if (refs(text)) return [{ raw: text, src: heal(text), mode: "live" }]
  const tokens = marked.lexer(text)
  const tail = tokens.findLastIndex((token) => token.type !== "space")
  if (tail < 0) return [{ raw: text, src: heal(text), mode: "live" }]
  const last = tokens[tail]
  if (!last) return [{ raw: text, src: heal(text), mode: "live" }]

  const result: Block[] = []
  for (let index = 0; index < tail; index++) {
    const token = tokens[index]
    if (!token || token.type === "space") continue
    let raw = token.raw
    while (tokens[index + 1]?.type === "space" && index + 1 < tail) raw += tokens[++index]!.raw
    if (token.type === "code") {
      const code = token as Tokens.Code
      result.push({ raw, src: code.text, mode: "code", language: language(code.lang), complete: true })
      continue
    }
    result.push({ raw, src: raw, mode: "full" })
  }

  const raw = tokens
    .slice(tail)
    .map((token) => token.raw)
    .join("")
  if (last.type !== "code") return [...result, { raw, src: heal(raw), mode: "live" }]

  const code = last as Tokens.Code
  if (!open(code.raw))
    return [...result, { raw, src: code.text, mode: "code", language: language(code.lang), complete: true }]
  return [...result, { raw, src: openCode(code.raw), mode: "code", language: language(code.lang) }]
}

export function project(previous: Projection | undefined, text: string, live: boolean): Projection {
  if (!live || !previous || !text.startsWith(previous.text)) return { text, blocks: stream(text, live) }
  const tail = previous.blocks.at(-1)
  const suffix = text.slice(previous.text.length)
  if (!suffix || tail?.mode !== "code" || tail.complete || closesFence(tail.raw, suffix))
    return { text, blocks: stream(text, live) }
  return {
    text,
    blocks: [
      ...previous.blocks.slice(0, -1),
      {
        ...tail,
        raw: tail.raw + suffix,
        src: tail.src + suffix,
      },
    ],
  }
}
