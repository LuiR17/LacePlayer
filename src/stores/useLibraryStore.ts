import { App as CapApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import type { ComputedRef, Ref } from 'vue';
import { computed, ref, watch } from 'vue';

import { MOCK_TRACKS } from '@/data/mockTracks';
import { isAndroidNative, libraryScanner } from '@/services/LibraryScanner';
import {
  buscarDatosMusicBrainz,
  getFriendlyMetadataError,
  guardarPortadaLocal,
  isTransientMetadataError,
  METADATA_RETRY_DELAY_MS,
} from '@/services/metadataService';
import { storageService } from '@/services/storageService';
import {
  inferirArtistaYTitulo,
  limpiarArtista,
  limpiarSufijoEdicionAlbum,
  normalizarTexto,
} from '@/services/titleCleaner';
import type {
  AppSettings,
  CoverCandidate,
  FolderPickResult,
  FolderRule,
  ImagePickResult,
  MetadataLogEntry,
  MetaStatus,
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
const isAutoFixingMetadata = ref(false);
const metadataQueuePaused = ref(false);
const metadataProgress = ref({ done: 0, total: 0, updated: 0, covers: 0, failed: 0 });
const metadataStatusMessage = ref('');
const metadataNowMs = ref(Date.now());
let cancelMetadataFlag = false;
let metadataSchedulerInitialized = false;
let metadataTimerId: number | null = null;
const MAX_METADATA_LOGS = 100;
const MAX_CONSECUTIVE_TRANSIENT_ERRORS = 3;
const METADATA_POLL_INTERVAL_MS = 60 * 1000; // Revisar cada 1 minuto mientras esté abierta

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

const UNKNOWN_ARTIST_KEYS = new Set([
  '',
  'desconocido',
  'unknown',
  'artista desconocido',
  'varios',
  'various artists',
  'artistas varios',
]);

const GENERIC_ALBUM_KEYS = new Set([
  '',
  'desconocido',
  'unknown',
  'album desconocido',
  'single',
  'singles',
  'sencillo',
  'download',
  'downloads',
  'descargas',
  'music',
  'musica',
  'whatsapp audio',
  'voice recorder',
  'recordings',
  'audio',
]);

function makeAlbumCoverKey(artist?: string, album?: string): string | null {
  const cleanedArtist = limpiarArtista(artist ?? '');
  const normArtist = normalizarTexto(cleanedArtist || (artist ?? ''));
  const cleanedAlbum = limpiarSufijoEdicionAlbum(album ?? '');
  const normAlbum = normalizarTexto(cleanedAlbum || (album ?? ''));
  if (!normArtist || UNKNOWN_ARTIST_KEYS.has(normArtist)) return null;
  if (!normAlbum || GENERIC_ALBUM_KEYS.has(normAlbum)) return null;
  return `${normArtist}||${normAlbum}`;
}

function resolveCoverUrlFromOverride(
  coverPath?: string,
  coverUrl?: string,
): { coverPath?: string; coverUrl?: string } {
  if (coverPath && isAndroidNative()) {
    return { coverPath, coverUrl: Capacitor.convertFileSrc(coverPath) };
  }
  return { coverPath, coverUrl };
}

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

export interface MetadataQueueStats {
  pending: number;
  busy: number;
  found: number;
  notFound: number;
  manualEdited: number;
  eligible: number;
}

export interface LibraryStore {
  allTracks: ComputedRef<Track[]>;
  settings: Ref<AppSettings>;
  searchQuery: Ref<string>;
  libraryResetCounter: Ref<number>;
  resetLibraryView: () => void;
  isScanning: Ref<boolean>;
  isAutoFixingMetadata: Ref<boolean>;
  metadataQueuePaused: Ref<boolean>;
  metadataProgress: Ref<{ done: number; total: number; updated: number; covers: number; failed: number }>;
  metadataStatusMessage: Ref<string>;
  metadataQueueStats: ComputedRef<MetadataQueueStats>;
  metadataPausedRemainingMinutes: ComputedRef<number>;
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
  updateTrackMetadata: (
    trackId: string,
    override: TrackMetadataOverride,
    options?: { applyCoverToAlbum?: boolean },
  ) => void;
  getAlbumSiblingCount: (trackId: string, artist?: string, album?: string) => number;
  clearTrackMetadata: (trackId: string) => void;
  getLyricsOffset: (trackId: string) => number;
  setLyricsOffset: (trackId: string, offsetSeconds: number) => void;
  getTrackMetaStatus: (trackId: string) => MetaStatus;
  isTrackManualEdited: (trackId: string) => boolean;
  cleanAllTitlesLocal: () => number;
  autoFixMetadataBatch: (options?: { trigger?: 'manual' | 'auto' }) => Promise<void>;
  pauseAutoFixMetadata: () => void;
  retryNotFoundMetadata: () => number;
  initMetadataScheduler: () => void;
  lookupTrackMetadata: (
    trackId: string,
    customTitle?: string,
    customArtist?: string,
    options?: { force?: boolean },
  ) => Promise<{ found: boolean; status: MetaStatus; message: string; candidates?: CoverCandidate[] }>;
  applyCoverCandidate: (
    trackId: string,
    candidate: CoverCandidate,
    options?: { applyCoverToAlbum?: boolean },
  ) => Promise<{ saved: boolean; coverPath?: string; coverUrl?: string; message?: string }>;
  dismissMetadataLog: (logId: string) => void;
  clearMetadataLogs: () => void;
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

  const allTracks = computed<Track[]>(() => {
    // 1. Aplicar overrides propios de cada canción
    const baseTracks = rawTracks.value.map((track) => {
      const ov = settings.value.trackOverrides?.[track.id];
      if (!ov) return track;
      const resolved = resolveCoverUrlFromOverride(ov.coverPath, ov.coverUrl);
      return {
        ...track,
        title: ov.title !== undefined && ov.title.trim() ? ov.title.trim() : track.title,
        artist: ov.artist !== undefined && ov.artist.trim() ? ov.artist.trim() : track.artist,
        album: ov.album !== undefined && ov.album.trim() ? ov.album.trim() : track.album,
        year: ov.year !== undefined ? ov.year : track.year,
        coverPath: ov.coverPath !== undefined ? resolved.coverPath : track.coverPath,
        coverUrl: ov.coverUrl !== undefined ? resolved.coverUrl : track.coverUrl,
      };
    });

    // 2. Construir mapa de portada canónica compartida por (artista, álbum)
    //    Prioridad: manualCover (4) > manualEdited con portada (3) > encontrada con portada (2) > copia local (1)
    const sharedByAlbum = new Map<
      string,
      { coverPath?: string; coverUrl?: string; priority: number }
    >();

    for (const track of baseTracks) {
      const key = makeAlbumCoverKey(track.artist, track.album);
      if (!key) continue;
      if (!track.coverUrl && !track.coverPath) continue;
      const ov = settings.value.trackOverrides?.[track.id];
      let priority = 0;
      if (ov?.manualCover && (ov.coverUrl || ov.coverPath)) {
        priority = 4;
      } else if (ov?.manualEdited && (ov.coverUrl || ov.coverPath)) {
        priority = 3;
      } else if (ov?.metaStatus === 'encontrada' && (ov.coverUrl || ov.coverPath)) {
        priority = 2;
      } else if (track.coverPath && track.coverPath.includes('lace_custom_art')) {
        priority = 1;
      }
      if (priority === 0) continue;

      const current = sharedByAlbum.get(key);
      if (!current || priority > current.priority) {
        sharedByAlbum.set(key, {
          coverPath: track.coverPath,
          coverUrl: track.coverUrl,
          priority,
        });
      }
    }

    // 3. Compartir portada con canciones hermanas del mismo artista + álbum
    //    Solo si la canción hermana no tiene una portada manual explícita propia (manualCover),
    //    y nunca reemplaza una encontrada por otra del mismo nivel (evita cambios aleatorios).
    return baseTracks.map((track) => {
      const ov = settings.value.trackOverrides?.[track.id];
      if (ov?.manualCover) return track;
      const key = makeAlbumCoverKey(track.artist, track.album);
      if (!key) return track;
      const shared = sharedByAlbum.get(key);
      if (!shared) return track;

      let ownPriority = 0;
      if (ov?.manualEdited && (ov.coverUrl || ov.coverPath)) {
        ownPriority = 3;
      } else if (ov?.metaStatus === 'encontrada' && (ov.coverUrl || ov.coverPath)) {
        ownPriority = 2;
      } else if (track.coverPath && track.coverPath.includes('lace_custom_art')) {
        ownPriority = 1;
      }

      if (shared.priority <= ownPriority) return track;
      if (track.coverPath === shared.coverPath && track.coverUrl === shared.coverUrl) {
        return track;
      }
      return {
        ...track,
        coverPath: shared.coverPath,
        coverUrl: shared.coverUrl,
      };
    });
  });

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
      if (metadataSchedulerInitialized && isAndroidNative()) {
        void autoFixMetadataBatch({ trigger: 'auto' });
      }
    }
  }

  async function pickFolder(): Promise<FolderPickResult> {
    return libraryScanner.pickFolder();
  }

  async function pickCoverImage(trackId: string): Promise<ImagePickResult> {
    return libraryScanner.pickImage(trackId);
  }

  function getAlbumSiblingCount(trackId: string, artist?: string, album?: string): number {
    const key = makeAlbumCoverKey(artist, album);
    if (!key) return 0;
    let count = 0;
    for (const track of allTracks.value) {
      if (track.id === trackId) continue;
      if (makeAlbumCoverKey(track.artist, track.album) === key) {
        count += 1;
      }
    }
    return count;
  }

  function findSharedAlbumCover(
    artist?: string,
    album?: string,
    excludeTrackId?: string,
  ): { coverPath?: string; coverUrl?: string } | null {
    const key = makeAlbumCoverKey(artist, album);
    if (!key) return null;

    let best: { coverPath?: string; coverUrl?: string; priority: number } | null = null;
    for (const track of allTracks.value) {
      if (track.id === excludeTrackId) continue;
      if (makeAlbumCoverKey(track.artist, track.album) !== key) continue;
      const ov = settings.value.trackOverrides?.[track.id];
      if (!ov?.coverUrl && !ov?.coverPath) continue;

      const priority = ov.manualCover
        ? 4
        : ov.manualEdited
          ? 3
          : ov.metaStatus === 'encontrada'
            ? 2
            : ov.coverPath?.includes('lace_custom_art')
              ? 1
              : 0;
      if (priority === 0) continue;

      if (!best || priority > best.priority) {
        const resolved = resolveCoverUrlFromOverride(ov.coverPath, ov.coverUrl);
        best = { ...resolved, priority };
      }
    }
    return best ? { coverPath: best.coverPath, coverUrl: best.coverUrl } : null;
  }

  function propagateAlbumCoverToSiblings(
    sourceTrackId: string,
    artist?: string,
    album?: string,
    coverPath?: string,
    coverUrl?: string,
  ) {
    const key = makeAlbumCoverKey(artist, album);
    if (!key || (!coverPath && !coverUrl)) return;

    const nextOverrides = { ...settings.value.trackOverrides };
    let changed = false;
    for (const track of allTracks.value) {
      if (track.id === sourceTrackId) continue;
      if (makeAlbumCoverKey(track.artist, track.album) !== key) continue;
      const prev = nextOverrides[track.id];
      // Si el usuario aplicó explícitamente portada al álbum, actualizar también canciones hermanas
      if (prev?.coverPath === coverPath && prev?.coverUrl === coverUrl && prev?.manualCover) {
        continue;
      }
      nextOverrides[track.id] = {
        ...prev,
        coverPath,
        coverUrl,
        manualCover: true,
      };
      changed = true;
    }
    if (changed) {
      settings.value.trackOverrides = nextOverrides;
    }
  }

  function updateTrackMetadata(
    trackId: string,
    override: TrackMetadataOverride,
    options?: { applyCoverToAlbum?: boolean },
  ) {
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
      coverCandidates:
        override.coverCandidates !== undefined ? override.coverCandidates : prev?.coverCandidates,
      metaStatus: override.metaStatus !== undefined ? override.metaStatus : prev?.metaStatus,
      nextRetryAt:
        'nextRetryAt' in override ? override.nextRetryAt : prev?.nextRetryAt,
      manualEdited:
        override.manualEdited !== undefined ? override.manualEdited : prev?.manualEdited,
      manualCover:
        override.manualCover !== undefined ? override.manualCover : prev?.manualCover,
    };
    settings.value.trackOverrides = {
      ...settings.value.trackOverrides,
      [trackId]: clean,
    };

    // Si el usuario eligió aplicar la portada al resto del álbum, propagar a las canciones hermanas
    const shouldPropagate =
      options?.applyCoverToAlbum !== false &&
      Boolean(clean.manualCover) &&
      Boolean(clean.coverPath || clean.coverUrl);

    if (shouldPropagate) {
      const targetTrack = allTracks.value.find((t) => t.id === trackId);
      propagateAlbumCoverToSiblings(
        trackId,
        clean.artist ?? targetTrack?.artist,
        clean.album ?? targetTrack?.album,
        clean.coverPath,
        clean.coverUrl,
      );
    }
  }

  function getTrackMetaStatus(trackId: string): MetaStatus {
    return settings.value.trackOverrides?.[trackId]?.metaStatus ?? 'pendiente';
  }

  function isTrackManualEdited(trackId: string): boolean {
    return Boolean(settings.value.trackOverrides?.[trackId]?.manualEdited);
  }

  function isTrackEligibleForAutoScan(trackId: string, now: number): boolean {
    const ov = settings.value.trackOverrides?.[trackId];
    if (ov?.manualEdited) return false;
    const status: MetaStatus = ov?.metaStatus ?? 'pendiente';
    if (status === 'pendiente') return true;
    if (status === 'ocupado') {
      return typeof ov?.nextRetryAt !== 'number' || ov.nextRetryAt <= now;
    }
    return false;
  }

  function setTrackMetaStatus(trackId: string, status: MetaStatus, nextRetryAt?: number) {
    const prev = settings.value.trackOverrides?.[trackId] ?? {};
    settings.value.trackOverrides = {
      ...settings.value.trackOverrides,
      [trackId]: {
        ...prev,
        metaStatus: status,
        nextRetryAt,
      },
    };
  }

  const metadataQueueStats = computed<MetadataQueueStats>(() => {
    const now = metadataNowMs.value;
    let pending = 0;
    let busy = 0;
    let found = 0;
    let notFound = 0;
    let manualEdited = 0;
    let eligible = 0;

    for (const track of visibleTracks.value) {
      const ov = settings.value.trackOverrides?.[track.id];
      if (ov?.manualEdited) {
        manualEdited += 1;
        continue;
      }
      const status: MetaStatus = ov?.metaStatus ?? 'pendiente';
      if (status === 'pendiente') {
        pending += 1;
        eligible += 1;
      } else if (status === 'ocupado') {
        busy += 1;
        if (typeof ov?.nextRetryAt !== 'number' || ov.nextRetryAt <= now) {
          eligible += 1;
        }
      } else if (status === 'encontrada') {
        found += 1;
      } else if (status === 'sin_coincidencia') {
        notFound += 1;
      }
    }

    return { pending, busy, found, notFound, manualEdited, eligible };
  });

  const metadataPausedRemainingMinutes = computed<number>(() => {
    const until = settings.value.metadataPausedUntil;
    if (typeof until !== 'number' || until <= metadataNowMs.value) return 0;
    return Math.max(1, Math.ceil((until - metadataNowMs.value) / 60000));
  });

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

  function pushMetadataLog(entry: Omit<MetadataLogEntry, 'id' | 'timestamp'>) {
    const existingWithoutDup = settings.value.metadataLogs.filter(
      (item) => !(item.trackId === entry.trackId && item.stage === entry.stage),
    );
    const next: MetadataLogEntry[] = [
      {
        ...entry,
        id: `ml-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
        timestamp: Date.now(),
      },
      ...existingWithoutDup,
    ];
    settings.value.metadataLogs = next.slice(0, MAX_METADATA_LOGS);
  }

  function dismissMetadataLog(logId: string) {
    settings.value.metadataLogs = settings.value.metadataLogs.filter((item) => item.id !== logId);
  }

  function clearMetadataLogs() {
    settings.value.metadataLogs = [];
  }

  function cleanAllTitlesLocal(): number {
    let cleanedCount = 0;
    for (const track of allTracks.value) {
      const ov = settings.value.trackOverrides?.[track.id];
      // Descartar canciones editadas manualmente o cuya metadata ya fue encontrada
      if (ov?.manualEdited || ov?.metaStatus === 'encontrada') continue;
      const inferred = inferirArtistaYTitulo(track.title, track.artist);
      const titleChanged = inferred.title && inferred.title !== track.title;
      const artistChanged =
        inferred.artist &&
        inferred.artist !== track.artist &&
        (!track.artist || /^(desconocido|<unknown>|unknown)$/i.test(track.artist.trim()));

      if (titleChanged || artistChanged) {
        updateTrackMetadata(track.id, {
          ...ov,
          title: inferred.title,
          artist: artistChanged ? inferred.artist : track.artist,
          album: track.album,
          year: track.year,
          coverPath: track.coverPath,
          coverUrl: track.coverUrl,
        });
        cleanedCount += 1;
      }
    }
    metadataStatusMessage.value =
      cleanedCount > 0
        ? `Diccionario local: ${cleanedCount} títulos limpiados (sin modificar el archivo).`
        : 'Todos los títulos pendientes ya están limpios.';
    return cleanedCount;
  }

  function pauseAutoFixMetadata() {
    cancelMetadataFlag = true;
    metadataQueuePaused.value = true;
    if (!isAutoFixingMetadata.value) {
      metadataStatusMessage.value = 'Cola pausada manualmente.';
    }
  }

  function retryNotFoundMetadata(): number {
    let resetCount = 0;
    for (const track of visibleTracks.value) {
      const ov = settings.value.trackOverrides?.[track.id];
      if (ov?.manualEdited) continue;
      if (ov?.metaStatus === 'sin_coincidencia') {
        setTrackMetaStatus(track.id, 'pendiente', undefined);
        resetCount += 1;
      }
    }
    metadataNowMs.value = Date.now();
    if (resetCount > 0) {
      metadataQueuePaused.value = false;
      settings.value.metadataPausedUntil = null;
      metadataStatusMessage.value = `${resetCount} canciones marcadas como pendientes. Iniciando cola...`;
      void autoFixMetadataBatch({ trigger: 'manual' });
    } else {
      metadataStatusMessage.value = 'No hay canciones «sin coincidencia» para volver a buscar.';
    }
    return resetCount;
  }

  function initMetadataScheduler() {
    if (metadataSchedulerInitialized) return;
    metadataSchedulerInitialized = true;

    const runCheck = () => {
      metadataNowMs.value = Date.now();
      if (isAndroidNative()) {
        void autoFixMetadataBatch({ trigger: 'auto' });
      }
    };

    // Revisar al abrir la app (damos unos segundos para que el escaneo nativo termine primero)
    window.setTimeout(runCheck, 4000);

    // Revisar al volver a primer plano
    void CapApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive) {
        runCheck();
      }
    });

    // Temporizador mientras la app está abierta
    if (metadataTimerId !== null) window.clearInterval(metadataTimerId);
    metadataTimerId = window.setInterval(runCheck, METADATA_POLL_INTERVAL_MS);
  }

  async function applyCoverCandidate(
    trackId: string,
    candidate: CoverCandidate,
    options?: { applyCoverToAlbum?: boolean },
  ): Promise<{ saved: boolean; coverPath?: string; coverUrl?: string; message?: string }> {
    const saved = await guardarPortadaLocal(candidate.url, trackId);
    if (!saved.saved) {
      const track = allTracks.value.find((t) => t.id === trackId);
      pushMetadataLog({
        trackId,
        trackTitle: track?.title ?? trackId,
        stage: 'cover',
        message: saved.message || 'No se pudo descargar la portada seleccionada.',
      });
      return saved;
    }

    const prev = settings.value.trackOverrides?.[trackId];
    const targetTrack = allTracks.value.find((t) => t.id === trackId);
    const nextAlbum = candidate.album || prev?.album || targetTrack?.album;
    settings.value.trackOverrides = {
      ...settings.value.trackOverrides,
      [trackId]: {
        ...prev,
        album: nextAlbum,
        year: candidate.year ?? prev?.year,
        coverPath: saved.coverPath,
        coverUrl: saved.coverUrl,
        manualEdited: true,
        manualCover: true,
        metaStatus: 'encontrada',
        nextRetryAt: undefined,
      },
    };
    if (options?.applyCoverToAlbum !== false) {
      propagateAlbumCoverToSiblings(
        trackId,
        prev?.artist ?? targetTrack?.artist,
        nextAlbum,
        saved.coverPath,
        saved.coverUrl,
      );
    }
    return saved;
  }

  async function lookupTrackMetadata(
    trackId: string,
    customTitle?: string,
    customArtist?: string,
    options?: { force?: boolean },
  ): Promise<{ found: boolean; status: MetaStatus; message: string; candidates?: CoverCandidate[] }> {
    const track = allTracks.value.find((t) => t.id === trackId);
    if (!track) return { found: false, status: 'sin_coincidencia', message: 'Canción no encontrada.' };

    const existingOv = settings.value.trackOverrides?.[trackId];
    if (!options?.force && (existingOv?.manualEdited || existingOv?.metaStatus === 'encontrada')) {
      return {
        found: true,
        status: existingOv?.metaStatus ?? 'encontrada',
        message: existingOv?.manualEdited
          ? 'Esta canción fue editada manualmente. Usa «Editar» si deseas cambiarla.'
          : 'Esta canción ya tiene metadata y portada guardadas.',
      };
    }

    const titleToSearch = customTitle ?? track.title;
    const artistToSearch = customArtist ?? track.artist;

    try {
      const match = await buscarDatosMusicBrainz(titleToSearch, artistToSearch, track.duration, {
        strictDuration: false,
      });
      if (!match) {
        setTrackMetaStatus(trackId, 'sin_coincidencia', undefined);
        pushMetadataLog({
          trackId,
          trackTitle: track.title,
          stage: 'musicbrainz',
          message: `Sin coincidencia clara para «${titleToSearch}» — ${artistToSearch || 'sin artista'}.`,
        });
        return {
          found: false,
          status: 'sin_coincidencia',
          message: 'No se encontró una coincidencia clara.',
        };
      }

      let coverPath = track.coverPath;
      let coverUrl = track.coverUrl;
      let coverNote = '';

      // Reutilizar portada local existente del mismo artista y álbum para mantener consistencia
      const sharedCover = findSharedAlbumCover(match.artist, match.album, trackId);
      if (sharedCover && (sharedCover.coverPath || sharedCover.coverUrl)) {
        coverPath = sharedCover.coverPath;
        coverUrl = sharedCover.coverUrl;
      } else if (match.coverUrl) {
        const saved = await guardarPortadaLocal(match.coverUrl, trackId);
        if (saved.saved) {
          coverPath = saved.coverPath;
          coverUrl = saved.coverUrl;
        } else {
          coverNote = ' (sin portada disponible)';
          pushMetadataLog({
            trackId,
            trackTitle: match.title,
            stage: 'cover',
            message: saved.message || 'Este álbum no tiene portada disponible.',
          });
        }
      }

      updateTrackMetadata(trackId, {
        title: match.title,
        artist: match.artist,
        album: match.album,
        year: match.year,
        coverPath,
        coverUrl,
        coverCandidates: match.coverCandidates,
        metaStatus: 'encontrada',
        nextRetryAt: undefined,
      });

      const extraOpts =
        match.coverCandidates.length > 1
          ? ` · ${match.coverCandidates.length} portadas disponibles`
          : '';
      return {
        found: true,
        status: 'encontrada',
        message: `Encontrado: ${match.artist} — ${match.album}${coverNote}${extraOpts}`,
        candidates: match.coverCandidates,
      };
    } catch (error) {
      const msg = getFriendlyMetadataError(error);
      const transient = isTransientMetadataError(error);
      if (transient) {
        setTrackMetaStatus(trackId, 'ocupado', Date.now() + METADATA_RETRY_DELAY_MS);
      }
      pushMetadataLog({
        trackId,
        trackTitle: track.title,
        stage: 'network',
        message: transient ? `${msg} Reintento en 30 min.` : msg,
      });
      return {
        found: false,
        status: transient ? 'ocupado' : getTrackMetaStatus(trackId),
        message: transient ? `${msg} Reintento automático en 30 min.` : msg,
      };
    }
  }

  async function autoFixMetadataBatch(options?: { trigger?: 'manual' | 'auto' }): Promise<void> {
    // Nunca permitir dos lotes a la vez
    if (isAutoFixingMetadata.value) return;
    const trigger = options?.trigger ?? 'manual';
    const now = Date.now();
    metadataNowMs.value = now;

    if (trigger === 'auto') {
      if (metadataQueuePaused.value) return;
      if (settings.value.metadataPausedUntil && settings.value.metadataPausedUntil > now) {
        return;
      }
    } else {
      metadataQueuePaused.value = false;
      settings.value.metadataPausedUntil = null;
    }

    const pending = visibleTracks.value.filter((track) => isTrackEligibleForAutoScan(track.id, now));
    if (!pending.length) {
      if (trigger === 'manual') {
        metadataStatusMessage.value =
          'No hay canciones pendientes ni listas para reintentar. Puedes usar «Volver a buscar las no encontradas».';
      }
      return;
    }

    cancelMetadataFlag = false;
    isAutoFixingMetadata.value = true;
    metadataProgress.value = { done: 0, total: pending.length, updated: 0, covers: 0, failed: 0 };
    metadataStatusMessage.value = `Procesando cola (${pending.length} pendientes, máx. 1 req/s)...`;

    let consecutiveTransientErrors = 0;
    let pausedByLimit = false;

    try {
      for (const track of pending) {
        if (cancelMetadataFlag) {
          metadataStatusMessage.value = `Cola pausada (${metadataProgress.value.done}/${pending.length}).`;
          break;
        }

        // Nunca sobrescribir si el usuario editó manualmente la pista o si ya fue encontrada
        const currentOv = settings.value.trackOverrides?.[track.id];
        if (currentOv?.manualEdited || currentOv?.metaStatus === 'encontrada') {
          metadataProgress.value.done += 1;
          continue;
        }

        const inferred = inferirArtistaYTitulo(track.title, track.artist);
        const titleChanged = Boolean(inferred.title && inferred.title !== track.title);

        if (!inferred.artist) {
          if (titleChanged) {
            updateTrackMetadata(track.id, {
              ...settings.value.trackOverrides?.[track.id],
              title: inferred.title,
              artist: track.artist,
              album: track.album,
              year: track.year,
              coverPath: track.coverPath,
              coverUrl: track.coverUrl,
              metaStatus: 'sin_coincidencia',
              nextRetryAt: undefined,
            });
            metadataProgress.value.updated += 1;
          } else {
            setTrackMetaStatus(track.id, 'sin_coincidencia', undefined);
          }
          pushMetadataLog({
            trackId: track.id,
            trackTitle: inferred.title || track.title,
            stage: 'title',
            message: 'Artista desconocido: usa la búsqueda manual para elegir coincidencia.',
          });
          metadataProgress.value.failed += 1;
          metadataProgress.value.done += 1;
          metadataStatusMessage.value = `Procesando ${metadataProgress.value.done}/${pending.length}...`;
          continue;
        }

        try {
          const match = await buscarDatosMusicBrainz(
            inferred.title,
            inferred.artist,
            track.duration,
            { strictDuration: true },
          );
          consecutiveTransientErrors = 0;

          // Revalidar edición manual o encontrada tras la llamada asíncrona
          const afterOv = settings.value.trackOverrides?.[track.id];
          if (afterOv?.manualEdited || afterOv?.metaStatus === 'encontrada') {
            metadataProgress.value.done += 1;
            continue;
          }

          if (!match) {
            if (titleChanged) {
              updateTrackMetadata(track.id, {
                ...settings.value.trackOverrides?.[track.id],
                title: inferred.title,
                artist: track.artist,
                album: track.album,
                year: track.year,
                coverPath: track.coverPath,
                coverUrl: track.coverUrl,
                metaStatus: 'sin_coincidencia',
                nextRetryAt: undefined,
              });
              metadataProgress.value.updated += 1;
            } else {
              setTrackMetaStatus(track.id, 'sin_coincidencia', undefined);
            }
            pushMetadataLog({
              trackId: track.id,
              trackTitle: inferred.title,
              stage: 'musicbrainz',
              message: `Sin coincidencia exacta en MusicBrainz para «${inferred.title}» — ${inferred.artist}.`,
            });
            metadataProgress.value.failed += 1;
          } else {
            let coverPath = track.coverPath;
            let coverUrl = track.coverUrl;
            const sharedCover = findSharedAlbumCover(match.artist, match.album, track.id);
            if (sharedCover && (sharedCover.coverPath || sharedCover.coverUrl)) {
              coverPath = sharedCover.coverPath;
              coverUrl = sharedCover.coverUrl;
            } else {
              const saved = await guardarPortadaLocal(match.coverUrl, track.id);
              if (saved.saved) {
                coverPath = saved.coverPath;
                coverUrl = saved.coverUrl;
                metadataProgress.value.covers += 1;
              } else {
                pushMetadataLog({
                  trackId: track.id,
                  trackTitle: match.title,
                  stage: 'cover',
                  message: saved.message || `No hay portada para «${match.album}».`,
                });
              }
            }

            const finalOv = settings.value.trackOverrides?.[track.id];
            if (!finalOv?.manualEdited && finalOv?.metaStatus !== 'encontrada') {
              updateTrackMetadata(track.id, {
                title: match.title,
                artist: match.artist,
                album: match.album,
                year: match.year,
                coverPath,
                coverUrl,
                coverCandidates: match.coverCandidates,
                metaStatus: 'encontrada',
                nextRetryAt: undefined,
              });
              metadataProgress.value.updated += 1;
            }
          }
        } catch (error) {
          const transient = isTransientMetadataError(error);
          const retryAt = Date.now() + METADATA_RETRY_DELAY_MS;
          setTrackMetaStatus(track.id, 'ocupado', retryAt);

          const baseMsg = getFriendlyMetadataError(error);
          pushMetadataLog({
            trackId: track.id,
            trackTitle: inferred.title,
            stage: 'network',
            message: `${baseMsg} Reintento en 30 min.`,
          });
          metadataProgress.value.failed += 1;

          if (transient) {
            consecutiveTransientErrors += 1;
            if (consecutiveTransientErrors >= MAX_CONSECUTIVE_TRANSIENT_ERRORS) {
              settings.value.metadataPausedUntil = retryAt;
              metadataNowMs.value = Date.now();
              metadataProgress.value.done += 1;
              pausedByLimit = true;
              metadataStatusMessage.value =
                `Cola en pausa 30 min: el servicio no respondió en ${MAX_CONSECUTIVE_TRANSIENT_ERRORS} intentos seguidos ` +
                `(${metadataProgress.value.done}/${pending.length}).`;
              break;
            }
          } else {
            consecutiveTransientErrors = 0;
          }
        }

        metadataProgress.value.done += 1;
        metadataNowMs.value = Date.now();
        metadataStatusMessage.value = `Procesando ${metadataProgress.value.done}/${pending.length} (${metadataProgress.value.updated} actualizadas, ${metadataProgress.value.covers} portadas)...`;
      }

      if (!cancelMetadataFlag && !pausedByLimit) {
        const p = metadataProgress.value;
        metadataStatusMessage.value = `Listo: ${p.updated} actualizadas, ${p.covers} portadas guardadas, ${p.failed} para revisión.`;
      }
    } finally {
      isAutoFixingMetadata.value = false;
      cancelMetadataFlag = false;
      metadataNowMs.value = Date.now();
    }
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
    isAutoFixingMetadata,
    metadataQueuePaused,
    metadataProgress,
    metadataStatusMessage,
    metadataQueueStats,
    metadataPausedRemainingMinutes,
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
    getAlbumSiblingCount,
    clearTrackMetadata,
    getLyricsOffset,
    setLyricsOffset,
    getTrackMetaStatus,
    isTrackManualEdited,
    cleanAllTitlesLocal,
    autoFixMetadataBatch,
    pauseAutoFixMetadata,
    retryNotFoundMetadata,
    initMetadataScheduler,
    lookupTrackMetadata,
    applyCoverCandidate,
    dismissMetadataLog,
    clearMetadataLogs,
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
