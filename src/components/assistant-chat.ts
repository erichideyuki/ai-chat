/**
 * <assistant-chat> — the library's only public element.
 *
 * Purely visual layer: the host owns data (the `messages` property, snapshot
 * channel) and transport; streaming comes in through `appendDelta` (live
 * channel, accumulator overlay with opencode's preserveDelta rule); every
 * interaction goes out as an intent CustomEvent (chat-send, chat-rewind,
 * chat-copy, chat-citation-click).
 */
import { ContextConsumer } from "@lit/context"
import { css, html, LitElement, nothing, type PropertyValues, type TemplateResult } from "lit"
import { repeat } from "lit/directives/repeat.js"
import { ref } from "lit/directives/ref.js"
import {
  chatLanguageContext,
  DEFAULT_CHAT_LANGUAGE,
  resolveChatTranslation,
  type ChatI18n,
} from "../i18n.js"
import type {
  ChatCitationClickDetail,
  ChatCopyDetail,
  ChatMessage,
  ChatRewindDetail,
  ChatSendDetail,
  ChatStopDetail,
  Citation,
  TextDelta,
} from "../types.js"
import { isTextPart } from "../types.js"
import { writeClipboard } from "../internal/clipboard.js"
import { iconCheck, iconCopy, iconDown, iconEnter, iconRewind, iconStop } from "../internal/icons.js"
import { ScrollAnchorController } from "../internal/scroll.js"
import { INSTANT_CPS, speedToCps, type ChatSpeedInput } from "../internal/speed.js"
import type { NumberedCitation } from "../internal/markdown/render.js"
import { AssistantChatMarkdown } from "./assistant-chat-markdown.js"

interface MessageCitations {
  byPart: Map<string, NumberedCitation[]>
  all: NumberedCitation[]
}

/**
 * Composite key for the overlay/refs: part ids only need to be unique WITHIN
 * a message (contract) — keying by partId alone would contaminate distinct
 * messages that reuse ids like "p0".
 */
function partKey(messageId: string, partId: string): string {
  return `${messageId}\u0000${partId}`
}

/** Document language: `<html lang>` or the content-language meta (data-grid pattern). */
const getDocumentLanguage = (): string | undefined => {
  if (typeof document === "undefined") {
    return undefined
  }

  const htmlLang = document.documentElement.lang
  if (htmlLang) {
    return htmlLang
  }

  const meta = document.querySelector('meta[http-equiv="content-language" i]')
  return meta?.getAttribute("content")?.split(",")[0]?.trim() || undefined
}

const getBrowserLanguage = (): string | undefined =>
  typeof navigator === "undefined" ? undefined : navigator.language || undefined

export class AssistantChat extends LitElement {
  static override properties = {
    messages: { attribute: false },
    busy: { type: Boolean },
    rewindMessageId: { attribute: "rewind-message-id" },
    speed: {},
    language: { noAccessor: true },
    noRewind: { type: Boolean, attribute: "no-rewind" },
    noCopy: { type: Boolean, attribute: "no-copy" },
  }

  /** Snapshot channel: idempotent replace; ALWAYS assign a new reference. */
  declare messages: ChatMessage[]
  /** Busy override; undefined = derived (some assistant message streaming). */
  declare busy: boolean | undefined
  /** Messages with id >= this value are dimmed (visual rewind mark). */
  declare rewindMessageId: string | undefined
  /**
   * Reveal speed for streamed text: `"slow" | "normal" | "fast"` or a number
   * 0 (slowest) → 100 (fastest, ~instant). Default "normal". The component
   * types the answer at this rate regardless of how the host feeds it.
   */
  declare speed: ChatSpeedInput
  declare noRewind: boolean
  declare noCopy: boolean

  // ---- i18n (data-grid pattern: explicit → context → document → browser) ----

  #explicitLanguage?: string

  readonly #languageConsumer = new ContextConsumer(this, {
    context: chatLanguageContext,
    subscribe: true,
  })

  /**
   * Language used to resolve the built-in translations. When not set on the
   * component it is resolved, in order, from the Lit context
   * (`setChatLanguage`), the document (`<html lang>` / content-language meta)
   * and the browser.
   */
  get language(): string {
    return this.#effectiveLanguage ?? DEFAULT_CHAT_LANGUAGE
  }

  set language(value: string | null | undefined) {
    const old = this.language
    this.#explicitLanguage = value || undefined
    this.requestUpdate("language", old)
  }

  get #effectiveLanguage(): string | undefined {
    return (
      this.#explicitLanguage ?? this.#languageConsumer.value ?? getDocumentLanguage() ?? getBrowserLanguage()
    )
  }

  get #translation(): ChatI18n {
    return resolveChatTranslation(this.#effectiveLanguage)
  }

  /** Live-channel accumulator overlay: partKey(msg, part) → accumulated text. */
  #accum = new Map<string, string>()
  /** Delta fast path: partKey(msg, part) → mounted markdown element. */
  #mdRefs = new Map<string, AssistantChatMarkdown>()
  /** Parts streamed in this instance (get the typewriter; history renders instant). */
  #animated = new Set<string>()
  #scroll = new ScrollAnchorController(this)
  #copiedId: string | null = null
  #copiedTimer: ReturnType<typeof setTimeout> | undefined
  /** setDraft/focusComposer called before first render: buffered. */
  #pendingDraft: string | undefined
  #pendingFocus = false

  constructor() {
    super()
    this.messages = []
    this.busy = undefined
    this.rewindMessageId = undefined
    this.speed = "normal"
    this.noRewind = false
    this.noCopy = false
  }

  // ---- API imperativa ----

  /**
   * Live channel (append-only, droppable). Deltas for unknown messages/parts
   * are ignored — the next snapshot takes care of it. Never re-renders the
   * whole list: updates only the part's <assistant-chat-markdown> once mounted.
   */
  appendDelta(d: TextDelta): void {
    const message = this.#messages.find((m) => m.id === d.messageId)
    if (!message) return
    // a late/replayed delta after the final snapshot would corrupt the text — drop
    if (!this.#isStreaming(message)) return
    let partId = d.partId
    if (!partId) {
      for (let i = message.parts.length - 1; i >= 0; i--) {
        const candidate = message.parts[i]
        if (candidate && isTextPart(candidate)) {
          partId = candidate.id
          break
        }
      }
      if (!partId) return
    }
    const part = message.parts.find((p) => p.id === partId)
    if (!part || !isTextPart(part)) return

    const key = partKey(message.id, partId)
    const current = this.#accum.get(key) ?? part.text ?? ""
    const value = current + d.delta
    this.#accum.set(key, value)

    const el = this.#mdRefs.get(key)
    if (el?.isConnected && current.trim() !== "") {
      el.text = value // só esse elemento atualiza
    } else {
      // first VISIBLE text (removes "Thinking…") or element not mounted yet
      this.requestUpdate()
    }
  }

  scrollToBottom(behavior: ScrollBehavior = "smooth"): void {
    this.#scroll.scrollToBottom(behavior)
  }

  focusComposer(): void {
    const area = this.#textarea
    if (area) area.focus()
    else this.#pendingFocus = true // before first render: applied in firstUpdated
  }

  /** Prefills the composer (e.g. returning the message text after a rewind). */
  setDraft(text: string): void {
    const area = this.#textarea
    if (!area) {
      this.#pendingDraft = text // antes do primeiro render: aplica em firstUpdated
      this.#pendingFocus = true
      return
    }
    area.value = text
    this.#syncComposer(area)
    area.focus()
  }

  get #textarea(): HTMLTextAreaElement | null {
    return this.renderRoot?.querySelector?.(".composer textarea") ?? null
  }

  // ---- composer (internal: textarea + morphing send/stop button) ----

  /** Empty draft? Updated imperatively — typing does not re-render the root. */
  #draftEmpty = true

  #syncComposer(area: HTMLTextAreaElement) {
    // autosize (max 180px)
    area.style.height = "auto"
    area.style.height = `${Math.min(area.scrollHeight, 180)}px`
    area.style.overflowY = area.scrollHeight > 180 ? "auto" : "hidden"
    // button state without going through the template
    const empty = !area.value.trim()
    if (empty !== this.#draftEmpty) {
      this.#draftEmpty = empty
      const button = this.renderRoot?.querySelector?.<HTMLButtonElement>(".send[data-mode='send']")
      if (button) button.disabled = empty
    }
  }

  #onComposerInput = (event: Event) => {
    this.#syncComposer(event.currentTarget as HTMLTextAreaElement)
  }

  #onComposerKeydown = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.shiftKey) return
    // IME guard: isComposing + keyCode 229 (Safari fires the composition
    // confirmation Enter with isComposing=false but keyCode 229)
    if (event.isComposing || event.keyCode === 229) return
    event.preventDefault()
    this.#submitComposer()
  }

  #submitComposer() {
    const area = this.#textarea
    if (!area) return
    const text = area.value.trim()
    if (!text) return
    // while an answer is being generated, sends go into the QUEUE (rendered
    // above the composer); each item is dispatched as a regular chat-send as
    // soon as the previous turn finishes — the host code stays unchanged
    if (this.#busy) {
      this.#queue = [...this.#queue, text]
      this.requestUpdate()
      area.value = ""
      this.#syncComposer(area)
      area.focus()
      return
    }
    const proceed = this.dispatchEvent(
      new CustomEvent<ChatSendDetail>("chat-send", {
        detail: { text },
        bubbles: true,
        composed: true,
        cancelable: true,
      }),
    )
    if (!proceed) return // preventDefault keeps the draft
    area.value = ""
    this.#syncComposer(area)
    area.focus()
  }

  // ---- send queue (messages typed while the assistant is streaming) ----

  #queue: string[] = []
  #wasBusy = false

  #removeQueued(index: number) {
    this.#queue = this.#queue.filter((_, i) => i !== index)
    this.requestUpdate()
  }

  /** When the turn finishes, dispatch the next queued item as a normal chat-send. */
  #drainQueue() {
    const busy = this.#busy
    if (this.#wasBusy && !busy && this.#queue.length > 0) {
      const [next, ...rest] = this.#queue
      this.#queue = rest
      this.requestUpdate()
      // async: lets the host settle the finished turn before the next send
      setTimeout(() => {
        this.dispatchEvent(
          new CustomEvent<ChatSendDetail>("chat-send", {
            detail: { text: next! },
            bubbles: true,
            composed: true,
            cancelable: true,
          }),
        )
      }, 0)
    }
    this.#wasBusy = busy
  }

  // ---- derived state ----

  /** Defensive: a host assigning null/undefined must not break the component. */
  get #messages(): ChatMessage[] {
    return Array.isArray(this.messages) ? this.messages : []
  }

  #isStreaming(message: ChatMessage): boolean {
    return message.role === "assistant" && message.status === "streaming"
  }

  get #busy(): boolean {
    return this.busy ?? this.#messages.some((m) => this.#isStreaming(m))
  }

  #resolvedText(messageId: string, partId: string, snapshot: string): string {
    return this.#accum.get(partKey(messageId, partId)) ?? snapshot
  }

  /** preserveDelta rule: the accumulator survives only if it strictly extends the snapshot. */
  #reconcile() {
    if (this.#accum.size === 0) return
    const parts = new Map<string, { text: string; streaming: boolean }>()
    for (const message of this.#messages) {
      const streaming = this.#isStreaming(message)
      for (const part of message.parts) {
        if (isTextPart(part)) parts.set(partKey(message.id, part.id), { text: part.text ?? "", streaming })
      }
    }
    for (const [key, acc] of this.#accum) {
      const snap = parts.get(key)
      if (!snap || !snap.streaming || !acc.startsWith(snap.text) || acc.length <= snap.text.length) {
        this.#accum.delete(key)
        // realign the mounted element with the snapshot: the template binding
        // may believe it already committed this value (the fast path desyncs
        // Lit's dirty-check), so push the property directly — snapshot wins.
        const el = this.#mdRefs.get(key)
        if (el && snap) el.text = snap.text
      }
    }
    // drop animation flags for parts no longer present (e.g. after a rewind)
    for (const key of this.#animated) if (!parts.has(key)) this.#animated.delete(key)
  }

  /** Message-level aggregate citation numbering (dedupe by id, order preserved). */
  #citationsOf(message: ChatMessage): MessageCitations {
    const seen = new Map<string, NumberedCitation>()
    const byPart = new Map<string, NumberedCitation[]>()
    for (const part of message.parts) {
      if (!isTextPart(part) || !part.citations?.length) continue
      const list: NumberedCitation[] = []
      for (const citation of part.citations) {
        let numbered = seen.get(citation.id)
        if (!numbered) {
          numbered = { citation, index: seen.size + 1 }
          seen.set(citation.id, numbered)
        }
        list.push(numbered)
      }
      byPart.set(part.id, list)
    }
    return { byPart, all: Array.from(seen.values()) }
  }

  // ---- actions ----

  async #copy(message: ChatMessage) {
    const text = message.parts
      .filter(isTextPart)
      .map((p) => this.#resolvedText(message.id, p.id, p.text))
      .filter(Boolean)
      .join("\n\n")
    const ok = await writeClipboard(text)
    this.#copiedId = message.id
    clearTimeout(this.#copiedTimer)
    this.#copiedTimer = setTimeout(() => {
      this.#copiedId = null
      this.requestUpdate()
    }, 2000)
    this.requestUpdate()
    this.dispatchEvent(
      new CustomEvent<ChatCopyDetail>("chat-copy", {
        detail: { messageId: message.id, text, ok },
        bubbles: true,
        composed: true,
      }),
    )
  }

  #rewind(message: ChatMessage) {
    this.dispatchEvent(
      new CustomEvent<ChatRewindDetail>("chat-rewind", {
        detail: { messageId: message.id },
        bubbles: true,
        composed: true,
      }),
    )
  }

  #emitCitation(messageId: string, partId: string, citation: Citation) {
    const proceed = this.dispatchEvent(
      new CustomEvent<ChatCitationClickDetail>("chat-citation-click", {
        detail: { messageId, partId, citation },
        bubbles: true,
        composed: true,
        cancelable: true,
      }),
    )
    if (proceed && citation.url) window.open(citation.url, "_blank", "noopener")
  }

  #onSend = () => {
    // re-anchor: sending always returns to the end of the conversation
    this.#scroll.scrollToBottom("auto")
  }

  #stopComposer() {
    const streaming = this.#messages.findLast((m) => this.#isStreaming(m))
    this.dispatchEvent(
      new CustomEvent<ChatStopDetail>("chat-stop", {
        detail: { messageId: streaming?.id ?? null },
        bubbles: true,
        composed: true,
      }),
    )
  }

  // ---- lifecycle ----

  protected override willUpdate(changed: PropertyValues) {
    if (changed.has("messages")) this.#reconcile()
  }

  protected override updated() {
    this.#drainQueue()
  }

  #attachScroll() {
    const scroller = this.renderRoot.querySelector<HTMLElement>(".container")
    const content = this.renderRoot.querySelector<HTMLElement>(".content")
    if (scroller && content) this.#scroll.attach(scroller, content)
  }

  protected override firstUpdated() {
    this.#attachScroll()
    const area = this.#textarea
    if (area && (this.#pendingDraft !== undefined || this.#pendingFocus)) {
      if (this.#pendingDraft !== undefined) {
        area.value = this.#pendingDraft
        this.#syncComposer(area)
      }
      if (this.#pendingFocus) area.focus()
      this.#pendingDraft = undefined
      this.#pendingFocus = false
    }
  }

  override connectedCallback() {
    super.connectedCallback()
    // chat-send from ANY composer (internal or slotted) re-anchors the scroll
    this.addEventListener("chat-send", this.#onSend)
    // reconnect (element moved in the DOM): controllers were torn down on disconnect
    if (this.hasUpdated) this.#attachScroll()
  }

  override disconnectedCallback() {
    super.disconnectedCallback()
    this.removeEventListener("chat-send", this.#onSend)
    clearTimeout(this.#copiedTimer)
    this.#copiedId = null
  }

  // ---- templates ----

  #renderActions(message: ChatMessage, labels: ChatI18n): TemplateResult | typeof nothing {
    const streaming = this.#isStreaming(message)
    const copied = this.#copiedId === message.id
    const showCopy = !this.noCopy && !streaming
    const showRewind = !this.noRewind && message.role === "user"
    if (!showCopy && !showRewind) return nothing
    return html`
      <div class="actions" data-slot="message-actions">
        ${showCopy
          ? html`
              <button
                class="action"
                type="button"
                aria-label=${copied ? labels.copied : labels.copy}
                title=${copied ? labels.copied : labels.copy}
                data-copied=${copied ? "true" : "false"}
                @click=${() => this.#copy(message)}
              >
                ${copied ? iconCheck : iconCopy}
              </button>
            `
          : nothing}
        ${showRewind
          ? html`
              <button
                class="action"
                type="button"
                aria-label=${labels.rewind}
                title=${labels.rewind}
                ?disabled=${this.#busy}
                @click=${() => this.#rewind(message)}
              >
                ${iconRewind}
              </button>
            `
          : nothing}
      </div>
    `
  }

  #renderCitations(message: ChatMessage, citations: MessageCitations, labels: ChatI18n) {
    if (citations.all.length === 0) return nothing
    return html`
      <nav class="citations" data-slot="citations" aria-label=${labels.sources}>
        <span class="citations-title">${labels.sources}</span>
        <div class="citations-list">
          ${citations.all.map(({ citation, index }) => {
            const label = citation.title ?? this.#hostname(citation.url) ?? citation.id
            const partId = this.#partOfCitation(message, citation)
            const body = html`
              <span class="citation-index">${index}</span>
              <span class="citation-label">${label}</span>
            `
            // with url: a real <a> (middle/modifier clicks follow browser defaults);
            // without url: a semantic <button> — the host decides via the event.
            return citation.url
              ? html`
                  <a
                    class="citation-pill"
                    part="citation"
                    href=${citation.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    title=${citation.snippet ?? label}
                    @click=${(event: MouseEvent) => {
                      if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
                      event.preventDefault()
                      this.#emitCitation(message.id, partId, citation)
                    }}
                  >
                    ${body}
                  </a>
                `
              : html`
                  <button
                    class="citation-pill"
                    part="citation"
                    type="button"
                    title=${citation.snippet ?? label}
                    @click=${() => this.#emitCitation(message.id, partId, citation)}
                  >
                    ${body}
                  </button>
                `
          })}
        </div>
      </nav>
    `
  }

  #partOfCitation(message: ChatMessage, citation: Citation): string {
    for (const part of message.parts) {
      if (isTextPart(part) && part.citations?.some((c) => c.id === citation.id)) return part.id
    }
    return ""
  }

  #hostname(url: string | undefined): string | undefined {
    if (!url) return undefined
    try {
      return new URL(url).hostname
    } catch {
      return undefined
    }
  }

  #renderThinking(labels: ChatI18n) {
    return html`
      <div class="thinking" role="status">${labels.thinking}</div>
    `
  }

  #renderMessage(message: ChatMessage, labels: ChatI18n): TemplateResult {
    const streaming = this.#isStreaming(message)
    const citations = this.#citationsOf(message)
    const dimmed = this.rewindMessageId !== undefined && message.id >= this.rewindMessageId
    const textParts = message.parts.filter(isTextPart)
    const hasVisibleText = textParts.some(
      (p) => this.#resolvedText(message.id, p.id, p.text).trim() !== "",
    )

    // USER message: plain text (pre-wrap preserves line breaks), no markdown —
    // what the person typed is what shows. Assistant: streaming markdown
    // pipeline.
    const typewriterCps = speedToCps(this.speed)
    const parts = textParts.map((part) => {
      if (message.role === "user") {
        return html`<div class="user-text">${this.#resolvedText(message.id, part.id, part.text)}</div>`
      }
      const key = partKey(message.id, part.id)
      // typewriter only for parts streamed here; complete-on-arrival history is instant
      if (streaming) this.#animated.add(key)
      const cps = this.#animated.has(key) ? typewriterCps : INSTANT_CPS
      return html`
        <assistant-chat-markdown
          .text=${this.#resolvedText(message.id, part.id, part.text)}
          .live=${streaming}
          .cps=${cps}
          .citations=${citations.byPart.get(part.id) ?? []}
          .citationLabel=${labels.citation}
          .language=${this.language}
          .messageId=${message.id}
          .partId=${part.id}
          @markdown-citation=${(event: CustomEvent<Citation>) => {
            event.stopPropagation()
            this.#emitCitation(message.id, part.id, event.detail)
          }}
          ${ref((el) => {
            if (el instanceof AssistantChatMarkdown) this.#mdRefs.set(key, el)
            else this.#mdRefs.delete(key)
          })}
        ></assistant-chat-markdown>
      `
    })

    return html`
      <article
        class="message"
        data-role=${message.role}
        data-dimmed=${dimmed ? "true" : "false"}
        aria-label=${message.role === "user" ? labels.userMessage : labels.assistantMessage}
      >
        <div class="bubble" part=${message.role === "user" ? "user-message" : "agent-message"}>
          <div class="parts">${parts}</div>
          ${streaming && !hasVisibleText && !message.error ? this.#renderThinking(labels) : nothing}
          ${message.status === "error" && message.error
            ? html`
                <div class="error" role="alert">
                  <strong>${labels.errorTitle}</strong>
                  <span>${message.error}</span>
                </div>
              `
            : nothing}
        </div>
        ${this.#renderCitations(message, citations, labels)} ${this.#renderActions(message, labels)}
      </article>
    `
  }

  protected override render() {
    const labels = this.#translation
    const busy = this.#busy
    return html`
      <div class="container" part="container">
        <div class="content" part="content" aria-live="off">
          ${this.#messages.length === 0
            ? html`
                <div class="empty">
                  <slot name="empty">
                    <p class="empty-title">${labels.emptyTitle}</p>
                    <p class="empty-hint">${labels.emptyHint}</p>
                  </slot>
                </div>
              `
            : repeat(
                this.#messages,
                (message) => message.id,
                (message) => this.#renderMessage(message, labels),
              )}
        </div>
        <div class="composer-row">
          <div class="composer-veil" aria-hidden="true"></div>
          ${this.#queue.length > 0
            ? html`
                <ul class="queue" part="queue" aria-label=${labels.queued}>
                  ${this.#queue.map(
                    (text, index) => html`
                      <li class="queue-item" part="queue-item">
                        <span class="queue-text">${text}</span>
                        <button
                          class="queue-remove"
                          type="button"
                          aria-label=${labels.removeFromQueue}
                          title=${labels.removeFromQueue}
                          @click=${() => this.#removeQueued(index)}
                        >
                          ×
                        </button>
                      </li>
                    `,
                  )}
                </ul>
              `
            : nothing}
          ${this.#scroll.showJump
            ? html`
                <button
                  class="jump"
                  type="button"
                  aria-label=${labels.jumpToBottom}
                  title=${labels.jumpToBottom}
                  @click=${() => this.scrollToBottom()}
                >
                  ${iconDown}
                </button>
              `
            : nothing}
          <slot name="composer">
            <div class="composer" part="composer" data-slot="composer">
              <textarea
                rows="1"
                part="composer-textarea"
                .placeholder=${labels.placeholder}
                aria-label=${labels.placeholder}
                @keydown=${this.#onComposerKeydown}
                @input=${this.#onComposerInput}
              ></textarea>
              ${busy
                ? html`
                    <button
                      class="send"
                      type="button"
                      part="composer-button"
                      data-mode="stop"
                      aria-label=${labels.stop}
                      title=${labels.stop}
                      @click=${() => this.#stopComposer()}
                    >
                      ${iconStop}
                    </button>
                  `
                : html`
                    <button
                      class="send"
                      type="button"
                      part="composer-button"
                      data-mode="send"
                      aria-label=${labels.send}
                      title=${labels.send}
                      ?disabled=${this.#draftEmpty}
                      @click=${() => this.#submitComposer()}
                    >
                      ${iconEnter}
                    </button>
                  `}
            </div>
          </slot>
        </div>
      </div>
    `
  }

  static override styles = css`
    /* BARE root: structural only. No visual property and no variable here —
       font, color, background, border, theme and spacing inherit from the page. */
    :host {
      display: block;
      height: 100%;
    }

    /* internal tokens (consumed by the bubble/code/pills/composer) live on the
       inner wrapper; they inherit into child shadow roots and follow the
       color-scheme set BY the page. Transparent background. */
    .container {
      --_font-mono: var(
        --assistant-chat-font-mono,
        ui-monospace,
        SFMono-Regular,
        Consolas,
        monospace
      );
      --_text: var(--assistant-chat-text, currentColor);
      --_text-muted: var(--assistant-chat-text-muted, light-dark(#6b7280, #9aa0a6));
      --_user-bubble-bg: var(--assistant-chat-user-bubble-bg, light-dark(#e1e3e5, #262a31));
      --_user-bubble-text: var(--assistant-chat-user-bubble-text, var(--_text));
      --_surface: var(--assistant-chat-surface, light-dark(#f8f9fa, #1e2126));
      --_border: var(--assistant-chat-border, light-dark(#e5e7eb, #33373e));
      /* accent derives from the page text by default (currentColor) */
      --_accent: var(--assistant-chat-accent, currentColor);
      --_code-bg: var(--assistant-chat-code-bg, light-dark(#f6f8fa, #14161a));
      --_code-text: var(--assistant-chat-code-text, light-dark(#24292f, #d4d7dd));
      --_danger: var(--assistant-chat-danger, light-dark(#b91c1c, #f28b82));
      --_radius: var(--assistant-chat-radius, 10px);

      /* the CONTAINER is the scroller; the composer is sticky at the flow bottom */
      display: flex;
      flex-direction: column;
      height: 100%;
      min-height: 0;
      gap: var(--assistant-chat-gap, 24px);
      /* no padding-bottom: it lives INSIDE the sticky composer-row (the sticky
         rectangle is inset by the scroller's padding — with padding-bottom
         here the veil could never reach the bottom strip) */
      padding: var(--assistant-chat-padding, 16px) var(--assistant-chat-padding, 16px) 0;
      overflow-y: auto;
      overscroll-behavior: contain;
      box-sizing: border-box;
    }
    /* gap between turns: 24px (opencode session-turn); flex:1 pushes the
       composer to the bottom when the conversation is short */
    .content {
      display: flex;
      flex-direction: column;
      gap: 24px;
      padding-inline: var(--assistant-chat-content-padding-inline, 8px);
      box-sizing: border-box;
      width: 100%;
      flex: 1 0 auto;
    }

    /* ---- messages (metrics from opencode message-part.css) ---- */
    .message {
      display: flex;
      flex-direction: column;
      gap: 6px;
      transition: opacity 0.2s ease;
    }
    .message[data-dimmed="true"] {
      opacity: 0.45;
    }
    .message[data-role="user"] {
      align-items: flex-end;
    }
    .message[data-role="user"] .bubble {
      background: var(--_user-bubble-bg);
      color: var(--_user-bubble-text);
      border-radius: var(--_radius);
      padding: 8px 12px;
      max-width: 85%;
    }
    .message[data-role="assistant"] .bubble {
      max-width: 100%;
    }
    .bubble {
      display: flex;
      flex-direction: column;
      gap: 12px;
      min-width: 0;
    }
    .parts {
      display: flex;
      flex-direction: column;
      gap: 12px;
      min-width: 0;
    }
    .parts:empty {
      display: none;
    }
    /* user text: literal, line breaks preserved */
    .user-text {
      white-space: pre-wrap;
      overflow-wrap: anywhere;
      line-height: 150%;
    }

    /* ---- actions (hover reveal) ---- */
    .actions {
      display: flex;
      gap: 10px;
      min-height: 24px;
      margin-top: 4px;
      align-items: center;
      opacity: 0;
      transition: opacity 0.15s ease;
    }
    .message:hover .actions,
    .message:focus-within .actions {
      opacity: 1;
    }
    /* touch: there is no hover — actions always visible (never invisible yet tappable) */
    @media (hover: none) {
      .actions {
        opacity: 1;
      }
    }
    .action {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 28px;
      height: 28px;
      border: none;
      border-radius: 6px;
      background: transparent;
      color: var(--_text-muted);
      cursor: pointer;
    }
    .action:hover {
      background: var(--_surface);
      color: var(--_text);
    }
    .action:focus-visible {
      outline: 2px solid color-mix(in srgb, var(--_accent) 50%, transparent);
      outline-offset: 1px;
      opacity: 1;
    }
    .action:disabled {
      opacity: 0.4;
      cursor: default;
    }
    .action[data-copied="true"] {
      color: var(--_accent);
    }

    /* ---- sources/citations ---- */
    .citations {
      display: flex;
      flex-direction: column;
      gap: 6px;
      margin-top: 8px;
    }
    .citations-title {
      font-size: 0.86em;
      font-weight: 600;
      color: var(--_text-muted);
    }
    .citations-list {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
    }
    .citation-pill {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      max-width: 100%;
      padding: 3px 10px 3px 4px;
      border: 1px solid var(--_border);
      border-radius: 999px;
      background: var(--_surface);
      color: var(--_text);
      font: inherit;
      font-size: 0.86em;
      text-decoration: none;
      cursor: pointer;
    }
    .citation-pill:hover {
      border-color: color-mix(in srgb, var(--_accent) 50%, transparent);
    }
    .citation-pill:focus-visible {
      outline: 2px solid color-mix(in srgb, var(--_accent) 50%, transparent);
      outline-offset: 1px;
    }
    .citation-index {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 18px;
      height: 18px;
      border-radius: 999px;
      background: color-mix(in srgb, var(--_accent) 14%, transparent);
      color: color-mix(in srgb, var(--_accent) 50%, transparent);
      font-size: 0.8em;
      font-weight: 600;
    }
    .citation-label {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    /* ---- "Thinking…" shimmer: a single bright band sweeps across the whole
       label (the canonical "shine text" effect), not per-character ---- */
    .thinking {
      display: inline-block;
      width: fit-content;
      color: var(--_text-muted);
      /* fallback (no background-clip: text): a gentle opacity pulse */
      animation: thinking-pulse 1.6s ease-in-out infinite;
    }
    @keyframes thinking-pulse {
      0%,
      100% {
        opacity: 0.5;
      }
      50% {
        opacity: 1;
      }
    }
    @supports (background-clip: text) or (-webkit-background-clip: text) {
      .thinking {
        /* endpoints are both muted, so the tiled (repeating) image joins
           seamlessly and the text is fully covered at every frame — no gaps */
        background-image: linear-gradient(
          100deg,
          var(--_text-muted) 0%,
          var(--_text-muted) 40%,
          var(--_text) 50%,
          var(--_text-muted) 60%,
          var(--_text-muted) 100%
        );
        background-size: 200% 100%;
        -webkit-background-clip: text;
        background-clip: text;
        -webkit-text-fill-color: transparent;
        color: transparent;
        animation: thinking-shimmer 2.2s linear infinite;
      }
      @keyframes thinking-shimmer {
        from {
          background-position: 100% 0;
        }
        to {
          background-position: -100% 0;
        }
      }
    }
    @media (prefers-reduced-motion: reduce) {
      .thinking {
        animation: none;
        background: none;
        -webkit-text-fill-color: currentColor;
        color: var(--_text-muted);
      }
    }

    /* ---- error ---- */
    .error {
      display: flex;
      flex-direction: column;
      gap: 2px;
      border: 1px solid color-mix(in srgb, var(--_danger) 35%, transparent);
      background: color-mix(in srgb, var(--_danger) 8%, transparent);
      color: var(--_danger);
      border-radius: calc(var(--_radius) * 0.8);
      padding: 8px 12px;
      font-size: 0.92em;
    }

    /* ---- empty state ---- */
    .empty {
      /* fills the whole content height (which already fills the scroller) so
         justify-content actually centers vertically */
      flex: 1;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 4px;
      padding: 16px;
      text-align: center;
    }
    .empty-title {
      margin: 0;
      font-weight: 600;
      font-size: 1.05em;
    }
    .empty-hint {
      margin: 0;
      color: var(--_text-muted);
    }

    /* ---- jump to bottom (anchored above the sticky composer) ---- */
    .jump {
      position: absolute;
      bottom: calc(100% + 12px);
      left: 50%;
      transform: translateX(-50%);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 34px;
      height: 34px;
      border: 1px solid var(--_border);
      border-radius: 999px;
      background: var(--_surface);
      color: var(--_text);
      cursor: pointer;
      box-shadow: 0 2px 8px rgb(0 0 0 / 0.12);
    }
    .jump:hover {
      border-color: var(--_accent);
    }
    .jump:focus-visible {
      outline: 2px solid color-mix(in srgb, var(--_accent) 50%, transparent);
      outline-offset: 1px;
    }

    /* ---- composer (sticky at the scroller bottom) ---- */
    .composer-row {
      position: sticky;
      bottom: 0;
      box-sizing: border-box;
      flex: none;
      /* negative inline margins extend the row to the container edges, and the
         internal padding re-inserts the composer aligned with the messages. The
         bottom inset comes from padding-bottom (the container has no bottom
         padding) — a negative margin here would overflow the scroller by 16px
         and create permanent scroll, even with no messages. */
      margin: 0 calc(-1 * var(--assistant-chat-padding, 16px)) 0;
      padding: 0 var(--assistant-chat-padding, 16px) var(--assistant-chat-padding, 16px);
    }
    /* ---- send queue (messages typed while streaming) ---- */
    .queue {
      /* above the veil (positioned, later in paint order) */
      position: relative;
      display: flex;
      flex-direction: column;
      gap: 6px;
      list-style: none;
      margin: 0 0 8px;
      padding: 0;
    }
    .queue-item {
      display: flex;
      align-items: center;
      gap: 4px;
      width: fit-content;
      max-width: 85%;
      /* auto inline-start margin pushes each item to the inline-END edge —
         direction-aware and RTL-safe (right in LTR, left in RTL) */
      margin-inline-start: auto;
      background: var(--_user-bubble-bg);
      color: var(--_user-bubble-text);
      border-radius: var(--_radius);
      padding-block: 4px;
      padding-inline: 12px 6px;
      font-size: 0.92em;
      opacity: 0.75;
    }
    .queue-text {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .queue-remove {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 20px;
      height: 20px;
      flex: none;
      border: none;
      border-radius: 999px;
      background: transparent;
      color: inherit;
      font-size: 14px;
      line-height: 1;
      cursor: pointer;
    }
    .queue-remove:hover {
      background: color-mix(in srgb, currentColor 12%, transparent);
    }
    .queue-remove:focus-visible {
      outline: 2px solid color-mix(in srgb, var(--_accent) 50%, transparent);
      outline-offset: 1px;
    }

    /* frosted glass on its own (absolute) element: the component is transparent
       and content slides behind the composer while scrolling — the veil blurs
       without knowing the host background. pointer-events none: clicks pass. */
    .composer-veil {
      position: absolute;
      inset: 0;
      backdrop-filter: var(--assistant-chat-composer-backdrop, blur(16px));
      /* top fade: the blur eases in instead of cutting sharply */
      mask-image: linear-gradient(transparent, black 33%);
      pointer-events: none;
    }
    /* backdrop-filter blurs everything painted BELOW the (positioned) veil;
       the composer and slotted content must paint above to stay sharp */
    .composer {
      position: relative;
    }
    ::slotted(*) {
      position: relative;
    }
    .composer {
      display: flex;
      align-items: flex-end;
      gap: 8px;
      /* inline 7px: the 1px border adds to the inset — 1 + 7 = 8, aligning the
         textarea text exactly with the message column (padding-inline 8) */
      padding: 8px 7px;
      background: var(--_surface);
      border: 1px solid var(--_border);
      border-radius: var(--_radius);
      transition: border-color 0.15s ease;
    }
    .composer:focus-within {
      border-color: color-mix(in srgb, var(--_accent) 50%, transparent);
    }
    .composer textarea {
      flex: 1;
      resize: none;
      border: none;
      outline: none;
      background: transparent;
      color: var(--_text);
      font: inherit;
      line-height: 1.5;
      min-height: 24px;
      max-height: 180px;
      /* no padding: the text aligns with the message column (the inset comes
         from the .composer padding). margin-block centers a single line against
         the 32px button (24 + 2×4 = 32) while keeping flex-end for multiline. */
      padding: 0;
      margin-block: 4px;
    }
    .composer textarea::placeholder {
      color: var(--_text-muted);
    }
    /* ghost button: no background; currentColor icon; hover = translucent wash
       derived from currentColor itself (works on any host theme) */
    .send {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 32px;
      height: 32px;
      flex: none;
      border: none;
      border-radius: calc(var(--_radius) * 0.8);
      background: transparent;
      color: inherit;
      cursor: pointer;
      transition: background-color 0.15s ease;
    }
    .send:disabled {
      opacity: 0.35;
      cursor: default;
    }
    .send:not(:disabled):hover {
      background: color-mix(in srgb, currentColor 12%, transparent);
    }
    .send:not(:disabled):active {
      background: color-mix(in srgb, currentColor 20%, transparent);
    }
    .send:focus-visible {
      outline: 2px solid color-mix(in srgb, var(--_accent) 50%, transparent);
      outline-offset: 2px;
    }
  `
}
