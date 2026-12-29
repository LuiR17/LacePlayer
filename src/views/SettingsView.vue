<script setup lang="ts">
import { IonContent, IonPage } from '@ionic/vue';
import { computed, ref } from 'vue';

import BottomDock from '@/components/BottomDock.vue';
import { countCachedLyrics, descargarLetrasOffline } from '@/services/lyricsService';
import { useLibraryStore } from '@/stores/useLibraryStore';
import { usePlayerStore } from '@/stores/usePlayerStore';
import type { FolderRule } from '@/types/music';

const {
  settings,
  visibleTracks,
  foldersWithCounts,
  manualExcludedTracks,
  manualIncludedTracks,
  folderExcludedTracks,
  isScanning,
  lastScanMessage,
  scanLibrary,
  pickFolder,
  requestNotificationPermission,
  addFolder,
  setFolderIncluded,
  removeFolder,
  includeTrack,
  resetTrackRule,
  toggleTheme,
  setMinDurationSeconds,
} = useLibraryStore();

const { currentTrack, closePlayer } = usePlayerStore();

const notificationStatus = ref('');
const folderPickerMode = ref<'include' | 'exclude' | null>(null);
const pickerMessage = ref('');
const downloadingLyrics = ref(false);
const lyricsDownloadMsg = ref('');
const cachedLyricsCount = ref(0);

function refreshCachedCount() {
  cachedLyricsCount.value = countCachedLyrics(visibleTracks.value.map((t) => t.id));
}

refreshCachedCount();

async function handleDownloadAllLyrics() {
  if (downloadingLyrics.value) return;
  downloadingLyrics.value = true;
  lyricsDownloadMsg.value = 'Buscando letras pendientes...';
  try {
    const result = await descargarLetrasOffline(visibleTracks.value, (done, total, found) => {
      lyricsDownloadMsg.value = `Descargando ${done}/${total} (${found} encontradas)...`;
    });
    refreshCachedCount();
    if (result.total === 0) {
      lyricsDownloadMsg.value = 'Todas las letras visibles ya están guardadas offline.';
    } else {
      lyricsDownloadMsg.value = `Listo: ${result.found} letras nuevas guardadas para uso sin internet.`;
    }
  } finally {
    downloadingLyrics.value = false;
  }
}

const durationPresets = [0, 10, 30, 60];

const includedFolders = computed(() => foldersWithCounts.value.filter((f) => f.included));
const excludedFolders = computed(() => foldersWithCounts.value.filter((f) => !f.included));

const pickerCandidateFolders = computed<FolderRule[]>(() => {
  if (folderPickerMode.value === 'include') return excludedFolders.value;
  if (folderPickerMode.value === 'exclude') return includedFolders.value;
  return [];
});

function openFolderPicker(mode: 'include' | 'exclude') {
  pickerMessage.value = '';
  folderPickerMode.value = mode;
}

function closeFolderPicker() {
  folderPickerMode.value = null;
}

async function handleNativePickFolder() {
  const mode = folderPickerMode.value;
  if (!mode) return;
  const picked = await pickFolder();
  if (picked.cancelled || !picked.path) {
    pickerMessage.value = 'No se seleccionó ninguna carpeta.';
    return;
  }
  addFolder(picked.path, picked.label, mode === 'include');
  folderPickerMode.value = null;
}

function applyCandidateFolder(folder: FolderRule) {
  if (!folderPickerMode.value) return;
  setFolderIncluded(folder.id, folderPickerMode.value === 'include');
  folderPickerMode.value = null;
}

async function handleRescan() {
  await scanLibrary();
}

async function handleNotificationPermission() {
  const granted = await requestNotificationPermission();
  notificationStatus.value = granted
    ? 'Permiso de notificaciones activo.'
    : 'Permiso de notificaciones denegado. Actívalo en Ajustes del sistema.';
}
</script>

<template>
  <ion-page>
    <ion-content :fullscreen="false" class="settings-content">
      <div class="settings-page">
        <header class="settings-header">
          <div>
            <h1>AJUSTES</h1>
            <p>Escaneo, filtros independientes y notificación</p>
          </div>
          <button type="button" class="theme-toggle" @click="toggleTheme">
            {{ settings.theme === 'dark' ? 'MODO DÍA' : 'MODO NOCHE' }}
          </button>
        </header>

        <section class="panel">
          <h2>ESCANEO DE AUDIO</h2>
          <p class="empty-note">
            Detecta las carpetas y portadas del dispositivo manteniendo tus reglas.
          </p>
          <button type="button" class="rescan-btn" :disabled="isScanning" @click="handleRescan">
            {{ isScanning ? 'ESCANEANDO...' : '↻ ESCANEAR DISPOSITIVO' }}
          </button>
          <p v-if="lastScanMessage" class="rescan-msg">{{ lastScanMessage }}</p>
        </section>

        <section class="panel">
          <h2>CARPETAS INCLUIDAS ({{ includedFolders.length }})</h2>
          <div class="pill-row">
            <span v-for="folder in includedFolders" :key="folder.id" class="pill is-ok">
              {{ folder.label }}
              <em v-if="typeof folder.trackCount === 'number'">({{ folder.trackCount }})</em>
              <button
                type="button"
                title="Excluir carpeta"
                :aria-label="`Excluir ${folder.label}`"
                @click="setFolderIncluded(folder.id, false)"
              >
                ×
              </button>
            </span>
          </div>
          <button type="button" class="btn-outline" @click="openFolderPicker('include')">
            + Añadir carpeta desde el explorador
          </button>
        </section>

        <section class="panel">
          <h2>CARPETAS EXCLUIDAS ({{ excludedFolders.length }})</h2>
          <div class="pill-row">
            <span v-for="folder in excludedFolders" :key="folder.id" class="pill is-warn">
              {{ folder.label }}
              <em v-if="typeof folder.trackCount === 'number'">({{ folder.trackCount }})</em>
              <button
                type="button"
                title="Incluir carpeta"
                :aria-label="`Incluir ${folder.label}`"
                @click="setFolderIncluded(folder.id, true)"
              >
                +
              </button>
              <button
                type="button"
                title="Eliminar regla"
                :aria-label="`Quitar ${folder.label}`"
                @click="removeFolder(folder.id)"
              >
                ×
              </button>
            </span>
          </div>
          <button type="button" class="btn-outline" @click="openFolderPicker('exclude')">
            + Excluir carpeta desde el explorador
          </button>
        </section>

        <section class="panel">
          <h2>FILTRO DE DURACIÓN MÍNIMA</h2>
          <p class="empty-note">
            Oculta audios cortos automáticamente. Puedes rescatar cualquiera de forma individual.
          </p>
          <div class="pill-row">
            <button
              v-for="sec in durationPresets"
              :key="sec"
              type="button"
              class="duration-btn"
              :class="{ 'is-active': settings.minDurationSeconds === sec }"
              @click="setMinDurationSeconds(sec)"
            >
              {{ sec === 0 ? 'Sin mínimo' : `≥ ${sec}s` }}
            </button>
          </div>
        </section>

        <section class="panel">
          <h2>AUDIOS EXCLUIDOS MANUALMENTE ({{ manualExcludedTracks.length }})</h2>
          <p v-if="!manualExcludedTracks.length" class="empty-note">
            No hay audios ocultados manualmente.
          </p>
          <ul v-else class="excluded-list">
            <li v-for="track in manualExcludedTracks" :key="track.id">
              <div>
                <strong>{{ track.title }}</strong>
                <small>{{ track.fileName }} · {{ track.duration }}s</small>
              </div>
              <button type="button" class="restore-btn" @click="includeTrack(track.id)">
                ↻ Incluir
              </button>
            </li>
          </ul>
        </section>

        <section class="panel">
          <h2>AUDIOS INCLUIDOS MANUALMENTE ({{ manualIncludedTracks.length }})</h2>
          <p v-if="!manualIncludedTracks.length" class="empty-note">
            Ningún audio rescatado de carpetas excluidas o cortas.
          </p>
          <ul v-else class="excluded-list">
            <li v-for="track in manualIncludedTracks" :key="track.id">
              <div>
                <strong>{{ track.title }}</strong>
                <small>{{ track.fileName }} · {{ track.folderPath }}</small>
              </div>
              <button type="button" class="restore-btn" @click="resetTrackRule(track.id)">
                × Quitar
              </button>
            </li>
          </ul>
        </section>

        <section class="panel">
          <h2>EN CARPETAS EXCLUIDAS / CORTOS ({{ folderExcludedTracks.length }})</h2>
          <p v-if="!folderExcludedTracks.length" class="empty-note">
            No hay audios bloqueados por carpeta o duración.
          </p>
          <ul v-else class="excluded-list">
            <li v-for="item in folderExcludedTracks" :key="item.track.id">
              <div>
                <strong>{{ item.track.title }}</strong>
                <small>
                  {{ item.reason === 'too-short' ? 'Audio corto' : 'Carpeta excluida' }} ·
                  {{ item.track.duration }}s
                </small>
              </div>
              <button type="button" class="include-btn" @click="includeTrack(item.track.id)">
                + Incluir solo este
              </button>
            </li>
          </ul>
        </section>

        <section class="panel">
          <h2>LETRAS SIN CONEXIÓN (OFFLINE)</h2>
          <p class="empty-note">
            Cada letra descargada se guarda localmente en tu teléfono. También se leen archivos
            <code>.lrc</code> con el mismo nombre junto a tu música. Guardadas:
            <strong>{{ cachedLyricsCount }} / {{ visibleTracks.length }}</strong>.
          </p>
          <button
            type="button"
            class="rescan-btn"
            :disabled="downloadingLyrics || !visibleTracks.length"
            @click="handleDownloadAllLyrics"
          >
            {{
              downloadingLyrics
                ? 'DESCARGANDO LETRAS...'
                : '↓ DESCARGAR LETRAS PARA USO OFFLINE'
            }}
          </button>
          <p v-if="lyricsDownloadMsg" class="rescan-msg">{{ lyricsDownloadMsg }}</p>
        </section>

        <section class="panel">
          <h2>NOTIFICACIÓN Y PANTALLA BLOQUEADA</h2>
          <p class="empty-note">
            La notificación retro-cyberpunk permanece fija con portada y controles. Usa su botón
            <strong>× Cerrar</strong> para detener el audio y ocultarla.
          </p>
          <div class="notif-actions">
            <button type="button" class="btn-outline" @click="handleNotificationPermission">
              Permitir notificaciones
            </button>
            <button
              v-if="currentTrack"
              type="button"
              class="btn-outline is-danger"
              @click="closePlayer"
            >
              × Cerrar reproducción
            </button>
          </div>
          <p v-if="notificationStatus" class="rescan-msg">{{ notificationStatus }}</p>
        </section>
      </div>

      <Teleport to="body">
        <div v-if="folderPickerMode" class="picker-backdrop" @click="closeFolderPicker">
          <div class="picker-modal" role="dialog" aria-modal="true" @click.stop>
            <header class="picker-head">
              <h3>
                {{
                  folderPickerMode === 'include'
                    ? 'ELEGIR CARPETA A INCLUIR'
                    : 'ELEGIR CARPETA A EXCLUIR'
                }}
              </h3>
              <button type="button" class="picker-close" @click="closeFolderPicker">×</button>
            </header>

            <button type="button" class="rescan-btn" @click="handleNativePickFolder">
              📂 Explorar carpetas del teléfono
            </button>

            <p v-if="pickerMessage" class="empty-note">{{ pickerMessage }}</p>

            <div v-if="pickerCandidateFolders.length" class="picker-list">
              <p class="picker-sub">Carpetas detectadas en el dispositivo:</p>
              <button
                v-for="folder in pickerCandidateFolders"
                :key="folder.id"
                type="button"
                class="picker-item"
                @click="applyCandidateFolder(folder)"
              >
                <strong>{{ folder.label }}</strong>
                <small>{{ folder.path }}</small>
              </button>
            </div>
            <p v-else class="empty-note">
              No hay carpetas pendientes en esta categoría. Usa el explorador del teléfono para elegir
              cualquier otra.
            </p>
          </div>
        </div>
      </Teleport>
    </ion-content>

    <BottomDock />
  </ion-page>
</template>

<style scoped>
.settings-content {
  --background: var(--lace-bg);
  --color: var(--lace-ink);
}

.settings-page {
  min-height: 100%;
  box-sizing: border-box;
  padding: calc(14px + env(safe-area-inset-top, 0px)) 14px 20px;
  background: var(--lace-bg);
  color: var(--lace-ink);
  display: grid;
  gap: 12px;
  align-content: start;
}

.settings-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}

.settings-header h1,
.settings-header p {
  margin: 0;
}

.settings-header p {
  font-size: 0.78rem;
  color: var(--lace-ink-muted);
}

.theme-toggle,
.btn-outline,
.restore-btn,
.include-btn,
.rescan-btn,
.duration-btn,
.picker-close {
  border: 1px solid var(--lace-border);
  background: var(--lace-surface);
  color: var(--lace-ink);
  border-radius: var(--lace-radius-chip);
  font-family: var(--lace-font-mono);
  font-size: 0.74rem;
  cursor: pointer;
}

.theme-toggle {
  padding: 7px 10px;
  white-space: nowrap;
}

.panel {
  padding: 12px;
  background: var(--lace-surface);
  border: 1px solid var(--lace-border-soft);
  border-radius: var(--lace-radius-card);
  display: grid;
  gap: 10px;
}

.panel h2 {
  margin: 0;
  font-size: 0.76rem;
  letter-spacing: 0.08em;
  color: var(--lace-ink-muted);
}

.pill-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border-radius: var(--lace-radius-chip);
  font-family: var(--lace-font-mono);
  font-size: 0.72rem;
}

.pill em {
  font-style: normal;
  opacity: 0.8;
}

.pill.is-ok {
  background: var(--lace-accent-soft);
  border: 1px solid var(--lace-accent);
  color: var(--lace-accent);
}

.pill.is-warn {
  background: var(--lace-accent-rose-soft);
  border: 1px solid var(--lace-accent-rose);
  color: var(--lace-accent-rose);
}

.pill button {
  border: 0;
  background: transparent;
  color: inherit;
  cursor: pointer;
  padding: 0 2px;
  font-weight: 700;
}

.btn-outline,
.restore-btn,
.include-btn,
.duration-btn {
  padding: 8px 10px;
}

.include-btn {
  border-color: var(--lace-accent);
  color: var(--lace-accent);
  white-space: nowrap;
}

.duration-btn.is-active {
  background: var(--lace-accent);
  border-color: var(--lace-accent);
  color: var(--lace-bg);
  font-weight: 700;
}

.btn-outline.is-danger {
  border-color: var(--lace-accent-rose);
  color: var(--lace-accent-rose);
}

.notif-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.excluded-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 8px;
}

.excluded-list li {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--lace-border-soft);
}

.excluded-list li > div {
  min-width: 0;
}

.excluded-list small {
  display: block;
  color: var(--lace-ink-muted);
  font-family: var(--lace-font-mono);
  word-break: break-all;
}

.rescan-btn {
  width: 100%;
  padding: 12px;
  border-color: var(--lace-accent);
  color: var(--lace-accent);
  font-weight: 700;
}

.rescan-btn:disabled {
  opacity: 0.6;
  cursor: wait;
}

.rescan-msg,
.empty-note {
  margin: 0;
  font-size: 0.78rem;
  color: var(--lace-ink-muted);
}

.picker-backdrop {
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

.picker-modal {
  width: 100%;
  max-width: 420px;
  max-height: 75vh;
  margin: 0 auto;
  box-sizing: border-box;
  background: var(--lace-surface);
  border: 1.5px solid var(--lace-active-frame);
  border-radius: var(--lace-radius-card);
  padding: 12px;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 10px;
  overflow-y: auto;
  box-shadow: 0 0 24px rgba(0, 0, 0, 0.55);
}

.picker-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}

.picker-head h3 {
  margin: 0;
  font-family: var(--lace-font-mono);
  font-size: 0.76rem;
  letter-spacing: 0.06em;
}

.picker-close {
  width: 30px;
  height: 30px;
  padding: 0;
}

.picker-sub {
  margin: 0;
  font-size: 0.72rem;
  color: var(--lace-ink-muted);
}

.picker-list {
  display: grid;
  gap: 6px;
}

.picker-item {
  width: 100%;
  text-align: left;
  padding: 9px 10px;
  border: 1px solid var(--lace-border-soft);
  border-radius: var(--lace-radius-chip);
  background: var(--lace-surface-alt);
  color: var(--lace-ink);
  display: grid;
  gap: 2px;
  cursor: pointer;
}

.picker-item small {
  font-family: var(--lace-font-mono);
  font-size: 0.68rem;
  color: var(--lace-ink-muted);
  word-break: break-all;
}
</style>
