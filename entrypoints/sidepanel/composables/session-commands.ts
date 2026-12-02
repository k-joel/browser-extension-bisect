import { computed, type Ref, ref } from 'vue';
import type {
  BisectConfig,
  CapabilityReport,
  RestoreError,
  RestoreResult,
  SessionView,
  SnapshotChange,
  StartupReconciliation,
} from '@/utils/bisect/domain';
import { UNKNOWN_CAPABILITY } from '@/utils/bisect/events';
import { messenger } from '@/utils/messaging';
import { enableExtensionWithClick } from '../escalation';
import { baselineModeFor } from '../presentation';

/** The restore envelope a mutation reports, as the panel keeps it between renders. */
export interface RestoreOutcomeState {
  restored: boolean;
  errors: RestoreError[];
  manualIds?: string[];
  declined?: boolean;
}

export interface SessionCommandDependencies {
  session: Ref<SessionView | null>;
  capability: Ref<CapabilityReport | null>;
  included: Ref<{ id: string }[]>;
  testTab: Ref<BisectConfig['testTab']>;
  preflightOpen: Ref<boolean>;
  restoreOutcome: Ref<RestoreOutcomeState | null>;
  assistedRestore: Ref<RestoreResult | null>;
  restoreAccepted: Ref<boolean>;
  startupReconciliation: Ref<StartupReconciliation | null>;
  startupDismissed: Ref<boolean>;
  run<T>(command: () => Promise<T>): Promise<T | null>;
  refreshSession(): Promise<void>;
  refreshConfig(): Promise<void>;
  refreshManualState(): Promise<void>;
  clearManualBatch(): void;
  refreshHistoryIfOpen(): Promise<void>;
  resetHistory(): void;
  resetReplay(): void;
  refreshStartupOffer(): Promise<void>;
  clearStartupOffer(): void;
}

/**
 * The panel's session half: every session command plus the per-command screen bookkeeping.
 *
 * Each wrapper stays thin. `run` owns the busy flag and the alert, `applyMutation` owns the
 * "apply the returned view, then re-read what is derived" step, and the wrapper adds only
 * what is peculiar to its command.
 */
export function useSessionCommands({
  session,
  capability,
  included,
  testTab,
  preflightOpen,
  restoreOutcome,
  assistedRestore,
  restoreAccepted,
  startupReconciliation,
  startupDismissed,
  run,
  refreshSession,
  refreshConfig,
  refreshManualState,
  clearManualBatch,
  refreshHistoryIfOpen,
  resetHistory,
  resetReplay,
  refreshStartupOffer,
  clearStartupOffer,
}: SessionCommandDependencies) {
  const reloadMessage = ref<string | null>(null);
  const dismissedSnapshotKeys = ref<string[]>([]);

  function undismissedChanges(): SnapshotChange[] {
    const current = session.value;
    if (current === null) return [];
    return current.changes.filter((change) => !dismissedSnapshotKeys.value.includes(snapshotKeyOf(change)));
  }

  /**
   * The warning is the install case only: a pausing change already owns the screen, and it
   * says everything the warning would, so showing both would announce the same event twice.
   */
  const snapshotWarningVisible = computed(() => {
    const current = session.value;
    if (current === null || current.status === 'paused') return false;
    return undismissedChanges().length > 0;
  });

  /** The announcement is the pause's own wording, so it must include a pausing change. */
  const snapshotAnnouncement = computed(() => {
    const changes = undismissedChanges();
    if (changes.length === 0) return '';
    const described = changes
      .map((change) => `${change.name} was ${change.kind === 'installed' ? 'installed' : change.kind}`)
      .join(', ');
    return `The browser changed under this session: ${described}. The candidates are unchanged.`;
  });

  function snapshotKeyOf(change: Pick<SnapshotChange, 'kind' | 'extensionId'>): string {
    return `${change.kind}:${change.extensionId}`;
  }

  function dismissSnapshotWarning(): void {
    const current = session.value;
    if (current === null) return;
    const seen = new Set([...dismissedSnapshotKeys.value, ...current.changes.map(snapshotKeyOf)]);
    dismissedSnapshotKeys.value = [...seen];
  }

  /**
   * Drops the per-screen restore state. A restore belongs to one log, so a command that
   * replaces the log, or records a new restore, must clear what the old screen showed.
   */
  function resetRestoreView(): void {
    restoreOutcome.value = null;
    assistedRestore.value = null;
    restoreAccepted.value = false;
  }

  async function applyMutation(result: { session: SessionView; restore: RestoreOutcomeState | null }): Promise<void> {
    session.value = result.session;
    if (result.restore !== null) restoreOutcome.value = result.restore;
    assistedRestore.value = null;
    restoreAccepted.value = false;
    await refreshSession();
    await refreshHistoryIfOpen();
    await refreshStartupOffer();
  }

  async function startBaseline(): Promise<void> {
    const candidateIds = included.value.map((candidate) => candidate.id);
    const mode = baselineModeFor(capability.value ?? UNKNOWN_CAPABILITY, 'manual');
    const boundTab = testTab.value;
    const result = await run(() =>
      messenger.sendMessage('startSession', {
        candidateIds,
        baselineMode: mode,
        testTab: boundTab === null ? null : { tabId: boundTab.tabId, url: boundTab.url },
      }),
    );
    if (result === null) return;
    session.value = result;
    preflightOpen.value = false;
    resetRestoreView();
    await refreshManualState();
  }

  async function applyTrial(): Promise<void> {
    const result = await run(() => messenger.sendMessage('applyTrial'));
    if (result === null) return;
    session.value = result;
    await refreshSession();
    await refreshManualState();
    await refreshHistoryIfOpen();
  }

  async function retryTrial(): Promise<void> {
    const result = await run(() => messenger.sendMessage('retryTrial', {}));
    if (result === null) return;
    await applyMutation(result);
    await refreshManualState();
  }

  async function resync(): Promise<void> {
    const result = await run(() => messenger.sendMessage('resyncSession'));
    if (result === null) return;
    await applyMutation(result);
    await refreshManualState();
  }

  async function undoLastVerdict(): Promise<void> {
    const result = await run(() => messenger.sendMessage('undoLastVerdict'));
    if (result === null) return;
    await applyMutation(result);
    await refreshManualState();
  }

  async function submitVerdict(verdict: 'persists' | 'gone'): Promise<void> {
    const result = await run(() => messenger.sendMessage('submitVerdict', { verdict }));
    if (result !== null) await applyMutation(result);
  }

  async function confirmManualState(): Promise<void> {
    await refreshManualState();
    const confirmed = await run(() => messenger.sendMessage('confirmManualState'));
    if (confirmed === null) return;
    session.value = confirmed;
    clearManualBatch();
  }

  async function attestExternal(): Promise<void> {
    const result = await run(() => messenger.sendMessage('recordExternalBaseline'));
    if (result !== null) session.value = result;
  }

  async function openAddonManager(message: Ref<string | null>): Promise<void> {
    message.value = null;
    const result = await run(() => messenger.sendMessage('openAddonManager'));
    if (result === null) return;
    message.value = result.opened
      ? 'The Add-ons Manager is open in a new tab. Turn the listed extensions off, then verify.'
      : `The Add-ons Manager could not be opened (${result.error ?? 'unknown reason'}). Use the copyable list instead.`;
  }

  async function reloadTestTab(): Promise<void> {
    reloadMessage.value = null;
    const result = await run(() => messenger.sendMessage('reloadTestTab'));
    if (result === null) return;
    reloadMessage.value = result.ok
      ? 'The test tab reloaded.'
      : (result.error ?? 'The test tab could not be reloaded.');
  }

  async function resumeFromStartup(): Promise<void> {
    const result = await run(() => messenger.sendMessage('resumeSession'));
    if (result === null) return;
    clearStartupOffer();
    await applyMutation(result);
    await refreshManualState();
  }

  /**
   * The gesture-bound retry: `setEnabled` must run in the click handler's own task, so the
   * escalation module makes the call and only the outcome crosses the message boundary.
   */
  async function enableWithClick(extensionId: string): Promise<void> {
    const outcome = await enableExtensionWithClick(extensionId);
    const payload = outcome.ok
      ? { extensionId: outcome.extensionId, ok: true }
      : { extensionId: outcome.extensionId, ok: false, error: outcome.error ?? 'unknown reason' };
    const result = await run(() => messenger.sendMessage('recordEscalationResult', payload));
    if (result === null) return;
    await applyMutation(result);
    await refreshManualState();
  }

  /**
   * The fresh snapshot a mid-session change asks for: the session id changes, so the panel
   * drops every cached view and re-reads the candidates.
   */
  async function restartSession(): Promise<void> {
    const result = await run(() => messenger.sendMessage('restartSession'));
    if (result === null) return;
    await applyMutation(result);
    dismissedSnapshotKeys.value = [];
    resetRestoreView();
    await refreshConfig();
    await refreshManualState();
  }

  /**
   * A finished session gives way to a new one. The replacement log starts empty, which is
   * exactly the "no session" state the picker renders; a `null` result is success here.
   */
  async function startNewSession(): Promise<void> {
    const next = await run(() => messenger.sendMessage('startNewSession'));
    session.value = next;
    resetHistory();
    resetReplay();
    resetRestoreView();
    reloadMessage.value = null;
    clearManualBatch();
    dismissedSnapshotKeys.value = [];
    clearStartupOffer();
    preflightOpen.value = false;
    await refreshConfig();
  }

  return {
    reloadMessage,
    snapshotWarningVisible,
    snapshotAnnouncement,
    dismissSnapshotWarning,
    resetRestoreView,
    applyMutation,
    startBaseline,
    applyTrial,
    retryTrial,
    resync,
    undoLastVerdict,
    submitVerdict,
    confirmManualState,
    attestExternal,
    openAddonManager,
    reloadTestTab,
    resumeFromStartup,
    enableWithClick,
    restartSession,
    startNewSession,
    startupReconciliation,
    startupDismissed,
  };
}
