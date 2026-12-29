import { describe, expect, test } from 'vitest';

import {
  inferirArtistaYTitulo,
  limpiarAlbum,
  limpiarArtista,
  limpiarSufijoEdicionAlbum,
  limpiarTitulo,
} from '@/services/titleCleaner';

describe('titleCleaner dictionary', () => {
  test('removes common download noise including typos like lurics, video full, edit', () => {
    expect(limpiarTitulo('01 - Neon Highway (Video Full).mp3')).toBe('Neon Highway');
    expect(limpiarTitulo('Quito After Rain [lurics] (HD)')).toBe('Quito After Rain');
    expect(limpiarTitulo('Song Name - Radio Edit')).toBe('Song Name');
    expect(limpiarTitulo('Mi Tema video full lurics edit')).toBe('Mi Tema');
    expect(limpiarTitulo('Another Song (Official Music Video) feat. Guest')).toBe('Another Song');
  });

  test('infers artist and title when artist is unknown', () => {
    expect(inferirArtistaYTitulo('Lady Gaga - Abracadabra (Video Oficial)', 'Desconocido')).toEqual({
      artist: 'Lady Gaga',
      title: 'Abracadabra',
    });
  });

  test('cleans unknown artist and album placeholders', () => {
    expect(limpiarArtista('<unknown>')).toBe('');
    expect(limpiarArtista('Artist - Topic')).toBe('Artist');
    expect(limpiarAlbum('WhatsApp Audio')).toBe('');
    expect(limpiarAlbum('Midnight Protocol')).toBe('Midnight Protocol');
  });

  test('removes noise words in UPPERCASE, mixed case, Unicode brackets and accented forms', () => {
    expect(limpiarTitulo('APT. (LYRICS)')).toBe('APT.');
    expect(limpiarTitulo('APT. [LYRICS]')).toBe('APT.');
    expect(limpiarTitulo('APT. LYRICS')).toBe('APT.');
    expect(limpiarTitulo('APT. - LYRICS')).toBe('APT.');
    expect(limpiarTitulo('APT. (OFFICIAL LYRICS)')).toBe('APT.');
    expect(limpiarTitulo('APT. 【LYRICS】')).toBe('APT.');
    expect(limpiarTitulo('APT. (LYRICS / HD)')).toBe('APT.');
    expect(limpiarTitulo('APT. (LYRICS EN ESPAÑOL)')).toBe('APT.');
    expect(limpiarTitulo('APT. (VERSIÓN ACÚSTICA)')).toBe('APT.');
    expect(limpiarTitulo('APT. (VERSIO\u0301N ACU\u0301STICA)')).toBe('APT.');
    expect(limpiarTitulo('APT. (MAD/AMV)')).toBe('APT.');
    expect(limpiarTitulo('Song / LYRICS')).toBe('Song');
    expect(limpiarTitulo('Song lYrIcS')).toBe('Song');
  });

  test('normalizes edition suffixes for shared album covers without merging distinct versions', () => {
    expect(limpiarSufijoEdicionAlbum('1989 (Deluxe)')).toBe('1989');
    expect(limpiarSufijoEdicionAlbum('1989 (Deluxe Edition)')).toBe('1989');
    expect(limpiarSufijoEdicionAlbum('1989 - Expanded Edition')).toBe('1989');
    expect(limpiarSufijoEdicionAlbum("1989 (Taylor's Version)")).toBe("1989 (Taylor's Version)");
  });
});
