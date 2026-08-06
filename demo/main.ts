/**
 * Demo: <assistant-chat> connected to a FAKE AI MODEL via attachChatHost.
 * No API calls — tokens come from scripted answers, sliced into irregular
 * chunks to simulate a real stream (SSE/fetch).
 */
import { attachChatHost, registerFenceRenderer, setChatLanguage, type Citation } from "../src/index.js"

// Mermaid support WITHOUT shipping it in assistant-chat's bundle: the HOST
// (this demo) decides if/when to load it — here, on demand from a CDN, only
// the first time a ```mermaid fence actually shows up. Swap the dynamic
// import for a real `import mermaid from "mermaid"` if you'd rather bundle
// your own pinned version; the library only ever sees this function.
// (minimal local shape — a URL specifier has no shipped .d.ts to import)
interface MermaidModule {
  default: {
    initialize(options: {
      startOnLoad: boolean
      securityLevel: string
      theme: string
      htmlLabels: boolean
      flowchart: { htmlLabels: boolean }
    }): void
    render(id: string, source: string): Promise<{ svg: string }>
  }
}
let mermaidReady: Promise<MermaidModule> | undefined
function importMermaid(): Promise<MermaidModule> {
  // pre-bundled ESM build (Mermaid's own recommended browser import path) —
  // no bundler-transform step on the CDN's side to go stale/break
  // @ts-expect-error a URL specifier has no ambient module declaration to resolve
  return import(/* @vite-ignore */ "https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs")
}

// Mermaid picks its own diagram colors (it has no currentColor/token concept
// like our native <svg>/```chart rendering) — the host has to tell it which
// way to lean, same "host owns theme" stance as the rest of the page.
function isDarkMode(): boolean {
  const scheme = getComputedStyle(document.documentElement).colorScheme
  if (scheme.includes("dark") && !scheme.includes("light")) return true
  if (scheme.includes("light") && !scheme.includes("dark")) return false
  return matchMedia("(prefers-color-scheme: dark)").matches // "light dark" (auto) / unset
}

registerFenceRenderer("mermaid", async (source) => {
  mermaidReady ??= importMermaid()
  const { default: mermaid } = await mermaidReady
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: isDarkMode() ? "dark" : "default",
    // plain <text>/<tspan> labels instead of <foreignObject> + XHTML: DOMPurify
    // (correctly) empties foreignObject's children unconditionally, so
    // htmlLabels:false is what keeps text visible after sanitization
    htmlLabels: false,
    flowchart: { htmlLabels: false },
  })
  const { svg } = await mermaid.render(`mermaid-${Math.random().toString(36).slice(2)}`, source)
  return { html: svg }
})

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
  /** Static markdown, or a builder that inspects the user message. */
  text: string | ((message: string) => string)
  citations?: Citation[]
}

/** Builds a ```chart answer for the type asked in the message (pt/en keywords). */
function chartAnswer(message: string): string {
  const wrap = (spec: object, note: string) =>
    `Here it is — the model emits a \`\`\`chart fence with pure JSON (data, never code) and the component renders it natively:

\`\`\`chart
${JSON.stringify(spec, null, 2)}
\`\`\`

${note}

Try the other types too: **line**, **area**, **pie**, **donut**, **scatter** and **stacked**. Use the download button to export the *current state* as an **interactive HTML page**, **PNG** or **PDF**.`

  if (/pizza|\bpie\b/i.test(message))
    return wrap(
      {
        type: "pie",
        title: "Market share",
        x: ["Alpha", "Beta", "Gamma", "Others"],
        series: [{ name: "share", data: [38, 27, 21, 14] }],
      },
      "Each **slice** is a legend entry — toggle one and the percentages renormalize. Hover a slice for value + share.",
    )
  if (/rosca|donut/i.test(message))
    return wrap(
      {
        type: "donut",
        title: "Budget by area",
        x: ["Product", "Marketing", "Infra", "Support"],
        series: [{ name: "budget", data: [42, 25, 18, 15] }],
      },
      "A donut is `\"type\": \"donut\"` — same behavior as pie, hollow center.",
    )
  if (/dispers|scatter|correla/i.test(message))
    return wrap(
      {
        type: "scatter",
        title: "Price × rating",
        xLabel: "Price ($)",
        yLabel: "Rating",
        series: [
          {
            name: "Electronics",
            data: [
              [120, 4.1],
              [300, 4.5],
              [80, 3.8],
              [450, 4.7],
              [220, 4.2],
            ],
          },
          {
            name: "Home",
            data: [
              [60, 4.0],
              [150, 4.4],
              [90, 3.9],
              [210, 4.6],
            ],
          },
        ],
      },
      "Scatter series use `\"data\": [[x, y], …]` — both axes get numeric nice-tick scales; hover a **point** for its pair.",
    )
  if (/empilhad|stacked/i.test(message))
    return wrap(
      {
        type: "bar",
        stacked: true,
        title: "Revenue by product ($M)",
        x: ["Q1", "Q2", "Q3", "Q4"],
        series: [
          { name: "Basic", data: [6, 7, 8, 9] },
          { name: "Pro", data: [4, 6, 5, 9] },
          { name: "Enterprise", data: [2, 5, 2, 6] },
        ],
      },
      'Same bar type with `"stacked": true` — segments pile per category; hide a series and the stack re-flows.',
    )
  if (/[áa]rea\b/i.test(message))
    return wrap(
      {
        type: "area",
        title: "Cumulative revenue ($M)",
        x: ["Jan", "Feb", "Mar", "Apr", "May", "Jun"],
        series: [{ name: "2025", data: [4, 9, 15, 22, 30, 39] }],
      },
      "Area is a line closed to the baseline with a translucent fill — good for cumulative values.",
    )
  if (/linha|\bline\b/i.test(message))
    return wrap(
      {
        type: "line",
        title: "Active users (k)",
        x: ["Jan", "Feb", "Mar", "Apr", "May", "Jun"],
        series: [
          { name: "Web", data: [12, 14, 18, 17, 21, 24] },
          { name: "Mobile", data: [8, 11, 13, 16, 19, 23] },
        ],
      },
      "Lines carry **dots** per point — the hover band aggregates every visible series at that category.",
    )
  return wrap(
    {
      type: "bar",
      title: "Revenue by quarter ($M)",
      x: ["Q1", "Q2", "Q3", "Q4"],
      series: [
        { name: "2024", data: [10, 14, 13, 19] },
        { name: "2025", data: [12, 18, 15, 24] },
      ],
    },
    "Hover the bars for a **tooltip** and click the legend to **toggle a series** (the scale recomputes).",
  )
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
    match:
      /gr[áa]fico|chart|interativ|vendas|receita|pizza|\bpie\b|donut|rosca|linha|\bline\b|[áa]rea\b|dispers|scatter|correla|empilhad|stacked/i,
    text: chartAnswer,
  },
  {
    match: /svg|graph|diagram/i,
    text: `Charts arrive as **inline SVG** — plain text over the stream, sanitized at render time, zero extra dependencies:

<svg viewBox="0 0 320 190" role="img" aria-label="Bar chart: revenue by quarter (fake data)">
  <line x1="28" y1="150" x2="312" y2="150" stroke="currentColor" stroke-opacity="0.3"/>
  <rect x="45" y="90" width="40" height="60" rx="3" fill="currentColor" fill-opacity="0.30"/>
  <rect x="115" y="60" width="40" height="90" rx="3" fill="currentColor" fill-opacity="0.45"/>
  <rect x="185" y="75" width="40" height="75" rx="3" fill="currentColor" fill-opacity="0.60"/>
  <rect x="255" y="30" width="40" height="120" rx="3" fill="currentColor" fill-opacity="0.80"/>
  <text x="65" y="82" text-anchor="middle" font-size="11" fill="currentColor" fill-opacity="0.7">12</text>
  <text x="135" y="52" text-anchor="middle" font-size="11" fill="currentColor" fill-opacity="0.7">18</text>
  <text x="205" y="67" text-anchor="middle" font-size="11" fill="currentColor" fill-opacity="0.7">15</text>
  <text x="275" y="22" text-anchor="middle" font-size="11" fill="currentColor" fill-opacity="0.7">24</text>
  <text x="65" y="168" text-anchor="middle" font-size="11" fill="currentColor" fill-opacity="0.55">Q1</text>
  <text x="135" y="168" text-anchor="middle" font-size="11" fill="currentColor" fill-opacity="0.55">Q2</text>
  <text x="205" y="168" text-anchor="middle" font-size="11" fill="currentColor" fill-opacity="0.55">Q3</text>
  <text x="275" y="168" text-anchor="middle" font-size="11" fill="currentColor" fill-opacity="0.55">Q4</text>
</svg>

While the markup streams, a *skeleton* holds its place — the graphic lands **atomically** when the closing tag arrives (no half-drawn shapes), and the reveal typewriter skips through the markup instead of "typing" it. Using \`currentColor\` makes the chart follow the page theme. Raster images work too: \`![alt](url)\` renders responsive out of the box.`,
  },
  {
    match: /mermaid|fluxograma|flowchart/i,
    text: `Mermaid support is **opt-in** — assistant-chat never bundles or fetches it. This demo (the host) registered a renderer once, on load, that lazily imports Mermaid from a CDN the first time it's actually needed (see \`registerFenceRenderer\` in \`demo/main.ts\`):

\`\`\`mermaid
flowchart LR
  A[User sends message] --> B{Streaming?}
  B -- yes --> C[appendDelta]
  B -- no --> D[Snapshot]
  C --> E[Reveal typewriter]
  D --> E
  E --> F[assistant-chat-fence]
\`\`\`

Zero Mermaid bytes in \`assistant-chat\`'s own \`package.json\` or bundle. If the renderer weren't registered (or failed to load), this exact fence would degrade to a normal highlighted code block — nothing breaks.`,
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
- **chart** — interactive chart (also: *line*, *area*, *pie*, *donut*, *scatter*, *stacked*)
- **svg** — free-form inline SVG graphics
- **mermaid** — diagrams via a host-registered renderer (no bundled dependency)

You can also:
1. Hover one of your messages to **copy** (or **rewind the conversation**)
2. Scroll up during an answer to see the *jump to bottom* button
3. Switch the theme at the top of the page`,
}

attachChatHost(
  chat,
  async ({ text, reply, signal }) => {
    const answer = ANSWERS.find((a) => a.match.test(text)) ?? DEFAULT_ANSWER
    const body = typeof answer.text === "function" ? answer.text(text) : answer.text

    await sleep(600 + Math.random() * 500) // "thinking…" latency
    if (signal.aborted) return

    // feed the text as a fast, bursty stream (like a real network) — the
    // component paces the on-screen reveal itself, per the `speed` property
    for (const chunk of chunks(body)) {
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
