<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import type { CapabilityReport, RestoreResult, SessionView } from '@/utils/bisect/domain';
import { undoEligibilityOf } from '@/utils/bisect/engine';
import { watchBisectLog } from '@/utils/bisect/events';
import { describeError } from '@/utils/errors';
import { messenger } from '@/utils/messaging';
import AbortedScreen from './components/AbortedScreen.vue';
import AbortPanel from './components/AbortPanel.vue';
import AssistedBaseline from './components/AssistedBaseline.vue';
import AssistedRestore from './components/AssistedRestore.vue';
import AssistedTrial from './components/AssistedTrial.vue';
import BaselineScreen from './components/BaselineScreen.vue';
import CandidatePicker from './components/CandidatePicker.vue';
import CapabilityReportView from './components/CapabilityReport.vue';
import CompletedScreen from './components/CompletedScreen.vue';
import DriftScreen from './components/DriftScreen.vue';
import HistoryScreen from './components/HistoryScreen.vue';
import HostIssueScreen from './components/HostIssueScreen.vue';
import InconclusiveScreen from './components/InconclusiveScreen.vue';
import NoSession from './components/NoSession.vue';
import PreflightConsent from './components/PreflightConsent.vue';
import ReplayScreen from './components/ReplayScreen.vue';
import RestoredScreen from './components/RestoredScreen.vue';
import RestorePanel from './components/RestorePanel.vue';
import SessionProgress from './components/SessionProgress.vue';
import SnapshotChangeScreen from './components/SnapshotChangeScreen.vue';
import SnapshotWarning from './components/SnapshotWarning.vue';
import StartupReconciliationView from './components/StartupReconciliation.vue';
import ToggleFailurePanel from './components/ToggleFailurePanel.vue';
import TrialScreen from './components/TrialScreen.vue';
import { useCommandRunner } from './composables/command-runner';
import { createCopyStatus } from './composables/copy-status';
import { useHistory } from './composables/history';
import { useManualBatching } from './composables/manual-batching';
import { usePicker } from './composables/picker';
import { useReplay } from './composables/replay';
import { type RestoreOutcomeState, useRestore } from './composables/restore';
import { useSessionCommands } from './composables/session-commands';
import { useStartupOffer } from './composables/startup-offer';
import { buildHistory, renderBisectReport, serializeBisectLog } from './history';
import {
  candidateNameOf,
  describeProgress,
  formatTestTab,
  isAbortableScreen,
  isAssisted,
  isTerminalStatus,
  type NewSessionOffer,
  newSessionOffer,
  plural,
  resolveScreen,
  toggleFailureRows,
} from './presentation';
import { renderReplayReport } from './replay';

/**
 * The refs more than one composable both reads and writes live here: the restore outcome is
 * written by the session commands and read by the restore screen, and the session is the
 * single value every composable derives from.
 */
const capability = ref<CapabilityReport | null>(null);
const session = ref<SessionView | null>(null);
const restoreOutcome = ref<RestoreOutcomeState | null>(null);
const assistedRestore = ref<RestoreResult | null>(null);
const restoreAccepted = ref(false);

const { state, busy, errorMessage, run, refreshSession } = useCommandRunner(session);

const copyStatus = createCopyStatus();
const replayCopyStatus = createCopyStatus();

const picker = usePicker({ capability, run });
const {
  eligible,
  ineligible,
  config,
  query,
  preflightOpen,
  rows,
  included,
  testTab,
  visibleCount,
  blockedReason,
  capabilityNote,
  refreshConfig,
  toggleCandidate,
  bindTestTab,
  openPreflight,
  closePreflight,
} = picker;

const history = useHistory({ session, run, clearCopyStatus: copyStatus.clearCopyStatus });
const { historyOpen, historyLog, historyModel, historyAnnouncement, closeHistory, refreshHistoryIfOpen, resetHistory } =
  history;

const replay = useReplay({ run, clearCopyStatus: replayCopyStatus.clearCopyStatus });
const { replayOpen, replaySource, replayResult, replayRows, replayCorrections, replayDifferences, resetReplay } =
  replay;

const startup = useStartupOffer();
const { startupReconciliation, dismissStartupOffer, startupOfferVisible, refreshStartupOffer, clearStartupOffer } =
  startup;

const manualBatching = useManualBatching({ session, run });
const {
  manualBatch,
  addonManagerMessage,
  manual,
  manualProgressAnnouncement,
  refreshManualState,
  clearManualBatch,
  watchForManualStateChanges,
} = manualBatching;

const commands = useSessionCommands({
  session,
  capability,
  included,
  testTab,
  preflightOpen,
  restoreOutcome,
  assistedRestore,
  restoreAccepted,
  startupReconciliation,
  startupDismissed: startup.startupDismissed,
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
});

const {
  reloadMessage,
  snapshotWarningVisible,
  snapshotAnnouncement,
  dismissSnapshotWarning,
  applyMutation,
  startBaseline: startBaselineCommand,
  applyTrial: applyTrialCommand,
  retryTrial,
  resync,
  undoLastVerdict: undoLastVerdictCommand,
  submitVerdict,
  confirmManualState: confirmManualStateCommand,
  attestExternal,
  openAddonManager,
  reloadTestTab,
  resumeFromStartup,
  enableWithClick,
  restartSession,
  startNewSession,
} = commands;

const restoreState = useRestore({
  session,
  capability,
  restoreOutcome,
  assistedRestore,
  restoreAccepted,
  run,
  applyMutation,
});
const {
  culprit,
  restoreSummary,
  restoreStatus,
  restoreAvailable,
  verifyAssistedRestore,
  acceptAssistedRestore,
  restore,
  abort,
  declineEscalation,
} = restoreState;

const culprits = computed(() => (session.value === null ? [] : session.value.candidateOrder));

const replayNameOf = computed(() => (id: string) => candidateNameOf(culprits.value, id));

const screen = computed(() =>
  resolveScreen({
    session: session.value,
    preflightOpen: preflightOpen.value,
    historyOpen: historyOpen.value,
    replayOpen: replayOpen.value,
  }),
);

const testTabWarning = computed(() =>
  testTab.value === null ? 'No test tab is bound yet. Bind one so the baseline can reload it.' : null,
);

const newSession = computed<NewSessionOffer | null>(() =>
  session.value === null || !isTerminalStatus(session.value.status) ? null : newSessionOffer(session.value),
);

const abortable = computed(() => state.value === 'ready' && session.value !== null && isAbortableScreen(screen.value));

/** The pause a failed toggle or a failed escalation opened, if that is what is showing. */
const togglePause = computed(() => {
  const current = session.value;
  if (current === null || current.status !== 'paused') return null;
  const pause = current.pause;
  if (pause === null) return null;
  return toggleFailureRows(pause, culprits.value).length > 0 ? pause : null;
});

const undoEligibility = computed(() => (session.value === null ? null : undoEligibilityOf(session.value)));

const undoBlockedReason = computed(() =>
  undoEligibility.value?.eligible === true ? null : (undoEligibility.value?.reason ?? null),
);

const pausedAnnouncement = computed(() => {
  const drift = session.value?.pause?.drift ?? null;
  if (drift === null) return 'Paused. Choose Re-sync or Restore all to continue.';
  const parts: string[] = [];
  if (drift.unexpectedToggles.length > 0) {
    parts.push(`${plural(drift.unexpectedToggles.length, 'extension')} toggled unexpectedly`);
  }
  if (drift.pendingManualToggles.length > 0) {
    parts.push(`${plural(drift.pendingManualToggles.length, 'extension')} still to toggle`);
  }
  if (drift.missingIds.length > 0) parts.push(`${plural(drift.missingIds.length, 'extension')} no longer installed`);
  const undoNote = undoBlockedReason.value === null ? 'Undo last verdict is available.' : 'Undo is unavailable.';
  return `Paused on drift: ${parts.join(', ')}. Re-sync, Restore all, or undo the last verdict. ${undoNote}`;
});

const toggleFailureAnnouncement = computed(() => {
  const pause = togglePause.value;
  if (pause === null) return '';
  const count = plural(pause.errors.length, 'extension');
  const escalation = pause.errors.some((error) => error.code === 'needs-user-gesture');
  if (escalation) return `A toggle failed for ${count}. Enable it with a click, or restore all extensions.`;
  return `A toggle failed for ${count}. Restore all extensions, or re-enable them in the extension manager.`;
});

const announcement = computed(() => {
  if (state.value === 'loading') return 'Loading extensions…';
  if (state.value === 'error') return 'Extensions could not be loaded';
  switch (screen.value) {
    case 'preflight':
      return isAssisted(capability.value)
        ? `${plural(included.value.length, 'extension')} will be turned off by you. Nothing is toggled for you.`
        : `${plural(included.value.length, 'extension')} will be disabled. Nothing is toggled yet.`;
    case 'assisted-baseline':
    case 'assisted-trial':
      return manualProgressAnnouncement.value;
    case 'baseline':
      return 'Baseline ready. Answer whether the problem persists.';
    case 'paused':
      return pausedAnnouncement.value;
    case 'toggle-failure':
      return toggleFailureAnnouncement.value;
    case 'snapshot-change':
      return `${snapshotAnnouncement.value} Choose restore or restart with a fresh snapshot.`;
    case 'trial':
      return session.value === null ? '' : describeProgress(session.value);
    case 'inconclusive':
      return 'No single culprit was identified; the remaining candidates are listed.';
    case 'host-issue':
      return 'No extension is implicated; this is a browser or machine issue.';
    case 'aborted':
      return 'Session stopped. The extensions this session changed are still in the state the session left them.';
    case 'history':
      return historyAnnouncement.value;
    case 'replay':
      return replayResult.value === null
        ? 'Replay is diagnostic and does not change installed extensions.'
        : 'Replay result ready. No installed extension was changed.';
    case 'completed':
      return `Culprit identified: ${culprit.value?.name ?? session.value?.culpritId ?? 'unknown'}. It is still disabled.`;
    case 'restored':
      return restoreStatus.value.headline;
    case 'progress':
      return session.value === null ? '' : describeProgress(session.value);
    default:
      return rows.value.length === 0
        ? 'No eligible enabled extensions'
        : `${visibleCount.value} of ${rows.value.length} candidates shown`;
  }
});

async function load(): Promise<void> {
  state.value = 'loading';
  try {
    const [nextCapability, lists, nextConfig, nextSession] = await Promise.all([
      messenger.sendMessage('getCapabilities'),
      messenger.sendMessage('listCandidates'),
      messenger.sendMessage('getConfig'),
      messenger.sendMessage('getSession'),
    ]);
    capability.value = nextCapability;
    eligible.value = lists.eligible;
    ineligible.value = lists.ineligible;
    config.value = nextConfig;
    session.value = nextSession;
    errorMessage.value = null;
    state.value = 'ready';
    await refreshStartupOffer();
  } catch (error) {
    errorMessage.value = describeError(error);
    state.value = 'error';
  }
}

async function startBaseline(): Promise<void> {
  addonManagerMessage.value = null;
  await startBaselineCommand();
}

async function applyTrial(): Promise<void> {
  addonManagerMessage.value = null;
  await applyTrialCommand();
}

async function undoLastVerdict(): Promise<void> {
  await undoLastVerdictCommand();
}

async function verifyManualState(): Promise<void> {
  addonManagerMessage.value = null;
  await confirmManualStateCommand();
}

/**
 * The rebind a closed test tab asks for. The background resolves the active tab, so the user
 * focuses the page that reproduces the symptom and presses the prompt's action.
 */
async function bindTestTabFromPrompt(): Promise<void> {
  await bindTestTab();
  if (config.value?.testTab === null) return;
  const current = await run(() => messenger.sendMessage('getSession'));
  if (current !== null) session.value = current;
}

async function openAddonManagerWithMessage(): Promise<void> {
  await openAddonManager(addonManagerMessage);
}

/** Replay takes over from the history screen, so the history closes first. */
async function openReplay(): Promise<void> {
  historyOpen.value = false;
  await replay.openReplay();
}

async function copyLogJson(): Promise<void> {
  const log = await run(() => messenger.sendMessage('getLog'));
  if (log === null) return;
  historyLog.value = log;
  await copyStatus.publishCopy('The bisect log', serializeBisectLog(log));
}

async function copyReport(): Promise<void> {
  const log = await run(() => messenger.sendMessage('getLog'));
  if (log === null) return;
  const model = session.value === null ? null : buildHistory(session.value, log);
  if (model === null) return;
  historyLog.value = log;
  await copyStatus.publishCopy('The report', renderBisectReport(model));
}

async function copyReplayReport(): Promise<void> {
  const source = replaySource.value;
  const result = replayResult.value;
  if (source === null || result === null || session.value === null) return;
  await replayCopyStatus.publishCopy('The replay report', renderReplayReport(session.value, result));
}

/**
 * Every panel converges on the same session through the persisted log, which is the mechanism
 * the SPEC allows beside a `sessionChanged` broadcast and the only one that survives a panel
 * that missed the notification: the background is the only writer, and the browser delivers the
 * change to every extension context, so a panel that was busy, hidden, or opened late converges
 * on its next read instead of forking the search.
 */
async function convergeOnPersistedLog(): Promise<void> {
  if (state.value !== 'ready') return;
  const [current, offer] = await Promise.all([
    messenger.sendMessage('getSession').catch(() => null),
    messenger.sendMessage('getStartupReconciliation').catch(() => null),
  ]);
  if (current !== null) session.value = current;
  const worthShowing = offer !== null && offer.offers.length > 0 && offer.restarted;
  startupReconciliation.value = worthShowing ? offer : null;
  await refreshHistoryIfOpen();
}

let stopWatchingLog: (() => void) | null = null;
let stopWatchingManualState: (() => void) | null = null;

defineExpose({ load });

onMounted(load);

onMounted(() => {
  stopWatchingLog = watchBisectLog(() => {
    void convergeOnPersistedLog();
  });
});

onMounted(() => {
  stopWatchingManualState = watchForManualStateChanges();
});

onUnmounted(() => {
  stopWatchingLog?.();
  stopWatchingLog = null;
  stopWatchingManualState?.();
  stopWatchingManualState = null;
});
</script>

<template>
  <main class="panel" data-testid="sidepanel-root" :data-state="state" :data-screen="screen">
    <h1 class="title">Extension Bisect</h1>

    <p class="status" data-testid="sidepanel-live" aria-live="polite">{{ announcement }}</p>

    <p v-if="state === 'loading'" class="status" data-testid="sidepanel-loading">Loading extensions…</p>

    <p v-if="errorMessage !== null" class="error" data-testid="sidepanel-error" role="alert">{{ errorMessage }}</p>

    <template v-if="state === 'ready' && capability !== null">
      <CapabilityReportView :capability="capability" />

      <SnapshotWarning
        v-if="session !== null && snapshotWarningVisible"
        :session="session"
        @dismiss="dismissSnapshotWarning"
      />

      <StartupReconciliationView
        v-if="startupOfferVisible && startupReconciliation !== null"
        :reconciliation="startupReconciliation"
        :busy="busy"
        @resume="resumeFromStartup"
        @restore="restore"
        @dismiss="dismissStartupOffer"
      />

      <PreflightConsent
        v-if="screen === 'preflight'"
        :candidates="included"
        :capability="capability"
        :test-tab-label="formatTestTab(testTab)"
        :test-tab-warning="testTabWarning"
        :blocked-reason="blockedReason"
        :busy="busy"
        @start="startBaseline"
        @cancel="closePreflight"
        @bind="bindTestTab"
      />

      <AssistedBaseline
        v-else-if="screen === 'assisted-baseline' && session !== null"
        :session="session"
        :batch="manualBatch"
        :progress="manual"
        :busy="busy"
        :addon-manager-message="addonManagerMessage"
        @open-addons="openAddonManagerWithMessage"
        @verify="verifyManualState"
        @attest="attestExternal"
        @copy="addonManagerMessage = 'The list is copied.'"
        @reload="reloadTestTab"
      />

      <AssistedTrial
        v-else-if="screen === 'assisted-trial' && session !== null"
        :session="session"
        :batch="manualBatch"
        :progress="manual"
        :busy="busy"
        :addon-manager-message="addonManagerMessage"
        @open-addons="openAddonManagerWithMessage"
        @verify="verifyManualState"
        @reload="reloadTestTab"
      />

      <BaselineScreen
        v-else-if="screen === 'baseline'"
        :busy="busy"
        :reload-message="reloadMessage"
        @verdict="submitVerdict"
        @reload="reloadTestTab"
      />

      <TrialScreen
        v-else-if="screen === 'trial' && session !== null"
        :session="session"
        :busy="busy"
        :reload-message="reloadMessage"
        :undo-blocked-reason="undoBlockedReason"
        @apply-trial="applyTrial"
        @retry-trial="retryTrial"
        @undo-verdict="undoLastVerdict"
        @verdict="submitVerdict"
        @reload="reloadTestTab"
        @bind-tab="bindTestTabFromPrompt"
        @history="history.openHistory"
      />

      <SnapshotChangeScreen
        v-else-if="screen === 'snapshot-change' && session !== null"
        :session="session"
        :busy="busy"
        @restore="restore"
        @restart="restartSession"
      />

      <ToggleFailurePanel
        v-else-if="screen === 'toggle-failure' && session !== null && togglePause !== null"
        :pause="togglePause"
        :candidates="culprits"
        :busy="busy"
        @enable-with-click="enableWithClick"
        @decline="declineEscalation"
      />

      <DriftScreen
        v-else-if="screen === 'paused' && session !== null"
        :session="session"
        :busy="busy"
        :undo-blocked-reason="undoBlockedReason"
        @resync="resync"
        @undo="undoLastVerdict"
        @restore="restore"
      />

      <HistoryScreen
        v-else-if="screen === 'history' && historyModel !== null"
        :model="historyModel"
        :busy="busy"
        :copy-status="copyStatus.status.value"
        @back="closeHistory"
        @copy-log="copyLogJson"
        @copy-report="copyReport"
        @replay="openReplay"
      />

      <ReplayScreen
        v-else-if="screen === 'replay'"
        :rounds="replayRows"
        :result="replayResult"
        :differences="replayDifferences"
        :corrections="replayCorrections"
        :name-of="replayNameOf"
        :busy="busy"
        :copy-status="replayCopyStatus.status.value"
        @correct="replay.correctVerdict"
        @replay="replay.runReplay"
        @reset-edits="replay.discardReplayEdits"
        @copy-report="copyReplayReport"
        @back="replay.closeReplay"
      />

      <InconclusiveScreen
        v-else-if="screen === 'inconclusive' && session !== null && newSession !== null"
        :session="session"
        :busy="busy"
        :restore-summary-headline="restoreSummary?.headline ?? null"
        :offer="newSession"
        @restore="restore"
        @history="history.openHistory"
        @replay="openReplay"
        @start-over="startNewSession"
      />

      <HostIssueScreen
        v-else-if="screen === 'host-issue' && newSession !== null"
        :restore-summary-headline="restoreSummary?.headline ?? null"
        :offer="newSession"
        :busy="busy"
        @restore="restore"
        @start-over="startNewSession"
      />

      <AbortedScreen
        v-else-if="screen === 'aborted' && newSession !== null"
        :restore-summary-headline="restoreSummary?.headline ?? null"
        :offer="newSession"
        :busy="busy"
        @restore="restore"
        @start-over="startNewSession"
      />

      <CompletedScreen
        v-else-if="screen === 'completed' && newSession !== null"
        :culprit="culprit"
        :culprit-id="session?.culpritId ?? ''"
        :busy="busy"
        :restore-summary-headline="restoreSummary?.headline ?? null"
        :offer="newSession"
        @restore="restore"
        @history="history.openHistory"
        @replay="openReplay"
        @start-over="startNewSession"
      />

      <RestoredScreen
        v-else-if="screen === 'restored' && newSession !== null"
        :restore="restoreStatus"
        :offer="newSession"
        :busy="busy"
        @restore="restore"
        @start-over="startNewSession"
      />

      <SessionProgress v-else-if="screen === 'progress' && session !== null" :session="session" />

      <template v-else>
        <NoSession :browser-name="capability.browserName" />
        <CandidatePicker
          :rows="rows"
          :unavailable="ineligible"
          :query="query"
          :busy="busy"
          :blocked-reason="blockedReason"
          :note="capabilityNote"
          @update:query="query = $event"
          @toggle="toggleCandidate"
          @start="openPreflight"
        />
      </template>

      <AssistedRestore
        v-if="isAssisted(capability) && session !== null && restoreOutcome !== null"
        :manual-ids="restoreOutcome.manualIds ?? []"
        :restored-ids="assistedRestore?.restoredIds ?? []"
        :candidates="culprits"
        :summary="restoreSummary"
        :busy="busy"
        :accepted="restoreAccepted"
        @verify="verifyAssistedRestore"
        @open-addons="openAddonManagerWithMessage"
        @accept="acceptAssistedRestore"
      />

      <AbortPanel v-if="abortable" :busy="busy" @abort="abort" />

      <RestorePanel :summary="restoreSummary" :busy="busy" :available="restoreAvailable" @restore="restore" />
    </template>
  </main>
</template>
