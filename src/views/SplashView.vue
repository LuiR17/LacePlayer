<script setup lang="ts">
import { IonContent, IonPage, onIonViewDidEnter, onIonViewWillLeave } from '@ionic/vue';
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';

import laceSplashArt from '@/assets/lace-icon-source.jpg';

const router = useRouter();
const progress = ref(0);
let intervalId: number | null = null;
let timeoutId: number | null = null;

function clearTimers() {
  if (intervalId !== null) {
    window.clearInterval(intervalId);
    intervalId = null;
  }
  if (timeoutId !== null) {
    window.clearTimeout(timeoutId);
    timeoutId = null;
  }
}

function startSplash() {
  clearTimers();
  progress.value = 0;

  intervalId = window.setInterval(() => {
    progress.value = Math.min(100, progress.value + 10);
  }, 180);

  timeoutId = window.setTimeout(() => {
    clearTimers();
    progress.value = 100;
    router.replace('/library').catch(() => {
      // Fallback si la ruta ya está activa o fue cancelada
    });
  }, 2100);
}

function skipSplash() {
  clearTimers();
  router.replace('/library').catch(() => {
    // Fallback si la ruta ya está activa o fue cancelada
  });
}

onMounted(startSplash);
onIonViewDidEnter(startSplash);
onIonViewWillLeave(clearTimers);
onBeforeUnmount(clearTimers);
</script>

<template>
  <ion-page>
    <ion-content :fullscreen="true" :scroll-y="false" class="splash-content">
      <main class="splash" @click="skipSplash">
        <section class="splash__stage">
          <img :src="laceSplashArt" alt="LACE PLAYER - Lovelace Software Studio" class="splash__art" />
          <div class="splash__loader">
            <div class="splash__bars" aria-hidden="true">
              <span
                v-for="n in 12"
                :key="n"
                :class="{ 'is-on': n <= Math.ceil((progress / 100) * 12) }"
              />
            </div>
            <p class="splash__status">CARGANDO BIBLIOTECA... {{ progress }}%</p>
          </div>
        </section>
      </main>
    </ion-content>
  </ion-page>
</template>

<style scoped>
.splash-content {
  --background: #09026a;
  --color: #e6e8f4;
}

.splash {
  width: 100%;
  height: 100%;
  display: grid;
  place-items: center;
  padding: calc(16px + env(safe-area-inset-top, 0px)) 16px
    calc(24px + env(safe-area-inset-bottom, 0px));
  box-sizing: border-box;
  background: #09026a;
  cursor: pointer;
}

.splash__stage {
  width: min(360px, 100%);
  display: grid;
  gap: 18px;
  justify-items: center;
}

.splash__art {
  width: 100%;
  max-height: 68dvh;
  object-fit: contain;
  display: block;
}

.splash__loader {
  width: min(280px, 90%);
  display: grid;
  gap: 10px;
  text-align: center;
}

.splash__bars {
  display: grid;
  grid-template-columns: repeat(12, 1fr);
  gap: 4px;
  height: 12px;
}

.splash__bars span {
  background: rgba(255, 255, 255, 0.14);
  border: 1px solid rgba(190, 200, 255, 0.3);
}

.splash__bars span.is-on {
  background: #c8ccd8;
  border-color: #ffffff;
}

.splash__status {
  margin: 0;
  font-family: var(--lace-font-mono);
  font-size: 0.72rem;
  letter-spacing: 0.08em;
  color: rgba(230, 234, 255, 0.85);
}
</style>
