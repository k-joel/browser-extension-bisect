import { computed, type Ref, ref } from 'vue';
import type { BisectLog, SessionView } from '@/utils/bisect/domain';
import { messenger } from '@/utils/messaging';
import { buildHistory, type HistoryModel } from '../history';
import { plural } from '../presentation';

export interface HistoryDependencies {
  session: Ref<SessionView | null>;
  run<T>(command: () => Promise<T>): Promise<T | null>;
  clearCopyStatus(): void;
}

/**
 * The read-only history screen. The log is fetched when the screen opens and re-fetched by
 * any mutation that runs while it is open, so the log-backed text never disagrees with the
 * session view rendered beside it.
 */
export function useHistory({ session, run, clearCopyStatus }: HistoryDependencies) {
  const historyOpen = ref(false);
  const historyLog = ref<BisectLog | null>(null);

  const historyModel = computed<HistoryModel | null>(() =>
    session.value === null ? null : buildHistory(session.value, historyLog.value),
  );

  const historyAnnouncement = computed(() => {
    const model = historyModel.value;
    if (model === null) return 'No session history yet.';
    return `${plural(model.entries.length, 'entry', 'entries')} in the history. ${model.outcome.label}.`;
  });

  async function openHistory(): Promise<void> {
    clearCopyStatus();
    historyLog.value = await run(() => messenger.sendMessage('getLog'));
    historyOpen.value = true;
  }

  function closeHistory(): void {
    historyOpen.value = false;
    clearCopyStatus();
  }

  async function refreshHistoryIfOpen(): Promise<void> {
    if (!historyOpen.value) return;
    historyLog.value = await run(() => messenger.sendMessage('getLog'));
  }

  /** Drops the log backing the history screen when the session's log is replaced. */
  function resetHistory(): void {
    historyOpen.value = false;
    historyLog.value = null;
  }

  return {
    historyOpen,
    historyLog,
    historyModel,
    historyAnnouncement,
    openHistory,
    closeHistory,
    refreshHistoryIfOpen,
    resetHistory,
  };
}
