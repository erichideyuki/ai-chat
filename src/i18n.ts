/**
 * assistant-chat i18n — same pattern as the data-grid (grid-i18n.ts): built-in
 * translations keyed by language code, Lit context for the subtree language,
 * partial runtime overrides and region → base → default resolution.
 */
import { ContextProvider, ContextRoot, createContext } from "@lit/context"

/**
 * Set of user-facing strings rendered by the chat. Message content comes
 * from the host and is therefore not part of this contract.
 */
export interface ChatI18n {
  placeholder: string
  send: string
  stop: string
  copy: string
  copied: string
  rewind: string
  jumpToBottom: string
  emptyTitle: string
  emptyHint: string
  thinking: string
  sources: string
  errorTitle: string
  userMessage: string
  assistantMessage: string
  citation: string
  queued: string
  removeFromQueue: string
  chart: string
  downloadChart: string
  downloadHtml: string
  downloadPng: string
  downloadPdf: string
  chartFooter: string
}

export const DEFAULT_CHAT_LANGUAGE = "en"

/**
 * Built-in translations keyed by lowercase language code. Region specific
 * entries (e.g. `pt-br`) can be added through {@link setChatTranslation} and
 * take precedence over their base language.
 */
export const chatTranslations: Record<string, ChatI18n> = {
  en: {
    placeholder: "Type your message…",
    send: "Send message",
    stop: "Stop generating",
    copy: "Copy",
    copied: "Copied!",
    rewind: "Rewind conversation from here",
    jumpToBottom: "Jump to the latest message",
    emptyTitle: "Start a conversation",
    emptyHint: "Send a message to begin.",
    thinking: "Thinking…",
    sources: "Sources",
    errorTitle: "Something went wrong",
    userMessage: "Your message",
    assistantMessage: "Assistant response",
    citation: "Source",
    queued: "Queued messages",
    removeFromQueue: "Remove from queue",
    chart: "Chart",
    downloadChart: "Download chart",
    downloadHtml: "Interactive page (HTML)",
    downloadPng: "Image (PNG)",
    downloadPdf: "Document (PDF)",
    chartFooter: "Exported from the conversation",
  },
  pt: {
    placeholder: "Escreva sua mensagem…",
    send: "Enviar mensagem",
    stop: "Parar geração",
    copy: "Copiar",
    copied: "Copiado!",
    rewind: "Voltar a conversa daqui",
    jumpToBottom: "Ir para o fim da conversa",
    emptyTitle: "Comece uma conversa",
    emptyHint: "Envie uma mensagem para começar.",
    thinking: "Pensando…",
    sources: "Fontes",
    errorTitle: "Algo deu errado",
    userMessage: "Sua mensagem",
    assistantMessage: "Resposta do assistente",
    citation: "Fonte",
    queued: "Mensagens na fila",
    removeFromQueue: "Remover da fila",
    chart: "Gráfico",
    downloadChart: "Baixar gráfico",
    downloadHtml: "Página interativa (HTML)",
    downloadPng: "Imagem (PNG)",
    downloadPdf: "Documento (PDF)",
    chartFooter: "Exportado da conversa",
  },
  es: {
    placeholder: "Escribe tu mensaje…",
    send: "Enviar mensaje",
    stop: "Detener generación",
    copy: "Copiar",
    copied: "¡Copiado!",
    rewind: "Volver a la conversación desde aquí",
    jumpToBottom: "Ir al final de la conversación",
    emptyTitle: "Empieza una conversación",
    emptyHint: "Envía un mensaje para comenzar.",
    thinking: "Pensando…",
    sources: "Fuentes",
    errorTitle: "Algo salió mal",
    userMessage: "Tu mensaje",
    assistantMessage: "Respuesta del asistente",
    citation: "Fuente",
    queued: "Mensajes en cola",
    removeFromQueue: "Quitar de la cola",
    chart: "Gráfico",
    downloadChart: "Descargar gráfico",
    downloadHtml: "Página interactiva (HTML)",
    downloadPng: "Imagen (PNG)",
    downloadPdf: "Documento (PDF)",
    chartFooter: "Exportado de la conversación",
  },
  fr: {
    placeholder: "Écrivez votre message…",
    send: "Envoyer le message",
    stop: "Arrêter la génération",
    copy: "Copier",
    copied: "Copié !",
    rewind: "Revenir à la conversation à partir d’ici",
    jumpToBottom: "Aller à la fin de la conversation",
    emptyTitle: "Commencez une conversation",
    emptyHint: "Envoyez un message pour commencer.",
    thinking: "Réflexion…",
    sources: "Sources",
    errorTitle: "Une erreur est survenue",
    userMessage: "Votre message",
    assistantMessage: "Réponse de l’assistant",
    citation: "Source",
    queued: "Messages en file d’attente",
    removeFromQueue: "Retirer de la file",
    chart: "Graphique",
    downloadChart: "Télécharger le graphique",
    downloadHtml: "Page interactive (HTML)",
    downloadPng: "Image (PNG)",
    downloadPdf: "Document (PDF)",
    chartFooter: "Exporté depuis la conversation",
  },
  de: {
    placeholder: "Schreiben Sie Ihre Nachricht…",
    send: "Nachricht senden",
    stop: "Generierung stoppen",
    copy: "Kopieren",
    copied: "Kopiert!",
    rewind: "Unterhaltung ab hier zurücksetzen",
    jumpToBottom: "Zum Ende der Unterhaltung springen",
    emptyTitle: "Beginnen Sie eine Unterhaltung",
    emptyHint: "Senden Sie eine Nachricht, um zu beginnen.",
    thinking: "Denke nach…",
    sources: "Quellen",
    errorTitle: "Etwas ist schiefgelaufen",
    userMessage: "Ihre Nachricht",
    assistantMessage: "Antwort des Assistenten",
    citation: "Quelle",
    queued: "Wartende Nachrichten",
    removeFromQueue: "Aus der Warteschlange entfernen",
    chart: "Diagramm",
    downloadChart: "Diagramm herunterladen",
    downloadHtml: "Interaktive Seite (HTML)",
    downloadPng: "Bild (PNG)",
    downloadPdf: "Dokument (PDF)",
    chartFooter: "Aus der Unterhaltung exportiert",
  },
}

/**
 * Lit context carrying the default language for every chat in the subtree.
 * Uses a shared symbol so duplicate module copies resolve to the same context.
 */
export const chatLanguageContext = createContext<string | undefined>(Symbol.for("assistant-chat-language"))

const findTranslation = (language: string | undefined): ChatI18n | undefined => {
  if (!language) {
    return undefined
  }

  const normalized = language.toLowerCase()

  return chatTranslations[normalized] ?? chatTranslations[normalized.split("-")[0]!]
}

/**
 * Resolves the translation for a language code, falling back to the base
 * language and finally to {@link DEFAULT_CHAT_LANGUAGE}.
 */
export const resolveChatTranslation = (language?: string): ChatI18n =>
  findTranslation(language) ?? chatTranslations[DEFAULT_CHAT_LANGUAGE]!

/**
 * Overrides part (or all) of a built-in translation. Missing keys keep their
 * previous value, so a partial object is enough.
 */
export const setChatTranslation = (language: string, translation: Partial<ChatI18n>): void => {
  const key = language.toLowerCase()
  const base = chatTranslations[key] ?? findTranslation(language) ?? chatTranslations[DEFAULT_CHAT_LANGUAGE]!

  chatTranslations[key] = { ...base, ...translation }
}

// ContextRoot on the document: buffers unsatisfied context requests and
// re-dispatches them when a provider shows up AFTER the consumers
// (setChatLanguage called with chats already connected). Attached once at
// module load.
if (typeof document !== "undefined") {
  const attach = () => new ContextRoot().attach(document.body)
  if (document.body) attach()
  else document.addEventListener("DOMContentLoaded", attach, { once: true })
}

const languageProviders = new WeakMap<HTMLElement, ContextProvider<typeof chatLanguageContext>>()

/**
 * Provides a default language through Lit context on `host` (the document
 * body by default). Every chat without an explicit `language` inherits it.
 */
export const setChatLanguage = (language: string, host: HTMLElement = document.body): void => {
  const existing = languageProviders.get(host)

  if (existing) {
    existing.setValue(language)
    return
  }

  const provider = new ContextProvider(host, { context: chatLanguageContext, initialValue: language })

  provider.hostConnected()
  languageProviders.set(host, provider)
}
