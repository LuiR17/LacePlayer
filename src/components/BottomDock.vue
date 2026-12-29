<script setup lang="ts">
import { IonFooter } from '@ionic/vue';
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';

import QueueModal from '@/components/QueueModal.vue';
import { useLibraryStore } from '@/stores/useLibraryStore';
import { usePlayerStore } from '@/stores/usePlayerStore';

const route = useRoute();
const router = useRouter();
const { resetLibraryView } = useLibraryStore();
const { currentTrack, state, togglePlay } = usePlayerStore();

const showQueue = ref(false);

const activeTab = computed<'library' | 'player' | 'settings'>(() => {
  if (route.path.startsWith('/player')) return 'player';
  if (route.path.startsWith('/settings')) return 'settings';
  return 'library';
});

function navigateTo(target: string) {
  if (route.path === target) return;
  router.replace(target).catch(() => {
    // Ignorar navegación redundante o cancelada
  });
}

function handleMusicTabClick() {
  resetLibraryView();
  if (route.path !== '/library') {
    router.replace('/library').catch(() => {
      // Ignorar navegación redundante o cancelada
    });
  }
}

function formatDuration(sec: number) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
</script>

<template>
  <ion-footer class="lace-dock">
    <div
      v-if="currentTrack && activeTab !== 'player'"
      class="lace-mini"
      @click="navigateTo('/player')"
    >
      <div class="lace-mini__art">
        <img v-if="currentTrack.coverUrl" :src="currentTrack.coverUrl" alt="" class="lace-mini__img" />
        <span v-else>{{ currentTrack.title.slice(0, 2).toUpperCase() }}</span>
      </div>
      <div class="lace-mini__meta">
        <strong>{{ currentTrack.title }}</strong>
        <small>{{ currentTrack.artist }} · {{ formatDuration(currentTrack.duration) }}</small>
      </div>
      <div class="lace-mini__actions" @click.stop>
        <button
          type="button"
          class="lace-icon-btn is-primary"
          :aria-label="state.isPlaying ? 'Pausar' : 'Reproducir'"
          @click="togglePlay"
        >
          {{ state.isPlaying ? '❚❚' : '▶' }}
        </button>
        <button
          type="button"
          class="lace-icon-btn"
          aria-label="Cola de reproducción"
          @click="showQueue = true"
        >
          ≡
        </button>
      </div>
    </div>

    <nav class="lace-tabs" aria-label="Navegación principal">
      <button
        type="button"
        class="lace-tab"
        :class="{ 'is-active': activeTab === 'library' }"
        @click="handleMusicTabClick"
      >
        <span class="lace-tab__icon">♪</span>
        <span>Música</span>
      </button>

      <button
        type="button"
        class="lace-tab"
        :class="{ 'is-active': activeTab === 'player' }"
        @click="navigateTo('/player')"
      >
        <span class="lace-tab__icon">♫</span>
        <span>Reproductor</span>
      </button>

      <button
        type="button"
        class="lace-tab"
        :class="{ 'is-active': activeTab === 'settings' }"
        @click="navigateTo('/settings')"
      >
        <span class="lace-tab__icon">⚙</span>
        <span>Ajustes</span>
      </button>
    </nav>

    <QueueModal :open="showQueue" @close="showQueue = false" />
  </ion-footer>
</template>

<style scoped>
.lace-dock {
  background: var(--lace-bg);
  border-top: 1.5px solid var(--lace-border);
  padding-bottom: env(safe-area-inset-bottom, 0px);
  box-shadow: none;
}

.lace-mini {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 10px;
  min-height: 60px;
  background: var(--lace-surface);
  border-bottom: 1px solid var(--lace-border-soft);
  cursor: pointer;
}

.lace-mini__art {
  width: 44px;
  height: 44px;
  border: 1.5px solid var(--lace-border);
  border-radius: 4px;
  background: var(--lace-surface-alt);
  display: grid;
  place-items: center;
  font-family: var(--lace-font-mono);
  font-size: 0.72rem;
  font-weight: 700;
  color: var(--lace-ink);
  overflow: hidden;
  flex-shrink: 0;
}

.lace-mini__img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.lace-mini__meta {
  flex: 1 1 0%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  color: var(--lace-ink);
}

.lace-mini__meta strong,
.lace-mini__meta small {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.lace-mini__meta small {
  color: var(--lace-ink-muted);
  font-size: 0.74rem;
}

.lace-mini__actions {
  display: flex;
  gap: 8px;
  flex-shrink: 0;
}

.lace-icon-btn {
  border: 1px solid var(--lace-border);
  background: var(--lace-surface-alt);
  color: var(--lace-ink);
  border-radius: var(--lace-radius-chip);
  width: 44px;
  height: 44px;
  padding: 0;
  font-family: var(--lace-font-mono);
  font-size: 1.05rem;
  font-weight: 700;
  display: grid;
  place-items: center;
  cursor: pointer;
}

.lace-icon-btn.is-primary {
  background: var(--lace-accent);
  border-color: var(--lace-accent);
  color: var(--lace-bg);
}

.lace-tabs {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  height: var(--lace-nav-height);
}

.lace-tab {
  border: 0;
  background: transparent;
  color: var(--lace-ink-muted);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  font-family: var(--lace-font-ui);
  font-size: 0.72rem;
  cursor: pointer;
}

.lace-tab.is-active {
  color: var(--lace-accent);
  font-weight: 700;
  box-shadow: inset 0 2px 0 var(--lace-accent);
}

.lace-tab__icon {
  font-size: 1rem;
  line-height: 1;
}
</style>
