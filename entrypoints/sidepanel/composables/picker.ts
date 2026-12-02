import { computed, type Ref, ref } from 'vue';
import type { BisectConfig, CandidateExtension, CapabilityReport, IneligibleExtension } from '@/utils/bisect/domain';
import { messenger } from '@/utils/messaging';
import { buildPickerRows, type PickerRow, selectIncludedCandidates } from '../presentation';

export interface PickerDependencies {
  capability: Ref<CapabilityReport | null>;
  run<T>(command: () => Promise<T>): Promise<T | null>;
}

/**
 * The pre-flight picker: the candidate list, the user's exclusions, the search term and the
 * block reason, plus the pre-flight screen's own open flag. Nothing here touches the session.
 */
export function usePicker({ capability, run }: PickerDependencies) {
  const eligible = ref<CandidateExtension[]>([]);
  const ineligible = ref<IneligibleExtension[]>([]);
  const config = ref<BisectConfig | null>(null);
  const query = ref('');
  const preflightOpen = ref(false);

  const excludedIds = computed(() => config.value?.excludedExtensionIds ?? []);

  const rows = computed<PickerRow[]>(() => buildPickerRows(eligible.value, excludedIds.value));

  const included = computed(() => selectIncludedCandidates(eligible.value, excludedIds.value));

  const testTab = computed(() => config.value?.testTab ?? null);

  const visibleCount = computed(() => {
    const term = query.value.trim();
    if (term.length === 0) return rows.value.length;
    return rows.value.filter((row) => row.name.toLowerCase().includes(term.toLowerCase())).length;
  });

  const blockedReason = computed(() => {
    if (included.value.length === 0) return 'No eligible enabled extensions.';
    return null;
  });

  const capabilityNote = computed(() => {
    if (capability.value === null || capability.value.canAutoToggle) return null;
    return 'Assisted mode: this browser does not let the add-on toggle extensions, so you apply the baseline yourself.';
  });

  async function refreshConfig(): Promise<void> {
    config.value = await messenger.sendMessage('getConfig');
    const lists = await messenger.sendMessage('listCandidates');
    eligible.value = lists.eligible;
    ineligible.value = lists.ineligible;
  }

  async function toggleCandidate(id: string): Promise<void> {
    if (config.value === null) return;
    const nextExcluded = excludedIds.value.includes(id)
      ? excludedIds.value.filter((entry) => entry !== id)
      : [...excludedIds.value, id];

    await run(async () => {
      config.value = await messenger.sendMessage('updateConfig', { excludedExtensionIds: nextExcluded });
      await refreshConfig();
    });
  }

  async function bindTestTab(): Promise<void> {
    await run(async () => {
      config.value = await messenger.sendMessage('bindTestTab', {});
    });
  }

  function openPreflight(): void {
    preflightOpen.value = true;
  }

  function closePreflight(): void {
    preflightOpen.value = false;
  }

  return {
    eligible,
    ineligible,
    config,
    query,
    preflightOpen,
    excludedIds,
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
  };
}
