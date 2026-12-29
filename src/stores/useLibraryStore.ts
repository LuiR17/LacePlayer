import type { ComputedRef, Ref } from 'vue';
import { computed, ref, watch } from 'vue';

import { MOCK_TRACKS } from '@/data/mockTracks';
import { libraryScanner } from '@/services/LibraryScanner';
import { storageService } from '@/services/storageService';
import type {
  AppSettings,
  FolderPickResult,
  FolderRule,
  ImagePickResult,
  Playlist,
  Track,
  TrackMetadataOverride,
  TrackRuleReason,
} from '@/types/music';

export interface EvaluatedTrack {
  track: Track;
  included: boolean;
  reason: TrackRuleReason;
}

const rawTracks = ref<Track[]>([...MOCK_TRACKS]);
const settings = ref<AppSettings>(storageService.loadSettings());
const searchQuery = ref('');
const libraryResetCounter = ref(0);
const isScanning = ref(false);
const lastScanSource = ref<'android' | 'demo'>('demo');
const lastScanMessage = ref('');
const permissionGranted = ref(true);

function applyThemeClass(theme: AppSettings['theme']) {
  const isDark = theme === 'dark';
  document.documentElement.classList.toggle('lace-dark', isDark);
  document.documentElement.classList.toggle('lace-light', !isDark);
}

applyThemeClass(settings.value.theme);

watch(
  settings,
  (next) => {
    storageService.saveSettings(next);
    applyThemeClass(next.theme);
  },
  { deep: true },
);

function buildFolderMap(folders: FolderRule[]): Map<string, FolderRule> {
  const map = new Map<string, FolderRule>();
  for (const rule of folders) {
    map.set(rule.path, rule);
  }
  return map;
}

function evaluateTrackRule(
  track: Track,
  currentSettings: AppSettings,
  folderMap: Map<string, FolderRule>,
): { included: boolean; reason: TrackRuleReason } {
  if (currentSettings.excludedTrackIds.includes(track.id)) {
    return { included: false, reason: 'manual-exclude' };
  }
  if (currentSettings.includedTrackIds.includes(track.id)) {
    return { included: true, reason: 'manual-include' };
  }
  if (track.duration < currentSettings.minDurationSeconds) {
    return { included: false, reason: 'too-short' };
  }
  const folderRule = folderMap.get(track.folderPath);
  if (folderRule && !folderRule.included) {
    return { included: false, reason: 'folder-excluded' };
  }
  return { included: true, reason: 'default' };
}

function mergeScannedFolders(existing: FolderRule[], scanned: FolderRule[]): FolderRule[] {
  const merged = new Map<string, FolderRule>();
  for (const rule of existing) {
    merged.set(rule.path, { ...rule, trackCount: 0 });
  }
  for (const found of scanned) {
    const prev = merged.get(found.path);
    if (prev) {
      merged.set(found.path, {
        ...prev,
        label: prev.label || found.label,
        trackCount: found.trackCount ?? 0,
      });
    } else {
      merged.set(found.path, { ...found });
    }
  }
  return Array.from(merged.values());
}

export interface LibraryStore {
  allTracks: ComputedRef<Track[]>;
  settings: Ref<AppSettings>;
  searchQuery: Ref<string>;
  libraryResetCounter: Ref<number>;
  resetLibraryView: () => void;
  isScanning: Ref<boolean>;
  lastScanSource: Ref<'android' | 'demo'>;
  lastScanMessage: Ref<string>;
  permissionGranted: Ref<boolean>;
  evaluatedTracks: ComputedRef<EvaluatedTrack[]>;
  visibleTracks: ComputedRef<Track[]>;
  excludedTracks: ComputedRef<Track[]>;
  excludedEvaluatedTracks: ComputedRef<EvaluatedTrack[]>;
  manualExcludedTracks: ComputedRef<Track[]>;
  manualIncludedTracks: ComputedRef<Track[]>;
  folderExcludedTracks: ComputedRef<EvaluatedTrack[]>;
  foldersWithCounts: ComputedRef<FolderRule[]>;
  scanLibrary: () => Promise<void>;
  pickFolder: () => Promise<FolderPickResult>;
  pickCoverImage: (trackId: string) => Promise<ImagePickResult>;
  updateTrackMetadata: (trackId: string, override: TrackMetadataOverride) => void;
  clearTrackMetadata: (trackId: string) => void;
  getLyricsOffset: (trackId: string) => number;
  setLyricsOffset: (trackId: string, offsetSeconds: number) => void;
  requestNotificationPermission: () => Promise<boolean>;
  toggleFolder: (folderId: string) => void;
  setFolderIncluded: (folderId: string, included: boolean) => void;
  addFolder: (path: string, label?: string, included?: boolean) => void;
  removeFolder: (folderId: string) => void;
  excludeTrack: (trackId: string) => void;
  includeTrack: (trackId: string) => void;
  restoreTrack: (trackId: string) => void;
  resetTrackRule: (trackId: string) => void;
  favoriteTracks: ComputedRef<Track[]>;
  isFavorite: (trackId: string) => boolean;
  toggleFavorite: (trackId: string) => void;
  createPlaylist: (name: string) => Playlist | null;
  deletePlaylist: (playlistId: string) => void;
  addTrackToPlaylist: (playlistId: string, trackId: string) => void;
  removeTrackFromPlaylist: (playlistId: string, trackId: string) => void;
  deleteTrackFile: (trackId: string) => Promise<{ deleted: boolean; message?: string }>;
  toggleTheme: () => void;
  setMinDurationSeconds: (seconds: number) => void;
}

export function useLibraryStore(): LibraryStore {
  const folderMap = computed(() => buildFolderMap(settings.value.folders));

  const allTracks = computed<Track[]>(() =>
    rawTracks.value.map((track) => {
      const ov = settings.value.trackOverrides?.[track.id];
      if (!ov) return track;
      return {
        ...track,
        title: ov.title !== undefined && ov.title.trim() ? ov.title.trim() : track.title,
        artist: ov.artist !== undefined && ov.artist.trim() ? ov.artist.trim() : track.artist,
        album: ov.album !== undefined && ov.album.trim() ? ov.album.trim() : track.album,
        year: ov.year !== undefined ? ov.year : track.year,
        coverPath: ov.coverPath !== undefined ? ov.coverPath : track.coverPath,
        coverUrl: ov.coverUrl !== undefined ? ov.coverUrl : track.coverUrl,
      };
    }),
  );

  const foldersWithCounts = computed<FolderRule[]>(() => {
    const counts = new Map<string, number>();
    for (const track of allTracks.value) {
      counts.set(track.folderPath, (counts.get(track.folderPath) ?? 0) + 1);
    }
    return settings.value.folders.map((folder) => ({
      ...folder,
      trackCount: counts.get(folder.path) ?? folder.trackCount ?? 0,
    }));
  });

  const evaluatedTracks = computed<EvaluatedTrack[]>(() =>
    allTracks.value.map((track) => {
      const verdict = evaluateTrackRule(track, settings.value, folderMap.value);
      return { track, ...verdict };
    }),
  );

  const visibleTracks = computed<Track[]>(() => {
    const query = searchQuery.value.trim().toLowerCase();
    return evaluatedTracks.value
      .filter((item) => item.included)
      .map((item) => item.track)
      .filter((track) => {
        if (!query) return true;
        return (
          track.title.toLowerCase().includes(query) ||
          track.artist.toLowerCase().includes(query) ||
          track.album.toLowerCase().includes(query) ||
          track.fileName.toLowerCase().includes(query)
        );
      });
  });

  const excludedEvaluatedTracks = computed<EvaluatedTrack[]>(() => {
    const query = searchQuery.value.trim().toLowerCase();
    return evaluatedTracks.value.filter((item) => {
      if (item.included) return false;
      if (!query) return true;
      return (
        item.track.title.toLowerCase().includes(query) ||
        item.track.artist.toLowerCase().includes(query) ||
        item.track.album.toLowerCase().includes(query) ||
        item.track.fileName.toLowerCase().includes(query)
      );
    });
  });

  const excludedTracks = computed<Track[]>(() =>
    evaluatedTracks.value.filter((item) => !item.included).map((item) => item.track),
  );

  const manualExcludedTracks = computed<Track[]>(() =>
    evaluatedTracks.value.filter((item) => item.reason === 'manual-exclude').map((item) => item.track),
  );

  const manualIncludedTracks = computed<Track[]>(() =>
    evaluatedTracks.value.filter((item) => item.reason === 'manual-include').map((item) => item.track),
  );

  const folderExcludedTracks = computed<EvaluatedTrack[]>(() =>
    evaluatedTracks.value.filter(
      (item) => item.reason === 'folder-excluded' || item.reason === 'too-short',
    ),
  );

  async function scanLibrary(): Promise<void> {
    if (isScanning.value) return;
    isScanning.value = true;
    try {
      const result = await libraryScanner.scan();
      lastScanSource.value = result.source;
      permissionGranted.value = result.permissionGranted;

      if (!result.permissionGranted) {
        lastScanMessage.value =
          'Permiso de lectura de audio denegado. Concédelo en Ajustes del teléfono.';
        return;
      }

      rawTracks.value = result.tracks;
      settings.value.folders = mergeScannedFolders(settings.value.folders, result.folders);

      const includedFolders = settings.value.folders.filter((f) => f.included).length;
      const modeLabel = result.source === 'android' ? 'Dispositivo' : 'Demo web';
      lastScanMessage.value = `${modeLabel}: ${result.tracks.length} audios en ${result.folders.length} carpetas (${includedFolders} activas).`;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Error escaneando audio';
      lastScanMessage.value = message;
    } finally {
      isScanning.value = false;
    }
  }

  async function pickFolder(): Promise<FolderPickResult> {
    return libraryScanner.pickFolder();
  }

  async function pickCoverImage(trackId: string): Promise<ImagePickResult> {
    return libraryScanner.pickImage(trackId);
  }

  function updateTrackMetadata(trackId: string, override: TrackMetadataOverride) {
    const prev = settings.value.trackOverrides?.[trackId];
    const clean: TrackMetadataOverride = {
      title: override.title?.trim() || undefined,
      artist: override.artist?.trim() || undefined,
      album: override.album?.trim() || undefined,
      year:
        typeof override.year === 'number' && Number.isFinite(override.year) && override.year > 0
          ? Math.floor(override.year)
          : undefined,
      coverPath: override.coverPath,
      coverUrl: override.coverUrl,
      lyricsOffset:
        override.lyricsOffset !== undefined ? override.lyricsOffset : prev?.lyricsOffset,
    };
    settings.value.trackOverrides = {
      ...settings.value.trackOverrides,
      [trackId]: clean,
    };
  }

  function getLyricsOffset(trackId: string): number {
    const value = settings.value.trackOverrides?.[trackId]?.lyricsOffset;
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
  }

  function setLyricsOffset(trackId: string, offsetSeconds: number) {
    const rounded = Math.round(offsetSeconds * 10) / 10;
    const prev = settings.value.trackOverrides?.[trackId] ?? {};
    settings.value.trackOverrides = {
      ...settings.value.trackOverrides,
      [trackId]: {
        ...prev,
        lyricsOffset: rounded,
      },
    };
  }

  function clearTrackMetadata(trackId: string) {
    if (!settings.value.trackOverrides?.[trackId]) return;
    const next = { ...settings.value.trackOverrides };
    delete next[trackId];
    settings.value.trackOverrides = next;
  }

  async function requestNotificationPermission(): Promise<boolean> {
    return libraryScanner.requestNotificationPermission();
  }

  function setFolderIncluded(folderId: string, included: boolean) {
    const target = settings.value.folders.find((f) => f.id === folderId);
    if (target) target.included = included;
  }

  function toggleFolder(folderId: string) {
    const target = settings.value.folders.find((f) => f.id === folderId);
    if (target) target.included = !target.included;
  }

  function addFolder(path: string, label?: string, included = true) {
    const cleanPath = path.trim();
    if (!cleanPath) return;

    const existing = settings.value.folders.find((f) => f.path === cleanPath);
    if (existing) {
      existing.included = included;
      return;
    }

    const fallbackLabel = cleanPath.split('/').filter(Boolean).pop() || cleanPath;
    settings.value.folders.push({
      id: `f-${Date.now()}`,
      path: cleanPath,
      label: label?.trim() || fallbackLabel,
      included,
      trackCount: allTracks.value.filter((t) => t.folderPath === cleanPath).length,
    });
  }

  function removeFolder(folderId: string) {
    settings.value.folders = settings.value.folders.filter((f) => f.id !== folderId);
  }

  function excludeTrack(trackId: string) {
    settings.value.includedTrackIds = settings.value.includedTrackIds.filter((id) => id !== trackId);
    if (!settings.value.excludedTrackIds.includes(trackId)) {
      settings.value.excludedTrackIds.push(trackId);
    }
  }

  function includeTrack(trackId: string) {
    settings.value.excludedTrackIds = settings.value.excludedTrackIds.filter((id) => id !== trackId);
    const track = allTracks.value.find((t) => t.id === trackId);
    if (!track) return;

    const folderRule = folderMap.value.get(track.folderPath);
    const blockedByFolder = Boolean(folderRule && !folderRule.included);
    const blockedByDuration = track.duration < settings.value.minDurationSeconds;

    if ((blockedByFolder || blockedByDuration) && !settings.value.includedTrackIds.includes(trackId)) {
      settings.value.includedTrackIds.push(trackId);
    }
  }

  function restoreTrack(trackId: string) {
    includeTrack(trackId);
  }

  function resetTrackRule(trackId: string) {
    settings.value.excludedTrackIds = settings.value.excludedTrackIds.filter((id) => id !== trackId);
    settings.value.includedTrackIds = settings.value.includedTrackIds.filter((id) => id !== trackId);
  }

  const favoriteTracks = computed<Track[]>(() => {
    const favSet = new Set(settings.value.favoriteTrackIds);
    return visibleTracks.value.filter((track) => favSet.has(track.id));
  });

  function isFavorite(trackId: string): boolean {
    return settings.value.favoriteTrackIds.includes(trackId);
  }

  function toggleFavorite(trackId: string) {
    if (isFavorite(trackId)) {
      settings.value.favoriteTrackIds = settings.value.favoriteTrackIds.filter(
        (id) => id !== trackId,
      );
    } else {
      settings.value.favoriteTrackIds.push(trackId);
    }
  }

  function createPlaylist(name: string): Playlist | null {
    const clean = name.trim();
    if (!clean) return null;
    const playlist: Playlist = {
      id: `pl-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      name: clean,
      trackIds: [],
    };
    settings.value.playlists.push(playlist);
    return playlist;
  }

  function deletePlaylist(playlistId: string) {
    settings.value.playlists = settings.value.playlists.filter((p) => p.id !== playlistId);
  }

  function addTrackToPlaylist(playlistId: string, trackId: string) {
    const target = settings.value.playlists.find((p) => p.id === playlistId);
    if (!target) return;
    if (!target.trackIds.includes(trackId)) {
      target.trackIds.push(trackId);
    }
  }

  function removeTrackFromPlaylist(playlistId: string, trackId: string) {
    const target = settings.value.playlists.find((p) => p.id === playlistId);
    if (!target) return;
    target.trackIds = target.trackIds.filter((id) => id !== trackId);
  }

  async function deleteTrackFile(
    trackId: string,
  ): Promise<{ deleted: boolean; message?: string }> {
    const track = rawTracks.value.find((t) => t.id === trackId);
    if (!track) return { deleted: false, message: 'Canción no encontrada.' };

    const result = await libraryScanner.deleteTrack(track.uri);
    if (!result.deleted) {
      return result;
    }

    rawTracks.value = rawTracks.value.filter((t) => t.id !== trackId);
    settings.value.favoriteTrackIds = settings.value.favoriteTrackIds.filter((id) => id !== trackId);
    settings.value.excludedTrackIds = settings.value.excludedTrackIds.filter((id) => id !== trackId);
    settings.value.includedTrackIds = settings.value.includedTrackIds.filter((id) => id !== trackId);
    settings.value.playlists = settings.value.playlists.map((pl) => ({
      ...pl,
      trackIds: pl.trackIds.filter((id) => id !== trackId),
    }));
    if (settings.value.trackOverrides?.[trackId]) {
      const next = { ...settings.value.trackOverrides };
      delete next[trackId];
      settings.value.trackOverrides = next;
    }
    return { deleted: true };
  }

  function toggleTheme() {
    settings.value.theme = settings.value.theme === 'dark' ? 'light' : 'dark';
  }

  function resetLibraryView() {
    searchQuery.value = '';
    libraryResetCounter.value += 1;
  }

  function setMinDurationSeconds(seconds: number) {
    settings.value.minDurationSeconds = Math.max(0, Math.floor(seconds));
  }

  return {
    allTracks,
    settings,
    searchQuery,
    libraryResetCounter,
    resetLibraryView,
    isScanning,
    lastScanSource,
    lastScanMessage,
    permissionGranted,
    evaluatedTracks,
    visibleTracks,
    excludedTracks,
    excludedEvaluatedTracks,
    manualExcludedTracks,
    manualIncludedTracks,
    folderExcludedTracks,
    foldersWithCounts,
    scanLibrary,
    pickFolder,
    pickCoverImage,
    updateTrackMetadata,
    clearTrackMetadata,
    getLyricsOffset,
    setLyricsOffset,
    requestNotificationPermission,
    toggleFolder,
    setFolderIncluded,
    addFolder,
    removeFolder,
    excludeTrack,
    includeTrack,
    restoreTrack,
    resetTrackRule,
    favoriteTracks,
    isFavorite,
    toggleFavorite,
    createPlaylist,
    deletePlaylist,
    addTrackToPlaylist,
    removeTrackFromPlaylist,
    deleteTrackFile,
    toggleTheme,
    setMinDurationSeconds,
  };
}
