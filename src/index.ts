/**
 * assistant-chat — purely visual chat web component (Lit).
 *
 * Importing this module registers <assistant-chat> (and the internal markdown
 * element) with a guard: safe for double imports, multiple bundles and SSR
 * (only registers when window exists).
 */
import { AssistantChat } from "./components/assistant-chat.js"
import { AssistantChatMarkdown } from "./components/assistant-chat-markdown.js"

function define(tag: string, ctor: CustomElementConstructor) {
  if (typeof window === "undefined") return
  if (customElements.get(tag)) return
  customElements.define(tag, ctor)
}

define("assistant-chat-markdown", AssistantChatMarkdown)
define("assistant-chat", AssistantChat)

export { AssistantChat, AssistantChatMarkdown }
export { attachChatHost, newId } from "./host.js"
export type { AttachOptions, ReplyHandle, SendContext } from "./host.js"
export { anthropicStream } from "./adapters/anthropic.js"
export { openAIStream } from "./adapters/openai.js"
export { readSseEvents } from "./adapters/sse.js"
export type { SseEvent, SseSource } from "./adapters/sse.js"
export { pipeToReply } from "./adapters/types.js"
export type { ProviderStreamEvent } from "./adapters/types.js"
export { resolveSpeed, speedToCps } from "./internal/speed.js"
export type { ChatSpeed } from "./internal/speed.js"
export {
  chatLanguageContext,
  chatTranslations,
  DEFAULT_CHAT_LANGUAGE,
  resolveChatTranslation,
  setChatLanguage,
  setChatTranslation,
} from "./i18n.js"
export type { ChatI18n } from "./i18n.js"
export type {
  ChatCitationClickDetail,
  ChatCopyDetail,
  ChatMessage,
  ChatPart,
  ChatRewindDetail,
  ChatRole,
  ChatSendDetail,
  ChatStatus,
  ChatStopDetail,
  Citation,
  TextDelta,
  TextPart,
  UnknownPart,
} from "./types.js"

declare global {
  interface HTMLElementTagNameMap {
    "assistant-chat": AssistantChat
    "assistant-chat-markdown": AssistantChatMarkdown
  }
  interface HTMLElementEventMap {
    "chat-send": CustomEvent<import("./types.js").ChatSendDetail>
    "chat-stop": CustomEvent<import("./types.js").ChatStopDetail>
    "chat-rewind": CustomEvent<import("./types.js").ChatRewindDetail>
    "chat-copy": CustomEvent<import("./types.js").ChatCopyDetail>
    "chat-citation-click": CustomEvent<import("./types.js").ChatCitationClickDetail>
  }
}
