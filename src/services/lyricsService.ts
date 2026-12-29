import { isAndroidNative } from '@/services/LibraryScanner';
import { LaceAudio } from '@/services/nativeAudioPlugin';
import type { Track } from '@/types/music';

export interface LyricLine {
  tiempo: number;
  texto: string;
}

export type LyricsSource = 'lrc' | 'cache' | 'lrclib' | 'none';

export interface LyricsResult {
  lines: LyricLine[];
  plainLyrics: string;
  synced: boolean;
  source: LyricsSource;
}

interface CachedLyricsEntry {
  lines: LyricLine[];
  plainLyrics: string;
  synced: boolean;
  savedAt: number;
}

interface LrcLibResponse {
  id?: number;
  trackName?: string;
  artistName?: string;
  duration?: number;
  syncedLyrics?: string | null;
  plainLyrics?: string | null;
}

const CACHE_KEY = 'lace_player_lyrics_v1';

export function parsearLRC(lrc: string): LyricLine[] {
  if (!lrc) return [];
  const results: LyricLine[] = [];

  for (const rawLine of lrc.split(/\r?\n/)) {
    const timestamps = Array.from(rawLine.matchAll(/\[(\d{1,3}):(\d{2}(?:\.\d{1,3})?)\]/g));
    if (!timestamps.length) continue;

    const texto = rawLine.replace(/\[(\d{1,3}):(\d{2}(?:\.\d{1,3})?)\]/g, '').trim();
    for (const match of timestamps) {
      const minutos = Number(match[1]);
      const segundos = Number(match[2]);
      if (Number.isFinite(minutos) && Number.isFinite(segundos)) {
        results.push({ tiempo: minutos * 60 + segundos, texto });
      }
    }
  }

  return results.sort((a, b) => a.tiempo - b.tiempo);
}

export function limpiarTitulo(titulo: string): string {
  return titulo
    .replace(/\.(mp3|flac|wav|m4a|ogg)$/i, '')
    .replace(
      /\s*[([](official(\s+music)?\s+video|video\s+oficial|official\s+audio|audio\s+oficial|lyric(s)?(\s+video)?|visualizer|mv|hd|4k|remastered.*?|en\s+vivo|live)[)\]]/gi,
      '',
    )
    .replace(/\s+(feat\.?|ft\.?)\s+.*$/i, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function limpiarArtista(artista: string): string {
  const clean = artista.trim();
  if (!clean || /^(desconocido|<unknown>|unknown|varios|various artists)$/i.test(clean)) {
    return '';
  }
  return clean.replace(/\s+(feat\.?|ft\.?)\s+.*$/i, '').trim();
}

export function limpiarAlbum(album: string): string {
  const clean = album.trim();
  if (!clean || /^(sin álbum|unknown|<unknown>|desconocido|whatsapp audio|download|music)$/i.test(clean)) {
    return '';
  }
  return clean;
}

function loadCache(): Record<string, CachedLyricsEntry> {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, CachedLyricsEntry>) : {};
  } catch {
    return {};
  }
}

function saveCacheEntry(trackId: string, entry: CachedLyricsEntry): void {
  try {
    const cache = loadCache();
    cache[trackId] = entry;
    localStorage.setItem(CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Ignorar errores de cuota de almacenamiento
  }
}

function toResultFromApi(item: LrcLibResponse | null): LyricsResult | null {
  if (!item) return null;
  const syncedText = item.syncedLyrics ?? '';
  const plainText = (item.plainLyrics ?? '').trim();
  const lines = parsearLRC(syncedText);

  if (lines.length) {
    return { lines, plainLyrics: plainText, synced: true, source: 'lrclib' };
  }
  if (plainText) {
    const plainLines: LyricLine[] = plainText
      .split(/\r?\n/)
      .map((texto) => ({ tiempo: -1, texto: texto.trim() }))
      .filter((line) => line.texto.length > 0);
    return { lines: plainLines, plainLyrics: plainText, synced: false, source: 'lrclib' };
  }
  return null;
}

function pickBestSearchMatch(items: LrcLibResponse[], targetDuration: number): LrcLibResponse | null {
  if (!Array.isArray(items) || !items.length) return null;

  const scored = items
    .map((item) => {
      const hasSynced = Boolean(item.syncedLyrics && item.syncedLyrics.trim());
      const hasPlain = Boolean(item.plainLyrics && item.plainLyrics.trim());
      const diff =
        typeof item.duration === 'number' && targetDuration > 0
          ? Math.abs(item.duration - targetDuration)
          : 999;
      let score = 0;
      if (hasSynced) score += 1000;
      else if (hasPlain) score += 100;
      if (diff <= 5) score += 250;
      else if (diff > 15 && targetDuration > 0) score -= 200;
      score -= Math.min(diff, 120);
      return { item, score, hasLyrics: hasSynced || hasPlain };
    })
    .filter((entry) => entry.hasLyrics)
    .sort((a, b) => b.score - a.score);

  return scored[0]?.item ?? null;
}

async function fetchLrcLibGet(
  title: string,
  artist: string,
  duration: number,
  album = '',
): Promise<LyricsResult | null> {
  if (!title || !artist) return null;
  const params = new URLSearchParams({
    track_name: title,
    artist_name: artist,
    duration: String(Math.round(duration)),
  });
  if (album) params.set('album_name', album);
  const res = await fetch(`https://lrclib.net/api/get?${params.toString()}`);
  if (!res.ok) return null;
  const json = (await res.json()) as LrcLibResponse;
  return toResultFromApi(json);
}

async function fetchLrcLibSearch(
  title: string,
  artist: string,
  duration: number,
): Promise<LyricsResult | null> {
  if (!title) return null;
  const params = new URLSearchParams({ track_name: title });
  if (artist) params.set('artist_name', artist);

  const res = await fetch(`https://lrclib.net/api/search?${params.toString()}`);
  if (!res.ok) return null;
  const items = (await res.json()) as LrcLibResponse[];
  return toResultFromApi(pickBestSearchMatch(items, duration));
}

export function countCachedLyrics(trackIds: string[]): number {
  const cache = loadCache();
  return trackIds.filter((id) => Boolean(cache[id]?.lines?.length)).length;
}

export async function descargarLetrasOffline(
  tracks: Track[],
  onProgress?: (done: number, total: number, found: number) => void,
): Promise<{ total: number; found: number }> {
  const cache = loadCache();
  const pending = tracks.filter((t) => !cache[t.id]?.lines?.length);
  let done = 0;
  let found = 0;

  for (const track of pending) {
    try {
      const res = await obtenerLetra(track, false);
      if (res.lines.length) {
        found += 1;
      }
    } catch {
      // Continuar con la siguiente canción
    }
    done += 1;
    onProgress?.(done, pending.length, found);
  }

  return { total: pending.length, found };
}

export async function obtenerLetra(track: Track, forceRefresh = false): Promise<LyricsResult> {
  // 1. Prioridad: archivo .lrc local con el mismo nombre en la misma carpeta
  if (isAndroidNative() && track.folderPath && track.fileName) {
    try {
      const local = await LaceAudio.readLocalLyrics({
        folderPath: track.folderPath,
        fileName: track.fileName,
      });
      if (local.found && local.content) {
        const lines = parsearLRC(local.content);
        if (lines.length) {
          saveCacheEntry(track.id, {
            lines,
            plainLyrics: local.content,
            synced: true,
            savedAt: Date.now(),
          });
          return { lines, plainLyrics: local.content, synced: true, source: 'lrc' };
        }
      }
    } catch {
      // Continuar con caché o LRCLIB
    }
  }

  // 2. Caché offline del dispositivo
  if (!forceRefresh) {
    const cached = loadCache()[track.id];
    if (cached && cached.lines.length) {
      return {
        lines: cached.lines,
        plainLyrics: cached.plainLyrics,
        synced: cached.synced,
        source: 'cache',
      };
    }
  }

  // 3. LRCLIB /api/get con metadatos originales (con álbum), sin álbum y título limpio
  const rawTitle = track.title.trim();
  const rawArtist = limpiarArtista(track.artist);
  const cleanTitle = limpiarTitulo(rawTitle);
  const cleanAlbum = limpiarAlbum(track.album);

  try {
    let found =
      (cleanAlbum ? await fetchLrcLibGet(rawTitle, rawArtist, track.duration, cleanAlbum) : null) ??
      (await fetchLrcLibGet(rawTitle, rawArtist, track.duration)) ??
      (cleanTitle !== rawTitle
        ? (cleanAlbum
            ? await fetchLrcLibGet(cleanTitle, rawArtist, track.duration, cleanAlbum)
            : null) ?? (await fetchLrcLibGet(cleanTitle, rawArtist, track.duration))
        : null);

    // 4. Respaldo con /api/search
    if (!found) {
      found =
        (await fetchLrcLibSearch(cleanTitle || rawTitle, rawArtist, track.duration)) ??
        (rawArtist ? await fetchLrcLibSearch(cleanTitle || rawTitle, '', track.duration) : null);
    }

    if (found) {
      saveCacheEntry(track.id, {
        lines: found.lines,
        plainLyrics: found.plainLyrics,
        synced: found.synced,
        savedAt: Date.now(),
      });
      return found;
    }
  } catch {
    // Sin conexión o error temporal
  }

  return { lines: [], plainLyrics: '', synced: false, source: 'none' };
}
