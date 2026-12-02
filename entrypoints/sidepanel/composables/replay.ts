import { computed, ref } from 'vue';
import type { BisectLog, ReplayResult } from '@/utils/bisect/domain';
import { messenger } from '@/utils/messaging';
import {
  applyReplayEdits,
  correctionCount,
  type ReplayEdits,
  type ReplayRoundRow,
  replayRounds,
  toggleEdit,
} from '../replay';

export interface ReplayDependencies {
  run<T>(command: () => Promise<T>): Promise<T | null>;
  clearCopyStatus(): void;
}

/**
 * The replay editor. Edits live in panel state only, so the persisted log stays append-only
 * and closing the screen discards every correction.
 */
export function useReplay({ run, clearCopyStatus }: ReplayDependencies) {
  const replayOpen = ref(false);
  const replaySource = ref<BisectLog | null>(null);
  const replayEdits = ref<ReplayEdits>({});
  const replayResult = ref<ReplayResult | null>(null);

  const replayRows = computed<ReplayRoundRow[]>(() => replayRounds(replaySource.value, replayEdits.value));

  const replayCorrections = computed(() => correctionCount(replayEdits.value, replaySource.value));

  const replayDifferences = computed(() => replayResult.value?.batchDifferences ?? []);

  async function openReplay(): Promise<void> {
    clearCopyStatus();
    replayEdits.value = {};
    replayResult.value = null;
    const log = await run(() => messenger.sendMessage('getLog'));
    if (log === null) return;
    replaySource.value = log;
    replayOpen.value = true;
  }

  function closeReplay(): void {
    replayOpen.value = false;
    replaySource.value = null;
    replayEdits.value = {};
    replayResult.value = null;
    clearCopyStatus();
  }

  function correctVerdict(round: number): void {
    const row = replayRows.value.find((entry) => entry.round === round);
    if (row === undefined) return;
    replayEdits.value = toggleEdit(replayEdits.value, round, row.editedVerdict);
    replayResult.value = null;
  }

  function discardReplayEdits(): void {
    replayEdits.value = {};
    replayResult.value = null;
  }

  async function runReplay(): Promise<void> {
    const source = replaySource.value;
    if (source === null) return;
    const copy = applyReplayEdits(source, { ...replayEdits.value });
    const result = await run(() => messenger.sendMessage('replayLog', { log: copy }));
    if (result !== null) replayResult.value = result;
  }

  /** Drops the replay screen when the session's log is replaced. */
  function resetReplay(): void {
    replayOpen.value = false;
    replaySource.value = null;
    replayEdits.value = {};
    replayResult.value = null;
    clearCopyStatus();
  }

  return {
    replayOpen,
    replaySource,
    replayEdits,
    replayResult,
    replayRows,
    replayCorrections,
    replayDifferences,
    openReplay,
    closeReplay,
    correctVerdict,
    discardReplayEdits,
    runReplay,
    resetReplay,
  };
}
