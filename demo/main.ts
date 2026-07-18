/**
 * Demo: <assistant-chat> connected to a FAKE AI MODEL via attachChatHost.
 * No API calls — tokens come from scripted answers, sliced into irregular
 * chunks to simulate a real stream (SSE/fetch).
 */
import { attachChatHost, setChatLanguage, type Citation } from "../src/index.js"

const chat = document.querySelector("assistant-chat")!
const themeSelect = document.querySelector<HTMLSelectElement>("#theme")!
const speedSelect = document.querySelector<HTMLSelectElement>("#speed")!
const languageSelect = document.querySelector<HTMLSelectElement>("#language")!

// data-grid-style i18n: setChatLanguage publishes the language through Lit
// context on the body; with no selection the component resolves it on its own
// from the page's <html lang>
languageSelect.addEventListener("change", () => {
  setChatLanguage(languageSelect.value || document.documentElement.lang)
})

// theme belongs to the PAGE (the component follows the inherited color-scheme)
themeSelect.addEventListener("change", () => {
  const value = themeSelect.value
  document.documentElement.style.colorScheme = value === "auto" ? "light dark" : value
})

// speed is NATIVE: the component reveals the answer at this rate — the host
// just feeds text. Accepts "slow"/"normal"/"fast" or a number 0..100.
const applySpeed = () => (chat.speed = speedSelect.value)
speedSelect.addEventListener("change", applySpeed)
applySpeed()

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

/** Slices the text into irregular chunks (1 to 5 words), like a real stream. */
function* chunks(text: string): Generator<string> {
  const words = text.split(/(?<=\s)/)
  let i = 0
  while (i < words.length) {
    const size = 1 + Math.floor(Math.random() * 5)
    yield words.slice(i, i + size).join("")
    i += size
  }
}

interface FakeAnswer {
  match: RegExp
  text: string
  citations?: Citation[]
}

const ANSWERS: FakeAnswer[] = [
  {
    match: /streaming|stream/i,
    text: `## How streaming works here

The component **never calls an API** — the host pushes tokens through the live channel:

\`\`\`ts
const chat = document.querySelector("assistant-chat")!
chat.appendDelta({ messageId, partId, delta: "hello " })
\`\`\`

The protocol has **two channels** [1]:

1. **Snapshot** (\`chat.messages = [...]\`) — idempotent replace
2. **Delta** (\`appendDelta\`) — append-only, droppable

Any missed delta is healed by the next snapshot, so reconnects and replays are safe [2]. Partial markdown (open fences, half-typed links) is *healed* before parsing, so nothing breaks mid-stream.`,
    citations: [
      { id: "dual", title: "Dual-channel protocol (SPEC §1)", snippet: "Idempotent snapshots + droppable deltas", marker: "[1]" },
      { id: "heal", title: "remend — self-healing markdown", url: "https://www.npmjs.com/package/remend", snippet: "Heals incomplete markdown during streaming", marker: "[2]" },
    ],
  },
  {
    match: /cita|fonte|source|citation/i,
    text: `Citations arrive as **data** (never as a made-up markdown dialect). Each citation may carry a \`marker\` — an exact literal like [1] — which gets decorated inline in the rendered text [1].

Without a \`marker\`, the source only shows up in the **Sources** footer below the answer [2].

> Click a citation: the component emits \`chat-citation-click\` and the host decides what to do (open a panel, navigate, etc.).`,
    citations: [
      { id: "inline", title: "Inline markers", snippet: "Exact-literal matching, stream-safe", marker: "[1]" },
      { id: "footer", title: "Sources footer", url: "https://example.com/docs/sources", snippet: "Numbered pills, deduped by id", marker: "[2]" },
    ],
  },
  {
    match: /c[óo]digo|code|exemplo|example/i,
    text: `Sure! Here is an example with a long fence so you can watch streaming inside code:

\`\`\`python
def fibonacci(n: int) -> list[int]:
    """Generates the first n Fibonacci numbers."""
    sequence = [0, 1]
    while len(sequence) < n:
        sequence.append(sequence[-1] + sequence[-2])
    return sequence[:n]

for value in fibonacci(10):
    print(value)
\`\`\`

Note how the code block renders **progressively** without re-parsing the whole document on every token — only the suffix is appended to the pending block.

| Feature | Status |
| --- | --- |
| Open fences | ✅ reused without re-lex |
| Tables | ✅ |
| Partial links | ✅ healed |`,
  },
]

const DEFAULT_ANSWER: FakeAnswer = {
  match: /./,
  text: `Hi! I am a **fake model** — no API was called to produce this answer. 🤖

Try asking me about:

- **streaming** — how text arrives in parts
- **citations** — sources with inline markers
- **code** — markdown with fences during the stream

You can also:
1. Hover one of your messages to **copy** (or **rewind the conversation**)
2. Scroll up during an answer to see the *jump to bottom* button
3. Switch the theme at the top of the page`,
}

attachChatHost(
  chat,
  async ({ text, reply, signal }) => {
    const answer = ANSWERS.find((a) => a.match.test(text)) ?? DEFAULT_ANSWER

    await sleep(600 + Math.random() * 500) // "thinking…" latency
    if (signal.aborted) return

    // feed the text as a fast, bursty stream (like a real network) — the
    // component paces the on-screen reveal itself, per the `speed` property
    for (const chunk of chunks(answer.text)) {
      if (signal.aborted) return
      reply.append(chunk)
      await sleep(8 + Math.random() * 8)
    }
    if (answer.citations) reply.setCitations(answer.citations)
    reply.done()
  },
  { onRewind: "truncate" },
)

// intent events visible in the console — API demonstration
chat.addEventListener("chat-copy", (e) => console.log("[chat-copy]", e.detail))
chat.addEventListener("chat-rewind", (e) => console.log("[chat-rewind]", e.detail))
chat.addEventListener("chat-citation-click", (e) => {
  console.log("[chat-citation-click]", e.detail)
  if (!e.detail.citation.url) e.preventDefault() // no url: just log (host would decide)
})
