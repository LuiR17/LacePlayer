import { isAndroidNative } from '@/services/LibraryScanner';
import type {
  NativeMediaActionEvent,
  NativePlaybackErrorEvent,
  NativePlaybackSnapshot,
  NativePlaybackStateEvent,
} from '@/services/nativeAudioPlugin';
import { LaceAudio } from '@/services/nativeAudioPlugin';
import type { Track } from '@/types/music';

export interface AudioEngineCallbacks {
  onTimeUpdate: (positionSeconds: number) => void;
  onEnded: () => void;
  onPlaybackState?: (event: NativePlaybackStateEvent) => void;
  onMediaAction?: (event: NativeMediaActionEvent) => void;
  onError?: (message: string) => void;
}

class AudioEngine {
  private audioEl: HTMLAudioElement | null = null;
  private simTimer: number | null = null;
  private currentTrack: Track | null = null;
  private simPosition = 0;
  private volume = 0.85;
  private usingNative = false;
  private nativeListenersBound = false;
  private callbacks: AudioEngineCallbacks | null = null;

  bindCallbacks(callbacks: AudioEngineCallbacks): void {
    this.callbacks = callbacks;
    if (isAndroidNative() && !this.nativeListenersBound) {
      this.nativeListenersBound = true;
      void LaceAudio.addListener('playbackState', (event: NativePlaybackStateEvent) => {
        this.callbacks?.onPlaybackState?.(event);
      });
      void LaceAudio.addListener('mediaAction', (event: NativeMediaActionEvent) => {
        this.callbacks?.onMediaAction?.(event);
      });
      void LaceAudio.addListener('playbackError', (event: NativePlaybackErrorEvent) => {
        this.callbacks?.onError?.(event.message);
      });
    }
  }

  private ensureAudioEl(): HTMLAudioElement {
    if (!this.audioEl) {
      this.audioEl = new Audio();
      this.audioEl.preload = 'metadata';
      this.audioEl.volume = this.volume;
      this.audioEl.addEventListener('timeupdate', () => {
        if (this.audioEl) {
          this.callbacks?.onTimeUpdate(this.audioEl.currentTime);
        }
      });
      this.audioEl.addEventListener('ended', () => {
        this.callbacks?.onEnded();
      });
    }
    return this.audioEl;
  }

  private stopSimTimer(): void {
    if (this.simTimer !== null) {
      window.clearInterval(this.simTimer);
      this.simTimer = null;
    }
  }

  private startSimTimer(): void {
    this.stopSimTimer();
    this.simTimer = window.setInterval(() => {
      if (!this.currentTrack) return;
      if (this.simPosition + 1 < this.currentTrack.duration) {
        this.simPosition += 1;
        this.callbacks?.onTimeUpdate(this.simPosition);
      } else {
        this.stopSimTimer();
        this.callbacks?.onEnded();
      }
    }, 1000);
  }

  async getNativePlaybackState(): Promise<NativePlaybackSnapshot> {
    if (!isAndroidNative()) {
      return { active: false };
    }
    try {
      return await LaceAudio.getPlaybackState();
    } catch {
      return { active: false };
    }
  }

  syncFromNativeSession(track: Track | null): void {
    if (!isAndroidNative()) return;
    this.usingNative = true;
    this.stopSimTimer();
    if (track) {
      this.currentTrack = track;
    }
  }

  clearNativeSession(): void {
    this.usingNative = false;
    this.currentTrack = null;
    this.stopSimTimer();
  }

  async play(
    track: Track,
    queue: Track[],
    startPosition = 0,
    modes?: { shuffle: boolean; repeat: 'off' | 'all' | 'one' },
  ): Promise<void> {
    this.currentTrack = track;
    this.simPosition = startPosition;
    this.stopSimTimer();

    if (isAndroidNative()) {
      this.usingNative = true;
      const currentIndex = Math.max(
        0,
        queue.findIndex((item) => item.id === track.id),
      );
      await LaceAudio.playTrack({
        id: track.id,
        title: track.title,
        artist: track.artist,
        album: track.album,
        uri: track.uri,
        coverPath: track.coverPath,
        duration: track.duration,
        position: startPosition,
        isPlaying: true,
        shuffle: modes?.shuffle ?? false,
        repeat: modes?.repeat ?? 'off',
        currentIndex,
        queue: queue.map((item) => ({
          id: item.id,
          title: item.title,
          artist: item.artist,
          album: item.album,
          uri: item.uri,
          coverPath: item.coverPath,
          duration: item.duration,
        })),
      });
      if (!track.uri) {
        this.startSimTimer();
      }
      return;
    }

    this.usingNative = false;
    if (track.uri) {
      const el = this.ensureAudioEl();
      if (el.src !== track.uri) {
        el.src = track.uri;
      }
      el.currentTime = startPosition;
      try {
        await el.play();
      } catch {
        this.startSimTimer();
      }
    } else {
      this.startSimTimer();
    }
  }

  async pause(): Promise<void> {
    this.stopSimTimer();
    if (this.usingNative && isAndroidNative()) {
      await LaceAudio.pause();
      return;
    }
    this.audioEl?.pause();
  }

  async resume(): Promise<void> {
    if (this.usingNative && isAndroidNative()) {
      await LaceAudio.resume();
      if (this.currentTrack && !this.currentTrack.uri) {
        this.startSimTimer();
      }
      return;
    }
    if (!this.currentTrack) return;
    if (this.currentTrack.uri && this.audioEl) {
      try {
        await this.audioEl.play();
      } catch {
        this.startSimTimer();
      }
    } else {
      this.startSimTimer();
    }
  }

  async seekTo(positionSeconds: number): Promise<void> {
    const max = this.currentTrack?.duration ?? 0;
    const clamped = Math.max(0, Math.min(positionSeconds, max));
    this.simPosition = clamped;
    if (this.usingNative && isAndroidNative()) {
      await LaceAudio.seekTo({ position: clamped });
      return;
    }
    if (this.audioEl && this.currentTrack?.uri) {
      this.audioEl.currentTime = clamped;
    }
  }

  async setModes(shuffle: boolean, repeat: 'off' | 'all' | 'one'): Promise<void> {
    if (isAndroidNative()) {
      await LaceAudio.setModes({ shuffle, repeat });
    }
  }

  async updateQueue(
    queue: Track[],
    currentTrackId: string | null,
    shuffle: boolean,
    repeat: 'off' | 'all' | 'one',
  ): Promise<void> {
    if (!isAndroidNative()) return;
    const currentIndex = currentTrackId
      ? queue.findIndex((item) => item.id === currentTrackId)
      : -1;
    await LaceAudio.updateQueue({
      currentIndex,
      shuffle,
      repeat,
      queue: queue.map((item) => ({
        id: item.id,
        title: item.title,
        artist: item.artist,
        album: item.album,
        uri: item.uri,
        coverPath: item.coverPath,
        duration: item.duration,
      })),
    });
  }

  async stop(): Promise<void> {
    this.stopSimTimer();
    this.simPosition = 0;
    if (this.usingNative && isAndroidNative()) {
      this.usingNative = false;
      await LaceAudio.stop();
    }
    if (this.audioEl) {
      this.audioEl.pause();
      this.audioEl.currentTime = 0;
    }
    this.currentTrack = null;
  }

  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    if (this.audioEl) {
      this.audioEl.volume = this.volume;
    }
  }
}

export const audioEngine = new AudioEngine();
