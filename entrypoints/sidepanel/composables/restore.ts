import { computed, type Ref } from 'vue';
import type {
  CandidateExtension,
  CapabilityReport,
  RestoreError,
  RestoreResult,
  SessionView,
} from '@/utils/bisect/domain';
import { messenger } from '@/utils/messaging';
import {
  describeRestoreStatus,
  findCandidate,
  isAssisted,
  type RestoreOutcome,
  type RestoreStatus,
  type RestoreSummary,
  summarizeRestore,
} from '../presentation';

export interface RestoreOutcomeState {
  restored: boolean;
  errors: RestoreError[];
  manualIds?: string[];
  declined?: boolean;
}

export interface RestoreDependencies {
  session: Ref<SessionView | null>;
  capability: Ref<CapabilityReport | null>;
  restoreOutcome: Ref<RestoreOutcomeState | null>;
  assistedRestore: Ref<RestoreResult | null>;
  restoreAccepted: Ref<boolean>;
  run<T>(command: () => Promise<T>): Promise<T | null>;
  /** Applies a mutation's view and restore envelope, then re-reads the derived state. */
  applyMutation(result: { session: SessionView; restore: RestoreOutcomeState | null }): Promise<void>;
}

/**
 * Restore is the one action present on every screen, and it reports three different
 * leftovers: a re-enable the browser refused, a candidate the user still has to switch on,
 * and the explicit accept of what remains. The status the restored screen renders is derived
 * from the recorded `session-reset`, never from the `restored` status alone.
 */
export function useRestore({
  session,
  capability,
  restoreOutcome,
  assistedRestore,
  restoreAccepted,
  run,
  applyMutation,
}: RestoreDependencies) {
  const culprits = computed<CandidateExtension[]>(() => (session.value === null ? [] : session.value.candidateOrder));

  const culprit = computed(() => findCandidate(culprits.value, session.value?.culpritId ?? null));

  const restoreSummary = computed<RestoreSummary | null>(() =>
    restoreOutcome.value === null ? null : summarizeRestore(restoreOutcome.value as RestoreOutcome, culprits.value),
  );

  /**
   * The outcome the restored screen renders. The panel's own `restoreOutcome` is the freshest
   * report, but a panel that reopened after the restore has none, so the recorded
   * `session-reset` on the session view is the fallback. The screen never reads the status: a
   * `restored` status is an audit state, not a claim that the browser state matches.
   */
  const restoredOutcome = computed<RestoreOutcome | null>(() => {
    if (restoreOutcome.value !== null) return restoreOutcome.value as RestoreOutcome;
    const recorded = session.value?.restore ?? null;
    if (recorded === null) return null;
    return {
      restored: recorded.restored,
      errors: recorded.errors,
      manualIds: recorded.manualIds,
      declined: recorded.declined,
    };
  });

  const restoreStatus = computed<RestoreStatus>(() => {
    const outcome = restoredOutcome.value;
    const describeInput =
      outcome === null
        ? null
        : {
            restored: outcome.restored,
            errors: outcome.errors,
            manualIds: outcome.manualIds ?? [],
            accepted: restoreAccepted.value || (session.value?.restore?.accepted ?? false),
            declined: outcome.declined === true,
          };
    return describeRestoreStatus(describeInput, culprits.value);
  });

  const restoreAvailable = computed(() => session.value !== null && session.value.status !== 'restored');

  async function verifyAssistedRestore(): Promise<void> {
    const result = await run(() => messenger.sendMessage('verifyRestore'));
    if (result !== null) assistedRestore.value = result;
  }

  /**
   * The user may decide that what is left of the restore is fine. The background records the
   * acceptance, and the panel keeps showing the remaining differences instead of relabelling
   * them as a success.
   */
  async function acceptAssistedRestore(): Promise<void> {
    const accepted = await run(() => messenger.sendMessage('acceptRestore'));
    if (accepted === null) return;
    restoreAccepted.value = true;
    session.value = accepted;
    await verifyAssistedRestore();
  }

  async function restore(): Promise<void> {
    const result = await run(() => messenger.sendMessage('resetSession', { restore: true }));
    if (result === null) return;
    await applyMutation(result);
    if (isAssisted(capability.value)) await verifyAssistedRestore();
  }

  /**
   * SPEC §Error handling, `User aborts`. Both answers go through the same command, because
   * both end the session and both append a `session-reset`: what differs is whether the
   * restore ran, and the panel reports whichever happened instead of assuming the yes.
   */
  async function abort(restoreFirst: boolean): Promise<void> {
    const result = await run(() => messenger.sendMessage('abortSession', { restore: restoreFirst }));
    if (result === null) return;
    await applyMutation(result);
    if (restoreFirst && isAssisted(capability.value)) await verifyAssistedRestore();
  }

  /**
   * Ending a session after a declined escalation restores what the session touched, so a
   * refused gesture retry always has an outcome instead of leaving extensions disabled.
   */
  async function declineEscalation(): Promise<void> {
    const result = await run(() => messenger.sendMessage('declineEscalation'));
    if (result === null) return;
    await applyMutation(result);
    if (isAssisted(capability.value)) await verifyAssistedRestore();
  }

  return {
    culprits,
    culprit,
    restoreSummary,
    restoreStatus,
    restoreAvailable,
    verifyAssistedRestore,
    acceptAssistedRestore,
    restore,
    abort,
    declineEscalation,
  };
}
