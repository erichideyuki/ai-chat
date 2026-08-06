/**
 * assistant-chat — purely visual chat web component (Lit).
 *
 * Importing this module registers <assistant-chat> (and the internal markdown
 * element) with a guard: safe for double imports, multiple bundles and SSR
 * (only registers when window exists).
 */
import { AssistantChat } from "./components/assistant-chat.js"
import { AssistantChatChart } from "./components/assistant-chat-chart.js"
import { AssistantChatFence } from "./components/assistant-chat-fence.js"
import { AssistantChatMarkdown } from "./components/assistant-chat-markdown.js"

function define(tag: string, ctor: CustomElementConstructor) {
  if (typeof window === "undefined") return
  if (customElements.get(tag)) return
  customElements.define(tag, ctor)
}

define("assistant-chat-markdown", AssistantChatMarkdown)
define("assistant-chat-chart", AssistantChatChart)
define("assistant-chat-fence", AssistantChatFence)
define("assistant-chat", AssistantChat)

export { AssistantChat, AssistantChatChart, AssistantChatFence, AssistantChatMarkdown }
export { parseChartSpec } from "./internal/chart/spec.js"
export type { ChartSeriesSpec, ChartSpec, ChartType } from "./internal/chart/spec.js"
export {
  fenceRendererFor,
  hasFenceRenderer,
  registerFenceRenderer,
  unregisterFenceRenderer,
} from "./internal/markdown/renderers.js"
export type { FenceRenderContext, FenceRenderer, FenceRenderResult } from "./internal/markdown/renderers.js"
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
  ChartDownloadFormat,
  ChatChartDownloadDetail,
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
    "assistant-chat-chart": AssistantChatChart
    "assistant-chat-fence": AssistantChatFence
  }
  interface HTMLElementEventMap {
    "chat-send": CustomEvent<import("./types.js").ChatSendDetail>
    "chat-stop": CustomEvent<import("./types.js").ChatStopDetail>
    "chat-rewind": CustomEvent<import("./types.js").ChatRewindDetail>
    "chat-copy": CustomEvent<import("./types.js").ChatCopyDetail>
    "chat-citation-click": CustomEvent<import("./types.js").ChatCitationClickDetail>
    "chat-chart-download": CustomEvent<import("./types.js").ChatChartDownloadDetail>
  }
}
