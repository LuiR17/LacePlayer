import { createRouter, createWebHistory } from '@ionic/vue-router';
import type { RouteRecordRaw } from 'vue-router';

import LibraryView from '@/views/LibraryView.vue';
import NowPlayingView from '@/views/NowPlayingView.vue';
import SettingsView from '@/views/SettingsView.vue';
import SplashView from '@/views/SplashView.vue';

const routes: RouteRecordRaw[] = [
  { path: '/', redirect: '/splash' },
  { path: '/splash', name: 'Splash', component: SplashView },
  { path: '/library', name: 'Library', component: LibraryView },
  { path: '/player/:id?', name: 'NowPlaying', component: NowPlayingView },
  { path: '/settings', name: 'Settings', component: SettingsView },
];

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
});

export default router;
