const AUDIO_EXTENSIONS_RE = /\.(mp3|flac|wav|m4a|ogg|aac|opus|wma)$/i;

/**
 * Diccionario propio de etiquetas/ruido frecuentes en archivos descargados.
 * Se aplica dentro de paréntesis, corchetes, llaves o tras guiones/barras al final del título.
 */
export const TITLE_NOISE_PHRASES: readonly string[] = [
  'official music video',
  'official lyric video',
  'official lyrics video',
  'official lyrics',
  'official lyric',
  'lyrics official',
  'lyric official',
  'official audio video',
  'official visualizer',
  'official video',
  'official audio',
  'official hd video',
  'official 4k video',
  'official version',
  'official',
  'oficial',
  'video musical oficial',
  'video clip oficial',
  'videoclip oficial',
  'video oficial',
  'video completo',
  'video full',
  'full video',
  'full audio',
  'full version',
  'full song',
  'full track',
  'audio oficial',
  'audio completo',
  'audio only',
  'solo audio',
  'high quality',
  'hq audio',
  'hd audio',
  'hd video',
  '4k video',
  'music video',
  'lyric video',
  'lyrics video',
  'video lyrics',
  'video lyric',
  'lurics video',
  'con letra',
  'letra oficial',
  'letras',
  'letra',
  'lyrics',
  'lyric',
  'lurics',
  'luric',
  'subtitulado al español',
  'subtitulada al español',
  'subtitulado en español',
  'traducida al español',
  'traducida',
  'en español',
  'en espanol',
  'español',
  'espanol',
  'sub español',
  'sub espanol',
  'sub. español',
  'sub. esp',
  'sub esp',
  'subtitulada',
  'subtitulado',
  'english subtitles',
  'cc',
  'radio edit',
  'extended edit',
  'short edit',
  'clean edit',
  'video edit',
  'album edit',
  'edit',
  'extended mix',
  'original mix',
  'radio mix',
  'club mix',
  'remastered version',
  'remastered',
  'remaster',
  'digital remaster',
  'reissue',
  'visualizer',
  'visualiser',
  'video clip',
  'videoclip',
  'm/v',
  'mv',
  'pv',
  'amv',
  'ost',
  'hd',
  'hq',
  'uhd',
  '4k',
  '8k',
  '1080p',
  '720p',
  '60fps',
  'hi-res',
  'hires',
  'lossless',
  'flac',
  'mp3',
  '320kbps',
  'en vivo',
  'live performance',
  'live session',
  'live at',
  'live version',
  'live',
  'acoustic version',
  'versión acústica',
  'version acustica',
  'acústico',
  'acustico',
  'acoustic',
  'karaoke version',
  'karaoke',
  'instrumental version',
  'instrumental',
  'pista',
  'cover version',
  'original version',
  'explicit version',
  'clean version',
  'explicit',
  'clean',
  'versión',
  'version',
  'bonus track',
  'topic',
  'vevo',
  'descargar',
  'free download',
  'download',
  'no copyright',
  'nocopyrightsounds',
  'ncs release',
  'ncs',
  'audio',
  'video',
  'full',
  'hd remaster',
  'remasterizado',
  'remasterizada',
  'estreno',
  'new',
  'nuevo',
  'nueva',
  'clip',
  'mad/amv',
  'mad',
];

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const NOISE_ALTERNATION = [...TITLE_NOISE_PHRASES]
  .sort((a, b) => b.length - a.length)
  .map(escapeRegExp)
  .join('|');

// Bloque entre (), [], {}, 【】, 「」, 《》 que contiene únicamente frases del diccionario (sin distinguir mayúsculas/minúsculas ni tildes NFD)
const BRACKET_NOISE_RE = new RegExp(
  `\\s*[(\\[{【「《『〈]\\s*(?:(?:\\d{4}\\s+)?(?:${NOISE_ALTERNATION})(?:\\s+\\d{4})?[\\s,./|&+:–—•~-]*)+[)\\]}】」》』〉]`,
  'giu',
);

// Colaboraciones entre paréntesis o sueltas al final
const FEAT_BRACKET_RE =
  /\s*[([{【「《『〈]\s*(?:feat\.?|ft\.?|featuring|with|prod\.?\s*by)\b[^)\]}】」》』〉]*[)\]}】」》』〉]/giu;
const FEAT_TRAILING_RE = /\s+(?:feat\.?|ft\.?|featuring|prod\.?\s*by)\s+.*$/iu;

// Etiquetas sueltas al final separadas por -, |, /, :, •, ~ o espacio (incluye MAYÚSCULAS)
const TRAILING_DELIMITED_NOISE_RE = new RegExp(
  `\\s*[-–—|•/:~]\\s*(?:(?:\\d{4}\\s+)?(?:${NOISE_ALTERNATION})(?:\\s+\\d{4})?\\s*)+$`,
  'iu',
);
const TRAILING_WORD_NOISE_RE = new RegExp(`\\s+(?:${NOISE_ALTERNATION})\\s*$`, 'iu');

export function limpiarTitulo(titulo: string): string {
  let result = titulo
    .normalize('NFC')
    .replace(/[\u00a0\u200b]/g, ' ')
    .replace(AUDIO_EXTENSIONS_RE, '')
    .replace(/_/g, ' ')
    .trim();

  // Quitar prefijos numéricos de pista tipo "01 - " o "02. "
  result = result.replace(/^\d{1,3}\s*[-.)]\s+/, '');

  // Aplicar varias pasadas para limpiar combinaciones anidadas y mayúsculas/minúsculas
  for (let i = 0; i < 6; i += 1) {
    const prev = result;
    result = result
      .replace(BRACKET_NOISE_RE, '')
      .replace(FEAT_BRACKET_RE, '')
      .replace(TRAILING_DELIMITED_NOISE_RE, '')
      .replace(/\s*\(\s*\)|\s*\[\s*\]|\s*\{\s*\}|\s*【\s*】/g, '')
      .trim();
    if (result === prev) break;
  }

  result = result.replace(FEAT_TRAILING_RE, '').trim();

  // Limpiar palabras de ruido sueltas al final (ej. "Song video full", "Song LYRICS", "Song lurics")
  for (let i = 0; i < 4; i += 1) {
    const next = result
      .replace(TRAILING_DELIMITED_NOISE_RE, '')
      .replace(TRAILING_WORD_NOISE_RE, '')
      .trim();
    if (next === result || next.length < 2) break;
    result = next;
  }

  // Quitar separadores huérfanos y espacios repetidos
  result = result
    .replace(/\s*[-–—|•/:~]+\s*$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return result || titulo.replace(AUDIO_EXTENSIONS_RE, '').trim();
}

export function limpiarArtista(artista: string): string {
  const clean = artista.replace(/_/g, ' ').trim();
  if (
    !clean ||
    /^(desconocido|<unknown>|unknown|unknown artist|varios|various|various artists|artista desconocido|none|n\/a)$/i.test(
      clean,
    )
  ) {
    return '';
  }
  return clean
    .replace(/\s*-\s*topic$/i, '')
    .replace(/\s+vevo$/i, '')
    .replace(FEAT_TRAILING_RE, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function limpiarAlbum(album: string): string {
  const clean = album.replace(/_/g, ' ').trim();
  if (
    !clean ||
    /^(sin álbum|sin album|unknown|<unknown>|unknown album|desconocido|whatsapp audio|download|downloads|music|musica|música|telegram|recordings|audio|none)$/i.test(
      clean,
    )
  ) {
    return '';
  }
  return clean.replace(/\s{2,}/g, ' ').trim();
}

/**
 * Si el archivo viene con formato "Artista - Título" y el artista está vacío o desconocido,
 * intenta separar ambos campos.
 */
export function inferirArtistaYTitulo(
  titulo: string,
  artista: string,
): { title: string; artist: string } {
  const cleanArtist = limpiarArtista(artista);
  const rawTitle = titulo.replace(AUDIO_EXTENSIONS_RE, '').replace(/_/g, ' ').trim();

  if (!cleanArtist) {
    const sep = rawTitle.match(/^(.+?)\s+[-–—]\s+(.+)$/);
    if (sep && sep[1].trim().length >= 2 && sep[2].trim().length >= 2) {
      return {
        artist: limpiarArtista(sep[1]),
        title: limpiarTitulo(sep[2]),
      };
    }
  }

  return {
    artist: cleanArtist,
    title: limpiarTitulo(rawTitle),
  };
}

export function normalizarTexto(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

const ALBUM_EDITION_BRACKET_RE =
  /\s*[([{]\s*(?:deluxe|super deluxe|expanded|special|collector'?s?|standard|international|japanese|target|bonus track|limited|anniversary|explicit|clean|remaster(?:ed)?|reissue|digital)(?:\s+(?:edition|version|deluxe|tracks?|cut|release|lp|album))*\s*[)\]}]/gi;
const ALBUM_EDITION_TRAILING_RE =
  /\s*[-–—:]\s*(?:deluxe|super deluxe|expanded|special|collector'?s?|standard|international|bonus track|limited|explicit|clean|remaster(?:ed)?|reissue)(?:\s+(?:edition|version|deluxe|tracks?))*\s*$/gi;

/**
 * Normaliza el nombre del álbum eliminando sufijos de edición frecuentes
 * (ej. "1989 (Deluxe)" y "1989" comparten clave; ediciones distintas como
 * "1989 (Taylor's Version)" se conservan separadas).
 */
export function limpiarSufijoEdicionAlbum(album: string): string {
  let clean = album.replace(/_/g, ' ').trim();
  for (let i = 0; i < 3; i += 1) {
    const next = clean
      .replace(ALBUM_EDITION_BRACKET_RE, '')
      .replace(ALBUM_EDITION_TRAILING_RE, '')
      .replace(/\s*\(\s*\)|\s*\[\s*\]/g, '')
      .trim();
    if (next === clean) break;
    clean = next;
  }
  return clean.replace(/\s{2,}/g, ' ').trim();
}
