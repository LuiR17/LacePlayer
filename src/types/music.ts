export type RepeatMode = 'off' | 'all' | 'one';
export type ThemeMode = 'dark' | 'light';
export type MetaStatus = 'pendiente' | 'ocupado' | 'encontrada' | 'sin_coincidencia';
export type TrackRuleReason =
  | 'manual-include'
  | 'manual-exclude'
  | 'folder-excluded'
  | 'too-short'
  | 'default';

export interface Track {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number; // En segundos
  folderPath: string;
  fileName: string;
  uri: string; // content:// o file:// en Android; URL o vacío en demo web
  coverUrl?: string;
  coverPath?: string; // Ruta local en cacheDir de Android
  year?: number;
  genre?: string;
  format?: 'mp3' | 'flac' | 'wav' | 'm4a' | 'ogg';
}

export interface FolderRule {
  id: string;
  path: string;
  label: string;
  included: boolean; // true = incluir carpeta, false = excluir carpeta
  trackCount?: number;
}

export interface CoverCandidate {
  id: string; // release-group id de MusicBrainz
  album: string;
  url: string;
  year?: number;
}

export interface MetadataLogEntry {
  id: string;
  trackId: string;
  trackTitle: string;
  stage: 'title' | 'musicbrainz' | 'cover' | 'network';
  message: string;
  timestamp: number;
}

export interface TrackMetadataOverride {
  title?: string;
  artist?: string;
  album?: string;
  year?: number;
  coverPath?: string;
  coverUrl?: string;
  lyricsOffset?: number; // Ajuste de sincronización de letra en segundos (ej. -0.5, +0.5)
  coverCandidates?: CoverCandidate[]; // Alternativas de portada detectadas en Cover Art Archive
  metaStatus?: MetaStatus; // Estado de la cola automática de metadatos
  nextRetryAt?: number; // Timestamp ms para reintentar si está 'ocupado'
  manualEdited?: boolean; // Si el usuario editó manualmente, la cola automática no sobrescribe
  manualCover?: boolean; // true solo cuando el usuario eligió o quitó una portada manualmente
}

export interface Playlist {
  id: string;
  name: string;
  trackIds: string[];
}

export interface AppSettings {
  theme: ThemeMode;
  folders: FolderRule[];
  excludedTrackIds: string[]; // Audios excluidos manualmente (override)
  includedTrackIds: string[]; // Audios incluidos manualmente (override sobre carpeta excluida / duración mínima)
  minDurationSeconds: number; // Ignorar audios muy cortos (ej. < 10s), salvo si están en includedTrackIds
  trackOverrides: Record<string, TrackMetadataOverride>; // Ediciones manuales de título/artista/álbum/portada
  favoriteTrackIds: string[]; // Canciones marcadas como favoritas
  playlists: Playlist[]; // Playlists creadas por el usuario
  metadataLogs: MetadataLogEntry[]; // Registro de fallos en búsqueda de metadatos/portadas
  metadataPausedUntil?: number | null; // Timestamp ms de pausa tras 3 fallos seguidos
}

export interface PlayerState {
  currentTrackId: string | null;
  queue: string[];
  isPlaying: boolean;
  currentTime: number;
  volume: number; // 0 a 1
  shuffle: boolean;
  repeat: RepeatMode;
}

export interface ScanResult {
  tracks: Track[];
  folders: FolderRule[];
  permissionGranted: boolean;
  source: 'android' | 'demo';
}

export interface FolderPickResult {
  cancelled: boolean;
  path?: string;
  label?: string;
  treeUri?: string;
}

export interface ImagePickResult {
  cancelled: boolean;
  coverPath?: string;
  coverUrl?: string;
}
