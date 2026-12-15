<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { useAuth } from '../../composables/useAuth';
import { isAdminEmail } from '../../utils/admin';

const { user, signOut } = useAuth();
const route = useRoute();

const menuOpen = ref(false);
const accountMenuOpen = ref(false);
const accountMenuRef = ref<HTMLElement | null>(null);

const homeRoute = computed(() => (user.value ? '/concerts' : '/'));
const addShowRoute = computed(() => (user.value ? '/concerts' : '/login'));
const displayName = computed(
  () => user.value?.displayName || user.value?.email || 'Account',
);
const isAdmin = computed(() => isAdminEmail(user.value?.email ?? null));
const currentPath = computed(() => route?.path ?? '');
const isHomeActive = computed(() => currentPath.value === '/');
const isCalendarActive = computed(() =>
  currentPath.value.startsWith('/concerts'),
);

const closeMenu = () => {
  menuOpen.value = false;
  accountMenuOpen.value = false;
};

const handleSignOut = async () => {
  await signOut();
  closeMenu();
};

const toggleAccountMenu = () => {
  accountMenuOpen.value = !accountMenuOpen.value;
};

const handleDocumentClick = (event: MouseEvent) => {
  if (!accountMenuOpen.value) {
    return;
  }

  if (accountMenuRef.value?.contains(event.target as Node)) {
    return;
  }

  accountMenuOpen.value = false;
};

const handleDocumentKeydown = (event: KeyboardEvent) => {
  if (event.key === 'Escape') {
    closeMenu();
  }
};

onMounted(() => {
  document.addEventListener('click', handleDocumentClick);
  document.addEventListener('keydown', handleDocumentKeydown);
});

onBeforeUnmount(() => {
  document.removeEventListener('click', handleDocumentClick);
  document.removeEventListener('keydown', handleDocumentKeydown);
});
</script>

<template>
  <header class="ez-header">
    <div class="ez-header__inner">
      <router-link :to="homeRoute" class="ez-logo" @click="closeMenu">
        <span class="ez-logo__badge" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none">
            <path
              d="M4 7.5h7v2.6H6.8v1.8h3.7v2.4H6.8v1.9H11v2.6H4V7.5Zm9.5 0H20v2.4l-3.7 6.3H20v2.6h-6.8v-2.4l3.7-6.3h-3.4V7.5Z"
              fill="#6dd5a5"
            />
          </svg>
        </span>
        <span class="ez-logo__text">EZ Vibes</span>
      </router-link>

      <button
        type="button"
        class="ez-menu-toggle"
        :aria-expanded="menuOpen"
        aria-controls="header-menu"
        @click="menuOpen = !menuOpen"
      >
        Menu
      </button>

      <div
        id="header-menu"
        class="header-menu ez-header__collapse"
        :class="{ 'header-menu--open': menuOpen }"
      >
        <nav class="ez-nav" aria-label="Primary">
          <router-link
            to="/"
            class="ez-nav__link"
            :class="{ 'ez-nav__link--active': isHomeActive }"
            :aria-current="isHomeActive ? 'page' : undefined"
            @click="closeMenu"
          >
            Home
          </router-link>
          <a
            href="https://ezvibes.us/top-picks"
            target="_blank"
            rel="noopener noreferrer"
            class="ez-nav__link"
            @click="closeMenu"
          >
            Top Picks
          </a>
          <router-link
            to="/concerts"
            class="ez-nav__link"
            :class="{ 'ez-nav__link--active': isCalendarActive }"
            :aria-current="isCalendarActive ? 'page' : undefined"
            @click="closeMenu"
          >
            Calendar
          </router-link>
          <a
            href="https://ezvibes.us/about"
            target="_blank"
            rel="noopener noreferrer"
            class="ez-nav__link"
            @click="closeMenu"
          >
            About
          </a>
          <a
            href="https://ezvibes.us/partnerships"
            target="_blank"
            rel="noopener noreferrer"
            class="ez-nav__link"
            @click="closeMenu"
          >
            Partnerships
          </a>
        </nav>

        <div class="ez-header__actions">
          <router-link
            :to="addShowRoute"
            class="ez-btn ez-btn--outline"
            @click="closeMenu"
          >
            Add a show
          </router-link>

          <template v-if="!user">
            <router-link
              to="/login"
              class="ez-nav__link ez-nav__link--login"
              @click="closeMenu"
            >
              Login
            </router-link>
            <router-link
              to="/login"
              class="ez-btn ez-btn--mint"
              @click="closeMenu"
            >
              Sign Up
            </router-link>
          </template>

          <template v-else>
            <router-link
              to="/my-submissions"
              class="ez-nav__link"
              @click="closeMenu"
            >
              My submissions
            </router-link>
            <div ref="accountMenuRef" class="account-menu">
              <button
                type="button"
                class="account-menu__button"
                :aria-expanded="accountMenuOpen"
                aria-controls="account-menu-dropdown"
                @click="toggleAccountMenu"
              >
                Account
                <span class="account-menu__chevron" aria-hidden="true">⌄</span>
              </button>
              <div
                v-if="accountMenuOpen"
                id="account-menu-dropdown"
                class="account-menu__dropdown"
              >
                <div class="account-menu__identity">
                  <span class="account-menu__label">Signed in as</span>
                  <strong :title="displayName">{{ displayName }}</strong>
                </div>
                <router-link
                  to="/my-concerts"
                  class="account-menu__item"
                  @click="closeMenu"
                >
                  My Concerts
                </router-link>
                <router-link
                  to="/my-submissions"
                  class="account-menu__item"
                  @click="closeMenu"
                >
                  My Poster Submissions
                </router-link>
                <router-link
                  v-if="isAdmin"
                  to="/concert-sync"
                  class="account-menu__item"
                  @click="closeMenu"
                >
                  Sync Doctor
                </router-link>
                <router-link
                  v-if="isAdmin"
                  to="/admin/concerts"
                  class="account-menu__item"
                  @click="closeMenu"
                >
                  Admin Concerts
                </router-link>
                <router-link
                  v-if="isAdmin"
                  to="/admin/ingestion/uploads"
                  class="account-menu__item"
                  @click="closeMenu"
                >
                  Poster Review (OCR)
                </router-link>
                <router-link
                  v-if="isAdmin"
                  to="/admin/venues"
                  class="account-menu__item"
                  @click="closeMenu"
                >
                  Admin venues
                </router-link>
                <router-link
                  v-if="isAdmin"
                  to="/admin/weekly-picks"
                  class="account-menu__item"
                  @click="closeMenu"
                >
                  Weekly top picks
                </router-link>
                <router-link
                  v-if="isAdmin"
                  to="/admin/agents"
                  class="account-menu__item"
                  @click="closeMenu"
                >
                  Agent operations
                </router-link>
                <router-link
                  to="/settings"
                  class="account-menu__item"
                  @click="closeMenu"
                >
                  Settings
                </router-link>
                <button
                  type="button"
                  class="account-menu__item account-menu__item--button"
                  @click="handleSignOut"
                >
                  Log out
                </button>
              </div>
            </div>
          </template>
        </div>
      </div>
    </div>
  </header>
</template>

<style scoped>
.ez-header {
  position: sticky;
  top: 0;
  z-index: 40;
  background: var(--ez-surface, #ffffff);
  border-bottom: 1px solid var(--ez-border, #e5e7eb);
}

.ez-header__inner {
  max-width: 1240px;
  margin: 0 auto;
  padding: 14px 40px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  box-sizing: border-box;
}

.ez-logo {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  text-decoration: none;
  color: var(--ez-ink, #0a0a0a);
  flex-shrink: 0;
  min-height: 44px;
}

.ez-logo__badge {
  width: 44px;
  height: 44px;
  border-radius: 10px;
  background: var(--ez-ink, #0a0a0a);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.ez-logo__text {
  font-size: 20px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: var(--ez-ink, #0a0a0a);
  white-space: nowrap;
}

.ez-menu-toggle {
  display: none;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  min-width: 44px;
  padding: 0 16px;
  border: 1px solid var(--ez-border-strong, #d1d5db);
  border-radius: var(--ez-radius-control, 12px);
  background: var(--ez-surface, #ffffff);
  color: var(--ez-ink, #0a0a0a);
  font-weight: 700;
}

.ez-header__collapse {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
}

.ez-nav {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 22px;
  margin: 0 auto;
}

.ez-nav__link {
  position: relative;
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  padding: 4px 2px;
  font-size: 15px;
  font-weight: 500;
  color: var(--ez-text-muted, #4b5563);
  text-decoration: none;
  white-space: nowrap;
}

.ez-nav__link:hover {
  color: var(--ez-ink, #0a0a0a);
}

.ez-nav__link--active {
  color: var(--ez-ink, #0a0a0a);
  font-weight: 700;
  box-shadow: inset 0 -3px 0 0 var(--ez-mint, #6dd5a5);
}

.ez-nav__link--login {
  color: var(--ez-ink, #0a0a0a);
  font-weight: 600;
  padding: 0 8px;
}

.ez-header__actions {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}

.ez-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: 0 18px;
  border-radius: var(--ez-radius-control, 12px);
  font-size: 14px;
  font-weight: 700;
  text-decoration: none;
  white-space: nowrap;
  border: 1px solid transparent;
  box-sizing: border-box;
}

.ez-btn--outline {
  border-color: var(--ez-border-strong, #d1d5db);
  background: var(--ez-surface, #ffffff);
  color: var(--ez-ink, #0a0a0a);
}

.ez-btn--outline:hover {
  border-color: var(--ez-ink, #0a0a0a);
}

.ez-btn--mint {
  background: var(--ez-mint, #6dd5a5);
  color: var(--ez-ink, #0a0a0a);
}

.ez-btn--mint:hover {
  background: #59c894;
  color: var(--ez-ink, #0a0a0a);
}

.account-menu {
  position: relative;
}

.account-menu__button {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 44px;
  padding: 0 16px;
  border: 1px solid var(--ez-border-strong, #d1d5db);
  border-radius: var(--ez-radius-control, 12px);
  background: var(--ez-surface, #ffffff);
  color: var(--ez-ink, #0a0a0a);
  font: inherit;
  font-size: 14px;
  font-weight: 700;
  white-space: nowrap;
}

.account-menu__button:hover {
  border-color: var(--ez-ink, #0a0a0a);
}

.account-menu__chevron {
  font-size: 14px;
  line-height: 1;
}

.account-menu__dropdown {
  position: absolute;
  top: calc(100% + 8px);
  right: 0;
  z-index: 50;
  min-width: 240px;
  padding: 8px;
  border: 1px solid var(--ez-border, #e5e7eb);
  border-radius: var(--ez-radius-control, 12px);
  background: var(--ez-surface, #ffffff);
}

.account-menu__identity {
  padding: 10px 12px 12px;
  border-bottom: 1px solid var(--ez-border, #e5e7eb);
  color: var(--ez-ink, #0a0a0a);
}

.account-menu__label {
  display: block;
  margin-bottom: 2px;
  color: var(--ez-text-muted, #4b5563);
  font-size: 12px;
}

.account-menu__identity strong {
  display: block;
  max-width: 208px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 14px;
}

.account-menu__item {
  display: flex;
  width: 100%;
  align-items: center;
  min-height: 44px;
  padding: 8px 12px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--ez-ink, #0a0a0a);
  box-sizing: border-box;
  text-align: left;
  text-decoration: none;
  font: inherit;
  font-size: 14px;
  font-weight: 600;
}

.account-menu__item:hover {
  background: var(--ez-surface-soft, #f6f7f8);
}

.account-menu__item--button {
  cursor: pointer;
}

@media (max-width: 860px) {
  .ez-header__inner {
    flex-wrap: wrap;
    padding: 14px 16px;
  }

  .ez-menu-toggle {
    display: inline-flex;
  }

  .ez-header__collapse {
    display: none;
    width: 100%;
    flex-direction: column;
    align-items: stretch;
    gap: 12px;
    padding-top: 8px;
    border-top: 1px solid var(--ez-border, #e5e7eb);
  }

  .header-menu--open {
    display: flex;
  }

  .ez-nav {
    flex-direction: column;
    align-items: stretch;
    gap: 4px;
    margin: 0;
  }

  .ez-nav__link {
    padding: 8px 4px;
  }

  .ez-header__actions {
    flex-direction: column;
    align-items: stretch;
  }

  .ez-btn,
  .account-menu,
  .account-menu__button {
    width: 100%;
  }

  .account-menu__button {
    justify-content: space-between;
  }

  .account-menu__dropdown {
    position: static;
    margin-top: 6px;
    min-width: 0;
    width: 100%;
    box-sizing: border-box;
  }
}
</style>
