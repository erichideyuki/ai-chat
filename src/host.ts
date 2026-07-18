/**
 * attachChatHost — optional glue between <assistant-chat> and ANY answer source
 * (a real model via the host's fetch/SSE, or a fake model). Zero transport
 * here: the host implements `onSend` and decides where tokens come from.
 *
 * Keeps the message list, creates the user message and the assistant stub,
 * exposes a ReplyHandle (append/setCitations/done/error) and handles rewind
 * ("truncate" drops messages >= id and returns the text to the composer).
 */
import type { AssistantChat } from "./components/assistant-chat.js"
import type { ChatMessage, ChatRewindDetail, ChatSendDetail, Citation, TextPart } from "./types.js"

let lastTime = 0
let counter = 0

/** Monotonic, lexicographically sortable id (base36 timestamp + counter). */
export function newId(): string {
  const now = Date.now()
  if (now === lastTime) {
    counter++
  } else {
    lastTime = now
    counter = 0
  }
  return `${now.toString(36).padStart(9, "0")}${counter.toString(36).padStart(3, "0")}`
}

export interface ReplyHandle {
  readonly messageId: string
  /** Forwards a text chunk to the live channel. */
  append(delta: string): void
  /** Attaches/replaces the answer's citations (snapshot; safe mid-stream). */
  setCitations(citations: Citation[]): void
  /** Finishes with a full snapshot, status "complete". */
  done(): void
  /** Finishes with status "error" and a message. */
  error(message: string): void
}

export interface SendContext {
  text: string
  /** Immutable list AFTER appending the user message and the assistant stub. */
  messages: ChatMessage[]
  user: ChatMessage
  reply: ReplyHandle
  /** Aborted when a new send or a rewind preempts this turn. */
  signal: AbortSignal
}

export interface AttachOptions {
  /** "truncate": drops messages >= id and returns the user text to the composer. */
  onRewind?: "truncate" | ((messageId: string) => void)
  initialMessages?: ChatMessage[]
}

export function attachChatHost(
  el: AssistantChat,
  onSend: (ctx: SendContext) => void | Promise<void>,
  opts?: AttachOptions,
): () => void {
  let messages: ChatMessage[] = opts?.initialMessages ?? []
  let abort: AbortController | null = null
  /** Finishes the current turn with the accumulated text (used by chat-stop). */
  let stopCurrent: (() => void) | null = null

  const commit = () => {
    el.messages = messages.slice()
  }

  const patchMessage = (id: string, patch: (message: ChatMessage) => ChatMessage) => {
    messages = messages.map((m) => (m.id === id ? patch(m) : m))
    commit()
  }

  const handleSend = (event: Event) => {
    const { text } = (event as CustomEvent<ChatSendDetail>).detail
    abort?.abort()
    abort = new AbortController()
    const signal = abort.signal

    // abandoned previous turn (programmatic preemption): never leave an orphan "streaming"
    messages = messages.map((m) => (m.status === "streaming" ? { ...m, status: "complete" } : m))

    const user: ChatMessage = {
      id: newId(),
      role: "user",
      parts: [{ id: newId(), type: "text", text }],
      createdAt: Date.now(),
    }
    const partId = newId()
    const assistant: ChatMessage = {
      id: newId(),
      role: "assistant",
      status: "streaming",
      parts: [{ id: partId, type: "text", text: "" }],
      createdAt: Date.now(),
    }
    messages = [...messages, user, assistant]
    commit()

    let acc = ""
    let citations: Citation[] | undefined
    let finished = false

    stopCurrent = () => {
      // order matters: finish BEFORE aborting (finalize ignores signal.aborted)
      finalize("complete")
      abort?.abort()
      abort = null
      stopCurrent = null
    }

    const finalize = (status: "complete" | "error", errorMessage?: string) => {
      if (finished || signal.aborted) return
      finished = true
      patchMessage(assistant.id, (m) => ({
        ...m,
        status,
        error: errorMessage,
        parts: m.parts.map((p) =>
          p.id === partId ? ({ ...p, type: "text", text: acc, citations } satisfies TextPart) : p,
        ),
      }))
    }

    const reply: ReplyHandle = {
      messageId: assistant.id,
      append(delta) {
        if (finished || signal.aborted) return
        acc += delta
        el.appendDelta({ messageId: assistant.id, partId, delta })
      },
      setCitations(next) {
        if (finished || signal.aborted) return
        citations = next
        patchMessage(assistant.id, (m) => ({
          ...m,
          parts: m.parts.map((p) =>
            p.id === partId ? ({ ...p, type: "text", text: acc, citations } satisfies TextPart) : p,
          ),
        }))
      },
      done: () => finalize("complete"),
      error: (message) => finalize("error", message),
    }

    Promise.resolve(onSend({ text, messages: messages.slice(), user, reply, signal })).catch((error) => {
      if (!signal.aborted) reply.error(error instanceof Error ? error.message : String(error))
    })
  }

  const handleRewind = (event: Event) => {
    const { messageId } = (event as CustomEvent<ChatRewindDetail>).detail
    const custom = opts?.onRewind
    if (typeof custom === "function") {
      custom(messageId)
      return
    }
    if (custom !== "truncate" && custom !== undefined) return
    // truncate (default): abort the current turn, drop >= id, return text to the composer
    abort?.abort()
    abort = null
    stopCurrent = null
    const index = messages.findIndex((m) => m.id === messageId)
    if (index < 0) return
    const removed = messages[index]
    messages = messages.slice(0, index)
    commit()
    const text = removed?.parts.find((p): p is TextPart => p.type === "text")?.text ?? ""
    if (text) el.setDraft(text)
  }

  const handleStop = () => {
    stopCurrent?.()
  }

  el.addEventListener("chat-send", handleSend)
  el.addEventListener("chat-rewind", handleRewind)
  el.addEventListener("chat-stop", handleStop)
  commit()

  return () => {
    abort?.abort()
    el.removeEventListener("chat-send", handleSend)
    el.removeEventListener("chat-rewind", handleRewind)
    el.removeEventListener("chat-stop", handleStop)
  }
}
