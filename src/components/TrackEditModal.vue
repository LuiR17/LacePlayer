<script setup lang="ts">
import { ref, watch } from 'vue';

import { isAndroidNative } from '@/services/LibraryScanner';
import { useLibraryStore } from '@/stores/useLibraryStore';
import type { Track } from '@/types/music';

const props = defineProps<{
  track: Track | null;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'saved'): void;
}>();

const { settings, pickCoverImage, updateTrackMetadata, clearTrackMetadata } = useLibraryStore();

const title = ref('');
const artist = ref('');
const album = ref('');
const year = ref('');
const coverPath = ref<string | undefined>(undefined);
const coverUrl = ref<string | undefined>(undefined);
const statusMessage = ref('');
const webFileInput = ref<HTMLInputElement | null>(null);

watch(
  () => props.track,
  (track) => {
    statusMessage.value = '';
    if (!track) return;
    title.value = track.title;
    artist.value = track.artist;
    album.value = track.album;
    year.value = track.year ? String(track.year) : '';
    coverPath.value = track.coverPath;
    coverUrl.value = track.coverUrl;
  },
  { immediate: true },
);

const hasOverride = () => Boolean(props.track && settings.value.trackOverrides?.[props.track.id]);

async function handlePickCover() {
  if (!props.track) return;
  statusMessage.value = '';
  if (isAndroidNative()) {
    try {
      const result = await pickCoverImage(props.track.id);
      if (result.cancelled) return;
      coverPath.value = result.coverPath;
      coverUrl.value = result.coverUrl;
    } catch (error) {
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
    }
  };
  reader.readAsDataURL(file);
  input.value = '';
}

function handleRemoveCover() {
  coverPath.value = '';
  coverUrl.value = '';
}

function handleSave() {
  if (!props.track) return;
  const parsedYear = Number(year.value.trim());
  updateTrackMetadata(props.track.id, {
    title: title.value,
    artist: artist.value,
    album: album.value,
    year: Number.isFinite(parsedYear) && parsedYear > 0 ? parsedYear : undefined,
    coverPath: coverPath.value,
    coverUrl: coverUrl.value,
  });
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

        <label class="field">
          <span>Título</span>
          <input v-model="title" type="text" placeholder="Nombre de la canción" />
        </label>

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

        <p v-if="statusMessage" class="edit-error">{{ statusMessage }}</p>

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
  max-width: 400px;
  max-height: 86vh;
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
  width: 30px;
  height: 30px;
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
  width: 72px;
  height: 72px;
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

.hidden-file {
  display: none;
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

.edit-error {
  margin: 0;
  font-size: 0.74rem;
  color: var(--lace-accent-rose);
}
</style>
