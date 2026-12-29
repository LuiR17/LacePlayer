<script setup lang="ts">
import { ref } from 'vue';

import { useLibraryStore } from '@/stores/useLibraryStore';
import type { Track } from '@/types/music';

const props = defineProps<{
  track: Track | null;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
}>();

const { settings, createPlaylist, addTrackToPlaylist, removeTrackFromPlaylist } = useLibraryStore();

const newPlaylistName = ref('');

function isInPlaylist(playlistId: string): boolean {
  if (!props.track) return false;
  const pl = settings.value.playlists.find((p) => p.id === playlistId);
  return Boolean(pl && pl.trackIds.includes(props.track.id));
}

function toggleTrackInPlaylist(playlistId: string) {
  if (!props.track) return;
  if (isInPlaylist(playlistId)) {
    removeTrackFromPlaylist(playlistId, props.track.id);
  } else {
    addTrackToPlaylist(playlistId, props.track.id);
  }
}

function handleCreateAndAdd() {
  if (!props.track) return;
  const created = createPlaylist(newPlaylistName.value);
  if (!created) return;
  addTrackToPlaylist(created.id, props.track.id);
  newPlaylistName.value = '';
}
</script>

<template>
  <Teleport to="body">
    <div v-if="track" class="pl-backdrop" @click="emit('close')">
      <div class="pl-modal" role="dialog" aria-modal="true" @click.stop>
        <header class="pl-head">
          <div>
            <h3>AGREGAR A PLAYLIST</h3>
            <small>{{ track.title }}</small>
          </div>
          <button type="button" class="pl-close" aria-label="Cerrar" @click="emit('close')">×</button>
        </header>

        <div class="pl-create">
          <input
            v-model="newPlaylistName"
            type="text"
            placeholder="Nueva playlist..."
            @keyup.enter="handleCreateAndAdd"
          />
          <button type="button" class="pl-btn is-primary" @click="handleCreateAndAdd">
            + Crear
          </button>
        </div>

        <ul v-if="settings.playlists.length" class="pl-list">
          <li
            v-for="pl in settings.playlists"
            :key="pl.id"
            class="pl-item"
            :class="{ 'is-added': isInPlaylist(pl.id) }"
            @click="toggleTrackInPlaylist(pl.id)"
          >
            <div class="pl-item__meta">
              <strong>{{ pl.name }}</strong>
              <small>{{ pl.trackIds.length }} canciones</small>
            </div>
            <span class="pl-check">{{ isInPlaylist(pl.id) ? '✓' : '+' }}</span>
          </li>
        </ul>
        <p v-else class="pl-empty">Aún no tienes playlists. Crea la primera arriba.</p>

        <button type="button" class="pl-btn is-full" @click="emit('close')">Listo</button>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.pl-backdrop {
  position: fixed;
  inset: 0;
  z-index: 10010;
  background: rgba(8, 12, 16, 0.78);
  display: grid;
  align-items: end;
  padding: 12px 12px calc(16px + env(safe-area-inset-bottom, 0px));
  box-sizing: border-box;
  color: var(--lace-ink);
}

.pl-modal {
  width: 100%;
  max-width: 420px;
  max-height: 70vh;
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
  box-shadow: 0 0 28px rgba(0, 0, 0, 0.55);
}

.pl-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 8px;
}

.pl-head h3 {
  margin: 0;
  font-family: var(--lace-font-mono);
  font-size: 0.78rem;
  letter-spacing: 0.08em;
}

.pl-head small {
  display: block;
  margin-top: 2px;
  font-size: 0.74rem;
  color: var(--lace-ink-muted);
}

.pl-close {
  width: 30px;
  height: 30px;
  border: 1px solid var(--lace-border);
  border-radius: var(--lace-radius-chip);
  background: var(--lace-surface-alt);
  color: var(--lace-ink);
  cursor: pointer;
  flex-shrink: 0;
}

.pl-create {
  display: flex;
  gap: 6px;
}

.pl-create input {
  flex: 1 1 0%;
  min-width: 0;
  padding: 8px 10px;
  border: 1px solid var(--lace-border);
  border-radius: var(--lace-radius-chip);
  background: var(--lace-bg);
  color: var(--lace-ink);
  font-family: var(--lace-font-ui);
  font-size: 0.84rem;
}

.pl-list {
  list-style: none;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 6px;
}

.pl-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 11px;
  background: var(--lace-surface-alt);
  border: 1px solid var(--lace-border-soft);
  border-radius: var(--lace-radius-chip);
  cursor: pointer;
}

.pl-item.is-added {
  border-color: var(--lace-accent);
  background: var(--lace-accent-soft);
}

.pl-item__meta {
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.pl-item__meta strong {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 0.86rem;
}

.pl-item__meta small {
  font-family: var(--lace-font-mono);
  font-size: 0.68rem;
  color: var(--lace-ink-muted);
}

.pl-check {
  font-family: var(--lace-font-mono);
  font-weight: 700;
  color: var(--lace-accent);
  flex-shrink: 0;
}

.pl-empty {
  margin: 12px 0;
  text-align: center;
  font-size: 0.8rem;
  color: var(--lace-ink-muted);
}

.pl-btn {
  padding: 8px 12px;
  border: 1px solid var(--lace-border);
  border-radius: var(--lace-radius-chip);
  background: var(--lace-surface-alt);
  color: var(--lace-ink);
  font-family: var(--lace-font-mono);
  font-size: 0.74rem;
  cursor: pointer;
  white-space: nowrap;
}

.pl-btn.is-primary {
  background: var(--lace-accent);
  border-color: var(--lace-accent);
  color: var(--lace-bg);
  font-weight: 700;
}

.pl-btn.is-full {
  width: 100%;
}
</style>
