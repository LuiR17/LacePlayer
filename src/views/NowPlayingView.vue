<script setup lang="ts">
import { IonContent, IonPage, useBackButton } from '@ionic/vue';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import BottomDock from '@/components/BottomDock.vue';
import LyricsModal from '@/components/LyricsModal.vue';
import PlaylistPickerModal from '@/components/PlaylistPickerModal.vue';
import QueueModal from '@/components/QueueModal.vue';
import TrackEditModal from '@/components/TrackEditModal.vue';
import type { LyricLine, LyricsSource } from '@/services/lyricsService';
import { obtenerLetra } from '@/services/lyricsService';
import { useLibraryStore } from '@/stores/useLibraryStore';
import { usePlayerStore } from '@/stores/usePlayerStore';

const route = useRoute();
const router = useRouter();
const {
  state,
  currentTrack,
  playbackError,
  togglePlay,
  nextTrack,
  prevTrack,
  seekTo,
  toggleShuffle,
  cycleRepeat,
  playTrack,
} = usePlayerStore();
const {
  allTracks,
  visibleTracks,
  isFavorite,
  toggleFavorite,
  getLyricsOffset,
  setLyricsOffset,
  getTrackMetaStatus,
  isTrackManualEdited,
  lookupTrackMetadata,
} = useLibraryStore();

const showQueue = ref(false);
const showMoreMenu = ref(false);
const editingTrack = ref(false);
const showPlaylistPicker = ref(false);
const showLyrics = ref(false);
const isCollapsing = ref(false);
const isSearchingMeta = ref(false);
const metaToast = ref('');
let metaToastTimer: number | null = null;

function showMetaToast(message: string) {
  metaToast.value = message;
  if (metaToastTimer !== null) window.clearTimeout(metaToastTimer);
  metaToastTimer = window.setTimeout(() => {
    metaToast.value = '';
    metaToastTimer = null;
  }, 2800);
}

function activeMetaSubtitle(trackId: string): string {
  if (isTrackManualEdited(trackId)) return 'Editada manual';
  switch (getTrackMetaStatus(trackId)) {
    case 'encontrada':
      return 'Ya encontrada · protegida';
    case 'ocupado':
      return 'Ocupado · reintento 30m';
    case 'sin_coincidencia':
      return 'Sin coincidencia';
    default:
      return 'Pendiente';
  }
}

async function handleLookupActiveTrackMetadata() {
  const track = activeTrack.value;
  if (!track || isSearchingMeta.value) return;
  showMoreMenu.value = false;
  isSearchingMeta.value = true;
  showMetaToast(`Buscando metadata de «${track.title}»...`);
  try {
    const result = await lookupTrackMetadata(track.id);
    showMetaToast(result.message);
  } finally {
    isSearchingMeta.value = false;
  }
}

// Estado de letras sincronizadas
const lyricLines = ref<LyricLine[]>([]);
const lyricsSynced = ref(false);
const lyricsSource = ref<LyricsSource>('none');
const lyricsLoading = ref(false);
let lyricsRequestId = 0;
let collapseTimer: number | null = null;
const segments = 24;
const vizBars = [34, 62, 48, 86, 54, 72, 40, 96, 66, 50, 82, 44, 90, 58, 70, 36, 78, 52, 64, 30];

function collapseToMiniPlayer() {
  if (isCollapsing.value) return;
  isCollapsing.value = true;
  if (collapseTimer !== null) window.clearTimeout(collapseTimer);
  collapseTimer = window.setTimeout(() => {
    collapseTimer = null;
    router.replace('/library').catch(() => {
      // Ignorar navegación cancelada
    });
    window.setTimeout(() => {
      isCollapsing.value = false;
    }, 60);
  }, 190);
}

useBackButton(100, () => {
  if (showMoreMenu.value) {
    showMoreMenu.value = false;
    return;
  }
  if (showLyrics.value) {
    showLyrics.value = false;
    return;
  }
  if (editingTrack.value) {
    editingTrack.value = false;
    return;
  }
  if (showPlaylistPicker.value) {
    showPlaylistPicker.value = false;
    return;
  }
  if (showQueue.value) {
    showQueue.value = false;
    return;
  }
  if (route.path.startsWith('/player')) {
    collapseToMiniPlayer();
  }
});

onBeforeUnmount(() => {
  if (collapseTimer !== null) {
    window.clearTimeout(collapseTimer);
    collapseTimer = null;
  }
  if (metaToastTimer !== null) {
    window.clearTimeout(metaToastTimer);
    metaToastTimer = null;
  }
});

const repeatLabel = computed(() => {
  if (state.value.repeat === 'all') return '↻ TODO';
  if (state.value.repeat === 'one') return '↻ UNA';
  return '↻ OFF';
});

onMounted(() => {
  const id = route.params.id;
  if (state.value.currentTrackId) return;
  if (typeof id !== 'string' || !id) return;
  const exists = allTracks.value.some((track) => track.id === id);
  if (exists) {
    playTrack(id);
  }
});

const activeTrack = computed(() => currentTrack.value ?? visibleTracks.value[0] ?? null);

async function loadLyricsForActiveTrack(forceRefresh = false) {
  const track = activeTrack.value;
  if (!track) {
    lyricLines.value = [];
    lyricsSynced.value = false;
    lyricsSource.value = 'none';
    return;
  }

  const reqId = ++lyricsRequestId;
  lyricsLoading.value = true;
  try {
    const result = await obtenerLetra(track, forceRefresh);
    if (reqId !== lyricsRequestId) return;
    lyricLines.value = result.lines;
    lyricsSynced.value = result.synced;
    lyricsSource.value = result.source;
  } finally {
    if (reqId === lyricsRequestId) {
      lyricsLoading.value = false;
    }
  }
}

watch(
  () => activeTrack.value?.id,
  () => {
    void loadLyricsForActiveTrack(false);
  },
  { immediate: true },
);

const currentLyricsOffset = computed(() =>
  activeTrack.value ? getLyricsOffset(activeTrack.value.id) : 0,
);

const activeLyricIndex = computed(() => {
  if (!lyricsSynced.value || !lyricLines.value.length) return -1;
  // Pequeño adelanto (+0.2s) para compensar latencia de render/scroll + ajuste manual guardado por canción
  const adjustedTime = state.value.currentTime + 0.2 + currentLyricsOffset.value;
  let i = -1;
  while (lyricLines.value[i + 1] && lyricLines.value[i + 1].tiempo <= adjustedTime) {
    i += 1;
  }
  return i;
});

function handleLyricsOffsetChange(nextOffset: number) {
  if (!activeTrack.value) return;
  setLyricsOffset(activeTrack.value.id, nextOffset);
}

const previewCurrentLine = computed(() => {
  if (lyricsLoading.value) return 'Buscando letra...';
  if (!lyricLines.value.length) return 'Sin letra disponible';
  if (!lyricsSynced.value) return lyricLines.value[0]?.texto || 'Letra disponible';
  if (activeLyricIndex.value < 0) return lyricLines.value[0]?.texto || '♪';
  return lyricLines.value[activeLyricIndex.value]?.texto || '♪';
});

const previewNextLine = computed(() => {
  if (lyricsLoading.value || !lyricLines.value.length) return '';
  if (!lyricsSynced.value) return lyricLines.value[1]?.texto || '';
  const nextIdx = activeLyricIndex.value < 0 ? 1 : activeLyricIndex.value + 1;
  return lyricLines.value[nextIdx]?.texto || '';
});

const filledSegments = computed(() => {
  const duration = activeTrack.value?.duration || 1;
  return Math.round((state.value.currentTime / duration) * segments);
});

function handleSegmentSeek(index: number) {
  const duration = activeTrack.value?.duration || 0;
  seekTo(((index + 1) / segments) * duration);
}

function formatTime(sec: number) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
</script>

<template>
  <ion-page>
    <ion-content :fullscreen="false" :scroll-y="false" class="np-content">
      <div class="np-page" :class="{ 'is-collapsing': isCollapsing }">
        <header class="np-header">
          <button
            type="button"
            class="np-back"
            aria-label="Minimizar reproductor"
            @click="collapseToMiniPlayer"
          >
            ▾
          </button>
          <button
            v-if="activeTrack"
            type="button"
            class="np-back"
            aria-label="Opciones de la canción"
            @click="showMoreMenu = true"
          >
            ⋮
          </button>
        </header>

        <main v-if="activeTrack" class="np-body">
          <section class="artwork-wrap">
            <div class="artwork-frame">
              <span class="corner tl" aria-hidden="true" />
              <span class="corner tr" aria-hidden="true" />
              <span class="corner bl" aria-hidden="true" />
              <span class="corner br" aria-hidden="true" />
              <div class="artwork-inner">
                <img
                  v-if="activeTrack.coverUrl"
                  :src="activeTrack.coverUrl"
                  alt=""
                  class="artwork-img"
                />
                <span v-else>{{ activeTrack.title.slice(0, 2).toUpperCase() }}</span>
              </div>
            </div>
          </section>

          <section class="track-heading">
            <h2>{{ activeTrack.title.toUpperCase() }}</h2>
            <p>{{ activeTrack.artist }} · {{ activeTrack.album }}</p>
            <div class="specs">
              <span>{{ (activeTrack.format || 'mp3').toUpperCase() }}</span>
              <span>16-BIT / 44.1 KHZ</span>
              <span>{{ activeTrack.year || 2026 }}</span>
            </div>
          </section>

          <section class="progress-block">
            <div
              class="seg-bar"
              role="slider"
              :aria-valuemax="activeTrack.duration"
              :aria-valuenow="state.currentTime"
            >
              <button
                v-for="n in segments"
                :key="n"
                type="button"
                class="seg"
                :class="{ 'is-filled': n <= filledSegments }"
                @click="handleSegmentSeek(n - 1)"
              />
            </div>
            <div class="time-row">
              <span>{{ formatTime(state.currentTime) }}</span>
              <span>{{ formatTime(activeTrack.duration) }}</span>
            </div>
          </section>

          <section class="controls">
            <button type="button" class="ctrl-btn" aria-label="Anterior" @click="prevTrack">|◀</button>
            <button
              type="button"
              class="ctrl-btn"
              aria-label="Retroceder 10 segundos"
              @click="seekTo(state.currentTime - 10)"
            >
              ◀◀
            </button>
            <button type="button" class="ctrl-btn is-primary" @click="togglePlay">
              {{ state.isPlaying ? '❚❚ PAUSA' : '▶ PLAY' }}
            </button>
            <button
              type="button"
              class="ctrl-btn"
              aria-label="Adelantar 10 segundos"
              @click="seekTo(state.currentTime + 10)"
            >
              ▶▶
            </button>
            <button type="button" class="ctrl-btn" aria-label="Siguiente" @click="nextTrack">▶|</button>
          </section>

          <section class="sub-controls">
            <button
              type="button"
              class="sub-btn"
              :class="{ 'is-on': state.repeat !== 'off' }"
              :aria-pressed="state.repeat !== 'off'"
              @click="cycleRepeat"
            >
              {{ repeatLabel }}
            </button>
            <button
              type="button"
              class="sub-btn"
              :class="{ 'is-on': state.shuffle }"
              :aria-pressed="state.shuffle"
              :aria-label="state.shuffle ? 'Reproducción al azar activada' : 'Reproducción en orden'"
              @click="toggleShuffle"
            >
              {{ state.shuffle ? '⇄ AZAR' : '→ ORDEN' }}
            </button>
          </section>

          <section class="viz-block" :class="{ 'is-playing': state.isPlaying }" aria-hidden="true">
            <span
              v-for="(height, idx) in vizBars"
              :key="idx"
              class="viz-bar"
              :style="{
                height: `${height}%`,
                animationDelay: `${(idx % 7) * 0.11}s`,
              }"
            />
          </section>

          <p v-if="metaToast" class="meta-toast">{{ metaToast }}</p>
          <p v-if="playbackError" class="error-note">{{ playbackError }}</p>

          <button
            type="button"
            class="lyrics-preview"
            aria-label="Visualizar letra"
            @click="showLyrics = true"
          >
            <div class="lyrics-preview__text">
              <strong class="lp-current">{{ previewCurrentLine }}</strong>
              <small v-if="previewNextLine" class="lp-next">{{ previewNextLine }}</small>
            </div>
            <span class="lyrics-preview__cta">LETRA ⤢</span>
          </button>

          <button type="button" class="queue-btn" @click="showQueue = true">
            ≡ COLA DE REPRODUCCIÓN
          </button>
        </main>

        <p v-else class="empty-note">No hay pistas disponibles en la biblioteca.</p>
      </div>

      <QueueModal :open="showQueue" @close="showQueue = false" />

      <Teleport to="body">
        <div v-if="showMoreMenu && activeTrack" class="np-menu-backdrop" @click="showMoreMenu = false">
          <div class="np-menu-sheet" role="dialog" aria-modal="true" @click.stop>
            <div class="np-menu-head">
              <strong>{{ activeTrack.title }}</strong>
              <small>{{ activeTrack.artist }}</small>
            </div>

            <button
              type="button"
              class="np-menu-btn"
              :class="{ 'is-fav': isFavorite(activeTrack.id) }"
              @click="
                toggleFavorite(activeTrack.id);
                showMoreMenu = false;
              "
            >
              <span>{{
                isFavorite(activeTrack.id) ? '♡ Quitar de favoritos' : '♥ Agregar a favoritos'
              }}</span>
            </button>

            <button
              type="button"
              class="np-menu-btn"
              @click="
                showMoreMenu = false;
                showPlaylistPicker = true;
              "
            >
              <span>+ Agregar a playlist</span>
            </button>

            <button
              type="button"
              class="np-menu-btn"
              @click="
                showMoreMenu = false;
                editingTrack = true;
              "
            >
              <span>✎ Editar información y portada</span>
            </button>

            <button
              type="button"
              class="np-menu-btn"
              :disabled="isSearchingMeta"
              @click="handleLookupActiveTrackMetadata"
            >
              <span>⌕ Buscar metadata y portada (BETA)</span>
              <small class="np-menu-sub">{{ activeMetaSubtitle(activeTrack.id) }}</small>
            </button>

            <button type="button" class="np-menu-btn is-cancel" @click="showMoreMenu = false">
              Cancelar
            </button>
          </div>
        </div>
      </Teleport>

      <TrackEditModal :track="editingTrack ? activeTrack : null" @close="editingTrack = false" />
      <PlaylistPickerModal
        :track="showPlaylistPicker ? activeTrack : null"
        @close="showPlaylistPicker = false"
      />
      <LyricsModal
        :open="showLyrics"
        :track="activeTrack"
        :lines="lyricLines"
        :active-index="activeLyricIndex"
        :synced="lyricsSynced"
        :loading="lyricsLoading"
        :source="lyricsSource"
        :current-time="state.currentTime"
        :is-playing="state.isPlaying"
        :offset-seconds="currentLyricsOffset"
        @close="showLyrics = false"
        @retry="loadLyricsForActiveTrack(true)"
        @seek="seekTo"
        @offset-change="handleLyricsOffsetChange"
        @toggle-play="togglePlay"
        @prev="prevTrack"
        @next="nextTrack"
      />
    </ion-content>

    <BottomDock />
  </ion-page>
</template>

<style scoped>
.np-content {
  --background: var(--lace-bg);
  --color: var(--lace-ink);
}

.np-page {
  height: 100%;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  padding: calc(10px + env(safe-area-inset-top, 0px)) 16px 12px;
  background: var(--lace-bg);
  color: var(--lace-ink);
  overflow: hidden;
  transform-origin: center bottom;
  transition: transform 0.19s cubic-bezier(0.4, 0, 0.2, 1), opacity 0.19s ease;
}

.np-page.is-collapsing {
  transform: translateY(38%) scale(0.72);
  opacity: 0;
  pointer-events: none;
}

.np-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
  flex-shrink: 0;
}

.np-back {
  border: 1px solid var(--lace-border);
  background: var(--lace-surface);
  color: var(--lace-ink);
  border-radius: var(--lace-radius-chip);
  font-family: var(--lace-font-mono);
  font-size: 1.2rem;
  box-sizing: border-box;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  width: 46px;
  height: 44px;
  padding: 0;
}

.np-menu-backdrop {
  position: fixed;
  inset: 0;
  z-index: 10005;
  background: rgba(8, 12, 16, 0.72);
  display: grid;
  align-items: end;
  padding: 12px 12px calc(16px + env(safe-area-inset-bottom, 0px));
  box-sizing: border-box;
  color: var(--lace-ink);
}

.np-menu-sheet {
  width: 100%;
  max-width: 420px;
  margin: 0 auto;
  box-sizing: border-box;
  background: var(--lace-surface);
  border: 1.5px solid var(--lace-active-frame);
  border-radius: var(--lace-radius-card);
  padding: 12px;
  display: grid;
  gap: 8px;
  box-shadow: 0 0 24px rgba(0, 0, 0, 0.55);
}

.np-menu-sub {
  display: block;
  margin-top: 2px;
  font-family: var(--lace-font-mono);
  font-size: 0.68rem;
  color: var(--lace-ink-muted);
}

.meta-toast {
  margin: 0;
  padding: 5px 8px;
  border: 1px solid var(--lace-accent);
  border-radius: var(--lace-radius-chip);
  background: var(--lace-accent-soft);
  color: var(--lace-accent);
  font-family: var(--lace-font-mono);
  font-size: 0.68rem;
  text-align: center;
  flex-shrink: 0;
}

.np-menu-head {
  padding-bottom: 8px;
  border-bottom: 1px solid var(--lace-border-soft);
  display: grid;
  gap: 2px;
}

.np-menu-head strong,
.np-menu-head small {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.np-menu-head small {
  color: var(--lace-ink-muted);
  font-size: 0.74rem;
}

.np-menu-btn {
  width: 100%;
  text-align: left;
  padding: 13px 12px;
  border: 1px solid var(--lace-border);
  border-radius: var(--lace-radius-chip);
  background: var(--lace-surface-alt);
  color: var(--lace-ink);
  font-family: var(--lace-font-ui);
  font-size: 0.9rem;
  cursor: pointer;
}

.np-menu-btn.is-fav {
  border-color: var(--lace-accent-rose);
  color: var(--lace-accent-rose);
}

.np-menu-btn.is-cancel {
  text-align: center;
  background: transparent;
  font-family: var(--lace-font-mono);
  font-size: 0.76rem;
}

.np-body {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 8px;
}

.artwork-wrap {
  flex: 1 1 0%;
  min-height: 0;
  width: 100%;
  display: grid;
  place-items: center;
  padding: 4px 0;
}

.artwork-frame {
  position: relative;
  width: min(244px, 64vw);
  height: min(244px, 64vw);
  flex-shrink: 0;
  padding: 8px;
  box-sizing: border-box;
  border: 2px solid var(--lace-active-frame);
  background: var(--lace-surface);
  border-radius: var(--lace-radius-card);
  box-shadow: 0 0 18px var(--lace-accent-soft);
}

.corner {
  position: absolute;
  width: 10px;
  height: 10px;
  border-color: var(--lace-active-frame);
  pointer-events: none;
}

.corner.tl {
  top: -4px;
  left: -4px;
  border-top: 2px solid var(--lace-active-frame);
  border-left: 2px solid var(--lace-active-frame);
}

.corner.tr {
  top: -4px;
  right: -4px;
  border-top: 2px solid var(--lace-active-frame);
  border-right: 2px solid var(--lace-active-frame);
}

.corner.bl {
  bottom: -4px;
  left: -4px;
  border-bottom: 2px solid var(--lace-active-frame);
  border-left: 2px solid var(--lace-active-frame);
}

.corner.br {
  bottom: -4px;
  right: -4px;
  border-bottom: 2px solid var(--lace-active-frame);
  border-right: 2px solid var(--lace-active-frame);
}

.artwork-inner {
  width: 100%;
  height: 100%;
  background: var(--lace-surface-alt);
  border: 1px solid var(--lace-border-soft);
  display: grid;
  place-items: center;
  overflow: hidden;
  font-family: var(--lace-font-pixel);
  font-size: 2rem;
  color: var(--lace-accent);
}

.artwork-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.track-heading {
  text-align: center;
  display: grid;
  gap: 4px;
  min-height: 68px;
  align-content: center;
  flex-shrink: 0;
}

.track-heading h2 {
  margin: 0;
  font-size: 1.05rem;
  letter-spacing: 0.08em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.track-heading p {
  margin: 0;
  color: var(--lace-ink-muted);
  font-size: 0.8rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.specs {
  display: flex;
  justify-content: center;
  gap: 6px;
  flex-wrap: nowrap;
}

.specs span {
  padding: 2px 7px;
  border: 1px solid var(--lace-border);
  border-radius: 3px;
  font-family: var(--lace-font-mono);
  font-size: 0.65rem;
  background: var(--lace-surface);
  white-space: nowrap;
}

.progress-block {
  flex-shrink: 0;
}

.seg-bar {
  display: grid;
  grid-template-columns: repeat(24, minmax(0, 1fr));
  gap: 3px;
}

.seg {
  height: 9px;
  padding: 0;
  border: 1px solid var(--lace-border-soft);
  background: var(--lace-surface-alt);
  cursor: pointer;
}

.seg.is-filled {
  background: var(--lace-accent);
  border-color: var(--lace-accent);
}

.time-row {
  display: flex;
  justify-content: space-between;
  margin-top: 4px;
  font-family: var(--lace-font-mono);
  font-size: 0.7rem;
  color: var(--lace-ink-muted);
}

.controls {
  display: grid;
  grid-template-columns: repeat(2, 44px) minmax(112px, 1fr) repeat(2, 44px);
  gap: 6px;
  align-items: stretch;
  flex-shrink: 0;
}

.ctrl-btn {
  height: 44px;
  padding: 0;
  border: 1.5px solid var(--lace-border);
  background: var(--lace-surface);
  color: var(--lace-ink);
  border-radius: var(--lace-radius-chip);
  font-family: var(--lace-font-mono);
  font-size: 0.78rem;
  white-space: nowrap;
  display: grid;
  place-items: center;
  box-sizing: border-box;
  cursor: pointer;
}

.ctrl-btn.is-primary {
  width: 100%;
  background: var(--lace-accent);
  border-color: var(--lace-accent);
  color: var(--lace-bg);
  font-weight: 700;
}

.sub-controls {
  display: flex;
  justify-content: center;
  gap: 10px;
  flex-shrink: 0;
}

.sub-btn {
  height: 32px;
  min-width: 96px;
  border: 1.5px solid var(--lace-border);
  background: var(--lace-surface);
  color: var(--lace-ink-muted);
  border-radius: var(--lace-radius-chip);
  padding: 0 12px;
  font-family: var(--lace-font-mono);
  font-size: 0.72rem;
  font-weight: 600;
  white-space: nowrap;
  box-sizing: border-box;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease;
}

.sub-btn.is-on {
  background: var(--lace-accent);
  border-color: var(--lace-accent);
  color: var(--lace-bg);
  font-weight: 700;
  box-shadow: 0 0 10px var(--lace-accent-soft);
}

.viz-block {
  height: 22px;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  gap: 3px;
  flex-shrink: 0;
}

.viz-bar {
  display: block;
  width: 3px;
  background: var(--lace-accent);
  opacity: 0.4;
  transform-origin: bottom;
  transform: scaleY(0.28);
  transition: opacity 0.2s ease;
}

.viz-block.is-playing .viz-bar {
  opacity: 0.92;
  animation: npViz 0.78s ease-in-out infinite alternate;
}

@keyframes npViz {
  from {
    transform: scaleY(0.2);
  }
  to {
    transform: scaleY(1);
  }
}

.lyrics-preview {
  width: 100%;
  height: 52px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 6px 11px;
  box-sizing: border-box;
  text-align: left;
  border: 1px solid var(--lace-active-frame);
  border-radius: var(--lace-radius-card);
  background: linear-gradient(135deg, var(--lace-surface) 0%, var(--lace-accent-soft) 100%);
  color: var(--lace-ink);
  cursor: pointer;
}

.lyrics-preview__text {
  flex: 1 1 0%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.lp-current,
.lp-next {
  display: block;
  width: 100%;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.lp-current {
  font-size: 0.8rem;
  color: var(--lace-ink);
}

.lp-next {
  font-size: 0.7rem;
  color: var(--lace-ink-muted);
}

.lyrics-preview__cta {
  font-family: var(--lace-font-mono);
  font-size: 0.66rem;
  font-weight: 700;
  color: var(--lace-accent);
  white-space: nowrap;
  flex-shrink: 0;
}

.queue-btn {
  width: 100%;
  height: 40px;
  flex-shrink: 0;
  border: 1.5px solid var(--lace-border);
  background: var(--lace-surface);
  color: var(--lace-ink);
  border-radius: var(--lace-radius-chip);
  font-family: var(--lace-font-mono);
  font-size: 0.76rem;
  letter-spacing: 0.04em;
  cursor: pointer;
}

.error-note {
  margin: 0;
  text-align: center;
  font-size: 0.72rem;
  color: var(--lace-accent-rose);
  flex-shrink: 0;
}

.empty-note {
  margin: 24px 0;
  text-align: center;
  color: var(--lace-ink-muted);
  font-size: 0.84rem;
}

.queue-backdrop {
  position: fixed;
  inset: 0;
  z-index: 10000;
  background: rgba(8, 12, 16, 0.72);
  display: grid;
  align-items: end;
  padding: 12px 12px calc(16px + env(safe-area-inset-bottom, 0px));
  box-sizing: border-box;
  color: var(--lace-ink);
}

.queue-modal {
  width: 100%;
  max-width: 440px;
  max-height: 76vh;
  min-width: 0;
  margin: 0 auto;
  box-sizing: border-box;
  overflow: hidden;
  background: var(--lace-surface);
  border: 1.5px solid var(--lace-active-frame);
  border-radius: var(--lace-radius-card);
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  box-shadow: 0 0 24px rgba(0, 0, 0, 0.55);
}

.queue-modal__head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}

.queue-modal__head h3 {
  margin: 0;
  font-family: var(--lace-font-mono);
  font-size: 0.82rem;
  letter-spacing: 0.08em;
}

.queue-sub {
  display: block;
  margin-top: 2px;
  font-size: 0.72rem;
  color: var(--lace-ink-muted);
}

.queue-close {
  width: 36px;
  height: 36px;
  padding: 0;
  display: grid;
  place-items: center;
  font-size: 1.1rem;
  flex-shrink: 0;
}

.queue-list {
  list-style: none;
  margin: 0;
  padding: 0;
  width: 100%;
  max-width: 100%;
  box-sizing: border-box;
  overflow-y: auto;
  overflow-x: hidden;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
}

.queue-list li {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  min-height: 62px;
  box-sizing: border-box;
  overflow: hidden;
  padding: 10px 12px;
  background: var(--lace-surface-alt);
  border: 1px solid var(--lace-border-soft);
  border-radius: var(--lace-radius-card);
  cursor: pointer;
}

.queue-list li.is-active {
  border-color: var(--lace-accent);
  background: linear-gradient(90deg, var(--lace-accent-soft) 0%, var(--lace-surface-alt) 100%);
  box-shadow: inset 0 0 0 1px var(--lace-accent);
}

.queue-list li.is-previous {
  opacity: 0.62;
}

.queue-list li.is-manual {
  border-color: var(--lace-accent);
  border-style: dashed;
}

.q-badge {
  min-width: 34px;
  text-align: center;
  font-family: var(--lace-font-mono);
  font-size: 0.66rem;
  color: var(--lace-ink-muted);
  flex-shrink: 0;
}

.q-badge.is-now,
.q-badge.is-manual {
  color: var(--lace-accent);
  font-weight: 700;
}

.q-art {
  width: 44px;
  height: 44px;
  border: 1px solid var(--lace-border);
  border-radius: 4px;
  background: var(--lace-surface);
  display: grid;
  place-items: center;
  font-family: var(--lace-font-mono);
  font-size: 0.74rem;
  font-weight: 700;
  overflow: hidden;
  flex-shrink: 0;
}

.q-art__img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.q-meta {
  flex: 1 1 0%;
  min-width: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.q-title {
  display: block;
  width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.9rem;
  font-weight: 600;
}

.q-artist {
  display: block;
  width: 100%;
  color: var(--lace-ink-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 0.76rem;
}

.q-time {
  font-family: var(--lace-font-mono);
  font-size: 0.72rem;
  color: var(--lace-ink-muted);
  flex-shrink: 0;
}
</style>
