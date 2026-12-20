/**
 * Reliable clipboard writer for Electron + browser contexts.
 * Prefers Electron's native `window.studioApi.copyText` IPC bridge, falling back to
 * `navigator.clipboard.writeText` and a hidden textarea `execCommand('copy')`.
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    const studioApi = (window as unknown as { studioApi?: { copyText?: (t: string) => Promise<unknown> } }).studioApi;
    if (studioApi?.copyText) {
      await studioApi.copyText(text);
      return true;
    }
  } catch {
    // fall through to browser clipboard
  }
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through to execCommand
  }
  try {
    if (typeof document !== 'undefined') {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    }
  } catch {
    // ignore
  }
  return false;
}
