/**
 * Runnable documentation for assistant-chat.
 *
 * Every live example is driven by a MOCKED fetch that answers with each
 * provider's real wire format (SSE), with delays — the host code shown is
 * exactly what you would write against the real API.
 */
import hljs from "highlight.js/lib/common"
import {
  anthropicStream,
  attachChatHost,
  openAIStream,
  pipeToReply,
  type AssistantChat,
} from "../src/index.js"

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

// ---------------------------------------------------------------------------
// Fetch mocks: return an SSE Response identical to the real API, with delays
// ---------------------------------------------------------------------------

function sseFromChunks(chunks: string[], paceMs: number, signal?: AbortSignal): Response {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      for (const chunk of chunks) {
        if (signal?.aborted) break
        controller.enqueue(encoder.encode(chunk))
        await sleep(paceMs + Math.random() * paceMs)
      }
      controller.close()
    },
  })
  return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } })
}

/** Mimics `POST /v1/chat/completions` with `stream: true`. */
function mockOpenAIFetch(prompt: string, signal?: AbortSignal): Promise<Response> {
  const answer =
    `**You said:** “${prompt}”\n\nI am a mock of the *Chat Completions* wire format ` +
    "(`data: {...}` per chunk, terminated by `data: [DONE]`).\n\n" +
    "```ts\nfor await (const ev of openAIStream(res)) console.log(ev)\n```"
  const chunks: string[] = [
    `data: ${JSON.stringify({ choices: [{ index: 0, delta: { role: "assistant", content: "" } }] })}\n\n`,
  ]
  for (const word of answer.split(/(?<=\s)/)) {
    chunks.push(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: word } }] })}\n\n`)
  }
  chunks.push(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\n`)
  chunks.push("data: [DONE]\n\n")
  return Promise.resolve(sseFromChunks(chunks, 24, signal))
}

/** Mimics `POST /v1/messages` with `stream: true` (includes citations_delta). */
function mockAnthropicFetch(prompt: string, signal?: AbortSignal): Promise<Response> {
  const answer =
    `**You said:** “${prompt}”\n\nI am a mock of the *Messages API* (named events: ` +
    "`message_start`, `content_block_delta`, `message_stop`). This answer carries a " +
    "`citations_delta` — check the **Sources** footer below."
  const event = (type: string, payload: object = {}) =>
    `event: ${type}\ndata: ${JSON.stringify({ type, ...payload })}\n\n`
  const chunks: string[] = [
    event("message_start", { message: { id: "msg_mock", role: "assistant" } }),
    event("content_block_start", { index: 0, content_block: { type: "text", text: "" } }),
  ]
  for (const word of answer.split(/(?<=\s)/)) {
    chunks.push(event("content_block_delta", { index: 0, delta: { type: "text_delta", text: word } }))
  }
  chunks.push(
    event("content_block_delta", {
      index: 0,
      delta: {
        type: "citations_delta",
        citation: {
          type: "web_search_result_location",
          url: "https://docs.anthropic.com/en/docs/build-with-claude/streaming",
          title: "Anthropic — Streaming Messages",
          cited_text: "Each stream uses named server-sent events…",
        },
      },
    }),
    event("message_delta", { delta: { stop_reason: "end_turn" } }),
    event("message_stop"),
  )
  return Promise.resolve(sseFromChunks(chunks, 24, signal))
}

// ---------------------------------------------------------------------------
// Page assembly: sections with prose + code + live example
// ---------------------------------------------------------------------------

const main = document.querySelector("#docs")!
const toc = document.querySelector("#toc")!

function section(id: string, title: string, proseHtml: string): HTMLElement {
  const el = document.createElement("section")
  el.id = id
  el.innerHTML = `<h2>${title}</h2>${proseHtml}`
  main.appendChild(el)
  const link = document.createElement("a")
  link.href = `#${id}`
  link.textContent = title
  toc.appendChild(link)
  return el
}

function code(parent: HTMLElement, source: string, language = "typescript") {
  const pre = document.createElement("pre")
  pre.className = "code"
  const codeEl = document.createElement("code")
  codeEl.innerHTML = hljs.highlight(source.trim(), { language }).value
  pre.appendChild(codeEl)
  parent.appendChild(pre)
}

function liveChat(parent: HTMLElement, hint: string, id?: string): AssistantChat {
  const wrap = document.createElement("div")
  wrap.className = "live"
  const chat = document.createElement("assistant-chat")
  if (id) chat.id = id
  wrap.appendChild(chat)
  parent.appendChild(wrap)
  const p = document.createElement("p")
  p.className = "hint"
  p.textContent = hint
  parent.appendChild(p)
  return chat
}

// ---- 1. Install & distribution ---------------------------------------------

const install = section(
  "install",
  "Install & distribution",
  `<p>From npm (<code>npm i assistant-chat</code>) with any bundler, or standalone with an import
  map — <code>npm run build</code> produces a publishable <code>dist/</code>:
  <code>assistant-chat.js</code> (self-contained ESM), <code>assistant-chat.min.js</code> (for
  no-bundler pages), type declarations and <code>custom-elements.json</code>. See
  <a href="/examples/standalone.html">examples/standalone.html</a>.</p>`,
)
code(
  install,
  `
<script type="importmap">
  { "imports": { "assistant-chat": "./assistant-chat.min.js" } }
</script>
<script type="module">
  import { attachChatHost } from "assistant-chat" // identical to the npm import
</script>
`,
  "xml",
)

// ---- 2. Quick start ---------------------------------------------------------

const quick = section(
  "quick-start",
  "Quick start",
  `<p>Importing the package registers <code>&lt;assistant-chat&gt;</code>. Wire any answer source
  with <code>attachChatHost</code>: it creates the user message and the assistant stub, hands
  you a <code>reply</code> handle, and handles stop/rewind. The component only renders — it
  never fetches.</p>`,
)
code(
  quick,
  `
import { attachChatHost } from "assistant-chat"

const chat = document.querySelector("assistant-chat")!

attachChatHost(chat, async ({ text, reply, signal }) => {
  // any source: fake model, fetch/SSE, WebSocket…
  for (const word of \`You said: \${text}\`.split(" ")) {
    reply.append(word + " ")
    await new Promise((r) => setTimeout(r, 40))
  }
  reply.done()
}, { onRewind: "truncate" })
`,
)
const quickChat = liveChat(quick, "Live: word-by-word echo (the code above, literally).")
attachChatHost(
  quickChat,
  async ({ text, reply }) => {
    for (const word of `You said: ${text}`.split(" ")) {
      reply.append(word + " ")
      await sleep(40)
    }
    reply.done()
  },
  { onRewind: "truncate" },
)

// ---- 3. Core protocol --------------------------------------------------------

const protocol = section(
  "protocol",
  "Core protocol (no sugar)",
  `<p>Under the hood there are exactly two inbound channels and intent events outbound.
  <strong>Snapshots</strong> (<code>chat.messages = [...]</code>) are idempotent full replaces;
  <strong>deltas</strong> (<code>chat.appendDelta(...)</code>) are append-only and droppable —
  any missed delta is healed by the next snapshot, so replays and reconnects are safe. Message
  and part ids must sort lexicographically in creation order (use <code>newId()</code>).</p>`,
)
code(
  protocol,
  `
// 1. start the turn: snapshot with an empty streaming assistant message
chat.messages = [
  { id: "m1", role: "user", parts: [{ id: "p1", type: "text", text: "hi" }] },
  { id: "m2", role: "assistant", status: "streaming",
    parts: [{ id: "p2", type: "text", text: "" }] },
]

// 2. stream tokens through the live channel (any rate; never re-renders the list)
chat.appendDelta({ messageId: "m2", partId: "p2", delta: "hello " })

// 3. finish: authoritative snapshot (full text + citations + status)
chat.messages = [ /* …same user msg… */,
  { id: "m2", role: "assistant", status: "complete",
    parts: [{ id: "p2", type: "text", text: fullText,
      citations: [{ id: "c1", title: "Source", url: "https://…", marker: "[1]" }] }] },
]
`,
)

// ---- 4. Events ---------------------------------------------------------------

section(
  "events",
  "Events",
  `<p>All events are <code>CustomEvent</code> with <code>bubbles: true, composed: true</code> —
  listen on the element from any framework.</p>
  <table class="api">
    <tr><th>Event</th><th>detail</th><th>Notes</th></tr>
    <tr><td><code>chat-send</code></td><td><code>{ text }</code></td><td>cancelable — <code>preventDefault()</code> keeps the draft</td></tr>
    <tr><td><code>chat-stop</code></td><td><code>{ messageId | null }</code></td><td>the composer button morphs into <strong>stop</strong> while streaming</td></tr>
    <tr><td><code>chat-rewind</code></td><td><code>{ messageId }</code></td><td>pure intent (user messages only) — the host mutates state; <code>rewind-message-id</code> dims <code>id &gt;= value</code></td></tr>
    <tr><td><code>chat-copy</code></td><td><code>{ messageId, text, ok }</code></td><td>informational — clipboard already written (raw markdown)</td></tr>
    <tr><td><code>chat-citation-click</code></td><td><code>{ messageId, partId, citation }</code></td><td>cancelable — default opens <code>citation.url</code></td></tr>
  </table>
  <p>Try it live: hover one of your messages above for <em>copy</em> and <em>rewind</em>; press
  the stop button mid-answer to keep the partial text.</p>`,
)

// ---- 5. OpenAI ----------------------------------------------------------------

const openai = section(
  "openai",
  "OpenAI pattern (Chat Completions)",
  `<p><code>openAIStream(res)</code> parses the streaming result of
  <code>POST /v1/chat/completions</code> (<code>stream: true</code>) — and of any
  <em>OpenAI-compatible</em> API. <strong>The fetch is yours</strong>: the adapter only works on
  top of the <code>Response</code> (headers, auth, proxies and error handling stay under your
  control). <code>pipeToReply</code> forwards the events to the <code>reply</code> handle and
  finishes the turn. <code>annotations.url_citation</code> entries become citations.</p>`,
)
code(
  openai,
  `
import { attachChatHost, openAIStream, pipeToReply } from "assistant-chat"

attachChatHost(chat, async ({ text, messages, reply, signal }) => {
  const res = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST",
    signal,
    headers: { "content-type": "application/json", authorization: \`Bearer \${KEY}\` },
    body: JSON.stringify({
      model: "gpt-4o-mini",
      stream: true,
      messages: messages.map((m) => ({
        role: m.role,
        content: m.parts.map((p) => (p.type === "text" ? p.text : "")).join(""),
      })),
    }),
  })
  await pipeToReply(openAIStream(res), reply)
})

// or, without the sugar, event by event:
for await (const ev of openAIStream(res)) {
  // { type: "text" | "citation" | "error" | "done", ... }
}
`,
)
const openaiChat = liveChat(
  openai,
  "Live: the fetch here is a mock answering the REAL Chat Completions wire format (data:/[DONE] chunks).",
)
attachChatHost(
  openaiChat,
  async ({ text, reply, signal }) => {
    const res = await mockOpenAIFetch(text, signal) // ← swap for your real fetch
    await pipeToReply(openAIStream(res), reply)
  },
  { onRewind: "truncate" },
)

// ---- 6. Anthropic ---------------------------------------------------------------

const anthropic = section(
  "anthropic",
  "Anthropic pattern (Messages API)",
  `<p><code>anthropicStream(res)</code> parses the streaming result of
  <code>POST /v1/messages</code> (<code>stream: true</code>): named events
  (<code>content_block_delta</code>, <code>message_stop</code>…) — and, as a bonus,
  <code>citations_delta</code> automatically becomes a citation in the <em>Sources</em> footer
  via <code>pipeToReply</code>.</p>`,
)
code(
  anthropic,
  `
import { anthropicStream, attachChatHost, pipeToReply } from "assistant-chat"

attachChatHost(chat, async ({ text, messages, reply, signal }) => {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    signal,
    headers: {
      "content-type": "application/json",
      "x-api-key": KEY,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: "claude-sonnet-5",
      max_tokens: 1024,
      stream: true,
      messages: messages.map((m) => ({
        role: m.role,
        content: m.parts.map((p) => (p.type === "text" ? p.text : "")).join(""),
      })),
    }),
  })
  await pipeToReply(anthropicStream(res), reply)
})
`,
)
const anthropicChat = liveChat(
  anthropic,
  "Live: Messages API wire-format mock — note the “Sources” pill produced by a citations_delta.",
)
attachChatHost(
  anthropicChat,
  async ({ text, reply, signal }) => {
    const res = await mockAnthropicFetch(text, signal) // ← swap for your real fetch
    await pipeToReply(anthropicStream(res), reply)
  },
  { onRewind: "truncate" },
)

// ---- 7. Citations ----------------------------------------------------------------

const citations = section(
  "citations",
  "Citations",
  `<p>Citations are <strong>data on the text part</strong> (never a made-up markdown dialect):
  <code>{ id, url?, title?, snippet?, marker? }</code>. Every citation shows up in the
  <em>Sources</em> footer (deduped by <code>id</code>); when <code>marker</code> is set — an
  exact literal like <code>[1]</code> — the literal is decorated as an inline chip once it
  fully streams in (a partial <code>[1</code> stays plain text, so it is stream-safe).
  Clicking a chip or pill fires <code>chat-citation-click</code>.</p>`,
)
code(
  citations,
  `
reply.append("The spec defines two channels [1], healed markdown [2]…")
reply.setCitations([
  { id: "proto", title: "Dual-channel protocol", marker: "[1]" },
  { id: "heal", title: "remend — self-healing markdown",
    url: "https://www.npmjs.com/package/remend", marker: "[2]" },
])
reply.done()
`,
)
const citationsChat = liveChat(citations, "Live: inline chips [1] [2] + Sources footer, from plain data.")
attachChatHost(
  citationsChat,
  async ({ reply }) => {
    const answer =
      "Citations are plain data: the **Sources** footer lists every one [1], and exact literals " +
      "like the ones in this sentence become inline chips [2]."
    for (const word of answer.split(/(?<=\s)/)) {
      reply.append(word)
      await sleep(24)
    }
    reply.setCitations([
      { id: "footer", title: "Sources footer (deduped by id)", marker: "[1]" },
      { id: "chips", title: "Inline markers (stream-safe literals)", url: "https://github.com", marker: "[2]" },
    ])
    reply.done()
  },
  { onRewind: "truncate" },
)

// ---- 8. Theming: tokens & parts ---------------------------------------------------

const theming = section(
  "theming",
  "Theming: tokens & parts",
  `<p>The component paints <strong>no outer chrome</strong>: transparent background, no border,
  no own font/color — everything inherits from the page, and the internal
  <code>light-dark()</code> defaults follow the page's <code>color-scheme</code>. Fine-tune with
  CSS custom properties, or restyle structural nodes with <code>::part()</code>.</p>
  <table class="api">
    <tr><th>Token</th><th>Default</th></tr>
    <tr><td><code>--assistant-chat-text</code> / <code>--assistant-chat-accent</code></td><td><code>currentColor</code> (accent drives chips, pills and focus at 50% alpha)</td></tr>
    <tr><td><code>--assistant-chat-text-muted</code></td><td><code>#6b7280</code> / <code>#9aa0a6</code></td></tr>
    <tr><td><code>--assistant-chat-user-bubble-bg</code> (<code>-text</code>)</td><td><code>#e1e3e5</code> / <code>#262a31</code></td></tr>
    <tr><td><code>--assistant-chat-surface</code> · <code>--assistant-chat-border</code></td><td>composer box, pills</td></tr>
    <tr><td><code>--assistant-chat-code-bg</code> · <code>--assistant-chat-code-text</code></td><td>code blocks (highlight.js palette built in)</td></tr>
    <tr><td><code>--assistant-chat-danger</code> · <code>--assistant-chat-radius</code></td><td>error card · 10px</td></tr>
    <tr><td><code>--assistant-chat-gap</code> · <code>--assistant-chat-padding</code></td><td>24px (messages ↔ composer) · 16px (scroller padding)</td></tr>
    <tr><td><code>--assistant-chat-content-padding-inline</code></td><td>8px (extra inset of the message column)</td></tr>
    <tr><td><code>--assistant-chat-composer-backdrop</code></td><td><code>blur(16px)</code> frosted veil behind the sticky composer (<code>none</code> disables)</td></tr>
  </table>
  <p>Parts: <code>container</code> (the scroller), <code>content</code>,
  <code>user-message</code>, <code>agent-message</code>, <code>composer</code>,
  <code>composer-textarea</code>, <code>composer-button</code>, <code>citation</code>.</p>`,
)
code(
  theming,
  `
assistant-chat {
  --assistant-chat-accent: #7c3aed;
  --assistant-chat-user-bubble-bg: light-dark(#ede9fe, #3b2a63);
}
assistant-chat::part(user-message) { border-radius: 14px 14px 4px 14px; }
assistant-chat::part(composer)     { border-radius: 999px; }
`,
  "css",
)
const themedChat = liveChat(theming, "Live: this instance is styled from the PAGE with the CSS above.", "themed-chat")
attachChatHost(
  themedChat,
  async ({ text, reply }) => {
    const answer = `Purple accent, pill composer and asymmetric bubbles — all from **page CSS** (you said: ${text}).`
    for (const word of answer.split(/(?<=\s)/)) {
      reply.append(word)
      await sleep(24)
    }
    reply.done()
  },
  { onRewind: "truncate" },
)

// ---- 9. i18n -----------------------------------------------------------------------

const i18n = section(
  "i18n",
  "i18n",
  `<p>Built-in translations (<code>en</code>, <code>pt</code>, <code>es</code>, <code>fr</code>,
  <code>de</code>) resolved by the effective language — in order: the <code>language</code>
  property/attribute → Lit context (<code>setChatLanguage(lang, host?)</code>, inherited by every
  chat in the subtree) → the document (<code>&lt;html lang&gt;</code> / content-language meta) →
  <code>navigator.language</code>. Regions fall back to the base language
  (<code>pt-BR</code> → <code>pt</code>), then to <code>en</code>. This page has
  <code>&lt;html lang="en"&gt;</code> — which is why every chat here shows English strings.</p>`,
)
code(
  i18n,
  `
import { setChatLanguage, setChatTranslation } from "assistant-chat"

setChatLanguage("pt-BR")                    // whole page (Lit context)
chat.language = "es"                        // one instance (wins over context)
setChatTranslation("pt-br", {               // partial override / new locale
  emptyTitle: "Bora conversar?",
})
`,
)

// ---- 10. API reference ----------------------------------------------------------------

section(
  "api",
  "API reference",
  `<table class="api">
    <tr><th>Export</th><th>What it does</th></tr>
    <tr><td><code>AssistantChat</code> (<code>&lt;assistant-chat&gt;</code>)</td><td>props <code>messages</code>, <code>busy?</code> (derived by default), <code>rewindMessageId</code>, <code>language</code>, <code>no-copy</code>/<code>no-rewind</code>; methods <code>appendDelta()</code>, <code>scrollToBottom()</code>, <code>focusComposer()</code>, <code>setDraft()</code>; slots <code>empty</code>, <code>composer</code></td></tr>
    <tr><td><code>attachChatHost(el, onSend, opts)</code></td><td>host ↔ component glue: creates messages, exposes the <code>reply</code> handle (<code>append</code>/<code>setCitations</code>/<code>done</code>/<code>error</code> + <code>AbortSignal</code>), handles stop and <code>onRewind: "truncate"</code></td></tr>
    <tr><td><code>openAIStream(res)</code></td><td>AsyncGenerator of events from a Chat Completions stream (accepts <code>Response</code> or <code>ReadableStream</code>)</td></tr>
    <tr><td><code>anthropicStream(res)</code></td><td>same for the Messages API (includes <code>citations_delta</code>)</td></tr>
    <tr><td><code>pipeToReply(stream, reply)</code></td><td>drives the <code>reply</code> handle from either adapter</td></tr>
    <tr><td><code>readSseEvents(res)</code></td><td>generic SSE parser (<code>event:</code>/<code>data:</code> blocks) for other providers</td></tr>
    <tr><td><code>setChatLanguage / setChatTranslation / chatTranslations</code></td><td>i18n (see above)</td></tr>
    <tr><td><code>newId()</code></td><td>monotonic, lexicographically sortable id</td></tr>
  </table>
  <p>Full contract — data model, streaming pipeline, pacing, a11y, distribution — lives in the
  repository's <code>SPEC.md</code>. Unit tests for the adapters (SSE wire-format mocks):
  <code>npm test</code>.</p>`,
)
