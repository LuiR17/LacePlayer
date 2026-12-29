import { Capacitor, CapacitorHttp } from '@capacitor/core';

import { isAndroidNative } from '@/services/LibraryScanner';
import { LaceAudio } from '@/services/nativeAudioPlugin';
import { inferirArtistaYTitulo, normalizarTexto } from '@/services/titleCleaner';
import type { CoverCandidate } from '@/types/music';

export const MUSICBRAINZ_USER_AGENT = 'LacePlayer/1.0 (lovelacesoftwarestudio@gmail.com)';
export const METADATA_RETRY_DELAY_MS = 30 * 60 * 1000; // 30 minutos
const MUSICBRAINZ_MIN_INTERVAL_MS = 1150;
const RETRY_DELAY_MS = 2500;
const MAX_COVER_CANDIDATES = 12;

interface MbArtistCredit {
  name?: string;
}

interface MbReleaseGroup {
  id?: string;
  title?: string;
  'primary-type'?: string;
  'secondary-types'?: string[];
  'first-release-date'?: string;
}

interface MbRelease {
  id?: string;
  title?: string;
  date?: string;
  'release-group'?: MbReleaseGroup;
}

interface MbRecording {
  id?: string;
  title?: string;
  length?: number;
  'artist-credit'?: MbArtistCredit[];
  releases?: MbRelease[];
}

interface MbSearchResponse {
  recordings?: MbRecording[];
}

export interface MetadataMatchResult {
  title: string;
  artist: string;
  album: string;
  year?: number;
  coverUrl: string;
  coverCandidates: CoverCandidate[];
}

export interface SavedCoverResult {
  saved: boolean;
  coverPath?: string;
  coverUrl?: string;
  message?: string;
}

// Cola global estricta para respetar el límite de 1 req/s de MusicBrainz
let lastRequestAt = 0;
let queueChain: Promise<void> = Promise.resolve();

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

function enqueueRateLimited<T>(task: () => Promise<T>): Promise<T> {
  const run = async (): Promise<T> => {
    const elapsed = Date.now() - lastRequestAt;
    if (elapsed < MUSICBRAINZ_MIN_INTERVAL_MS) {
      await delay(MUSICBRAINZ_MIN_INTERVAL_MS - elapsed);
    }
    lastRequestAt = Date.now();
    return task();
  };

  const result = queueChain.then(run, run);
  queueChain = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

function escapeLucene(text: string): string {
  return text.replace(/["\\]/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

function extractYear(dateStr?: string): number | undefined {
  if (!dateStr) return undefined;
  const match = dateStr.match(/^(\d{4})/);
  if (!match) return undefined;
  const year = Number(match[1]);
  return Number.isFinite(year) && year > 1900 && year <= 2100 ? year : undefined;
}

export class MusicBrainzHttpError extends Error {
  readonly status: number;
  readonly detail?: string;

  constructor(status: number, message: string, detail?: string) {
    super(message);
    this.name = 'MusicBrainzHttpError';
    this.status = status;
    this.detail = detail;
  }
}

export function isTransientMetadataError(error: unknown): boolean {
  if (error instanceof MusicBrainzHttpError) {
    return error.status === 503 || error.status === 429 || error.status === 0;
  }
  if (error instanceof TypeError) {
    return true;
  }
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return /network|fetch|timeout|offline|internet|connect|resolve|socket|unknownhost|econn|503|429/.test(
    msg,
  );
}

function formatErrorSnippet(raw: unknown): string | undefined {
  if (raw == null) return undefined;
  let text: string;
  if (typeof raw === 'string') {
    text = raw.replace(/<[^>]+>/g, ' ');
  } else {
    try {
      text = JSON.stringify(raw);
    } catch {
      text = String(raw);
    }
  }
  const compact = text.replace(/\s+/g, ' ').trim();
  if (!compact) return undefined;
  return compact.length > 140 ? `${compact.slice(0, 140)}…` : compact;
}

export function getFriendlyHttpMessage(status: number): string {
  if (status === 503) {
    return 'El servicio de música está ocupado en este momento.';
  }
  if (status === 429) {
    return 'Demasiadas búsquedas seguidas. Espera un momento antes de reintentar.';
  }
  if (status === 404) {
    return 'No se encontró información para esta canción.';
  }
  if (status >= 500) {
    return 'El servicio no está disponible temporalmente.';
  }
  if (status === 400 || status === 403) {
    return 'No se pudo completar la consulta para esta canción.';
  }
  return 'No se pudo obtener respuesta del servicio de música.';
}

export function getFriendlyMetadataError(error: unknown): string {
  if (error instanceof MusicBrainzHttpError) {
    return error.message;
  }
  if (isTransientMetadataError(error)) {
    return 'Sin conexión a internet o no se pudo contactar al servicio.';
  }
  return 'Ocurrió un problema al buscar la información de la canción.';
}

async function requestMusicBrainz(
  query: string,
  allowRetry = true,
): Promise<{ status: number; data: MbSearchResponse; errorDetail?: string }> {
  const url = 'https://musicbrainz.org/ws/2/recording';
  const params = {
    query,
    fmt: 'json',
    limit: '20',
  };
  const headers = {
    'User-Agent': MUSICBRAINZ_USER_AGENT,
    Accept: 'application/json',
  };

  let status: number;
  let data: MbSearchResponse = {};
  let errorDetail: string | undefined;

  if (isAndroidNative()) {
    const res = await CapacitorHttp.get({ url, params, headers });
    status = res.status;
    if (status !== 200) {
      console.warn('MB', status, res.headers, res.data);
      errorDetail = formatErrorSnippet(res.data);
    } else {
      try {
        data = (typeof res.data === 'string' ? JSON.parse(res.data) : res.data) as MbSearchResponse;
      } catch (parseError) {
        console.warn('MB', 'JSON inválido', status, res.headers, res.data, parseError);
        throw new MusicBrainzHttpError(
          status,
          'No se pudo leer la respuesta del servicio. Inténtalo más tarde.',
          formatErrorSnippet(res.data),
        );
      }
    }
  } else {
    const qs = new URLSearchParams(params).toString();
    const res = await fetch(`${url}?${qs}`, { headers: { Accept: 'application/json' } });
    status = res.status;
    if (res.ok) {
      data = (await res.json()) as MbSearchResponse;
    } else {
      const bodyText = await res.text().catch(() => '');
      const respHeaders: Record<string, string> = {};
      res.headers.forEach((value, key) => {
        respHeaders[key] = value;
      });
      console.warn('MB', status, respHeaders, bodyText);
      errorDetail = formatErrorSnippet(bodyText);
    }
  }

  if ((status === 503 || status === 429) && allowRetry) {
    await delay(RETRY_DELAY_MS);
    lastRequestAt = Date.now();
    return requestMusicBrainz(query, false);
  }

  return { status, data, errorDetail };
}

function artistMatches(recording: MbRecording, expectedArtist: string): boolean {
  const normalizedExpected = normalizarTexto(expectedArtist);
  if (!normalizedExpected) return true;
  const credits = recording['artist-credit'] ?? [];
  return credits.some((credit) => {
    const name = normalizarTexto(credit.name ?? '');
    return name === normalizedExpected || name.includes(normalizedExpected) || normalizedExpected.includes(name);
  });
}

function buildCoverCandidates(releases: MbRelease[]): CoverCandidate[] {
  const studio: CoverCandidate[] = [];
  const others: CoverCandidate[] = [];
  const seen = new Set<string>();

  for (const rel of releases) {
    const rg = rel['release-group'];
    if (!rg?.id || !rg.title || seen.has(rg.id)) continue;
    seen.add(rg.id);

    const candidate: CoverCandidate = {
      id: rg.id,
      album: rg.title,
      url: `https://coverartarchive.org/release-group/${rg.id}/front-500`,
      year: extractYear(rg['first-release-date'] ?? rel.date),
    };

    const isStudioAlbum =
      rg['primary-type'] === 'Album' && (!rg['secondary-types'] || rg['secondary-types'].length === 0);
    if (isStudioAlbum) {
      studio.push(candidate);
    } else {
      others.push(candidate);
    }
  }

  return [...studio, ...others].slice(0, MAX_COVER_CANDIDATES);
}

export async function buscarDatosMusicBrainz(
  titulo: string,
  artista: string,
  segundos: number,
  options?: { strictDuration?: boolean },
): Promise<MetadataMatchResult | null> {
  const inferred = inferirArtistaYTitulo(titulo, artista);
  const cleanTitle = inferred.title;
  const cleanArtist = inferred.artist;

  if (!cleanTitle || !cleanArtist) {
    return null;
  }

  const query = `recording:"${escapeLucene(cleanTitle)}" AND artist:"${escapeLucene(cleanArtist)}"`;
  const { status, data, errorDetail } = await enqueueRateLimited(() => requestMusicBrainz(query));
  if (status !== 200) {
    // El detalle técnico (JSON/HTML/headers) queda solo en console.warn para diagnóstico
    throw new MusicBrainzHttpError(status, getFriendlyHttpMessage(status), errorDetail);
  }

  const recordings = Array.isArray(data?.recordings) ? data.recordings : [];
  if (!recordings.length) return null;

  const normalizedTitle = normalizarTexto(cleanTitle);
  const strict = options?.strictDuration !== false;
  const maxDiff = strict ? 5 : 10;

  // Buscar TODAS las grabaciones coincidentes para reunir todas las portadas disponibles
  // (ej. edición estándar, deluxe, single, etc.)
  const matchingRecordings = recordings.filter((rec) => {
    const recTitle = normalizarTexto(rec.title ?? '');
    if (recTitle !== normalizedTitle) return false;
    if (!artistMatches(rec, cleanArtist)) return false;
    if (segundos > 0) {
      if (!rec.length) return !strict;
      if (Math.abs(rec.length / 1000 - segundos) >= maxDiff) return false;
    }
    return Boolean(rec.releases && rec.releases.length > 0);
  });

  if (!matchingRecordings.length) return null;

  const allReleases = matchingRecordings.flatMap((rec) => rec.releases ?? []);
  const candidates = buildCoverCandidates(allReleases);
  if (!candidates.length) return null;

  const match = matchingRecordings[0];
  const primary = candidates[0];
  const matchedArtist = match['artist-credit']?.[0]?.name?.trim() || cleanArtist;

  return {
    title: match.title?.trim() || cleanTitle,
    artist: matchedArtist,
    album: primary.album,
    year: primary.year,
    coverUrl: primary.url,
    coverCandidates: candidates,
  };
}

export async function guardarPortadaLocal(url: string, trackId: string): Promise<SavedCoverResult> {
  if (!url) {
    return { saved: false, message: 'URL de portada vacía.' };
  }

  if (isAndroidNative()) {
    const res = await LaceAudio.downloadAndSaveCover({
      url,
      trackId,
      userAgent: MUSICBRAINZ_USER_AGENT,
    });
    if (!res.saved || !res.coverPath) {
      return {
        saved: false,
        message: res.message || 'Este álbum no tiene portada disponible.',
      };
    }
    return {
      saved: true,
      coverPath: res.coverPath,
      coverUrl: Capacitor.convertFileSrc(res.coverPath),
    };
  }

  // En entorno web/tests se devuelve la URL directa si responde 200
  try {
    const res = await fetch(url);
    if (!res.ok) {
      console.warn('CAA', res.status, url);
      return {
        saved: false,
        message:
          res.status === 404
            ? 'Este álbum no tiene portada disponible.'
            : 'No se pudo descargar la portada en este momento.',
      };
    }
    return { saved: true, coverUrl: url };
  } catch (error) {
    console.warn('CAA', error);
    return {
      saved: false,
      message: 'No se pudo descargar la portada. Revisa tu conexión.',
    };
  }
}
