import type { PluginListenerHandle } from '@capacitor/core';
import { registerPlugin } from '@capacitor/core';

import type { FolderPickResult, FolderRule, ImagePickResult, Track } from '@/types/music';

export interface NativePlaybackQueueItem {
  id: string;
  title: string;
  artist: string;
  album: string;
  uri: string;
  coverPath?: string;
  duration: number;
}

export interface NativePlayTrackOptions extends NativePlaybackQueueItem {
  position?: number;
  isPlaying?: boolean;
  shuffle?: boolean;
  repeat?: 'off' | 'all' | 'one';
  queue?: NativePlaybackQueueItem[];
  currentIndex?: number;
}

export interface NativeScanResponse {
  permissionGranted: boolean;
  tracks: Track[];
  folders: FolderRule[];
}

export interface NativePlaybackStateEvent {
  trackId: string;
  isPlaying: boolean;
  position: number;
  duration: number;
}

export interface NativeMediaActionEvent {
  action: 'play' | 'pause' | 'next' | 'prev' | 'seek' | 'ended' | 'close';
  trackId?: string;
  position?: number;
}

export interface NativePlaybackErrorEvent {
  message: string;
}

export interface NativeLocalLyricsResponse {
  found: boolean;
  content?: string;
}

export interface NativeDeleteTrackResponse {
  deleted: boolean;
  message?: string;
}

export interface NativeUpdateQueueOptions {
  queue: NativePlaybackQueueItem[];
  currentIndex: number;
  shuffle?: boolean;
  repeat?: 'off' | 'all' | 'one';
}

export interface NativePlaybackSnapshot {
  active: boolean;
  trackId?: string;
  isPlaying?: boolean;
  position?: number;
  duration?: number;
  shuffle?: boolean;
  repeat?: 'off' | 'all' | 'one';
  queueIds?: string[];
}

export interface NativeDownloadCoverResponse {
  saved: boolean;
  coverPath?: string;
  coverUrl?: string;
  status?: number;
  message?: string;
}

export interface LaceAudioPluginInterface {
  scanLibrary(): Promise<NativeScanResponse>;
  getPlaybackState(): Promise<NativePlaybackSnapshot>;
  pickFolder(): Promise<FolderPickResult>;
  pickImage(options: { trackId: string }): Promise<ImagePickResult>;
  downloadAndSaveCover(options: {
    url: string;
    trackId: string;
    userAgent?: string;
  }): Promise<NativeDownloadCoverResponse>;
  readLocalLyrics(options: {
    folderPath: string;
    fileName: string;
  }): Promise<NativeLocalLyricsResponse>;
  deleteTrack(options: { uri: string }): Promise<NativeDeleteTrackResponse>;
  requestNotificationPermission(): Promise<{ granted: boolean }>;
  playTrack(options: NativePlayTrackOptions): Promise<void>;
  updateQueue(options: NativeUpdateQueueOptions): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  seekTo(options: { position: number }): Promise<void>;
  setModes(options: { shuffle: boolean; repeat: 'off' | 'all' | 'one' }): Promise<void>;
  stop(): Promise<void>;
  addListener(
    eventName: 'playbackState',
    listenerFunc: (event: NativePlaybackStateEvent) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'mediaAction',
    listenerFunc: (event: NativeMediaActionEvent) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'playbackError',
    listenerFunc: (event: NativePlaybackErrorEvent) => void,
  ): Promise<PluginListenerHandle>;
}

export const LaceAudio = registerPlugin<LaceAudioPluginInterface>('LaceAudio');
