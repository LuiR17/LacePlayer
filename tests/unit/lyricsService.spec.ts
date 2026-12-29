import { describe, expect, test } from 'vitest';

import { limpiarArtista, limpiarTitulo, parsearLRC } from '@/services/lyricsService';

describe('lyricsService', () => {
  test('parses synced LRC lines and sorts by timestamp', () => {
    const lrc = [
      '[00:12.50]Segunda línea',
      '[00:05.00]Primera línea',
      '[01:02.25]Tercera línea',
      '[ar:Lace Artist]',
      '[00:15.00]',
    ].join('\n');

    expect(parsearLRC(lrc)).toEqual([
      { tiempo: 5, texto: 'Primera línea' },
      { tiempo: 12.5, texto: 'Segunda línea' },
      { tiempo: 15, texto: '' },
      { tiempo: 62.25, texto: 'Tercera línea' },
    ]);
  });

  test('cleans dirty track titles and unknown artists', () => {
    expect(limpiarTitulo('Mi Canción (Official Video).mp3')).toBe('Mi Canción');
    expect(limpiarTitulo('Tema [Lyrics] feat. Alguien')).toBe('Tema');
    expect(limpiarArtista('Desconocido')).toBe('');
    expect(limpiarArtista('<unknown>')).toBe('');
    expect(limpiarArtista('Home')).toBe('Home');
  });
});
