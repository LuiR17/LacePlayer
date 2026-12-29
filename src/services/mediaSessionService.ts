import type { Track } from '@/types/music';

export interface MediaSessionHandlers {
  onPlay: () => void;
  onPause: () => void;
  onPrev: () => void;
  onNext: () => void;
  onStop: () => void;
  onSeek?: (seconds: number) => void;
}

export const mediaSessionService = {
  isSupported(): boolean {
    return typeof navigator !== 'undefined' && 'mediaSession' in navigator;
  },

  syncMetadata(track: Track | null, isPlaying: boolean): void {
    if (!this.isSupported()) return;

    if (!track) {
      navigator.mediaSession.metadata = null;
      navigator.mediaSession.playbackState = 'none';
      return;
    }

    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist,
      album: track.album,
      artwork: track.coverUrl
        ? [{ src: track.coverUrl, sizes: '512x512', type: 'image/png' }]
        : [],
    });
    navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
  },

  syncPosition(position: number, duration: number, playbackRate = 1): void {
    if (!this.isSupported() || typeof navigator.mediaSession.setPositionState !== 'function') {
      return;
    }
    if (duration <= 0) return;

    try {
      navigator.mediaSession.setPositionState({
        duration,
        playbackRate,
        position: Math.min(Math.max(0, position), duration),
      });
    } catch {
      // Ignorar si el navegador rechaza el estado en modo simulado
    }
  },

  clear(): void {
    this.syncMetadata(null, false);
  },

  bindHandlers(handlers: MediaSessionHandlers): void {
    if (!this.isSupported()) return;

    navigator.mediaSession.setActionHandler('play', handlers.onPlay);
    navigator.mediaSession.setActionHandler('pause', handlers.onPause);
    navigator.mediaSession.setActionHandler('previoustrack', handlers.onPrev);
    navigator.mediaSession.setActionHandler('nexttrack', handlers.onNext);
    navigator.mediaSession.setActionHandler('stop', handlers.onStop);
    if (handlers.onSeek) {
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        if (typeof details.seekTime === 'number') {
          handlers.onSeek?.(details.seekTime);
        }
      });
    }
  },
};
