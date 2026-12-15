<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { useAuth } from './composables/useAuth';
import { routeLoading } from './stores/routeLoading';
import EzHeader from './components/public/EzHeader.vue';
import EzFooter from './components/public/EzFooter.vue';
import PartnerOnboardingModal from './components/onboarding/PartnerOnboardingModal.vue';

const { needsOnboarding } = useAuth();
const route = useRoute();
const isHomeRoute = computed(() => route?.path === '/');
</script>

<template>
  <div id="app-layout">
    <transition name="route-fade">
      <div v-if="routeLoading" class="route-loading">
        <div class="route-loading__dot"></div>
      </div>
    </transition>

    <EzHeader />

    <main
      class="main-content"
      :class="{ 'main-content--full-bleed': isHomeRoute }"
    >
      <div :class="isHomeRoute ? 'main-content__full' : 'container'">
        <router-view />
      </div>
    </main>

    <EzFooter />
    <PartnerOnboardingModal v-if="needsOnboarding" />
  </div>
</template>

<style>
:root {
  --background: #ffffff;
  --surface: #ffffff;
  --surface-soft: #f6f7f8;
  --text: #0a0a0a;
  --text-dark: #0a0a0a;
  --text-muted: #4b5563;
  --text-light: #4b5563;
  --border: #e5e7eb;
  --mint: #6dd5a5;
  --accent: #0b6b47;
  --accent-hover: #0b5a3c;
  --primary: #0a0a0a;
  --primary-hover: #1f2937;
  --card-bg: #ffffff;
  --shadow: none;
}

#app-layout {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
}

body {
  margin: 0;
  font-family: var(--font-sans);
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
  background-color: var(--ez-surface, #ffffff);
  color: var(--ez-ink, #0a0a0a);
}

.container {
  max-width: 1160px;
  margin: 0 auto;
  padding: 0 24px;
}

.main-content {
  flex: 1 0 auto;
  padding: 32px 0 56px;
}

.main-content--full-bleed {
  padding: 0;
}

.main-content__full {
  width: 100%;
}

.route-loading {
  position: fixed;
  inset: 0;
  z-index: 999;
  display: grid;
  place-items: center;
  background: rgba(255, 255, 255, 0.72);
}

.route-loading__dot {
  width: 14px;
  height: 14px;
  border-radius: 999px;
  background: var(--ez-mint, #6dd5a5);
  animation: route-pulse 0.85s ease-in-out infinite;
}

@keyframes route-pulse {
  0% {
    transform: scale(0.7);
    opacity: 0.55;
  }
  70% {
    transform: scale(1.2);
    opacity: 1;
  }
  100% {
    transform: scale(0.7);
    opacity: 0.55;
  }
}

.route-fade-enter-active,
.route-fade-leave-active {
  transition: opacity 0.18s ease;
}

.route-fade-enter-from,
.route-fade-leave-to {
  opacity: 0;
}

@media (max-width: 640px) {
  .container {
    padding: 0 16px;
  }
}
</style>
