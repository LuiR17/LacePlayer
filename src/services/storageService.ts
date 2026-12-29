import { MOCK_FOLDERS } from '@/data/mockTracks';
import type { AppSettings } from '@/types/music';

const SETTINGS_KEY = 'lace_player_settings_v1';

export const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark',
  folders: MOCK_FOLDERS,
  excludedTrackIds: [],
  includedTrackIds: [],
  minDurationSeconds: 0,
  trackOverrides: {},
  favoriteTrackIds: [],
  playlists: [],
  metadataLogs: [],
  metadataPausedUntil: null,
};

export const storageService = {
  loadSettings(): AppSettings {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (!raw) return structuredClone(DEFAULT_SETTINGS);
      const parsed = JSON.parse(raw) as Partial<AppSettings>;
      return {
        ...structuredClone(DEFAULT_SETTINGS),
        ...parsed,
        folders: Array.isArray(parsed.folders)
          ? parsed.folders
          : structuredClone(DEFAULT_SETTINGS.folders),
        excludedTrackIds: Array.isArray(parsed.excludedTrackIds) ? parsed.excludedTrackIds : [],
        includedTrackIds: Array.isArray(parsed.includedTrackIds) ? parsed.includedTrackIds : [],
        trackOverrides:
          parsed.trackOverrides && typeof parsed.trackOverrides === 'object'
            ? parsed.trackOverrides
            : {},
        favoriteTrackIds: Array.isArray(parsed.favoriteTrackIds) ? parsed.favoriteTrackIds : [],
        playlists: Array.isArray(parsed.playlists) ? parsed.playlists : [],
        metadataLogs: Array.isArray(parsed.metadataLogs)
          ? parsed.metadataLogs.map((entry) => {
              const msg = typeof entry.message === 'string' ? entry.message : '';
              if (/\{.*"error"|HTTP\s*\d{3}/i.test(msg)) {
                return {
                  ...entry,
                  message:
                    'El servicio de música estuvo ocupado o no disponible. Se reintentará más tarde.',
                };
              }
              return entry;
            })
          : [],
        metadataPausedUntil:
          typeof parsed.metadataPausedUntil === 'number' &&
          Number.isFinite(parsed.metadataPausedUntil)
            ? parsed.metadataPausedUntil
            : null,
      };
    } catch {
      return structuredClone(DEFAULT_SETTINGS);
    }
  },

  saveSettings(settings: AppSettings): void {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // Ignorar errores de cuota o modo privado en el navegador
    }
  },
};
