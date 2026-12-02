import { type Ref, ref } from 'vue';
import type { SessionView } from '@/utils/bisect/domain';
import { describeError } from '@/utils/errors';
import { messenger } from '@/utils/messaging';

export type PanelState = 'loading' | 'ready' | 'error';

/**
 * The panel's shared command wrapper. Every message goes through `run`, so the busy flag,
 * the single alert and the post-refusal re-read cannot drift between screens.
 *
 * A refused session command still wrote to the log — drift pauses before the command runs —
 * so the refusal is the only signal the panel gets. Re-reading the session turns that into
 * the paused screen instead of a bare error string.
 */
export function useCommandRunner(session: Ref<SessionView | null>) {
  const state = ref<PanelState>('loading');
  const busy = ref(false);
  const errorMessage = ref<string | null>(null);

  async function refreshSessionAfterRefusal(): Promise<void> {
    if (session.value === null) return;
    const current = await messenger.sendMessage('getSession').catch(() => null);
    if (current !== null) session.value = current;
  }

  async function run<T>(command: () => Promise<T>): Promise<T | null> {
    busy.value = true;
    try {
      const result = await command();
      errorMessage.value = null;
      return result;
    } catch (error) {
      errorMessage.value = describeError(error);
      await refreshSessionAfterRefusal();
      return null;
    } finally {
      busy.value = false;
    }
  }

  /** Re-reads the session so the panel converges on the same decorated view a fresh one sees. */
  async function refreshSession(): Promise<void> {
    const current = await messenger.sendMessage('getSession').catch(() => null);
    if (current !== null) session.value = current;
  }

  return { state, busy, errorMessage, run, refreshSession, refreshSessionAfterRefusal };
}
