# assistant-chat — Specification v1

A **100% visual** chat web component (Lit 3) for connecting to any AI model — or fake
models. The component **never** makes API calls: the host app owns data and transport; the
component renders state and emits intent events.

Architecture derived from patterns verified in opencode (`packages/session-ui`,
`packages/app`, `packages/core`): dual-channel streaming protocol, conditional pacing,
block-level markdown projection with caching, revert-as-pure-intent semantics.

## 1. Data model (host-facing)

```ts
type ChatRole = "user" | "assistant";

interface ChatMessage {
  id: string;                    // MUST sort lexicographically in creation order
  role: ChatRole;
  parts: ChatPart[];             // ordered; v1 renders only "text"
  status?: "streaming" | "complete" | "error";  // default "complete"
  error?: string;                // shown as an error card when status === "error"
  createdAt?: number;            // ms epoch, optional (not displayed in v1)
}

type ChatPart = TextPart | UnknownPart;   // open union — v2 seam (tool/reasoning/file)

interface TextPart {
  id: string;                    // sortable within the message
  type: "text";
  text: string;                  // markdown (snapshot value — the durable channel)
  citations?: Citation[];
}

interface Citation {
  id: string;                    // stable key; footer dedupes by it per message
  url?: string;                  // when present, default click opens a new tab
  title?: string;                // label; falls back to hostname(url), then id
  snippet?: string;              // tooltip
  marker?: string;               // exact literal to decorate inline, e.g. "[1]"
}

interface TextDelta { messageId: string; partId?: string; delta: string }
```

**Streaming protocol (dual channel, opencode semantics):**
- *Snapshot* (`el.messages = [...]`): idempotent replace. Repeating/reordering snapshots is
  safe; a missed delta is healed by the next snapshot.
- *Delta* (`el.appendDelta(d)`): append-only, transient, **droppable**. Accumulated in an
  overlay `partId → text`, seeded from the part's current `text` on the first delta.
- *Reconciliation* (opencode's `preserveDelta` rule): on a snapshot, a part's accumulator is
  kept **only if** `acc.startsWith(snapshotText) && acc.length > snapshotText.length`
  (stale snapshot — live text wins); otherwise it is deleted (snapshot wins).
  `status !== "streaming"` deletes all of the message's accumulators.
- Rendered text: `accum.get(key) ?? part.text ?? ""`, keyed by the composite
  `messageId + partId` (part ids only need to be unique within a message).
- Deltas for an unknown message/part **or a non-streaming message** (late/replayed after
  the final snapshot): silently dropped (contract).
- `partId` omitted: targets the message's last `type:"text"` part.
- When an accumulator is dropped (snapshot wins), the mounted markdown element's `.text`
  property is realigned directly — the delta fast path desyncs Lit's binding dirty-check,
  and without this a snapshot equal to the last committed value could never win.

## 2. Public API

Single documented element: **`<assistant-chat>`** (class `AssistantChat`). Internal but registered:
`assistant-chat-markdown` and `assistant-chat-chart` (the composer is an internal template of the
root, not an element — to replace it use `slot="composer"`). Automatic registration on import,
guarded (`customElements.get`) and SSR-safe (checks `window`).

```ts
class AssistantChat extends LitElement {
  static properties = {
    messages:        { attribute: false },                    // ChatMessage[] (new reference!)
    busy:            { type: Boolean },                       // override; default derived:
                                                              // some assistant msg streaming
    rewindMessageId: { attribute: "rewind-message-id" },      // dims msgs with id >= value
    speed:           {},                                      // "slow"|"normal"|"fast"|0..100 — see §6
    language:        {},                                      // e.g. "pt-BR" — see §i18n
    noRewind:        { type: Boolean, attribute: "no-rewind" },
    noCopy:          { type: Boolean, attribute: "no-copy" },
  };

  appendDelta(d: TextDelta): void;          // live channel; never re-renders the list
  scrollToBottom(behavior?: ScrollBehavior): void;
  focusComposer(): void;                    // no-op when the composer slot is replaced
  setDraft(text: string): void;             // prefills the composer (e.g. after rewind)
}
```

**Events** — all `CustomEvent` with `bubbles: true, composed: true`:

| Event | detail | Cancelable | Default action |
|---|---|---|---|
| `chat-send` | `{ text }` | yes | clears the textarea (preventDefault keeps the draft) |
| `chat-stop` | `{ messageId \| null }` | no | none — the host aborts the turn (pure intent) |
| `chat-rewind` | `{ messageId }` | no | none — the host mutates state |
| `chat-copy` | `{ messageId, text, ok }` | no | informational (clipboard already written) |
| `chat-citation-click` | `{ messageId, partId, citation }` | yes | `window.open(url, "_blank", "noopener")` when `url` |
| `chat-chart-download` | `{ messageId?, partId?, format, spec, hiddenEntries, filename }` | yes | generates the artifact (html/png/pdf) and downloads it |

**Slots:** `slot="empty"` (empty state) and `slot="composer"` (replaces the whole composer).

**Parts (CSS Shadow Parts):** `container` (the scroller wrapping everything), `content`
(the message column), `user-message` (the user bubble), `agent-message` (the assistant
answer body), `composer` (the box), `composer-textarea`, `composer-button` (morphing
send/stop button — state via an internal attribute, style both together), `citation`
(each "Sources" footer pill) and `queue`/`queue-item` (the send queue and its pills). E.g.
`assistant-chat::part(user-message) { background: #ede9fe }`,
`assistant-chat::part(citation) { border-radius: 4px }`.

**i18n (data-grid pattern):** user-facing strings come from built-in translations
(`chatTranslations`: en, pt, es, fr, de) resolved by the effective language — in order: the
`language` property/attribute → Lit context (`setChatLanguage(lang, host?)`, inherited by
every chat in the subtree via `@lit/context`) → the document (`<html lang>` /
content-language meta) → `navigator.language`; regions fall back to the base language
(`pt-BR` → `pt`) and finally to `DEFAULT_CHAT_LANGUAGE` (`en`).
`setChatTranslation(lang, partial)` adds/overrides translations at runtime (partial merge).
Interface: `ChatI18n`.

**Provider adapters (OpenAI/Anthropic):** they parse **the result** of a fetch made by the
host — the library never calls an API. `openAIStream(res)` (Chat Completions/`[DONE]`,
including `annotations.url_citation`) and `anthropicStream(res)` (Messages API/named
events, including `citations_delta` → `Citation`) accept `Response | ReadableStream` and
produce an `AsyncGenerator<ProviderStreamEvent>` (`{text|citation|error|done}`);
`pipeToReply(stream, reply)` drives the `attachChatHost` `ReplyHandle`;
`readSseEvents(res)` is the generic SSE parser (port of the opencode reader: CRLF with a
trailing-CR guard, blank-line blocks, multi `data:`). Unit tests in
`src/adapters/*.test.ts` with real wire-format mocks (`npm test`). Runnable docs at
`/docs/`.

**Optional sugar (`attachChatHost`)** — transport-free glue for fake models and real streams:

```ts
attachChatHost(el, async ({ text, messages, reply, signal }) => {
  for (const word of answer.split(" ")) { reply.append(word + " "); await sleep(30); }
  reply.setCitations([{ id: "1", title: "Source X", url: "https://…", marker: "[1]" }]);
  reply.done();                              // or reply.error("msg")
}, { onRewind: "truncate" });                // truncate = drops msgs >= id, returns text to composer
```

`newId()`: monotonic sortable id (base36 timestamp + counter).

## 3. Streaming pipeline (delta → DOM)

1. `appendDelta` → `#accum` overlay (seeded from the snapshot) → fast path: direct ref to
   the part's `<assistant-chat-markdown>` (via Lit's `ref()`) assigning `.text` — **only that
   element updates**; `requestUpdate()` fallback when the element has not mounted yet.
2. `willUpdate` (on `messages` change): accumulator reconciliation (rule in §1).
3. **Pacing** (`PacedTextController`, the exact `createPacedValue` contract): backlog ≤ 512
   chars → instant sync (normal streaming = wire speed, no typewriter); backlog > 512 →
   catch-up every 24ms, steps 2/4/8/min(256, backlog/4), snapping ≤8 chars on
   `/[\s.,!?;:)\]]/`; backtrack or end of streaming → full sync + timer cancel.
4. **Projection** (port of `markdown-stream.ts`): the `refs()` regex (`]:` link
   definitions) forces a single "live" block; the unclosed-fence fast path appends the
   suffix without re-lexing; otherwise `marked.lexer` partitions into
   `full`/`code`/`live` blocks.
5. **Per-block render + LRU(200) cache**: key `${uid}:${index}:${mode}` + `raw` +
   `citeKey` equality. Miss: `live` → pending-graphic hold-back (§4b) →
   `remend(raw, {linkMode:"text-only"})`; `marked` parse → `DOMPurify.sanitize`
   (profiles html+svg+svgFilters, FORBID_TAGS style, hook forcing
   `rel="noopener noreferrer"` on `target=_blank`) → citation marker pass → cache. `code`
   mode → highlight.js (or escaped text) into `<pre data-language><code>` directly (no
   marked).
6. **DOM**: `repeat(blocks, (b,i) => `${i}:${b.mode}`)` + `unsafeHTML(html)` —
   cache-stable strings ⇒ only the live block re-renders per token. `contain: content` per
   block.
7. **End of turn**: the final snapshot with `status:"complete"` clears the overlay, pacing
   syncs, projection re-runs in static mode, everything lands in the cache. The assistant
   copy button appears (suppressed while streaming).

## 4. Citations

- Data on the part (`TextPart.citations`), delivered **only through the snapshot channel**.
- **"Sources" footer**: aggregated per message (dedupe by `id`, order preserved), numbered
  pills; with `url` → `<a target="_blank" rel="noopener noreferrer">`, without →
  `<button>`. Shows up as soon as any citation exists (even mid-stream; it sits below the
  text).
- **Inline markers**: exact-literal matching (`citation.marker`) — never offsets (they do
  not survive markdown→HTML). Post-sanitization pass with a TreeWalker over text nodes,
  skipping `pre`/`code`/`a`/`sup`; the literal becomes
  `<sup><a role="link" tabindex="0">n</a></sup>` where `n` = the message-level aggregate
  index. A partial marker at the stream tail (`"[1"`) stays plain text until complete.
  Without `marker` → footer only. Unknown id → plain text.
- Click/Enter/Space (delegated on the shadow root): dispatches `chat-citation-click`.
- Copy uses the raw `part.text` (markdown with the literals) — full fidelity.

## 4b. Graphics (inline SVG & images)

The assistant answer supports **graphics as content** — the way a model can actually
deliver a chart/diagram over a text stream:

- **Inline SVG**: raw `<svg>` markup in the markdown renders sanitized (DOMPurify `svg` +
  `svgFilters` profiles — `script`, `foreignObject`, event handlers and `<style>` never
  pass). Responsive by CSS: `max-width: 100%`, `height: auto` when a `viewBox` is present
  (aspect ratio preserved), and an unsized graphic (no `width` attribute) is capped at
  `min(100%, 420px)` so a bare-`viewBox` chart does not span the whole column (authors
  keep control via the `width` attr). `currentColor` inside the SVG follows the page theme.
- **Streaming hold-back** (`internal/markdown/graphics.ts`): while the live tail contains
  an unclosed `<svg>`, the fragment is withheld from the projection and a pulsing skeleton
  (`.graphic-pending`, `prefers-reduced-motion` aware) holds its place; the graphic lands
  **atomically** when the closing tag arrives — no half-drawn shapes, no default-viewport
  flash. A partial raw `<img …` tail is chopped until its `>` arrives (a half-received
  `src` would fire a bogus network request per token). Detection is heuristic (backtick
  parity skips `` `<svg>` `` mentions in prose); failure modes are transient — complete
  blocks (`full` mode) never hold anything back.
- **Reveal fast-forward**: the paced typewriter (§6) treats SVG markup as non-prose — when
  the reveal cursor enters an `<svg>` region it jumps past it (`fastForwardGraphic`, the
  `skip` hook of `PacedTextController`), so a multi-KB chart does not freeze the visible
  text for seconds while invisible markup is "typed".
- **Images**: markdown images (`![alt](url)`, including `data:image/*`) render responsive
  (`max-width: 100%`) with rounded corners; the raw markdown (and so the copy action)
  keeps full fidelity.

## 4c. Interactive charts (```chart)

The model emits **data, never code**: a fenced block with language `chart` whose body is
declarative JSON. All interactivity is trusted component code — nothing generated by the
model executes.

````markdown
```chart
{
  "type": "bar",              // bar | line | area | pie | donut | scatter
  "title": "Receita (R$ mi)",
  "x": ["Q1", "Q2", "Q3", "Q4"],
  "series": [
    { "name": "2024", "data": [10, 14, 13, 19] },
    { "name": "2025", "data": [12, 18, 15, 24], "color": "#e8683a" }
  ],
  "stacked": false            // optional: xLabel, yLabel, yMin, yMax, donut
}
```
````

- **Parsing/validation** (`internal/chart/spec.ts`): permissive on values (coercion,
  clamps, caps — ≤8 series, ≤120 categories, ≤1000 scatter points), strict on shape.
  `color` accepts `#hex` only (a CSS value never reaches an attribute). Scatter series use
  `data: [[x, y], …]`. Anything unusable → `parseChartSpec` returns null and the fence
  falls back to a **regular highlighted code block** — models that do not know the dialect
  degrade gracefully.
- **Streaming**: an open ```chart fence renders the `.graphic-pending` skeleton (never a
  half-typed JSON code block); the reveal typewriter fast-forwards through the fence body
  (§4b); when the fence closes, the chart mounts atomically. In COMPLETE (non-live) text
  the static projection splits chart fences into their own blocks (`staticBlocks` in
  `markdown/stream.ts`) — skipped when the message uses reference-link definitions (same
  stance as the live `refs()` rule).
- **Rendering** (`<assistant-chat-chart>`, layout in `internal/chart/layout.ts` — pure and
  unit-tested): native SVG, no dependencies. Hover/focus **tooltip** (per category, point
  or slice; formatted with `Intl.NumberFormat` in the resolved language), hover band,
  arrow-key navigation between data points, **legend with per-entry toggling** — the scale
  recomputes over the remaining visible data (pie re-normalizes percentages). Colors: 8
  fixed palette slots assigned by entity index (overridable per series via `color`);
  chrome (grid/ticks/text) uses the theme tokens. A11y: `role="img"` + generated
  `aria-label`s, focusable hits, `prefers-reduced-motion` respected.
- **Download** (menu on the chart, i18n labels): **interactive HTML page** (single
  self-contained file — resolved SVG + embedded data + a small static runtime; tooltips
  and legend dimming work offline), **PNG** (SVG rasterized at 2× on canvas) and **PDF**
  (hand-rolled single-image document, `internal/chart/pdf.ts` — no library). Every format
  reflects the chart's **current state**: hidden entries stay out, colors resolved against
  the active theme (`resolveSvgClone` inlines computed paints — shadow stylesheets do not
  survive serialization). Before generating, the cancelable `chat-chart-download` fires
  with `{ messageId, partId, format, spec, hiddenEntries, filename }`; `preventDefault()`
  hands the artifact to the host.

## 4d. Custom fence renderers (Mermaid, PlantUML, …)

`registerFenceRenderer(language, renderer)` (`internal/markdown/renderers.ts`) teaches the
component extra fenced-code dialects **without ever bundling or fetching the tool itself**
— the host loads it however it wants (its own npm dependency, a dynamic CDN import, its own
bundler chunk) and hands over a function; assistant-chat only ever holds that reference.

```ts
import { registerFenceRenderer } from "assistant-chat"

registerFenceRenderer("mermaid", async (source) => {
  const { default: mermaid } = await import("https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs") // or your own import
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    flowchart: { htmlLabels: false },  // plain <text>, not <foreignObject> — see the note below
  })
  const { svg } = await mermaid.render(crypto.randomUUID(), source)
  return { html: svg }             // sanitized by the component before it hits the DOM
})
```

- **Same block-splitting seam as ```chart**: a fence whose language has a registered
  renderer (`isSpecialFenceLanguage`) is pulled into its own block (`markdown/stream.ts`'s
  `staticBlocks`, generalized) and held back from the paced reveal while its fence is still
  open (`graphics.ts`'s `scanSpecialFences`/`fastForwardGraphic`, generalized from the
  chart-only version) — a large diagram source does not stall the visible text.
- **`<assistant-chat-fence>`** (mounted once the fence closes): the render is inherently
  async (a renderer may import its tool on first use), so the element owns its own
  pending/ready/fallback states — a skeleton while awaiting, then the result. `source` is
  always the fence's **complete** body, never a streaming partial.
- **Sanitization** (`sanitizeFenceOutput`, `internal/markdown/render.ts`): DOMPurify
  `html`+`svg`+`svgFilters` profiles, `script` tags/contents, event-handler attributes and
  `javascript:` URLs always stripped — but, unlike the rest of the markdown (which sanitizes
  UNTRUSTED model text), `<style>`, `<foreignObject>` and unprefixed `id`/`name` are allowed
  back in: most SVG diagram tools (Mermaid included) rely on an id-keyed embedded stylesheet
  for ALL their coloring and render text labels as XHTML inside a `<foreignObject>` — without
  both, output is unstyled/unreadable. Safe to relax because this path only ever runs on the
  output of a HOST-REGISTERED renderer function — code the host already trusts enough to
  execute, not raw model text — and the result lands inside `<assistant-chat-fence>`'s own
  shadow root, where `<style>` rules can't leak to the rest of the page and stray ids can't
  clobber `window`/`document` globals (both are light-DOM-only concerns). Everything nested
  (including `<foreignObject>`'s XHTML content) still goes through the same sanitize pass.
- **Theming is on the host**: unlike the native `<svg>`/```chart rendering (which uses
  `currentColor` and CSS tokens), most third-party diagram tools pick their own colors —
  Mermaid, for instance, needs `theme: "dark"` passed to `mermaid.initialize()` explicitly
  to read on a dark page (see the demo's `isDarkMode()` helper, which resolves the page's
  actual `color-scheme`, `"light dark"`/auto included).
- **Graceful degradation**: no renderer registered for the language, the renderer throws,
  or it declines (returns `null`) → falls back to a **regular highlighted code block** —
  same "never break the chat" stance as an invalid ```chart spec. A small module-level
  cache (keyed by language+source) avoids re-invoking the renderer for a diagram already
  rendered (or already fallen back) elsewhere in the conversation.
- `unregisterFenceRenderer(language)` reverts a language to plain code. `hasFenceRenderer`/
  `fenceRendererFor` are exposed for hosts composing their own tooling.

## 5. User message

Rendered as **plain text** (`white-space: pre-wrap` — line breaks preserved, markdown
syntax displayed literally, HTML never interpreted); the markdown/streaming pipeline is
exclusive to the assistant. Copy returns the raw typed text.

## 5b. Rewind

Pure intent, opencode semantics: the button (reset icon) shows **only on user messages**;
while `busy` it is disabled (not hidden). Click → `chat-rewind {messageId}`. The component
**mutates nothing**. The host may: (a) set `rewind-message-id` to dim `id >= value`
(opacity .45 + `data-dimmed`), and/or (b) truncate `messages`. `attachChatHost` with
`onRewind:"truncate"` drops messages `>= id` and returns the message text to the composer
via `setDraft`.

## 6. Composer

Autosizing `<textarea>` (max 180px), Enter sends / Shift+Enter inserts a newline, IME guard
(`isComposing` + `keyCode 229`). Empty/whitespace does not send.

**Send queue:** while an answer is generating (`busy`), a send does **not** dispatch — the
text goes into a queue rendered as dimmed pills just above the composer, aligned to the
inline-**end** edge (`margin-inline-start: auto` on `fit-content` items — RTL-safe: right in
LTR, left in RTL). Each pill has a remove (×) button. When the turn finishes, the component
dispatches the next queued item as a regular `chat-send` on its own (async, one per turn) —
the host code is unchanged; it just receives the next `chat-send`. Parts: `queue`,
`queue-item`.

**Morphing button** (Material Icons SVGs): idle shows **enter** (`keyboard_return`,
disabled while the text is empty); while `busy` it becomes **stop** (square), enabled, and
clicking emits `chat-stop {messageId}` — the root resolves the id of the streaming
assistant message. Keyboard Enter while `busy` does not send. `attachChatHost` handles stop
by finishing the turn with the accumulated text (`status: "complete"`) and aborting the
`AbortSignal`.

### Reveal speed (native)

The `speed` property controls how fast streamed text is **revealed on screen** — a native
typewriter. The host feeds text at any rate (delta-by-delta, bursty network, or the whole
answer at once) and the component reveals it at the configured pace, smoothing out choppy
streams. Accepts `"slow" | "normal" | "fast"` (default `"normal"`) or a number `0` (slowest)
→ `100` (fastest ≈ instant). The named values sit strictly inside the range —
`slow` = 25, `normal` = 55, `fast` = 85 — so a host can go slower than "slow" and faster
than "fast". `PacedTextController` (`internal/paced.ts`) reveals time-based (cps × elapsed,
so the tick rate only affects smoothness), keeps typing until it catches up **even after the
turn completes**, and heals the still-partial tail as it goes. Only parts streamed in this
instance animate; complete-on-arrival history renders instantly. Speed → cps mapping
(exponential) lives in `internal/speed.ts` (`resolveSpeed`, `speedToCps`, both exported and
unit-tested).

## 7. Auxiliary states

- **Empty**: title + hint (replaceable via `slot="empty"`), vertically centered.
- **Thinking**: per-character shimmer (port of `text-shimmer.css`, delay -45ms×i,
  `prefers-reduced-motion` fallback) while `status==="streaming"` with no visible text yet.
- **Error**: discreet card with `message.error`.
- **Scroll**: anchored to the bottom until the user scrolls >80px up (ResizeObserver +
  scroll listener); floating "jump to bottom" button when unanchored; re-anchors on return.
  The container is the scroller and the composer is sticky at the bottom of the flow, with
  a frosted-glass veil (`backdrop-filter`) so content scrolling behind it blurs on any host
  background.
- **Copy**: hidden textarea + `execCommand("copy")` first, `navigator.clipboard.writeText`
  fallback (opencode ordering — works in webviews); ✓ icon for 2000ms. Buttons revealed on
  hover/focus-within (opacity 0→1, .15s).

## 8. Theming (CSS custom properties)

The component manages **no** outer border, background color, theme or spacing: the
background is transparent, there is no `theme` attribute, no centered column and no
built-in outer paddings (scroller and composer fill the element's box, aligned by
construction — width, margins and padding are regular page CSS on the `assistant-chat` selector),
and text inherits the page color. The internal `light-dark()` tokens follow the
`color-scheme` defined **by the host page** (e.g. `html { color-scheme: dark }` darkens
bubble/code/pills automatically). Everything is overridable via `--assistant-chat-*`.

`:host` declares **no** visual property (no own padding, background, border, font, size or
color — only structural `display`/`height`). Typography inherits from the page;
`assistant-chat { font: … }` on the page changes everything through the normal cascade.

| Token | Default (light / dark) |
|---|---|
| `--assistant-chat-text` | `currentColor` (inherits from the page) |
| `--assistant-chat-text-muted` | #6b7280 / #9aa0a6 |
| `--assistant-chat-user-bubble-bg` | #e1e3e5 / #262a31 |
| `--assistant-chat-user-bubble-text` | inherits text |
| `--assistant-chat-surface` | #f8f9fa / #1e2126 |
| `--assistant-chat-border` | #e5e7eb / #33373e |
| `--assistant-chat-accent` | `currentColor` (chips/pills/focus derive from the page text) |
| `--assistant-chat-code-bg` | #f6f8fa / #14161a |
| `--assistant-chat-code-text` | #24292f / #d4d7dd |
| `--assistant-chat-danger` | #b91c1c / #f28b82 |
| `--assistant-chat-radius` | 10px |
| `--assistant-chat-gap` | 24px (between the message area and the composer) |
| `--assistant-chat-padding` | 16px (container/scroller inner padding) |
| `--assistant-chat-content-padding-inline` | 8px (extra `padding-inline` of the message column) |
| `--assistant-chat-composer-backdrop` | `blur(16px)` — frosted glass behind the sticky composer (content scrolls behind it); `none` disables |

The composer button is a *ghost*: no background, `currentColor` icon, hover/active with a
translucent wash via `color-mix(in srgb, currentColor N%, transparent)` — works on any host
theme with zero configuration. Focus rings across the component use the accent at 50% alpha.

## 9. A11y

`aria-live="off"` on streamed content (opencode stance — no token-by-token announcements),
**without** `aria-hidden` (focusable citation chips must not sit in a hidden subtree);
regions with `aria-label` (i18n `userMessage`/`assistantMessage`); every icon button has an
`aria-label`; visible focus; `prefers-reduced-motion` disables shimmer/smooth scroll;
actions always visible under `@media (hover: none)` (touch); IME guard with `isComposing` +
`keyCode === 229` (Safari); modifier clicks (Ctrl/Cmd/Shift/Alt) on pills with a `url`
follow the browser default.

## 10. File tree

```
src/
  index.ts                      # public exports + guarded element registration
  types.ts                      # data vocabulary + event payloads
  i18n.ts                       # ChatI18n + built-in translations + Lit context
  host.ts                       # attachChatHost + ReplyHandle + newId
  adapters/
    sse.ts                      # generic SSE reader (opencode port)
    openai.ts                   # Chat Completions adapter
    anthropic.ts                # Messages API adapter (citations_delta)
    types.ts                    # ProviderStreamEvent + pipeToReply
  internal/
    clipboard.ts                # writeClipboard (execCommand-first)
    icons.ts                    # inline SVGs (send, copy, check, rewind, down, enter, stop)
    paced.ts                    # PacedTextController (ReactiveController)
    scroll.ts                   # ScrollAnchorController
    markdown/
      stream.ts                 # Block/Projection/stream/project (opencode port)
      render.ts                 # marked+remend+DOMPurify+highlight.js+LRU cache+markers
      graphics.ts               # inline <svg>/special-fence streaming: hold-back + fast-forward
      renderers.ts               # registerFenceRenderer registry (Mermaid, etc. — no bundling)
    chart/
      spec.ts                   # ```chart JSON parsing/validation + palette
      scale.ts                  # nice ticks + locale number formatting
      layout.ts                 # pure view-model (marks, hits, legend) per chart type
      export.ts                 # standalone HTML page + PNG raster + export runtime
      pdf.ts                    # hand-rolled single-image PDF (no library)
  components/
    assistant-chat.ts                  # root element: list, messages, actions, sources footer, composer
    assistant-chat-markdown.ts         # streaming markdown (pacing + projection + blocks)
    assistant-chat-chart.ts            # interactive chart (tooltip, legend, download menu)
    assistant-chat-fence.ts            # host-registered fence renderer (async, cached, fallback)
demo/                           # fake-model playground (/demo/)
docs/                           # runnable documentation (/docs/)
examples/standalone.html        # no-bundler usage via import map
```

Dependencies: `lit ^3.3.3`, `marked ^18`, `dompurify ^3.4`, `remend ^1.3`,
`highlight.js ^11`, `@lit/context ^1.1`.

**Distribution (data-grid model):** `npm run build` = Rollup (`dist/assistant-chat.js`,
self-contained ESM with everything bundled, terser) + esbuild (`dist/assistant-chat.min.js`,
standalone for import maps) + d.ts/maps (TypeScript plugin, `src/tsconfig.json`) +
`cem analyze` (`custom-elements.json`) + `scripts/prepare-dist.mjs` (generates the flat
`dist/package.json` and copies the README — publish with `npm publish ./dist`). The root is
`private` with a `prepublishOnly` guard; Vite is only the dev server (`/demo/`, `/docs/`,
`examples/standalone.html` with an import map).

## 11. Out of v1 (named seams)

Tool/reasoning parts (open union + a part-renderer registry), richer syntax-highlight
hooks (`transformBlockHtml` in the renderer), attachments/pills (composer slot), restore
dock (host UI over `chat-rewind`), virtualization/morphdom (block boundary preserved),
timestamps/cost display.
