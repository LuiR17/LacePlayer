<script lang="ts">
let savedLibraryScrollTop = 0;
</script>

<script setup lang="ts">
import { IonContent, IonPage, onIonViewDidEnter, onIonViewWillLeave } from '@ionic/vue';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';

import BottomDock from '@/components/BottomDock.vue';
import PlaylistPickerModal from '@/components/PlaylistPickerModal.vue';
import TrackEditModal from '@/components/TrackEditModal.vue';
import { isAndroidNative } from '@/services/LibraryScanner';
import { useLibraryStore } from '@/stores/useLibraryStore';
import { usePlayerStore } from '@/stores/usePlayerStore';
import type { Playlist, Track, TrackRuleReason } from '@/types/music';

type FilterTab = 'tracks' | 'albums' | 'playlists' | 'favorites' | 'excluded';

const {
  allTracks,
  visibleTracks,
  favoriteTracks,
  excludedEvaluatedTracks,
  settings,
  searchQuery,
  libraryResetCounter,
  isScanning,
  lastScanSource,
  toggleTheme,
  isFavorite,
  toggleFavorite,
  createPlaylist,
  deletePlaylist,
  removeTrackFromPlaylist,
  deleteTrackFile,
  excludeTrack,
  includeTrack,
  addFolder,
  resetTrackRule,
  getTrackMetaStatus,
  isTrackManualEdited,
  lookupTrackMetadata,
  scanLibrary,
} = useLibraryStore();
const { state, playTrack, addToQueueNext, removeTrackFromQueue } = usePlayerStore();

const activeFilter = ref<FilterTab>('tracks');
const showSearch = ref(true);
const contentRef = ref<{ $el?: HTMLIonContentElement } | null>(null);
let isViewActive = false;
let isRestoringScroll = false;

// Playlists
const activePlaylistId = ref<string | null>(null);
const newPlaylistName = ref('');
const playlistTargetTrack = ref<Track | null>(null);

// Menú contextual por pulsación larga o botón ⋮
const selectedTrackForMenu = ref<Track | null>(null);
const editingTrack = ref<Track | null>(null);
const trackPendingDelete = ref<Track | null>(null);
const searchingMetadataId = ref<string | null>(null);
const queueFeedback = ref('');
let queueFeedbackTimer: number | null = null;
const deleteError = ref('');
let longPressTimer: number | null = null;
let pressStartX = 0;
let pressStartY = 0;
let longPressTriggered = false;

function restoreScrollPosition() {
  const target = savedLibraryScrollTop;
  if (target <= 0) return;
  isRestoringScroll = true;

  const apply = () => {
    const el = contentRef.value?.$el;
    if (!el || typeof el.scrollToPoint !== 'function') return;
    void el.scrollToPoint(0, target, 0);
  };

  void nextTick(() => {
    apply();
    window.requestAnimationFrame(() => {
      apply();
      window.setTimeout(() => {
        apply();
        isRestoringScroll = false;
      }, 60);
    });
  });
}

onMounted(() => {
  isViewActive = true;
  if (isAndroidNative() && lastScanSource.value !== 'android') {
    void scanLibrary();
  }
  restoreScrollPosition();
});

function handleIonScroll(event: CustomEvent<{ scrollTop: number }>) {
  if (!isViewActive || isRestoringScroll) return;
  savedLibraryScrollTop = event.detail.scrollTop;
}

onIonViewWillLeave(() => {
  isViewActive = false;
});

onIonViewDidEnter(() => {
  isViewActive = true;
  restoreScrollPosition();
});

onBeforeUnmount(() => {
  isViewActive = false;
  clearLongPress();
});

watch(libraryResetCounter, () => {
  activeFilter.value = 'tracks';
  activePlaylistId.value = null;
  searchQuery.value = '';
  savedLibraryScrollTop = 0;
  const el = contentRef.value?.$el;
  if (el && typeof el.scrollToTop === 'function') {
    void el.scrollToTop(180);
  }
});

const displayedTracks = computed(() => {
  if (activeFilter.value === 'favorites') {
    return favoriteTracks.value;
  }
  return visibleTracks.value;
});

const activePlaylist = computed<Playlist | null>(() => {
  if (!activePlaylistId.value) return null;
  return settings.value.playlists.find((p) => p.id === activePlaylistId.value) ?? null;
});

const activePlaylistTracks = computed<Track[]>(() => {
  const pl = activePlaylist.value;
  if (!pl) return [];
  const byId = new Map(allTracks.value.map((t) => [t.id, t]));
  return pl.trackIds.map((id) => byId.get(id)).filter((t): t is Track => Boolean(t));
});

const albumGroups = computed(() => {
  const map = new Map<
    string,
    { album: string; artist: string; count: number; firstId: string; coverUrl?: string }
  >();
  for (const track of visibleTracks.value) {
    const current = map.get(track.album);
    if (current) {
      current.count += 1;
      if (!current.coverUrl && track.coverUrl) current.coverUrl = track.coverUrl;
    } else {
      map.set(track.album, {
        album: track.album,
        artist: track.artist,
        count: 1,
        firstId: track.id,
        coverUrl: track.coverUrl,
      });
    }
  }
  return Array.from(map.values());
});

const selectedTrackFolderLabel = computed(() => {
  const track = selectedTrackForMenu.value;
  if (!track) return '';
  return track.folderPath.split('/').filter(Boolean).pop() || track.folderPath;
});

const selectedTrackFolderCount = computed(() => {
  const track = selectedTrackForMenu.value;
  if (!track) return 0;
  return visibleTracks.value.filter((t) => t.folderPath === track.folderPath).length;
});

function setFilter(tab: FilterTab) {
  activeFilter.value = tab;
  if (tab !== 'playlists') {
    activePlaylistId.value = null;
  }
}

function handleCreatePlaylist() {
  const created = createPlaylist(newPlaylistName.value);
  if (created) {
    newPlaylistName.value = '';
  }
}

function playPlaylist(playlist: Playlist) {
  const byId = new Map(allTracks.value.map((t) => [t.id, t]));
  const ids = playlist.trackIds.filter((id) => byId.has(id));
  if (!ids.length) return;
  playTrack(ids[0], ids);
}

function handleDeletePlaylist(playlistId: string) {
  deletePlaylist(playlistId);
  if (activePlaylistId.value === playlistId) {
    activePlaylistId.value = null;
  }
}

function clearLongPress() {
  if (longPressTimer !== null) {
    window.clearTimeout(longPressTimer);
    longPressTimer = null;
  }
}

function handlePointerDown(track: Track, event: PointerEvent) {
  longPressTriggered = false;
  pressStartX = event.clientX;
  pressStartY = event.clientY;
  clearLongPress();
  longPressTimer = window.setTimeout(() => {
    longPressTriggered = true;
    selectedTrackForMenu.value = track;
  }, 480);
}

function handlePointerMove(event: PointerEvent) {
  if (longPressTimer === null) return;
  const dx = Math.abs(event.clientX - pressStartX);
  const dy = Math.abs(event.clientY - pressStartY);
  if (dx > 10 || dy > 10) {
    clearLongPress();
  }
}

function handlePointerUp() {
  clearLongPress();
}

function handleTrackClick(track: Track) {
  if (longPressTriggered) {
    longPressTriggered = false;
    return;
  }
  playTrack(
    track.id,
    displayedTracks.value.map((t) => t.id),
  );
}

function openTrackMenu(track: Track) {
  selectedTrackForMenu.value = track;
}

function closeTrackMenu() {
  selectedTrackForMenu.value = null;
}

function toggleFavoriteSelected() {
  if (!selectedTrackForMenu.value) return;
  toggleFavorite(selectedTrackForMenu.value.id);
  closeTrackMenu();
}

function addSelectedToPlaylist() {
  if (!selectedTrackForMenu.value) return;
  playlistTargetTrack.value = selectedTrackForMenu.value;
  closeTrackMenu();
}

function showToast(message: string) {
  queueFeedback.value = message;
  if (queueFeedbackTimer !== null) window.clearTimeout(queueFeedbackTimer);
  queueFeedbackTimer = window.setTimeout(() => {
    queueFeedback.value = '';
    queueFeedbackTimer = null;
  }, 2200);
}

function addSelectedToQueue() {
  if (!selectedTrackForMenu.value) return;
  const title = selectedTrackForMenu.value.title;
  addToQueueNext(selectedTrackForMenu.value.id);
  closeTrackMenu();
  showToast(`«${title}» añadida a la cola`);
}

function requestDeleteSelectedTrack() {
  if (!selectedTrackForMenu.value) return;
  deleteError.value = '';
  trackPendingDelete.value = selectedTrackForMenu.value;
  closeTrackMenu();
}

function cancelDeleteTrack() {
  trackPendingDelete.value = null;
  deleteError.value = '';
}

async function confirmDeleteTrack() {
  const target = trackPendingDelete.value;
  if (!target) return;
  deleteError.value = '';
  const result = await deleteTrackFile(target.id);
  if (!result.deleted) {
    deleteError.value = result.message || 'No se pudo eliminar el archivo.';
    return;
  }
  removeTrackFromQueue(target.id);
  trackPendingDelete.value = null;
  showToast(`«${target.title}» eliminada`);
}

function editSelectedTrack() {
  if (!selectedTrackForMenu.value) return;
  editingTrack.value = selectedTrackForMenu.value;
  closeTrackMenu();
}

function trackMetaSubtitle(trackId: string): string {
  if (isTrackManualEdited(trackId)) return 'Editada manual · no se sobrescribe automáticamente';
  switch (getTrackMetaStatus(trackId)) {
    case 'encontrada':
      return 'Ya encontrada · protegida ante nuevos escaneos';
    case 'ocupado':
      return 'Estado: Servidor ocupado · reintento automático en 30 min';
    case 'sin_coincidencia':
      return 'Estado: Sin coincidencia · toca para reintentar';
    default:
      return 'Estado: Pendiente · busca en MusicBrainz + Cover Art';
  }
}

async function searchSelectedTrackMetadata() {
  const target = selectedTrackForMenu.value;
  if (!target || searchingMetadataId.value) return;
  searchingMetadataId.value = target.id;
  closeTrackMenu();
  showToast(`Buscando metadata de «${target.title}»...`);
  try {
    const result = await lookupTrackMetadata(target.id);
    showToast(result.message);
  } finally {
    searchingMetadataId.value = null;
  }
}

function hideSelectedTrackOnly() {
  if (!selectedTrackForMenu.value) return;
  excludeTrack(selectedTrackForMenu.value.id);
  closeTrackMenu();
}

function hideSelectedTrackFolder() {
  if (!selectedTrackForMenu.value) return;
  const folderPath = selectedTrackForMenu.value.folderPath;
  addFolder(folderPath, selectedTrackFolderLabel.value, false);
  closeTrackMenu();
}

function isManualIncluded(trackId: string): boolean {
  return settings.value.includedTrackIds.includes(trackId);
}

function reasonLabel(reason: TrackRuleReason): string {
  switch (reason) {
    case 'manual-exclude':
      return 'Excluida manual';
    case 'folder-excluded':
      return 'Carpeta excluida';
    case 'too-short':
      return 'Audio corto';
    case 'manual-include':
      return 'Incluida manual';
    default:
      return '';
  }
}

function formatDuration(sec: number) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
</script>

<template>
  <ion-page>
    <ion-content
      ref="contentRef"
      :fullscreen="false"
      :scroll-events="true"
      class="library-content"
      @ionScroll="handleIonScroll"
    >
      <div class="library-page">
        <header class="topbar">
          <div class="topbar__right is-full">
            <button type="button" class="badge-btn" @click="toggleTheme">
              {{ settings.theme === 'dark' ? 'NOCHE' : 'DÍA' }} · {{ visibleTracks.length }} TEMAS
            </button>
            <button type="button" class="icon-btn" aria-label="Buscar" @click="showSearch = !showSearch">
              ⌕
            </button>
          </div>
        </header>

        <p v-if="queueFeedback" class="toast-banner">{{ queueFeedback }}</p>

        <div v-if="showSearch" class="search-wrap">
          <input
            v-model="searchQuery"
            type="text"
            class="search-input is-clearable"
            placeholder="Buscar pista, álbum, artista..."
          />
          <button
            v-if="searchQuery.length > 0"
            type="button"
            class="search-clear"
            aria-label="Limpiar búsqueda"
            @click="searchQuery = ''"
          >
            ×
          </button>
        </div>

        <div class="chips-row" role="tablist">
          <button
            type="button"
            class="chip"
            :class="{ 'is-active': activeFilter === 'tracks' }"
            @click="setFilter('tracks')"
          >
            + PISTAS
          </button>
          <button
            type="button"
            class="chip"
            :class="{ 'is-active': activeFilter === 'albums' }"
            @click="setFilter('albums')"
          >
            ÁLBUMES
          </button>
          <button
            type="button"
            class="chip"
            :class="{ 'is-active': activeFilter === 'playlists' }"
            @click="setFilter('playlists')"
          >
            PLAYLISTS ({{ settings.playlists.length }})
          </button>
          <button
            type="button"
            class="chip"
            :class="{ 'is-active': activeFilter === 'favorites' }"
            @click="setFilter('favorites')"
          >
            FAVORITOS ({{ favoriteTracks.length }})
          </button>
          <button
            type="button"
            class="chip"
            :class="{ 'is-active': activeFilter === 'excluded' }"
            @click="setFilter('excluded')"
          >
            EXCLUIDAS ({{ excludedEvaluatedTracks.length }})
          </button>
        </div>

        <p v-if="isScanning" class="empty-state">Escaneando audios del dispositivo...</p>

        <main v-else class="track-list">
          <template v-if="activeFilter === 'albums'">
            <article
              v-for="group in albumGroups"
              :key="group.album"
              class="track-row"
              @click="playTrack(group.firstId)"
            >
              <div class="track-art">
                <img v-if="group.coverUrl" :src="group.coverUrl" alt="" class="track-art__img" />
                <span v-else>{{ group.album.slice(0, 2).toUpperCase() }}</span>
              </div>
              <div class="track-info">
                <strong>{{ group.album }}</strong>
                <small>{{ group.artist }} · {{ group.count }} pistas</small>
              </div>
            </article>
            <p v-if="!albumGroups.length" class="empty-state">
              No hay álbumes visibles con el filtro actual.
            </p>
          </template>

          <template v-else-if="activeFilter === 'playlists'">
            <template v-if="activePlaylist">
              <div class="pl-toolbar">
                <button type="button" class="chip" @click="activePlaylistId = null">← Volver</button>
                <strong class="pl-toolbar__title">{{ activePlaylist.name }}</strong>
                <button
                  type="button"
                  class="include-btn"
                  :disabled="!activePlaylistTracks.length"
                  @click="playPlaylist(activePlaylist)"
                >
                  ▶ Reproducir
                </button>
              </div>

              <article
                v-for="track in activePlaylistTracks"
                :key="track.id"
                class="track-row"
                :class="{ 'is-playing': state.currentTrackId === track.id }"
                @click="playTrack(track.id, activePlaylistTracks.map((t) => t.id))"
              >
                <div class="track-art">
                  <img v-if="track.coverUrl" :src="track.coverUrl" alt="" class="track-art__img" />
                  <span v-else>{{ track.title.slice(0, 2).toUpperCase() }}</span>
                </div>
                <div class="track-info">
                  <strong>{{ track.title }}</strong>
                  <small>{{ track.artist }} · {{ track.album }}</small>
                </div>
                <button
                  type="button"
                  class="more-btn"
                  aria-label="Quitar de la playlist"
                  @click.stop="removeTrackFromPlaylist(activePlaylist.id, track.id)"
                >
                  ×
                </button>
              </article>

              <p v-if="!activePlaylistTracks.length" class="empty-state">
                Esta playlist está vacía. Usa el menú ⋮ de cualquier canción para agregarla.
              </p>
            </template>

            <template v-else>
              <div class="pl-create-row">
                <input
                  v-model="newPlaylistName"
                  type="text"
                  class="search-input"
                  placeholder="Nombre de nueva playlist..."
                  @keyup.enter="handleCreatePlaylist"
                />
                <button type="button" class="include-btn" @click="handleCreatePlaylist">
                  + Crear
                </button>
              </div>

              <article
                v-for="pl in settings.playlists"
                :key="pl.id"
                class="track-row"
                @click="activePlaylistId = pl.id"
              >
                <div class="track-art">♫</div>
                <div class="track-info">
                  <strong>{{ pl.name }}</strong>
                  <small>{{ pl.trackIds.length }} canciones</small>
                </div>
                <div class="row-actions" @click.stop>
                  <button
                    type="button"
                    class="include-btn"
                    :disabled="!pl.trackIds.length"
                    @click="playPlaylist(pl)"
                  >
                    ▶
                  </button>
                  <button
                    type="button"
                    class="more-btn"
                    aria-label="Eliminar playlist"
                    @click="handleDeletePlaylist(pl.id)"
                  >
                    ×
                  </button>
                </div>
              </article>

              <p v-if="!settings.playlists.length" class="empty-state">
                Aún no tienes playlists. Crea una arriba o desde el menú ⋮ de una canción.
              </p>
            </template>
          </template>

          <template v-else-if="activeFilter === 'excluded'">
            <article
              v-for="item in excludedEvaluatedTracks"
              :key="item.track.id"
              class="track-row is-excluded"
            >
              <div class="track-art">
                <img v-if="item.track.coverUrl" :src="item.track.coverUrl" alt="" class="track-art__img" />
                <span v-else>{{ item.track.title.slice(0, 2).toUpperCase() }}</span>
              </div>
              <div class="track-info">
                <strong>{{ item.track.title }}</strong>
                <small>
                  {{ item.track.artist }} · {{ reasonLabel(item.reason) }} ·
                  {{ formatDuration(item.track.duration) }}
                </small>
              </div>
              <div class="row-actions">
                <button type="button" class="include-btn" @click="includeTrack(item.track.id)">
                  + Incluir
                </button>
                <button
                  v-if="item.reason === 'manual-exclude'"
                  type="button"
                  class="more-btn"
                  title="Seguir regla de carpeta"
                  aria-label="Seguir regla de carpeta"
                  @click="resetTrackRule(item.track.id)"
                >
                  ↺
                </button>
              </div>
            </article>
            <p v-if="!excludedEvaluatedTracks.length" class="empty-state">
              No hay audios excluidos por carpeta ni manualmente.
            </p>
          </template>

          <template v-else-if="displayedTracks.length">
            <article
              v-for="track in displayedTracks"
              :key="track.id"
              class="track-row"
              :class="{ 'is-playing': state.currentTrackId === track.id }"
              @pointerdown="handlePointerDown(track, $event)"
              @pointermove="handlePointerMove"
              @pointerup="handlePointerUp"
              @pointercancel="handlePointerUp"
              @contextmenu.prevent="openTrackMenu(track)"
              @click="handleTrackClick(track)"
            >
              <div class="track-art">
                <img v-if="track.coverUrl" :src="track.coverUrl" alt="" class="track-art__img" />
                <span v-else>{{ track.title.slice(0, 2).toUpperCase() }}</span>
              </div>
              <div class="track-info">
                <strong>{{ track.title }}</strong>
                <small>
                  {{ track.artist }} · {{ track.album }}
                  <span v-if="isManualIncluded(track.id)" class="manual-tag">· MANUAL</span>
                </small>
              </div>
              <div class="track-meta">
                <span class="time">{{ formatDuration(track.duration) }}</span>
                <span
                  v-if="state.currentTrackId === track.id && state.isPlaying"
                  class="eq-bars"
                  aria-hidden="true"
                >
                  <i /><i /><i /><i />
                </span>
                <span v-else-if="track.format" class="fmt-badge">{{ track.format.toUpperCase() }}</span>
              </div>
              <button
                type="button"
                class="more-btn"
                title="Opciones de pista"
                aria-label="Opciones de pista"
                @pointerdown.stop
                @click.stop="openTrackMenu(track)"
              >
                ⋮
              </button>
            </article>
          </template>

              <p v-else class="empty-state">
            {{
              activeFilter === 'favorites'
                ? 'Todavía no tienes canciones favoritas. Márcalas con ♡ dentro del reproductor.'
                : 'No hay pistas que coincidan con el filtro actual.'
            }}
          </p>
        </main>
      </div>

      <Teleport to="body">
        <div v-if="selectedTrackForMenu" class="sheet-backdrop" @click="closeTrackMenu">
          <div class="action-sheet" role="dialog" aria-modal="true" @click.stop>
            <div class="action-sheet__head">
              <div class="track-art">
                <img
                  v-if="selectedTrackForMenu.coverUrl"
                  :src="selectedTrackForMenu.coverUrl"
                  alt=""
                  class="track-art__img"
                />
                <span v-else>{{ selectedTrackForMenu.title.slice(0, 2).toUpperCase() }}</span>
              </div>
              <div class="track-info">
                <strong>{{ selectedTrackForMenu.title }}</strong>
                <small>{{ selectedTrackForMenu.artist }} · {{ selectedTrackFolderLabel }}</small>
              </div>
            </div>

            <button type="button" class="sheet-btn" @click="toggleFavoriteSelected">
              <span>{{
                isFavorite(selectedTrackForMenu.id)
                  ? '♡ Quitar de favoritos'
                  : '♥ Agregar a favoritos'
              }}</span>
              <small>Guarda tus temas preferidos en la pestaña Favoritos</small>
            </button>

            <button type="button" class="sheet-btn" @click="addSelectedToQueue">
              <span>↳ Añadir a la cola (siguiente)</span>
              <small>Suena antes que las canciones recomendadas</small>
            </button>

            <button type="button" class="sheet-btn" @click="addSelectedToPlaylist">
              <span>+ Agregar a playlist</span>
              <small>Elige una playlist existente o crea una nueva</small>
            </button>

            <button type="button" class="sheet-btn" @click="editSelectedTrack">
              <span>✎ Editar información y portada</span>
              <small>Cambia el título, artista, álbum o imagen de portada</small>
            </button>

            <button
              type="button"
              class="sheet-btn"
              :disabled="searchingMetadataId === selectedTrackForMenu.id"
              @click="searchSelectedTrackMetadata"
            >
              <span>⌕ Buscar metadata y portada (BETA)</span>
              <small>{{ trackMetaSubtitle(selectedTrackForMenu.id) }}</small>
            </button>

            <button type="button" class="sheet-btn" @click="hideSelectedTrackOnly">
              <span>Ocultar solo este audio</span>
              <small>No volverá a salir en la lista principal</small>
            </button>

            <button type="button" class="sheet-btn is-danger" @click="hideSelectedTrackFolder">
              <span>Ocultar carpeta «{{ selectedTrackFolderLabel }}»</span>
              <small>Oculta {{ selectedTrackFolderCount }} audios similares de esta misma carpeta</small>
            </button>

            <button type="button" class="sheet-btn is-danger" @click="requestDeleteSelectedTrack">
              <span>🗑 Eliminar archivo del teléfono</span>
              <small>Borra permanentemente el archivo de audio</small>
            </button>

            <button type="button" class="sheet-btn is-cancel" @click="closeTrackMenu">
              Cancelar
            </button>
          </div>
        </div>
      </Teleport>

      <TrackEditModal :track="editingTrack" @close="editingTrack = null" />
      <PlaylistPickerModal :track="playlistTargetTrack" @close="playlistTargetTrack = null" />

      <Teleport to="body">
        <div v-if="trackPendingDelete" class="sheet-backdrop" @click="cancelDeleteTrack">
          <div class="action-sheet" role="dialog" aria-modal="true" @click.stop>
            <div class="action-sheet__head">
              <div class="track-info">
                <strong>¿Eliminar archivo permanentemente?</strong>
                <small>{{ trackPendingDelete.fileName }}</small>
              </div>
            </div>
            <p v-if="deleteError" class="delete-err">{{ deleteError }}</p>
            <button type="button" class="sheet-btn is-danger" @click="confirmDeleteTrack">
              <span>Sí, eliminar del teléfono</span>
              <small>Esta acción no se puede deshacer</small>
            </button>
            <button type="button" class="sheet-btn is-cancel" @click="cancelDeleteTrack">
              Cancelar
            </button>
          </div>
        </div>
      </Teleport>
    </ion-content>

    <BottomDock />
  </ion-page>
</template>

<style scoped>
.library-content {
  --background: var(--lace-bg);
  --color: var(--lace-ink);
}

.library-page {
  width: 100%;
  max-width: 100%;
  min-height: 100%;
  box-sizing: border-box;
  overflow-x: hidden;
  padding: calc(12px + env(safe-area-inset-top, 0px)) 12px 18px;
  background: var(--lace-bg);
  color: var(--lace-ink);
}

.topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
}

.topbar__left,
.topbar__right {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.topbar__right.is-full {
  width: 100%;
  justify-content: space-between;
}

.toast-banner {
  margin: 0 0 8px;
  padding: 7px 10px;
  border: 1px solid var(--lace-accent);
  border-radius: var(--lace-radius-chip);
  background: var(--lace-accent-soft);
  color: var(--lace-accent);
  font-family: var(--lace-font-mono);
  font-size: 0.72rem;
  text-align: center;
}

.delete-err {
  margin: 0;
  color: var(--lace-accent-rose);
  font-size: 0.78rem;
}

.topbar__title {
  margin: 0;
  font-family: var(--lace-font-ui);
  font-size: 1rem;
  letter-spacing: 0.06em;
}

.badge-btn,
.icon-btn,
.chip,
.more-btn,
.include-btn {
  border: 1px solid var(--lace-border);
  background: var(--lace-surface);
  color: var(--lace-ink);
  border-radius: var(--lace-radius-chip);
  font-family: var(--lace-font-mono);
  font-size: 0.72rem;
  cursor: pointer;
}

.badge-btn {
  padding: 5px 8px;
  border-color: var(--lace-accent);
  color: var(--lace-accent);
  white-space: nowrap;
}

.icon-btn {
  width: 30px;
  height: 30px;
  flex-shrink: 0;
}

.search-wrap {
  position: relative;
  margin-bottom: 10px;
}

.search-input {
  width: 100%;
  box-sizing: border-box;
  padding: 9px 12px;
  border-radius: var(--lace-radius-chip);
  border: 1px solid var(--lace-border);
  background: var(--lace-surface);
  color: var(--lace-ink);
  font-family: var(--lace-font-ui);
}

.search-input.is-clearable {
  padding-right: 40px;
}

.search-clear {
  position: absolute;
  top: 50%;
  right: 4px;
  transform: translateY(-50%);
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: var(--lace-radius-chip);
  background: transparent;
  color: var(--lace-ink-muted);
  font-family: var(--lace-font-mono);
  font-size: 1.15rem;
  font-weight: 700;
  display: grid;
  place-items: center;
  cursor: pointer;
}

.chips-row {
  display: flex;
  gap: 6px;
  overflow-x: auto;
  padding-bottom: 8px;
  margin-bottom: 8px;
  max-width: 100%;
}

.chip {
  padding: 5px 9px;
  white-space: nowrap;
  flex-shrink: 0;
}

.chip.is-active {
  background: var(--lace-accent);
  border-color: var(--lace-accent);
  color: var(--lace-bg);
  font-weight: 700;
}

.pl-create-row,
.pl-toolbar {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
}

.pl-toolbar__title {
  flex: 1 1 0%;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.track-list {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
  width: 100%;
  max-width: 100%;
  box-sizing: border-box;
}

.track-row {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  min-height: 66px;
  box-sizing: border-box;
  overflow: hidden;
  padding: 10px 10px 10px 6px;
  background: var(--lace-surface);
  border: 1px solid var(--lace-border-soft);
  border-radius: var(--lace-radius-card);
  cursor: pointer;
  user-select: none;
  -webkit-user-select: none;
}

.track-row.is-playing {
  border-color: var(--lace-active-frame);
  box-shadow: inset 0 0 0 1px var(--lace-active-frame), 0 0 12px var(--lace-accent-soft);
  background: linear-gradient(90deg, var(--lace-accent-soft) 0%, var(--lace-surface) 100%);
}

.track-row.is-excluded {
  opacity: 0.92;
  border-style: dashed;
  cursor: default;
}

.fav-btn {
  width: 34px;
  height: 40px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--lace-ink-muted);
  font-size: 1.15rem;
  line-height: 1;
  display: grid;
  place-items: center;
  cursor: pointer;
  flex-shrink: 0;
}

.fav-btn.is-fav {
  color: var(--lace-accent-rose);
}

.track-art {
  width: 48px;
  height: 48px;
  border: 1px solid var(--lace-border);
  border-radius: 4px;
  background: var(--lace-surface-alt);
  display: grid;
  place-items: center;
  font-family: var(--lace-font-mono);
  font-size: 0.8rem;
  font-weight: 700;
  overflow: hidden;
  flex-shrink: 0;
}

.track-art__img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.track-info {
  flex: 1 1 0%;
  min-width: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.track-info strong,
.track-info small {
  display: block;
  width: 100%;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.track-info small {
  color: var(--lace-ink-muted);
  font-size: 0.73rem;
}

.manual-tag {
  color: var(--lace-accent);
  font-family: var(--lace-font-mono);
  font-size: 0.65rem;
}

.track-meta {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 3px;
  font-family: var(--lace-font-mono);
  font-size: 0.69rem;
  flex-shrink: 0;
}

.fmt-badge {
  padding: 1px 5px;
  border: 1px solid var(--lace-border);
  border-radius: 3px;
  color: var(--lace-ink-muted);
}

.eq-bars {
  display: inline-flex;
  align-items: flex-end;
  gap: 2px;
  height: 12px;
}

.eq-bars i {
  display: block;
  width: 3px;
  height: 100%;
  background: var(--lace-accent);
  animation: eqPulse 0.7s infinite alternate;
}

.eq-bars i:nth-child(2) {
  animation-delay: 0.15s;
}

.eq-bars i:nth-child(3) {
  animation-delay: 0.3s;
}

.eq-bars i:nth-child(4) {
  animation-delay: 0.45s;
}

@keyframes eqPulse {
  from {
    transform: scaleY(0.25);
  }
  to {
    transform: scaleY(1);
  }
}

.row-actions {
  display: flex;
  gap: 6px;
  flex-shrink: 0;
}

.include-btn {
  padding: 6px 9px;
  border-color: var(--lace-accent);
  color: var(--lace-accent);
  white-space: nowrap;
}

.include-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.more-btn {
  width: 34px;
  height: 40px;
  padding: 0;
  display: grid;
  place-items: center;
  flex-shrink: 0;
  border-color: transparent;
  background: transparent;
  font-size: 1.15rem;
  color: var(--lace-ink-muted);
}

.empty-state {
  margin: 24px 0;
  text-align: center;
  color: var(--lace-ink-muted);
  font-size: 0.84rem;
}

.sheet-backdrop {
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

.action-sheet {
  width: 100%;
  max-width: 420px;
  max-height: 82vh;
  overflow-y: auto;
  min-width: 0;
  margin: 0 auto;
  box-sizing: border-box;
  background: var(--lace-surface);
  border: 1.5px solid var(--lace-active-frame);
  border-radius: var(--lace-radius-card);
  padding: 12px;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
  box-shadow: 0 0 24px rgba(0, 0, 0, 0.55);
}

.action-sheet__head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--lace-border-soft);
}

.sheet-btn {
  width: 100%;
  text-align: left;
  padding: 10px 12px;
  border: 1px solid var(--lace-border);
  border-radius: var(--lace-radius-chip);
  background: var(--lace-surface-alt);
  color: var(--lace-ink);
  display: grid;
  gap: 2px;
  font-family: var(--lace-font-ui);
  font-size: 0.86rem;
  cursor: pointer;
}

.sheet-btn:disabled {
  opacity: 0.55;
  cursor: wait;
}

.sheet-btn small {
  font-size: 0.72rem;
  color: var(--lace-ink-muted);
}

.sheet-btn.is-danger {
  border-color: var(--lace-accent-rose);
  color: var(--lace-accent-rose);
}

.sheet-btn.is-cancel {
  text-align: center;
  background: transparent;
  font-family: var(--lace-font-mono);
  font-size: 0.76rem;
}
</style>
