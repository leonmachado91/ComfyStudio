export function postMessageToParent(message: Record<string, unknown>): void {
  if (typeof window === "undefined" || window.parent === window) return;
  let targetOrigin: string | null = null;
  if (document.referrer) {
    try {
      const parsed = new URL(document.referrer);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        targetOrigin = parsed.origin;
      }
    } catch {
      targetOrigin = null;
    }
  }
  if (!targetOrigin) return;
  window.parent.postMessage(message, targetOrigin);
}
