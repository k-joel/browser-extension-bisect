import { ref } from 'vue';
import type { CopyStatus } from '../clipboard';
import { copyText, MANUAL_COPY_MESSAGE } from '../clipboard';

/**
 * The clipboard result shared by the history and replay screens. Both report a success, an
 * error, or the manual fallback the same way, and both reveal the selectable text with the
 * same message, so the status construction lives in one place.
 */
export function createCopyStatus() {
  const status = ref<CopyStatus | null>(null);

  async function publishCopy(label: string, text: string): Promise<void> {
    const outcome = await copyText(text);
    status.value =
      outcome === 'copied'
        ? { kind: 'copied', message: `${label} is on the clipboard.`, text: null }
        : { kind: 'error', message: MANUAL_COPY_MESSAGE, text };
  }

  function clearCopyStatus(): void {
    status.value = null;
  }

  return { status, publishCopy, clearCopyStatus };
}
