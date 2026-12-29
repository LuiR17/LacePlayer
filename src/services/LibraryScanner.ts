import { Capacitor } from '@capacitor/core';

import { MOCK_FOLDERS, MOCK_TRACKS } from '@/data/mockTracks';
import { LaceAudio } from '@/services/nativeAudioPlugin';
import type { FolderPickResult, FolderRule, ImagePickResult, ScanResult, Track } from '@/types/music';

function attachFolderCounts(folders: FolderRule[], tracks: Track[]): FolderRule[] {
  const counts = new Map<string, number>();
  for (const track of tracks) {
    counts.set(track.folderPath, (counts.get(track.folderPath) ?? 0) + 1);
  }
  return folders.map((folder) => ({
    ...folder,
    trackCount: counts.get(folder.path) ?? folder.trackCount ?? 0,
  }));
}

function normalizeTracks(tracks: Track[]): Track[] {
  return tracks.map((track) => {
    if (track.coverPath) {
      return {
        ...track,
        coverUrl: Capacitor.convertFileSrc(track.coverPath),
      };
    }
    return track;
  });
}

export function isAndroidNative(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export const libraryScanner = {
  async scan(): Promise<ScanResult> {
    if (isAndroidNative()) {
      const response = await LaceAudio.scanLibrary();
      const tracks = normalizeTracks(response.tracks ?? []);
      return {
        tracks,
        folders: attachFolderCounts(response.folders ?? [], tracks),
        permissionGranted: response.permissionGranted,
        source: 'android',
      };
    }

    return {
      tracks: [...MOCK_TRACKS],
      folders: attachFolderCounts(structuredClone(MOCK_FOLDERS), MOCK_TRACKS),
      permissionGranted: true,
      source: 'demo',
    };
  },

  async pickFolder(): Promise<FolderPickResult> {
    if (isAndroidNative()) {
      return LaceAudio.pickFolder();
    }
    return { cancelled: true };
  },

  async pickImage(trackId: string): Promise<ImagePickResult> {
    if (isAndroidNative()) {
      const res = await LaceAudio.pickImage({ trackId });
      if (res.cancelled) return res;
      return {
        ...res,
        coverUrl: res.coverPath ? Capacitor.convertFileSrc(res.coverPath) : res.coverUrl,
      };
    }
    return { cancelled: true };
  },

  async deleteTrack(uri: string): Promise<{ deleted: boolean; message?: string }> {
    if (isAndroidNative()) {
      return LaceAudio.deleteTrack({ uri });
    }
    return { deleted: true };
  },

  async requestNotificationPermission(): Promise<boolean> {
    if (isAndroidNative()) {
      const res = await LaceAudio.requestNotificationPermission();
      return res.granted;
    }
    return true;
  },
};
