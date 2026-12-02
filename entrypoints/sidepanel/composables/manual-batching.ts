import { computed, type Ref, ref } from 'vue';
import type { DriftReport, EnabledStateMap, ManualBatch, SessionView } from '@/utils/bisect/domain';
import { type ManualStateReport, watchManualState } from '@/utils/bisect/manual-state';
import { messenger } from '@/utils/messaging';
import { type ManualProgress, manualProgress, plural } from '../presentation';

export interface ManualBatchingDependencies {
  session: Ref<SessionView | null>;
  run<T>(command: () => Promise<T>): Promise<T | null>;
}

/**
 * The assisted rail's live progress. The batch shape comes from the log's own trial target,
 * while the actual states come from `getDrift` and from the report the background publishes
 * after debouncing the user's own toggles.
 *
 * A published report is adopted only when it names the session and round on screen, so a
 * late write can never move the counter of a batch the user already left, and it never
 * invents a batch: the checklist shape stays the panel's own.
 */
export function useManualBatching({ session, run }: ManualBatchingDependencies) {
  const manualBatch = ref<ManualBatch | null>(null);
  const manualDrift = ref<DriftReport | null>(null);
  const addonManagerMessage = ref<string | null>(null);

  const manualActual = computed<EnabledStateMap>(() => manualDrift.value?.actual ?? {});

  const manual = computed<ManualProgress | null>(() =>
    manualBatch.value === null ? null : manualProgress(manualBatch.value, manualActual.value),
  );

  const manualProgressAnnouncement = computed(() => {
    const progress = manual.value;
    if (progress === null) return 'Waiting for the extension list.';
    if (progress.complete) return 'Every candidate is in the baseline state. Verify to continue.';
    return `${progress.done} of ${progress.total} done. ${plural(progress.remainingIds.length, 'extension')} still to toggle.`;
  });

  /**
   * A manual batch has no `applyTargetState` result to show: the batch is the trial's own
   * target, and the drift tells the panel how far along the user is.
   */
  async function refreshManualState(): Promise<void> {
    const current = session.value;
    const trial = current?.currentTrial ?? null;
    if (current === null || current.status !== 'awaiting-manual-toggle' || trial === null) {
      manualBatch.value = null;
      manualDrift.value = null;
      return;
    }
    const drift = await run(() => messenger.sendMessage('getDrift'));
    if (drift === null) return;
    manualDrift.value = drift;
    manualBatch.value = current.manualBatch ?? { enableIds: trial.enabledIds, disableIds: trial.disabledIds };
  }

  function adoptManualState(report: ManualStateReport | null): void {
    const current = session.value;
    const trial = current?.currentTrial ?? null;
    if (current === null || trial === null) return;
    if (current.status !== 'awaiting-manual-toggle') return;
    if (report === null || report.sessionId !== current.sessionId || report.round !== trial.round) return;
    manualDrift.value = report.drift;
    manualBatch.value = current.manualBatch ?? { enableIds: trial.enabledIds, disableIds: trial.disabledIds };
  }

  function clearManualBatch(): void {
    manualBatch.value = null;
    manualDrift.value = null;
  }

  function watchForManualStateChanges(): () => void {
    return watchManualState(adoptManualState);
  }

  return {
    manualBatch,
    manualDrift,
    addonManagerMessage,
    manual,
    manualProgressAnnouncement,
    refreshManualState,
    clearManualBatch,
    watchForManualStateChanges,
  };
}
