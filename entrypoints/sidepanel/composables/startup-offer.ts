import { computed, ref } from 'vue';
import type { StartupReconciliation } from '@/utils/bisect/domain';
import { messenger } from '@/utils/messaging';

/**
 * The offer a real browser restart raises above whatever screen is open.
 *
 * It is derived, not broadcast: a panel that opens long after the restart still sees it,
 * because the signal lives in storage beside the log. Only a restart that this log has not
 * moved past surfaces it, and dismissing hides it for this panel only, so a user cannot
 * lose the only way back to a browser whose extensions are still disabled.
 */
export function useStartupOffer() {
  const startupReconciliation = ref<StartupReconciliation | null>(null);
  const startupDismissed = ref(false);

  const startupOfferVisible = computed(() => startupReconciliation.value !== null && !startupDismissed.value);

  async function refreshStartupOffer(): Promise<void> {
    const offer = await messenger.sendMessage('getStartupReconciliation').catch(() => null);
    const worthShowing = offer !== null && offer.offers.length > 0 && offer.restarted;
    startupReconciliation.value = worthShowing ? offer : null;
    if (!worthShowing) startupDismissed.value = false;
  }

  function dismissStartupOffer(): void {
    startupDismissed.value = true;
  }

  function clearStartupOffer(): void {
    startupReconciliation.value = null;
    startupDismissed.value = false;
  }

  return {
    startupReconciliation,
    startupDismissed,
    startupOfferVisible,
    refreshStartupOffer,
    dismissStartupOffer,
    clearStartupOffer,
  };
}
