<script setup lang="ts">
import { computed, ref, watch } from 'vue';

import { isAndroidNative } from '@/services/LibraryScanner';
import { limpiarTitulo } from '@/services/titleCleaner';
import { useLibraryStore } from '@/stores/useLibraryStore';
import type { CoverCandidate, Track } from '@/types/music';

const props = defineProps<{
  track: Track | null;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'saved'): void;
}>();

const {
  settings,
  allTracks,
  pickCoverImage,
  lookupTrackMetadata,
  applyCoverCandidate,
  updateTrackMetadata,
  getAlbumSiblingCount,
  clearTrackMetadata,
} = useLibraryStore();

const title = ref('');
const artist = ref('');
const album = ref('');
const year = ref('');
const coverPath = ref<string | undefined>(undefined);
const coverUrl = ref<string | undefined>(undefined);
const coverCandidates = ref<CoverCandidate[]>([]);
const brokenCandidateIds = ref<string[]>([]);
const selectedCandidateId = ref<string | null>(null);
const coverChangedManually = ref(false);
const applyCoverToAlbum = ref(true);
const isSearching = ref(false);
const isSavingCover = ref(false);
const statusMessage = ref('');
const statusKind = ref<'info' | 'error'>('info');
const webFileInput = ref<HTMLInputElement | null>(null);

const visibleCandidates = computed(() =>
  coverCandidates.value.filter((cand) => !brokenCandidateIds.value.includes(cand.id)),
);

const siblingCount = computed(() => {
  if (!props.track) return 0;
  return getAlbumSiblingCount(props.track.id, artist.value, album.value);
});

function markCandidateBroken(candidateId: string) {
  if (!brokenCandidateIds.value.includes(candidateId)) {
    brokenCandidateIds.value = [...brokenCandidateIds.value, candidateId];
  }
}

watch(
  () => props.track,
  (track) => {
    statusMessage.value = '';
    statusKind.value = 'info';
    selectedCandidateId.value = null;
    brokenCandidateIds.value = [];
    coverChangedManually.value = false;
    applyCoverToAlbum.value = true;
    if (!track) {
      coverCandidates.value = [];
      return;
    }
    title.value = track.title;
    artist.value = track.artist;
    album.value = track.album;
    year.value = track.year ? String(track.year) : '';
    coverPath.value = track.coverPath;
    coverUrl.value = track.coverUrl;
    coverCandidates.value = settings.value.trackOverrides?.[track.id]?.coverCandidates ?? [];
  },
  { immediate: true },
);

const hasOverride = () => Boolean(props.track && settings.value.trackOverrides?.[props.track.id]);

function handleCleanTitle() {
  const cleaned = limpiarTitulo(title.value);
  if (cleaned !== title.value) {
    title.value = cleaned;
    statusKind.value = 'info';
    statusMessage.value = 'Título limpiado con el diccionario local.';
  } else {
    statusKind.value = 'info';
    statusMessage.value = 'El título ya estaba limpio.';
  }
}

async function handleLookupMusicBrainz() {
  if (!props.track || isSearching.value) return;
  isSearching.value = true;
  statusKind.value = 'info';
  statusMessage.value = 'Buscando en MusicBrainz y Cover Art Archive...';
  try {
    const result = await lookupTrackMetadata(props.track.id, title.value, artist.value, {
      force: true,
    });
    if (!result.found) {
      statusKind.value = 'error';
      statusMessage.value = result.message;
      return;
    }

    const updated = allTracks.value.find((t) => t.id === props.track?.id);
    if (updated) {
      title.value = updated.title;
      artist.value = updated.artist;
      album.value = updated.album;
      year.value = updated.year ? String(updated.year) : '';
      coverPath.value = updated.coverPath;
      coverUrl.value = updated.coverUrl;
    }
    if (result.candidates) {
      coverCandidates.value = result.candidates;
      brokenCandidateIds.value = [];
      selectedCandidateId.value = result.candidates[0]?.id ?? null;
    }
    statusKind.value = 'info';
    statusMessage.value = result.message;
  } finally {
    isSearching.value = false;
  }
}

async function handleSelectCandidate(candidate: CoverCandidate) {
  if (!props.track || isSavingCover.value) return;
  isSavingCover.value = true;
  statusKind.value = 'info';
  statusMessage.value = `Descargando portada de «${candidate.album}»...`;
  try {
    const saved = await applyCoverCandidate(props.track.id, candidate, {
      applyCoverToAlbum: applyCoverToAlbum.value,
    });
    if (!saved.saved) {
      statusKind.value = 'error';
      statusMessage.value = saved.message || 'Este álbum no tiene portada disponible.';
      return;
    }
    coverPath.value = saved.coverPath;
    coverUrl.value = saved.coverUrl;
    coverChangedManually.value = true;
    album.value = candidate.album;
    if (candidate.year) year.value = String(candidate.year);
    selectedCandidateId.value = candidate.id;
    statusKind.value = 'info';
    statusMessage.value =
      applyCoverToAlbum.value && siblingCount.value > 0
        ? `Portada de «${candidate.album}» guardada y aplicada al álbum.`
        : `Portada de «${candidate.album}» guardada localmente.`;
  } finally {
    isSavingCover.value = false;
  }
}

async function handlePickCover() {
  if (!props.track) return;
  statusMessage.value = '';
  if (isAndroidNative()) {
    try {
      const result = await pickCoverImage(props.track.id);
      if (result.cancelled) return;
      coverPath.value = result.coverPath;
      coverUrl.value = result.coverUrl;
      coverChangedManually.value = true;
    } catch (error) {
      statusKind.value = 'error';
      statusMessage.value =
        error instanceof Error ? error.message : 'No se pudo cargar la imagen.';
    }
    return;
  }
  webFileInput.value?.click();
}

function handleWebFileChange(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    if (typeof reader.result === 'string') {
      coverUrl.value = reader.result;
      coverPath.value = undefined;
      coverChangedManually.value = true;
    }
  };
  reader.readAsDataURL(file);
  input.value = '';
}

function handleRemoveCover() {
  coverPath.value = '';
  coverUrl.value = '';
  coverChangedManually.value = true;
}

function handleSave() {
  if (!props.track) return;
  const parsedYear = Number(year.value.trim());
  const shouldApplyCover =
    applyCoverToAlbum.value && siblingCount.value > 0 && Boolean(coverPath.value || coverUrl.value);
  updateTrackMetadata(
    props.track.id,
    {
      title: title.value,
      artist: artist.value,
      album: album.value,
      year: Number.isFinite(parsedYear) && parsedYear > 0 ? parsedYear : undefined,
      coverPath: coverPath.value,
      coverUrl: coverUrl.value,
      coverCandidates: coverCandidates.value.length ? coverCandidates.value : undefined,
      manualEdited: true,
      manualCover: coverChangedManually.value || shouldApplyCover ? true : undefined,
    },
    { applyCoverToAlbum: applyCoverToAlbum.value },
  );
  emit('saved');
  emit('close');
}

function handleRestoreOriginal() {
  if (!props.track) return;
  clearTrackMetadata(props.track.id);
  emit('saved');
  emit('close');
}
</script>

<template>
  <Teleport to="body">
    <div v-if="track" class="edit-backdrop" @click="emit('close')">
      <div class="edit-modal" role="dialog" aria-modal="true" @click.stop>
        <header class="edit-head">
          <h3>EDITAR INFORMACIÓN</h3>
          <button type="button" class="edit-close" aria-label="Cerrar" @click="emit('close')">×</button>
        </header>

        <div class="cover-section">
          <div class="cover-preview">
            <img v-if="coverUrl" :src="coverUrl" alt="" class="cover-img" />
            <span v-else>{{ (title || track.title).slice(0, 2).toUpperCase() }}</span>
          </div>
          <div class="cover-actions">
            <button type="button" class="edit-btn is-accent" @click="handlePickCover">
              Cambiar portada
            </button>
            <small class="cover-local-note">
              Se guarda una copia local en la app (puedes borrar la imagen de tu galería).
            </small>
            <button
              type="button"
              class="edit-btn"
              :disabled="isSearching"
              @click="handleLookupMusicBrainz"
            >
              {{ isSearching ? 'Buscando...' : 'Buscar datos y portadas (BETA)' }}
            </button>
            <button
              v-if="coverUrl"
              type="button"
              class="edit-btn"
              @click="handleRemoveCover"
            >
              Quitar portada
            </button>
            <input
              ref="webFileInput"
              type="file"
              accept="image/*"
              class="hidden-file"
              @change="handleWebFileChange"
            />
          </div>
        </div>

        <label v-if="siblingCount > 0 && coverUrl" class="album-share-toggle">
          <input v-model="applyCoverToAlbum" type="checkbox" />
          <span>
            Aplicar esta portada también a las otras {{ siblingCount }} canciones de
            «{{ album || track.album }}»
          </span>
        </label>

        <div v-if="visibleCandidates.length > 0" class="candidates-block">
          <span class="candidates-label">
            Portadas disponibles ({{ visibleCandidates.length }}) — toca para elegir y guardar localmente
          </span>
          <div class="candidates-row">
            <button
              v-for="cand in visibleCandidates"
              :key="cand.id"
              type="button"
              class="cand-card"
              :class="{ 'is-selected': selectedCandidateId === cand.id }"
              :disabled="isSavingCover"
              @click="handleSelectCandidate(cand)"
            >
              <img
                :src="cand.url"
                :alt="cand.album"
                class="cand-img"
                loading="lazy"
                @error="markCandidateBroken(cand.id)"
              />
              <small>{{ cand.album }}</small>
              <small v-if="cand.year" class="cand-year">{{ cand.year }}</small>
            </button>
          </div>
        </div>

        <div class="title-row">
          <label class="field">
            <span>Título</span>
            <input v-model="title" type="text" placeholder="Nombre de la canción" />
          </label>
          <button
            type="button"
            class="edit-btn is-clean"
            title="Limpiar ruido del título"
            @click="handleCleanTitle"
          >
            Limpiar
          </button>
        </div>

        <label class="field">
          <span>Artista</span>
          <input v-model="artist" type="text" placeholder="Artista" />
        </label>

        <div class="field-row">
          <label class="field">
            <span>Álbum</span>
            <input v-model="album" type="text" placeholder="Álbum" />
          </label>
          <label class="field is-year">
            <span>Año</span>
            <input v-model="year" type="number" inputmode="numeric" placeholder="2026" />
          </label>
        </div>

        <p
          v-if="statusMessage"
          class="edit-status"
          :class="{ 'is-error': statusKind === 'error' }"
        >
          {{ statusMessage }}
        </p>

        <div class="edit-footer">
          <button
            v-if="hasOverride()"
            type="button"
            class="edit-btn is-danger"
            @click="handleRestoreOriginal"
          >
            Restaurar original
          </button>
          <button type="button" class="edit-btn" @click="emit('close')">Cancelar</button>
          <button type="button" class="edit-btn is-primary" @click="handleSave">Guardar</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.edit-backdrop {
  position: fixed;
  inset: 0;
  z-index: 10010;
  background: rgba(8, 12, 16, 0.78);
  display: grid;
  align-items: center;
  padding: 14px;
  box-sizing: border-box;
  color: var(--lace-ink);
}

.edit-modal {
  width: 100%;
  max-width: 410px;
  max-height: 88vh;
  margin: 0 auto;
  box-sizing: border-box;
  overflow-y: auto;
  background: var(--lace-surface);
  border: 1.5px solid var(--lace-active-frame);
  border-radius: var(--lace-radius-card);
  padding: 14px;
  display: grid;
  gap: 10px;
  box-shadow: 0 0 28px rgba(0, 0, 0, 0.55);
}

.edit-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.edit-head h3 {
  margin: 0;
  font-family: var(--lace-font-mono);
  font-size: 0.78rem;
  letter-spacing: 0.08em;
}

.edit-close {
  width: 34px;
  height: 34px;
  border: 1px solid var(--lace-border);
  border-radius: var(--lace-radius-chip);
  background: var(--lace-surface-alt);
  color: var(--lace-ink);
  cursor: pointer;
}

.cover-section {
  display: flex;
  align-items: center;
  gap: 12px;
}

.cover-preview {
  width: 78px;
  height: 78px;
  border: 1.5px solid var(--lace-active-frame);
  border-radius: 4px;
  background: var(--lace-surface-alt);
  display: grid;
  place-items: center;
  font-family: var(--lace-font-pixel);
  font-size: 1rem;
  color: var(--lace-accent);
  overflow: hidden;
  flex-shrink: 0;
}

.cover-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.cover-actions {
  display: grid;
  gap: 6px;
  flex: 1;
}

.cover-local-note {
  font-size: 0.68rem;
  line-height: 1.25;
  color: var(--lace-ink-muted);
}

.hidden-file {
  display: none;
}

.candidates-block {
  display: grid;
  gap: 6px;
}

.candidates-label {
  font-family: var(--lace-font-mono);
  font-size: 0.66rem;
  color: var(--lace-ink-muted);
}

.candidates-row {
  display: flex;
  gap: 8px;
  overflow-x: auto;
  padding-bottom: 4px;
}

.cand-card {
  width: 82px;
  flex-shrink: 0;
  padding: 4px;
  border: 1px solid var(--lace-border);
  border-radius: var(--lace-radius-chip);
  background: var(--lace-surface-alt);
  color: var(--lace-ink);
  display: grid;
  gap: 4px;
  cursor: pointer;
}

.cand-card.is-selected {
  border-color: var(--lace-accent);
  box-shadow: 0 0 0 1px var(--lace-accent);
}

.cand-img {
  width: 100%;
  aspect-ratio: 1 / 1;
  object-fit: cover;
  border-radius: 2px;
  background: var(--lace-bg);
}

.cand-card small {
  font-size: 0.62rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  text-align: center;
}

.cand-card .cand-year {
  color: var(--lace-ink-muted);
  font-family: var(--lace-font-mono);
  font-size: 0.58rem;
}

.album-share-toggle {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 7px 9px;
  border: 1px solid var(--lace-border-soft);
  border-radius: var(--lace-radius-chip);
  background: var(--lace-surface-alt);
  font-size: 0.72rem;
  line-height: 1.3;
  color: var(--lace-ink);
  cursor: pointer;
}

.album-share-toggle input {
  margin-top: 2px;
  accent-color: var(--lace-accent);
  flex-shrink: 0;
}

.title-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
  align-items: end;
}

.edit-btn.is-clean {
  height: 36px;
  padding: 0 10px;
}

.field {
  display: grid;
  gap: 4px;
  min-width: 0;
}

.field span {
  font-family: var(--lace-font-mono);
  font-size: 0.68rem;
  color: var(--lace-ink-muted);
}

.field input {
  width: 100%;
  box-sizing: border-box;
  padding: 8px 10px;
  border: 1px solid var(--lace-border);
  border-radius: var(--lace-radius-chip);
  background: var(--lace-bg);
  color: var(--lace-ink);
  font-family: var(--lace-font-ui);
  font-size: 0.85rem;
}

.field-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 88px;
  gap: 8px;
}

.edit-footer {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
  padding-top: 4px;
}

.edit-btn {
  padding: 8px 12px;
  border: 1px solid var(--lace-border);
  border-radius: var(--lace-radius-chip);
  background: var(--lace-surface-alt);
  color: var(--lace-ink);
  font-family: var(--lace-font-mono);
  font-size: 0.72rem;
  cursor: pointer;
}

.edit-btn:disabled {
  opacity: 0.55;
  cursor: wait;
}

.edit-btn.is-accent {
  border-color: var(--lace-accent);
  color: var(--lace-accent);
}

.edit-btn.is-primary {
  background: var(--lace-accent);
  border-color: var(--lace-accent);
  color: var(--lace-bg);
  font-weight: 700;
}

.edit-btn.is-danger {
  margin-right: auto;
  border-color: var(--lace-accent-rose);
  color: var(--lace-accent-rose);
}

.edit-status {
  margin: 0;
  font-size: 0.74rem;
  color: var(--lace-accent);
}

.edit-status.is-error {
  color: var(--lace-accent-rose);
}
</style>
