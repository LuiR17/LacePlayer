<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';

import type { LyricLine, LyricsSource } from '@/services/lyricsService';
import type { Track } from '@/types/music';

const props = defineProps<{
  open: boolean;
  track: Track | null;
  lines: LyricLine[];
  activeIndex: number;
  synced: boolean;
  loading: boolean;
  source: LyricsSource;
  currentTime: number;
  isPlaying: boolean;
  offsetSeconds: number;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'retry'): void;
  (e: 'seek', seconds: number): void;
  (e: 'offset-change', offsetSeconds: number): void;
  (e: 'toggle-play'): void;
  (e: 'prev'): void;
  (e: 'next'): void;
}>();

const scrollContainer = ref<HTMLElement | null>(null);
const segments = 24;

const filledSegments = computed(() => {
  const duration = props.track?.duration || 1;
  return Math.round((props.currentTime / duration) * segments);
});

const sourceLabel = computed(() => {
  switch (props.source) {
    case 'lrc':
      return 'LRC LOCAL';
    case 'cache':
      return 'OFFLINE';
    case 'lrclib':
      return 'LRCLIB';
    default:
      return 'SIN LETRA';
  }
});

watch(
  () => [props.open, props.activeIndex],
  async ([isOpen]) => {
    if (!isOpen || !props.synced) return;
    await nextTick();
    scrollContainer.value
      ?.querySelector('.lyric-line.activa')
      ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  },
);

function handleLineClick(line: LyricLine) {
  if (props.synced && line.tiempo >= 0) {
    emit('seek', line.tiempo);
  }
}

function handleSegmentSeek(index: number) {
  const duration = props.track?.duration || 0;
  emit('seek', ((index + 1) / segments) * duration);
}

function formatTime(sec: number) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function adjustOffset(delta: number) {
  emit('offset-change', Math.round((props.offsetSeconds + delta) * 10) / 10);
}

const formattedOffset = computed(() => {
  const v = props.offsetSeconds;
  if (v === 0) return '0.0s';
  return `${v > 0 ? '+' : ''}${v.toFixed(1)}s`;
});
</script>

<template>
  <Teleport to="body">
    <div v-if="open && track" class="lyrics-overlay" role="dialog" aria-modal="true">
      <header class="lyrics-header">
        <button type="button" class="hdr-btn" aria-label="Cerrar letra" @click="emit('close')">
          ▾
        </button>
        <div class="hdr-meta">
          <strong>{{ track.title }}</strong>
          <small>{{ track.artist }} · {{ sourceLabel }}</small>
        </div>
        <button
          type="button"
          class="hdr-btn"
          :disabled="loading"
          aria-label="Volver a buscar letra"
          @click="emit('retry')"
        >
          ↻
        </button>
      </header>

      <main ref="scrollContainer" class="lyrics-body">
        <p v-if="loading" class="lyrics-state">Buscando letra sincronizada...</p>

        <div v-else-if="lines.length" class="lyrics-lines" :class="{ 'is-plain': !synced }">
          <p
            v-for="(line, i) in lines"
            :key="`${line.tiempo}-${i}`"
            class="lyric-line"
            :class="{
              activa: synced && i === activeIndex,
              pasada: synced && i < activeIndex,
            }"
            @click="handleLineClick(line)"
          >
            {{ line.texto || '♪' }}
          </p>
        </div>

        <div v-else class="lyrics-empty">
          <p>No se encontró letra para esta canción.</p>
          <small>
            Puedes intentar buscar de nuevo o colocar un archivo <code>.lrc</code> con el mismo
            nombre en la carpeta de la canción.
          </small>
          <button type="button" class="retry-btn" @click="emit('retry')">↻ Reintentar búsqueda</button>
        </div>
      </main>

      <footer class="lyrics-controls">
        <div v-if="synced && lines.length" class="offset-row">
          <span class="offset-label">SYNC</span>
          <div class="offset-btns">
            <button type="button" class="offset-btn" @click="adjustOffset(-0.5)">−0.5s</button>
            <button
              type="button"
              class="offset-btn is-value"
              :class="{ 'is-shifted': offsetSeconds !== 0 }"
              @click="emit('offset-change', 0)"
            >
              {{ formattedOffset }}
            </button>
            <button type="button" class="offset-btn" @click="adjustOffset(0.5)">+0.5s</button>
          </div>
        </div>
        <div class="seg-bar">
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
          <span>{{ formatTime(currentTime) }}</span>
          <span>{{ formatTime(track.duration) }}</span>
        </div>
        <div class="btn-row">
          <button type="button" class="ctrl-btn" aria-label="Anterior" @click="emit('prev')">|◀</button>
          <button type="button" class="ctrl-btn is-primary" @click="emit('toggle-play')">
            {{ isPlaying ? '❚❚ PAUSA' : '▶ PLAY' }}
          </button>
          <button type="button" class="ctrl-btn" aria-label="Siguiente" @click="emit('next')">▶|</button>
        </div>
      </footer>
    </div>
  </Teleport>
</template>

<style scoped>
.lyrics-overlay {
  position: fixed;
  inset: 0;
  z-index: 10020;
  display: flex;
  flex-direction: column;
  background: linear-gradient(180deg, var(--lace-surface) 0%, var(--lace-bg) 100%);
  color: var(--lace-ink);
  padding: calc(12px + env(safe-area-inset-top, 0px)) 16px
    calc(14px + env(safe-area-inset-bottom, 0px));
  box-sizing: border-box;
}

.lyrics-header {
  display: flex;
  align-items: center;
  gap: 10px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--lace-border-soft);
  flex-shrink: 0;
}

.hdr-btn {
  width: 38px;
  height: 38px;
  border: 1px solid var(--lace-border);
  border-radius: var(--lace-radius-chip);
  background: var(--lace-surface-alt);
  color: var(--lace-ink);
  font-family: var(--lace-font-mono);
  font-size: 1rem;
  display: grid;
  place-items: center;
  cursor: pointer;
  flex-shrink: 0;
}

.hdr-btn:disabled {
  opacity: 0.5;
}

.hdr-meta {
  flex: 1 1 0%;
  min-width: 0;
  text-align: center;
  display: flex;
  flex-direction: column;
}

.hdr-meta strong,
.hdr-meta small {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.hdr-meta small {
  font-family: var(--lace-font-mono);
  font-size: 0.68rem;
  color: var(--lace-accent);
}

.lyrics-body {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 28px 6px 40vh;
  -webkit-overflow-scrolling: touch;
}

.lyrics-lines {
  display: grid;
  gap: 18px;
  max-width: 520px;
  margin: 0 auto;
}

.lyric-line {
  margin: 0;
  font-family: var(--lace-font-ui);
  font-size: 1.25rem;
  font-weight: 600;
  line-height: 1.38;
  color: var(--lace-ink-muted);
  opacity: 0.55;
  transition: color 0.2s ease, opacity 0.2s ease, transform 0.2s ease;
  cursor: pointer;
  transform-origin: left center;
}

.lyrics-lines.is-plain .lyric-line {
  opacity: 0.9;
  color: var(--lace-ink);
  font-size: 1.05rem;
  font-weight: 500;
  cursor: default;
}

.lyric-line.pasada {
  opacity: 0.38;
}

.lyric-line.activa {
  color: var(--lace-accent);
  opacity: 1;
  font-weight: 800;
  font-size: 1.48rem;
  text-shadow: 0 0 18px var(--lace-accent-soft);
}

.lyrics-state,
.lyrics-empty {
  text-align: center;
  color: var(--lace-ink-muted);
  padding: 36px 12px;
  display: grid;
  gap: 10px;
  justify-items: center;
}

.lyrics-empty small {
  max-width: 300px;
  line-height: 1.45;
}

.retry-btn {
  padding: 9px 14px;
  border: 1.5px solid var(--lace-accent);
  border-radius: var(--lace-radius-chip);
  background: var(--lace-surface);
  color: var(--lace-accent);
  font-family: var(--lace-font-mono);
  font-size: 0.76rem;
  cursor: pointer;
}

.lyrics-controls {
  flex-shrink: 0;
  padding-top: 10px;
  border-top: 1px solid var(--lace-border-soft);
  display: grid;
  gap: 8px;
}

.offset-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.offset-label {
  font-family: var(--lace-font-mono);
  font-size: 0.66rem;
  letter-spacing: 0.08em;
  color: var(--lace-ink-muted);
}

.offset-btns {
  display: flex;
  gap: 6px;
}

.offset-btn {
  padding: 4px 8px;
  border: 1px solid var(--lace-border);
  border-radius: var(--lace-radius-chip);
  background: var(--lace-surface-alt);
  color: var(--lace-ink);
  font-family: var(--lace-font-mono);
  font-size: 0.68rem;
  cursor: pointer;
}

.offset-btn.is-value {
  min-width: 52px;
  text-align: center;
}

.offset-btn.is-shifted {
  border-color: var(--lace-accent);
  color: var(--lace-accent);
  font-weight: 700;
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
  font-family: var(--lace-font-mono);
  font-size: 0.7rem;
  color: var(--lace-ink-muted);
}

.btn-row {
  display: grid;
  grid-template-columns: 52px minmax(0, 1fr) 52px;
  gap: 8px;
}

.ctrl-btn {
  height: 46px;
  border: 1.5px solid var(--lace-border);
  border-radius: var(--lace-radius-chip);
  background: var(--lace-surface);
  color: var(--lace-ink);
  font-family: var(--lace-font-mono);
  font-size: 0.82rem;
  font-weight: 700;
  cursor: pointer;
}

.ctrl-btn.is-primary {
  background: var(--lace-accent);
  border-color: var(--lace-accent);
  color: var(--lace-bg);
}
</style>
