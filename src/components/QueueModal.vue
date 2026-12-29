<script setup lang="ts">
import { computed, ref } from 'vue';

import { useLibraryStore } from '@/stores/useLibraryStore';
import { usePlayerStore } from '@/stores/usePlayerStore';

const props = defineProps<{
  open: boolean;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
}>();

const { allTracks, visibleTracks } = useLibraryStore();
const { state, manualQueueIds, playHistory, currentTrack, playTrack, reorderUpcomingQueue } =
  usePlayerStore();

const draggingTrackId = ref<string | null>(null);
const dragOffsetY = ref(0);
const listRef = ref<HTMLElement | null>(null);
let activePointerId: number | null = null;
let dragStartY = 0;

const activeTrack = computed(() => currentTrack.value ?? visibleTracks.value[0] ?? null);

const effectiveQueueIds = computed(() => {
  if (state.value.queue.length) return state.value.queue;
  return visibleTracks.value.map((t) => t.id);
});

const historyTracks = computed(() => {
  if (!playHistory.value.length) return [];
  const byId = new Map(allTracks.value.map((t) => [t.id, t]));
  return playHistory.value
    .map((id, idx) => {
      const track = byId.get(id);
      return track ? { track, key: `${id}-hist-${idx}` } : null;
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item));
});

const upcomingEntries = computed(() => {
  const ids = effectiveQueueIds.value;
  if (!ids.length) return [];

  const byId = new Map(allTracks.value.map((t) => [t.id, t]));
  const currentId = activeTrack.value?.id ?? state.value.currentTrackId;
  const currentPos = currentId ? ids.indexOf(currentId) : -1;
  const manualSet = new Set(manualQueueIds.value);

  const upcomingIds = currentPos >= 0 ? ids.slice(currentPos + 1) : ids;

  return upcomingIds
    .map((id, idx) => {
      const track = byId.get(id);
      if (!track) return null;
      return {
        track,
        order: idx + 1,
        isManual: manualSet.has(id),
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));
});

function selectQueueTrack(trackId: string) {
  if (draggingTrackId.value) return;
  playTrack(trackId);
  emit('close');
}

function handleDragStart(trackId: string, event: PointerEvent) {
  event.stopPropagation();
  event.preventDefault();
  draggingTrackId.value = trackId;
  dragStartY = event.clientY;
  dragOffsetY.value = 0;
  activePointerId = event.pointerId;
  const target = event.currentTarget as HTMLElement | null;
  target?.setPointerCapture?.(event.pointerId);
}

function handleDragMove(event: PointerEvent) {
  const draggedId = draggingTrackId.value;
  if (!draggedId || activePointerId !== event.pointerId) return;
  event.preventDefault();

  dragOffsetY.value = event.clientY - dragStartY;

  const listEl = listRef.value;
  if (!listEl) return;
  const rows = Array.from(listEl.querySelectorAll('li[data-track-id]')) as HTMLElement[];
  const draggedIdx = rows.findIndex((el) => el.dataset.trackId === draggedId);
  if (draggedIdx < 0) return;

  const draggedEl = rows[draggedIdx];
  const draggedRect = draggedEl.getBoundingClientRect();
  const draggedCenterY = draggedRect.top + draggedRect.height / 2;

  // Intercambiar en vivo al cruzar el centro de una fila vecina
  if (draggedIdx > 0) {
    const prevEl = rows[draggedIdx - 1];
    const prevRect = prevEl.getBoundingClientRect();
    const prevCenterY = prevRect.top + prevRect.height / 2;
    const prevId = prevEl.dataset.trackId;
    if (prevId && draggedCenterY < prevCenterY) {
      const shift = prevEl.offsetTop - draggedEl.offsetTop;
      dragStartY += shift;
      dragOffsetY.value = event.clientY - dragStartY;
      reorderUpcomingQueue(draggedId, prevId);
      return;
    }
  }

  if (draggedIdx < rows.length - 1) {
    const nextEl = rows[draggedIdx + 1];
    const nextRect = nextEl.getBoundingClientRect();
    const nextCenterY = nextRect.top + nextRect.height / 2;
    const nextId = nextEl.dataset.trackId;
    if (nextId && draggedCenterY > nextCenterY) {
      const shift = nextEl.offsetTop - draggedEl.offsetTop;
      dragStartY += shift;
      dragOffsetY.value = event.clientY - dragStartY;
      reorderUpcomingQueue(draggedId, nextId);
    }
  }
}

function handleDragEnd(event: PointerEvent) {
  if (!draggingTrackId.value || activePointerId !== event.pointerId) return;

  const target = event.currentTarget as HTMLElement | null;
  try {
    target?.releasePointerCapture?.(event.pointerId);
  } catch {
    // Ignorar si ya fue liberado
  }

  draggingTrackId.value = null;
  dragOffsetY.value = 0;
  activePointerId = null;
}

function getDragStyle(trackId: string) {
  if (draggingTrackId.value !== trackId) return undefined;
  return {
    transform: `translateY(${dragOffsetY.value}px) scale(1.02)`,
  };
}

function formatTime(sec: number) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
</script>

<template>
  <Teleport to="body">
    <div v-if="props.open" class="queue-backdrop" @click="emit('close')">
      <div class="queue-modal" role="dialog" aria-modal="true" @click.stop>
        <header class="queue-modal__head">
          <div>
            <h3>COLA DE REPRODUCCIÓN</h3>
            <small class="queue-sub">
              {{
                state.shuffle
                  ? `Modo azar · ${upcomingEntries.length} siguientes · arrastra ≡`
                  : `${upcomingEntries.length} siguientes · arrastra ≡ para ordenar`
              }}
            </small>
          </div>
          <button type="button" class="queue-close" aria-label="Cerrar cola" @click="emit('close')">
            ×
          </button>
        </header>

        <div class="queue-scroll">
          <div v-if="historyTracks.length" class="queue-section">
            <p class="queue-section__label">ANTERIORES ({{ historyTracks.length }})</p>
            <div class="queue-prev-list">
              <div
                v-for="item in historyTracks"
                :key="item.key"
                class="queue-prev"
                @click="selectQueueTrack(item.track.id)"
              >
                <span class="q-badge">ANT</span>
                <div class="q-art">
                  <img
                    v-if="item.track.coverUrl"
                    :src="item.track.coverUrl"
                    alt=""
                    class="q-art__img"
                  />
                  <span v-else>{{ item.track.title.slice(0, 2).toUpperCase() }}</span>
                </div>
                <div class="q-meta">
                  <span class="q-title">{{ item.track.title }}</span>
                  <small class="q-artist">{{ item.track.artist }}</small>
                </div>
                <span class="q-time">{{ formatTime(item.track.duration) }}</span>
              </div>
            </div>
          </div>

          <div v-if="activeTrack" class="queue-section">
            <p class="queue-section__label">REPRODUCIENDO AHORA</p>
            <div class="queue-now">
              <span class="q-badge is-now">▶</span>
              <div class="q-art">
                <img
                  v-if="activeTrack.coverUrl"
                  :src="activeTrack.coverUrl"
                  alt=""
                  class="q-art__img"
                />
                <span v-else>{{ activeTrack.title.slice(0, 2).toUpperCase() }}</span>
              </div>
              <div class="q-meta">
                <span class="q-title">{{ activeTrack.title }}</span>
                <small class="q-artist">{{ activeTrack.artist }}</small>
              </div>
              <span class="q-time">{{ formatTime(activeTrack.duration) }}</span>
            </div>
          </div>

          <div class="queue-section">
            <p class="queue-section__label">SIGUIENTES ({{ upcomingEntries.length }})</p>
            <ul v-if="upcomingEntries.length" ref="listRef" class="queue-list">
              <li
                v-for="entry in upcomingEntries"
                :key="entry.track.id"
                :data-track-id="entry.track.id"
                :class="{
                  'is-manual': entry.isManual,
                  'is-dragging': draggingTrackId === entry.track.id,
                }"
                :style="getDragStyle(entry.track.id)"
                @click="selectQueueTrack(entry.track.id)"
              >
                <button
                  type="button"
                  class="q-handle"
                  aria-label="Arrastrar para reordenar"
                  @click.stop
                  @pointerdown="handleDragStart(entry.track.id, $event)"
                  @pointermove="handleDragMove"
                  @pointerup="handleDragEnd"
                  @pointercancel="handleDragEnd"
                >
                  ≡
                </button>
                <span class="q-badge" :class="{ 'is-manual': entry.isManual }">
                  {{ entry.isManual ? 'COLA' : `+${entry.order}` }}
                </span>
                <div class="q-art">
                  <img
                    v-if="entry.track.coverUrl"
                    :src="entry.track.coverUrl"
                    alt=""
                    class="q-art__img"
                  />
                  <span v-else>{{ entry.track.title.slice(0, 2).toUpperCase() }}</span>
                </div>
                <div class="q-meta">
                  <span class="q-title">{{ entry.track.title }}</span>
                  <small class="q-artist">{{ entry.track.artist }}</small>
                </div>
                <span class="q-time">{{ formatTime(entry.track.duration) }}</span>
              </li>
            </ul>

            <p v-else class="queue-empty">
              No hay más canciones después de la actual.
            </p>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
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
  max-height: 78vh;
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
  font-size: 0.7rem;
  color: var(--lace-ink-muted);
}

.queue-close {
  width: 40px;
  height: 40px;
  padding: 0;
  border: 1px solid var(--lace-border);
  border-radius: var(--lace-radius-chip);
  background: var(--lace-surface-alt);
  color: var(--lace-ink);
  display: grid;
  place-items: center;
  font-size: 1.2rem;
  flex-shrink: 0;
  cursor: pointer;
}

.queue-scroll {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  display: grid;
  gap: 12px;
  align-content: start;
}

.queue-section {
  display: grid;
  gap: 6px;
}

.queue-section__label {
  margin: 0;
  font-family: var(--lace-font-mono);
  font-size: 0.64rem;
  letter-spacing: 0.08em;
  color: var(--lace-ink-muted);
}

.queue-prev-list {
  display: grid;
  gap: 6px;
}

.queue-prev {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-width: 0;
  min-height: 54px;
  box-sizing: border-box;
  padding: 8px 11px;
  border: 1px solid var(--lace-border-soft);
  border-radius: var(--lace-radius-card);
  background: var(--lace-surface-alt);
  opacity: 0.72;
  cursor: pointer;
}

.queue-now {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  min-width: 0;
  min-height: 60px;
  box-sizing: border-box;
  padding: 9px 11px;
  border: 1.5px solid var(--lace-accent);
  border-radius: var(--lace-radius-card);
  background: linear-gradient(90deg, var(--lace-accent-soft) 0%, var(--lace-surface-alt) 100%);
}

.queue-list {
  list-style: none;
  margin: 0;
  padding: 0;
  width: 100%;
  max-width: 100%;
  box-sizing: border-box;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
}

.queue-list li {
  position: relative;
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  max-width: 100%;
  min-width: 0;
  min-height: 62px;
  box-sizing: border-box;
  overflow: hidden;
  padding: 8px 10px 8px 4px;
  background: var(--lace-surface-alt);
  border: 1px solid var(--lace-border-soft);
  border-radius: var(--lace-radius-card);
  cursor: pointer;
  user-select: none;
  -webkit-user-select: none;
  will-change: transform;
}

.queue-list li.is-manual {
  border-color: var(--lace-accent);
  border-style: dashed;
}

.queue-list li.is-dragging {
  z-index: 20;
  border-color: var(--lace-accent);
  background: var(--lace-surface);
  box-shadow: 0 10px 24px rgba(0, 0, 0, 0.45), 0 0 0 1px var(--lace-accent);
}

.q-handle {
  width: 38px;
  height: 46px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--lace-ink-muted);
  font-size: 1.3rem;
  display: grid;
  place-items: center;
  flex-shrink: 0;
  touch-action: none;
  cursor: grab;
}

.q-handle:active {
  color: var(--lace-accent);
  cursor: grabbing;
}

.q-badge {
  min-width: 30px;
  text-align: center;
  font-family: var(--lace-font-mono);
  font-size: 0.64rem;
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
  font-size: 0.7rem;
  color: var(--lace-ink-muted);
  flex-shrink: 0;
}

.queue-empty {
  margin: 12px 0;
  text-align: center;
  font-size: 0.82rem;
  color: var(--lace-ink-muted);
}
</style>
