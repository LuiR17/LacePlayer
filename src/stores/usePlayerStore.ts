import { App as CapApp } from '@capacitor/app';
import type { ComputedRef, Ref } from 'vue';
import { computed, ref } from 'vue';

import { libraryScanner } from '@/services/LibraryScanner';
import { audioEngine } from '@/services/audioEngine';
import { mediaSessionService } from '@/services/mediaSessionService';
import { useLibraryStore } from '@/stores/useLibraryStore';
import type { PlayerState, RepeatMode, Track } from '@/types/music';

const state = ref<PlayerState>({
  currentTrackId: null,
  queue: [],
  isPlaying: false,
  currentTime: 0,
  volume: 0.85,
  shuffle: false,
  repeat: 'off',
});

const baseQueue = ref<string[]>([]);
const manualQueueIds = ref<string[]>([]);
const playHistory = ref<string[]>([]);
const playbackError = ref('');
let initialized = false;
const MAX_PLAY_HISTORY = 50;

function recordHistory(trackId: string | null) {
  if (!trackId) return;
  const last = playHistory.value[playHistory.value.length - 1];
  if (last === trackId) return;
  const next = [...playHistory.value, trackId];
  playHistory.value =
    next.length > MAX_PLAY_HISTORY ? next.slice(next.length - MAX_PLAY_HISTORY) : next;
}

function shuffleArray<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

export interface PlayerStore {
  state: Ref<PlayerState>;
  manualQueueIds: Ref<string[]>;
  playHistory: Ref<string[]>;
  currentTrack: ComputedRef<Track | null>;
  playbackError: Ref<string>;
  playTrack: (trackId: string, queueIds?: string[], options?: { skipHistory?: boolean }) => void;
  addToQueueNext: (trackId: string) => void;
  removeTrackFromQueue: (trackId: string) => void;
  reorderUpcomingQueue: (fromTrackId: string, toTrackId: string) => void;
  togglePlay: () => void;
  seekTo: (seconds: number) => void;
  nextTrack: () => void;
  prevTrack: () => void;
  closePlayer: () => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  syncWithNativeService: () => Promise<void>;
}

export function usePlayerStore(): PlayerStore {
  const { allTracks, visibleTracks } = useLibraryStore();

  const currentTrack = computed<Track | null>(() => {
    if (!state.value.currentTrackId) return null;
    return allTracks.value.find((t) => t.id === state.value.currentTrackId) ?? null;
  });

  function resolveQueueTracks(queueIds: string[]): Track[] {
    const byId = new Map(allTracks.value.map((track) => [track.id, track]));
    return queueIds.map((id) => byId.get(id)).filter((track): track is Track => Boolean(track));
  }

  function syncWebMediaSession() {
    const track = currentTrack.value;
    mediaSessionService.syncMetadata(track, state.value.isPlaying);
    if (track) {
      mediaSessionService.syncPosition(state.value.currentTime, track.duration);
    }
  }

  function syncNativeQueue() {
    void audioEngine.updateQueue(
      resolveQueueTracks(state.value.queue),
      state.value.currentTrackId,
      state.value.shuffle,
      state.value.repeat,
    );
  }

  function buildQueueOrder(sourceIds: string[], currentId: string, shuffle: boolean): string[] {
    const uniqueSource = Array.from(new Set(sourceIds));
    if (!uniqueSource.includes(currentId)) {
      uniqueSource.unshift(currentId);
    }
    if (!shuffle) return uniqueSource;

    const rest = uniqueSource.filter((id) => id !== currentId);
    return [currentId, ...shuffleArray(rest)];
  }

  function playTrack(
    trackId: string,
    queueIds?: string[],
    options?: { skipHistory?: boolean },
  ) {
    playbackError.value = '';
    const targetTrack = allTracks.value.find((t) => t.id === trackId);
    if (!targetTrack) return;

    const prevId = state.value.currentTrackId;
    if (!options?.skipHistory && prevId && prevId !== trackId) {
      recordHistory(prevId);
    }

    let effectiveQueue: string[];
    if (queueIds?.length) {
      baseQueue.value = Array.from(new Set(queueIds.includes(trackId) ? queueIds : [trackId, ...queueIds]));
      manualQueueIds.value = [];
      effectiveQueue = buildQueueOrder(baseQueue.value, trackId, state.value.shuffle);
    } else if (state.value.queue.length && state.value.queue.includes(trackId)) {
      effectiveQueue = [...state.value.queue];
      manualQueueIds.value = manualQueueIds.value.filter((id) => id !== trackId);
    } else {
      const libraryIds = visibleTracks.value.map((t) => t.id);
      baseQueue.value = Array.from(new Set(libraryIds.includes(trackId) ? libraryIds : [trackId, ...libraryIds]));
      manualQueueIds.value = [];
      effectiveQueue = buildQueueOrder(baseQueue.value, trackId, state.value.shuffle);
    }

    state.value.queue = effectiveQueue;
    state.value.currentTrackId = trackId;
    state.value.currentTime = 0;
    state.value.isPlaying = true;

    syncWebMediaSession();
    void libraryScanner.requestNotificationPermission();
    void audioEngine.play(targetTrack, resolveQueueTracks(effectiveQueue), 0, {
      shuffle: state.value.shuffle,
      repeat: state.value.repeat,
    });
  }

  function addToQueueNext(trackId: string) {
    const track = allTracks.value.find((t) => t.id === trackId);
    if (!track) return;

    // Si no hay nada sonando, iniciar reproducción directamente
    if (!state.value.currentTrackId || !state.value.queue.length) {
      playTrack(trackId);
      return;
    }

    // No duplicar la canción que está sonando actualmente
    if (state.value.currentTrackId === trackId) return;

    const currentId = state.value.currentTrackId;
    const withoutTarget = state.value.queue.filter((id) => id !== trackId);
    const currentIdx = withoutTarget.indexOf(currentId);
    const filteredManual = manualQueueIds.value.filter((id) => id !== trackId);

    // Insertar justo después de las canciones ya añadidas manualmente (y antes de las recomendadas)
    let insertIdx = currentIdx + 1;
    if (currentIdx >= 0) {
      for (const mId of filteredManual) {
        const idx = withoutTarget.indexOf(mId);
        if (idx >= insertIdx) {
          insertIdx = idx + 1;
        }
      }
    } else {
      insertIdx = 0;
    }

    withoutTarget.splice(insertIdx, 0, trackId);
    manualQueueIds.value = [...filteredManual, trackId];
    if (!baseQueue.value.includes(trackId)) {
      baseQueue.value = [...baseQueue.value, trackId];
    }

    state.value.queue = withoutTarget;
    syncNativeQueue();
  }

  function removeTrackFromQueue(trackId: string) {
    manualQueueIds.value = manualQueueIds.value.filter((id) => id !== trackId);
    baseQueue.value = baseQueue.value.filter((id) => id !== trackId);
    playHistory.value = playHistory.value.filter((id) => id !== trackId);

    const wasCurrent = state.value.currentTrackId === trackId;
    const prevIdx = state.value.queue.indexOf(trackId);
    const nextQueue = state.value.queue.filter((id) => id !== trackId);
    state.value.queue = nextQueue;

    if (wasCurrent) {
      if (!nextQueue.length) {
        closePlayer();
        return;
      }
      const nextIdx = Math.min(Math.max(0, prevIdx), nextQueue.length - 1);
      playTrack(nextQueue[nextIdx]);
    } else {
      syncNativeQueue();
    }
  }

  function reorderUpcomingQueue(fromTrackId: string, toTrackId: string) {
    if (!fromTrackId || !toTrackId || fromTrackId === toTrackId) return;
    const queue = [...state.value.queue];
    const currentId = state.value.currentTrackId;
    const currentIdx = currentId ? queue.indexOf(currentId) : -1;
    const fromIdx = queue.indexOf(fromTrackId);
    const toIdx = queue.indexOf(toTrackId);

    if (fromIdx < 0 || toIdx < 0) return;
    // Solo permitir reordenar canciones posteriores a la actual
    if (currentIdx >= 0 && (fromIdx <= currentIdx || toIdx <= currentIdx)) return;

    const [moved] = queue.splice(fromIdx, 1);
    queue.splice(toIdx, 0, moved);
    state.value.queue = queue;
    syncNativeQueue();
  }

  function togglePlay() {
    if (!currentTrack.value) {
      const first = visibleTracks.value[0];
      if (first) playTrack(first.id);
      return;
    }

    state.value.isPlaying = !state.value.isPlaying;
    syncWebMediaSession();
    if (state.value.isPlaying) {
      void audioEngine.resume();
    } else {
      void audioEngine.pause();
    }
  }

  function seekTo(seconds: number) {
    const max = currentTrack.value?.duration ?? 0;
    const clamped = Math.max(0, Math.min(seconds, max));
    state.value.currentTime = clamped;
    void audioEngine.seekTo(clamped);
    if (currentTrack.value) {
      mediaSessionService.syncPosition(clamped, currentTrack.value.duration);
    }
  }

  function nextTrack() {
    const queue = state.value.queue.length
      ? state.value.queue
      : visibleTracks.value.map((t) => t.id);
    if (!queue.length) return;

    if (state.value.repeat === 'one' && state.value.currentTrackId) {
      playTrack(state.value.currentTrackId, queue);
      return;
    }

    const currentIndex = queue.findIndex((id) => id === state.value.currentTrackId);
    let nextIndex = currentIndex + 1;

    if (nextIndex >= queue.length) {
      if (state.value.repeat === 'all') {
        nextIndex = 0;
      } else {
        state.value.isPlaying = false;
        void audioEngine.pause();
        syncWebMediaSession();
        return;
      }
    }

    playTrack(queue[nextIndex]);
  }

  function prevTrack() {
    if (state.value.currentTime > 3) {
      seekTo(0);
      return;
    }

    // Priorizar el historial real de canciones escuchadas
    if (playHistory.value.length) {
      const nextHistory = [...playHistory.value];
      const prevId = nextHistory.pop() as string;
      playHistory.value = nextHistory;
      if (allTracks.value.some((t) => t.id === prevId)) {
        playTrack(prevId, undefined, { skipHistory: true });
        return;
      }
    }

    const queue = state.value.queue.length
      ? state.value.queue
      : visibleTracks.value.map((t) => t.id);
    if (!queue.length) return;

    const currentIndex = queue.findIndex((id) => id === state.value.currentTrackId);
    const prevIndex = currentIndex <= 0 ? queue.length - 1 : currentIndex - 1;
    playTrack(queue[prevIndex], undefined, { skipHistory: true });
  }

  function closePlayer() {
    state.value.isPlaying = false;
    state.value.currentTime = 0;
    state.value.currentTrackId = null;
    manualQueueIds.value = [];
    playHistory.value = [];
    playbackError.value = '';
    mediaSessionService.clear();
    void audioEngine.stop();
  }

  function toggleShuffle() {
    state.value.shuffle = !state.value.shuffle;

    const currentId = state.value.currentTrackId;
    if (currentId && state.value.queue.length) {
      const currentIdx = state.value.queue.indexOf(currentId);
      const before = currentIdx > 0 ? state.value.queue.slice(0, currentIdx) : [];
      const manualUpcoming = manualQueueIds.value.filter(
        (id) => id !== currentId && state.value.queue.includes(id),
      );
      const excludedSet = new Set([...before, currentId, ...manualUpcoming]);

      if (state.value.shuffle) {
        const rest = state.value.queue.filter((id) => !excludedSet.has(id));
        state.value.queue = [...before, currentId, ...manualUpcoming, ...shuffleArray(rest)];
      } else {
        const orderedSource = baseQueue.value.length
          ? baseQueue.value
          : visibleTracks.value.map((t) => t.id);
        const restoredAfter = orderedSource.filter(
          (id) => id !== currentId && !manualUpcoming.includes(id),
        );
        state.value.queue = [currentId, ...manualUpcoming, ...restoredAfter];
      }
      syncNativeQueue();
    } else {
      void audioEngine.setModes(state.value.shuffle, state.value.repeat);
    }
  }

  function cycleRepeat() {
    const order: RepeatMode[] = ['off', 'all', 'one'];
    const idx = order.indexOf(state.value.repeat);
    state.value.repeat = order[(idx + 1) % order.length];
    void audioEngine.setModes(state.value.shuffle, state.value.repeat);
  }

  async function syncWithNativeService(): Promise<void> {
    const snap = await audioEngine.getNativePlaybackState();
    if (!snap.active) return;

    if (snap.trackId) {
      state.value.currentTrackId = snap.trackId;
    }
    if (typeof snap.isPlaying === 'boolean') {
      state.value.isPlaying = snap.isPlaying;
    }
    if (typeof snap.position === 'number') {
      state.value.currentTime = snap.position;
    }
    if (typeof snap.shuffle === 'boolean') {
      state.value.shuffle = snap.shuffle;
    }
    if (snap.repeat === 'off' || snap.repeat === 'all' || snap.repeat === 'one') {
      state.value.repeat = snap.repeat;
    }
    if (Array.isArray(snap.queueIds) && snap.queueIds.length) {
      state.value.queue = [...snap.queueIds];
      if (!baseQueue.value.length) {
        baseQueue.value = [...snap.queueIds];
      }
    }

    const matchedTrack = state.value.currentTrackId
      ? (allTracks.value.find((t) => t.id === state.value.currentTrackId) ?? null)
      : null;
    audioEngine.syncFromNativeSession(matchedTrack);
    syncWebMediaSession();
  }

  if (!initialized) {
    initialized = true;

    audioEngine.bindCallbacks({
      onTimeUpdate: (position) => {
        state.value.currentTime = position;
        if (currentTrack.value) {
          mediaSessionService.syncPosition(position, currentTrack.value.duration);
        }
      },
      onEnded: () => {
        nextTrack();
      },
      onPlaybackState: (event) => {
        if (event.trackId) {
          if (event.trackId !== state.value.currentTrackId) {
            recordHistory(state.value.currentTrackId);
            manualQueueIds.value = manualQueueIds.value.filter((id) => id !== event.trackId);
          }
          state.value.currentTrackId = event.trackId;
        }
        state.value.isPlaying = event.isPlaying;
        state.value.currentTime = event.position;
        const matchedTrack = event.trackId
          ? (allTracks.value.find((t) => t.id === event.trackId) ?? null)
          : currentTrack.value;
        audioEngine.syncFromNativeSession(matchedTrack);
        syncWebMediaSession();
      },
      onMediaAction: (event) => {
        switch (event.action) {
          case 'play':
            state.value.isPlaying = true;
            audioEngine.syncFromNativeSession(currentTrack.value);
            syncWebMediaSession();
            break;
          case 'pause':
            state.value.isPlaying = false;
            audioEngine.syncFromNativeSession(currentTrack.value);
            syncWebMediaSession();
            break;
          case 'next':
            nextTrack();
            break;
          case 'prev':
            prevTrack();
            break;
          case 'seek':
            if (typeof event.position === 'number') {
              state.value.currentTime = event.position;
              syncWebMediaSession();
            }
            break;
          case 'ended':
            nextTrack();
            break;
          case 'close':
            state.value.isPlaying = false;
            state.value.currentTime = 0;
            state.value.currentTrackId = null;
            manualQueueIds.value = [];
            playHistory.value = [];
            audioEngine.clearNativeSession();
            mediaSessionService.clear();
            break;
        }
      },
      onError: (message) => {
        playbackError.value = message;
        state.value.isPlaying = false;
      },
    });

    mediaSessionService.bindHandlers({
      onPlay: () => {
        if (!state.value.isPlaying) togglePlay();
      },
      onPause: () => {
        if (state.value.isPlaying) togglePlay();
      },
      onPrev: prevTrack,
      onNext: nextTrack,
      onStop: closePlayer,
      onSeek: seekTo,
    });

    void syncWithNativeService();
    void CapApp.addListener('appStateChange', ({ isActive }) => {
      if (isActive) {
        void syncWithNativeService();
      }
    });
  }

  return {
    state,
    manualQueueIds,
    playHistory,
    currentTrack,
    playbackError,
    playTrack,
    addToQueueNext,
    removeTrackFromQueue,
    reorderUpcomingQueue,
    togglePlay,
    seekTo,
    nextTrack,
    prevTrack,
    closePlayer,
    toggleShuffle,
    cycleRepeat,
    syncWithNativeService,
  };
}
