/**
 * Clipboard write with opencode ordering: hidden textarea + execCommand("copy")
 * first (synchronous within the user gesture; works in webviews where the async
 * API is permission-gated), falling back to navigator.clipboard.writeText.
 */
export async function writeClipboard(text: string): Promise<boolean> {
  try {
    const area = document.createElement("textarea")
    area.value = text
    area.setAttribute("readonly", "")
    area.style.position = "fixed"
    area.style.top = "-9999px"
    area.style.opacity = "0"
    document.body.appendChild(area)
    area.select()
    const ok = document.execCommand("copy")
    area.remove()
    if (ok) return true
  } catch {
    // fall through to the fallback
  }
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}
