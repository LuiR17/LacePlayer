import { beforeEach, describe, expect, test } from 'vitest';

import { useLibraryStore } from '@/stores/useLibraryStore';

describe('useLibraryStore independent rules', () => {
  beforeEach(() => {
    localStorage.clear();
    const store = useLibraryStore();
    store.settings.value.excludedTrackIds = [];
    store.settings.value.includedTrackIds = [];
    store.settings.value.minDurationSeconds = 0;
    for (const folder of store.settings.value.folders) {
      folder.included = folder.id !== 'f-whatsapp';
    }
  });

  test('allows including a single track from an excluded folder without enabling the folder', () => {
    const store = useLibraryStore();
    expect(store.visibleTracks.value.some((t) => t.id === 't-004')).toBe(false);

    store.includeTrack('t-004');
    expect(store.visibleTracks.value.some((t) => t.id === 't-004')).toBe(true);
    expect(store.settings.value.folders.find((f) => f.id === 'f-whatsapp')?.included).toBe(false);

    store.resetTrackRule('t-004');
    expect(store.visibleTracks.value.some((t) => t.id === 't-004')).toBe(false);
  });

  test('allows excluding a single track from an included folder and restoring it', () => {
    const store = useLibraryStore();
    expect(store.visibleTracks.value.some((t) => t.id === 't-001')).toBe(true);

    store.excludeTrack('t-001');
    expect(store.visibleTracks.value.some((t) => t.id === 't-001')).toBe(false);
    expect(store.manualExcludedTracks.value.some((t) => t.id === 't-001')).toBe(true);

    store.includeTrack('t-001');
    expect(store.visibleTracks.value.some((t) => t.id === 't-001')).toBe(true);
    expect(store.manualExcludedTracks.value.some((t) => t.id === 't-001')).toBe(false);
  });

  test('allows rescuing a track shorter than minDurationSeconds', () => {
    const store = useLibraryStore();
    store.setMinDurationSeconds(30);
    expect(store.visibleTracks.value.some((t) => t.id === 't-004')).toBe(false);

    store.includeTrack('t-004');
    expect(store.visibleTracks.value.some((t) => t.id === 't-004')).toBe(true);
  });
});
