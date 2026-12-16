<template>
  <section class="ez-concerts">
    <header class="ez-cal-hero" aria-labelledby="concerts-hero-title">
      <div class="ez-cal-hero__inner">
        <p class="ez-cal-hero__eyebrow">NC CONCERT CALENDAR</p>
        <h1 id="concerts-hero-title" class="ez-cal-hero__title">
          What's happening in NC live music
        </h1>
        <p class="ez-cal-hero__subtitle">
          Every show worth showing up for, from Raleigh to Wilmington. Curated
          by EZ Vibes, with help from the community.
        </p>

        <div class="ez-cal-hero__controls">
          <div class="ez-cal-hero__search">
            <label class="sr-only" for="concerts-search-input">
              Search artists, venues, or cities
            </label>
            <input
              id="concerts-search-input"
              v-model="searchText"
              type="search"
              placeholder="Search artists, venues, or cities"
              class="ez-cal-hero__input"
              data-testid="concerts-search-input"
            />
          </div>

          <div
            class="ez-city-pills"
            role="group"
            aria-label="Filter concerts by North Carolina city"
          >
            <button
              v-for="cityOption in cityOptions"
              :key="cityOption.slug"
              type="button"
              class="ez-city-pill"
              :class="{
                'ez-city-pill--active': isCityActive(cityOption.slug),
              }"
              :aria-pressed="isCityActive(cityOption.slug)"
              @click="handleCityChange(cityOption.slug)"
            >
              {{ cityOption.label }}
            </button>
          </div>
        </div>
      </div>
    </header>

    <ConcertFiltersBar
      :date-range="dateRange"
      :date-preset="datePreset"
      :custom-start-date="customStartDate"
      :custom-end-date="customEndDate"
      :genre="genre"
      :available-genres="availableGenres"
      :free-only="freeOnly"
      :sort="sort"
      :source="source"
      :view-mode="viewMode"
      @update:date-range="dateRange = $event"
      @update:date-preset="datePreset = $event"
      @update:custom-start-date="customStartDate = $event"
      @update:custom-end-date="customEndDate = $event"
      @update:genre="genre = $event"
      @update:free-only="freeOnly = $event"
      @update:sort="sort = $event"
      @update:source="source = $event"
      @update:view-mode="viewMode = $event"
    />

    <div class="ez-concerts__body">
      <p v-if="pageMessage" :class="pageMessageClass">{{ pageMessage }}</p>

      <div class="ez-concerts__layout">
        <div class="ez-concerts__main">
          <section class="ez-concerts__results">
            <div>
              <p class="ez-concerts__results-label">
                {{ visibleConcerts.length }} concerts
              </p>
              <p class="ez-concerts__results-subtitle">
                {{
                  isLoadingConcerts ? 'Loading upcoming concerts…' : sortSummary
                }}
              </p>
              <p
                v-if="
                  !isLoadingConcerts &&
                  serverTotal !== null &&
                  persistedConcerts.length < serverTotal
                "
                class="ez-concerts__results-note"
              >
                Showing first {{ persistedConcerts.length }} of
                {{ serverTotal }} matching concerts — refine filters to narrow
                results
              </p>
            </div>
            <button
              class="ez-concerts__reset-btn"
              type="button"
              @click="handleResetFilters"
            >
              Reset filters
            </button>
          </section>

          <div
            v-if="visibleConcerts.length"
            class="ez-concerts__groups"
            :class="`ez-concerts__groups--${viewMode}`"
            data-testid="concerts-day-groups"
          >
            <section
              v-for="group in dayGroups"
              :key="group.key"
              class="ez-day-group"
              :aria-labelledby="`day-heading-${group.key}`"
            >
              <header class="ez-day-group__header">
                <h2 :id="`day-heading-${group.key}`" class="ez-day-group__day">
                  {{ group.weekday }}
                </h2>
                <span class="ez-day-group__date">{{ group.dateLabel }}</span>
              </header>

              <div class="ez-day-group__list">
                <ConcertCard
                  v-for="concert in group.concerts"
                  :key="concert.id"
                  :concert="concert"
                  :is-upvoting="upvotingConcertIds.has(concert.id)"
                  :can-upvote="Boolean(user) && isPersistedConcert(concert)"
                  @toggle-upvote="handleToggleUpvote"
                />
              </div>
            </section>
          </div>

          <section v-else class="ez-concerts__empty">
            <template v-if="concertsLoadError">
              <h2>Unable to load concerts.</h2>
              <p>{{ concertsLoadError }}</p>
              <button
                class="ez-concerts__reset-btn"
                type="button"
                @click="loadPersistedConcerts"
              >
                Try again
              </button>
            </template>
            <template v-else>
              <h2>No shows match those filters.</h2>
              <p>Try a different city, band, venue, or date range.</p>
            </template>
          </section>
        </div>

        <aside class="ez-sidebar" aria-label="Featured actions">
          <div class="ez-action-card ez-action-card--dark">
            <p class="ez-action-card__eyebrow ez-action-card__eyebrow--mint">
              Weekly editorial
            </p>
            <h2 class="ez-action-card__title">Top Picks</h2>
            <p class="ez-action-card__copy">
              Our editors' shortlist of standout North Carolina shows every
              week, straight from local stages.
            </p>
            <a
              href="https://www.ezvibes.us/top-picks"
              target="_blank"
              rel="noopener noreferrer"
              class="ez-card-btn ez-card-btn--mint"
            >
              Read Top Picks
            </a>
          </div>

          <div class="ez-action-card ez-action-card--mint">
            <p class="ez-action-card__eyebrow ez-action-card__eyebrow--strong">
              Community calendar
            </p>
            <h2 class="ez-action-card__title">Know a show we're missing?</h2>
            <p class="ez-action-card__copy">
              Bands, promoters, and venues can upload concert posters and
              publish dates in seconds.
            </p>
            <a
              v-if="user || isDev"
              href="#add-show"
              class="ez-card-btn ez-card-btn--dark"
            >
              Add a show
            </a>
            <router-link
              v-else
              to="/login"
              class="ez-card-btn ez-card-btn--dark"
            >
              Add a show
            </router-link>
          </div>

          <div class="ez-action-card ez-action-card--soft">
            <p class="ez-action-card__eyebrow ez-action-card__eyebrow--green">
              Save &amp; submit
            </p>
            <h2 class="ez-action-card__title">Take it with you</h2>
            <p class="ez-action-card__copy">
              {{
                user
                  ? 'Bookmark upcoming shows, upvote favorites, and manage your venue submissions in one place.'
                  : 'Sign in to bookmark upcoming shows, upvote favorites, and manage your venue submissions.'
              }}
            </p>
            <router-link
              v-if="!user"
              to="/login"
              class="ez-card-btn ez-card-btn--dark"
            >
              Continue with Google
            </router-link>
            <router-link
              v-else
              to="/my-concerts"
              class="ez-card-btn ez-card-btn--dark"
            >
              Open My Concerts
            </router-link>
          </div>
        </aside>
      </div>

      <section
        id="add-show"
        class="ez-concerts__submit-section"
        aria-label="Add a show"
      >
        <IngestionUploadPanel v-if="user || isDev" />
        <div v-else class="ez-concerts__submit-gate">
          <div class="ez-concerts__submit-gate-copy">
            <p class="ez-action-card__eyebrow ez-action-card__eyebrow--green">
              Add a show
            </p>
            <h2 class="ez-action-card__title">
              Sign in to submit a show or poster
            </h2>
            <p class="ez-action-card__copy">
              Bands, promoters, and venues can upload concert posters or submit
              show details for review on the NC calendar.
            </p>
          </div>
          <router-link to="/login" class="ez-card-btn ez-card-btn--dark">
            Sign in to add a show →
          </router-link>
        </div>
      </section>

      <NewsletterSignupBanner utm-source="nido_concerts_feed" />
    </div>
  </section>
</template>

<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from 'vue';
import { useRoute } from 'vue-router';
import { CONCERT_TIME_ZONE } from '../../../src/common/concert-time';
import ConcertCard from '../components/concerts/ConcertCard.vue';
import ConcertFiltersBar from '../components/concerts/ConcertFiltersBar.vue';
import IngestionUploadPanel from '../components/ingestion/IngestionUploadPanel.vue';
import NewsletterSignupBanner from '../components/newsletter/NewsletterSignupBanner.vue';
import {
  useConcertFilters,
  type CalendarViewMode,
} from '../composables/useConcertFilters';
import {
  fetchConcerts,
  removeConcertUpvote,
  upvoteConcert,
} from '../composables/useApi';
import { useAuth } from '../composables/useAuth';
import { useDocumentMeta } from '../composables/useDocumentMeta';
import { mapConcertToListItem, type ConcertListItem } from '../types/concerts';

const { user } = useAuth();
const route = useRoute();
const isDev = import.meta.env.DEV;

useDocumentMeta(() => {
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://nido-api-9ed65.web.app';
  return {
    title: 'Upcoming Live Music & Concerts in NC | EZ Vibes',
    description:
      'Discover upcoming live concerts, local venues, and touring bands across Raleigh, Durham, Wilmington, and North Carolina on EZ Vibes.',
    canonicalUrl: `${origin}/concerts`,
    ogType: 'website',
    jsonLd: null,
  };
});

const cityOptions = [
  { label: 'All NC', slug: '' },
  { label: 'Raleigh', slug: 'raleigh' },
  { label: 'Durham', slug: 'durham' },
  { label: 'Chapel Hill', slug: 'chapel-hill' },
  { label: 'Charlotte', slug: 'charlotte' },
  { label: 'Asheville', slug: 'asheville' },
  { label: 'Greensboro', slug: 'greensboro' },
  { label: 'Wilmington', slug: 'wilmington' },
];

const viewMode = ref<CalendarViewMode>('list');
const persistedConcerts = ref<ConcertListItem[]>([]);
const serverTotal = ref<number | null>(null);
const upvotingConcertIds = ref(new Set<string>());
const hasLoadedPersistedConcerts = ref(false);
const isLoadingConcerts = ref(false);
const concertsLoadError = ref('');
let latestConcertsRequest = 0;
let isResettingFilters = false;
let searchDebounceTimer: ReturnType<typeof setTimeout> | null = null;

const clearSearchDebounceTimer = () => {
  if (searchDebounceTimer !== null) {
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = null;
  }
};

const {
  searchText,
  city,
  region,
  dateRange,
  datePreset,
  customStartDate,
  customEndDate,
  genre,
  freeOnly,
  availableGenres,
  sort,
  source,
  filteredConcerts,
  clearFilters,
} = useConcertFilters(persistedConcerts);

const isCityActive = (slug: string) => {
  const current = city.value.trim().toLowerCase().replace(/\s+/g, '-');
  return current === slug;
};

const visibleConcerts = computed(() => {
  if (viewMode.value === 'week') {
    const maxTime = Date.now() + 7 * 24 * 60 * 60 * 1000;
    return filteredConcerts.value.filter(
      (concert) => new Date(concert.startsAt).getTime() <= maxTime,
    );
  }
  return filteredConcerts.value;
});

interface DayGroup {
  key: string;
  weekday: string;
  dateLabel: string;
  concerts: ConcertListItem[];
}

const dayGroups = computed<DayGroup[]>(() => {
  const groups = new Map<string, DayGroup>();

  for (const concert of visibleConcerts.value) {
    const date = new Date(concert.startsAt);
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: CONCERT_TIME_ZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
    const month = parts.find((p) => p.type === 'month')?.value ?? '01';
    const day = parts.find((p) => p.type === 'day')?.value ?? '01';
    const key = `${year}-${month}-${day}`;

    if (!groups.has(key)) {
      const weekday = new Intl.DateTimeFormat('en-US', {
        timeZone: CONCERT_TIME_ZONE,
        weekday: 'long',
      }).format(date);
      const dateLabel = new Intl.DateTimeFormat('en-US', {
        timeZone: CONCERT_TIME_ZONE,
        month: 'short',
        day: 'numeric',
      }).format(date);
      groups.set(key, {
        key,
        weekday,
        dateLabel,
        concerts: [],
      });
    }
    groups.get(key)!.concerts.push(concert);
  }

  return [...groups.values()];
});

function applyInitialUrlFilters() {
  if (typeof window === 'undefined') return;
  const params = new URLSearchParams(window.location.search);
  const urlCity = params.get('city')?.trim() || '';
  const urlRegion = params.get('region')?.trim() || '';
  const urlQ = params.get('q')?.trim() || '';
  const urlSort = params.get('sort')?.trim() || '';
  const urlDateRange = params.get('dateRange')?.trim() || '';

  if (urlCity) {
    city.value = urlCity;
  }
  if (urlRegion) {
    region.value = urlRegion;
  }
  if (urlQ) {
    searchText.value = urlQ;
  }
  if (
    urlSort === 'soonest' ||
    urlSort === 'featured' ||
    urlSort === 'trending_week'
  ) {
    sort.value = urlSort;
  }
  if (urlDateRange === '7' || urlDateRange === '30' || urlDateRange === 'all') {
    dateRange.value = urlDateRange;
  }
}

applyInitialUrlFilters();

function syncFiltersToUrl() {
  if (typeof window === 'undefined' || !window.history?.replaceState) return;
  const params = new URLSearchParams();
  if (city.value.trim()) {
    params.set('city', city.value.trim());
  }
  if (region.value.trim()) {
    params.set('region', region.value.trim());
  }
  if (searchText.value.trim()) {
    params.set('q', searchText.value.trim());
  }
  if (sort.value && sort.value !== 'soonest') {
    params.set('sort', sort.value);
  }
  if (dateRange.value && dateRange.value !== '30') {
    params.set('dateRange', dateRange.value);
  }
  const query = params.toString();
  const nextUrl = query
    ? `${window.location.pathname}?${query}`
    : window.location.pathname;
  window.history.replaceState(window.history.state, '', nextUrl);
}

const handleCityChange = (nextCity: string) => {
  city.value = nextCity;
  syncFiltersToUrl();
  void loadPersistedConcerts();
};

const handleResetFilters = () => {
  clearSearchDebounceTimer();
  const hadServerFilter = Boolean(
    city.value.trim() ||
    region.value.trim() ||
    searchText.value.trim() ||
    dateRange.value !== '30' ||
    sort.value !== 'soonest',
  );
  isResettingFilters = true;
  try {
    clearFilters();
  } finally {
    isResettingFilters = false;
  }
  viewMode.value = 'list';
  syncFiltersToUrl();
  if (hadServerFilter) {
    void loadPersistedConcerts();
  }
};

const pageMessage = ref('');
const pageMessageType = ref<'success' | 'error'>('success');

const sortSummary = computed(() =>
  sort.value === 'soonest'
    ? 'Sorted by earliest upcoming start time.'
    : sort.value === 'trending_week'
      ? 'Sorted by upvotes from the last seven days.'
      : 'Sorted by featured priority.',
);

const pageMessageClass = computed(() =>
  pageMessageType.value === 'success'
    ? 'ez-concerts__message ez-concerts__message--success'
    : 'ez-concerts__message ez-concerts__message--error',
);

const isPersistedConcert = (concert: ConcertListItem) =>
  !concert.id.startsWith('concert-preview-');

const setUpvoting = (concertId: string, isUpvoting: boolean) => {
  const next = new Set(upvotingConcertIds.value);
  if (isUpvoting) {
    next.add(concertId);
  } else {
    next.delete(concertId);
  }
  upvotingConcertIds.value = next;
};

const updateConcertEngagement = (
  concertId: string,
  engagement: Pick<
    ConcertListItem,
    'upvoteCount' | 'upvotedByMe' | 'trendingWeekUpvotes'
  >,
) => {
  const applyEngagement = (concert: ConcertListItem): ConcertListItem =>
    concert.id === concertId
      ? {
          ...concert,
          upvoteCount: engagement.upvoteCount,
          upvotedByMe: engagement.upvotedByMe,
          trendingWeekUpvotes: engagement.trendingWeekUpvotes,
        }
      : concert;

  persistedConcerts.value = persistedConcerts.value.map(applyEngagement);
};

const loadPersistedConcerts = async () => {
  const requestId = ++latestConcertsRequest;
  isLoadingConcerts.value = true;
  pageMessage.value = '';
  concertsLoadError.value = '';

  try {
    const token = user.value ? await user.value.getIdToken() : undefined;

    if (requestId !== latestConcertsRequest) {
      return;
    }

    const nowDate = new Date();
    const startsBefore =
      dateRange.value === 'all'
        ? undefined
        : new Date(
            nowDate.getTime() +
              Number.parseInt(dateRange.value, 10) * 24 * 60 * 60 * 1000,
          ).toISOString();

    const response = await fetchConcerts(token, {
      sort: sort.value,
      startsAfter: nowDate.toISOString(),
      ...(startsBefore ? { startsBefore } : {}),
      pageSize: 100,
      ...(city.value.trim() ? { city: city.value.trim() } : {}),
      ...(region.value.trim() ? { region: region.value.trim() } : {}),
      ...(searchText.value.trim() ? { q: searchText.value.trim() } : {}),
    });

    if (requestId !== latestConcertsRequest) {
      return;
    }

    const concerts = Array.isArray(response?.data) ? response.data : [];
    serverTotal.value =
      typeof response?.total === 'number' ? response.total : null;
    persistedConcerts.value = concerts.map((concert) =>
      mapConcertToListItem(concert, {
        sourceLabel: 'Concerts DB',
        displayTags: [concert.genre],
      }),
    );
    hasLoadedPersistedConcerts.value = true;
  } catch {
    if (requestId !== latestConcertsRequest) {
      return;
    }

    persistedConcerts.value = [];
    serverTotal.value = null;
    hasLoadedPersistedConcerts.value = true;
    concertsLoadError.value =
      'Unable to load upcoming concerts right now. Please try again.';
  } finally {
    if (requestId === latestConcertsRequest) {
      isLoadingConcerts.value = false;
    }
  }
};

const handleConcertsChanged = () => {
  void loadPersistedConcerts();
};

const handleToggleUpvote = async (concert: ConcertListItem) => {
  if (
    !user.value ||
    !isPersistedConcert(concert) ||
    upvotingConcertIds.value.has(concert.id)
  ) {
    return;
  }

  const nextEngagement = {
    upvoteCount: Math.max(
      0,
      (concert.upvoteCount ?? 0) + (concert.upvotedByMe ? -1 : 1),
    ),
    upvotedByMe: !concert.upvotedByMe,
    trendingWeekUpvotes: Math.max(
      0,
      (concert.trendingWeekUpvotes ?? 0) + (concert.upvotedByMe ? -1 : 1),
    ),
  };

  updateConcertEngagement(concert.id, nextEngagement);
  setUpvoting(concert.id, true);

  try {
    const token = await user.value.getIdToken();
    const engagement = concert.upvotedByMe
      ? await removeConcertUpvote(token, concert.id)
      : await upvoteConcert(token, concert.id);
    updateConcertEngagement(concert.id, engagement);
  } catch {
    updateConcertEngagement(concert.id, {
      upvoteCount: concert.upvoteCount ?? 0,
      upvotedByMe: concert.upvotedByMe ?? false,
      trendingWeekUpvotes: concert.trendingWeekUpvotes ?? 0,
    });
    pageMessageType.value = 'error';
    pageMessage.value = 'Unable to update your upvote right now.';
  } finally {
    setUpvoting(concert.id, false);
  }
};

watch(
  user,
  () => {
    void loadPersistedConcerts();
  },
  { immediate: true },
);

watch([searchText, sort, dateRange, city, region], () => {
  syncFiltersToUrl();
});

watch(
  sort,
  () => {
    if (hasLoadedPersistedConcerts.value && !isResettingFilters) {
      void loadPersistedConcerts();
    }
  },
  { flush: 'sync' },
);

watch(
  dateRange,
  () => {
    if (hasLoadedPersistedConcerts.value && !isResettingFilters) {
      void loadPersistedConcerts();
    }
  },
  { flush: 'sync' },
);

watch(
  searchText,
  () => {
    if (!hasLoadedPersistedConcerts.value || isResettingFilters) {
      return;
    }
    clearSearchDebounceTimer();
    searchDebounceTimer = setTimeout(() => {
      searchDebounceTimer = null;
      void loadPersistedConcerts();
    }, 250);
  },
  { flush: 'sync' },
);

const scrollToHashTarget = async (hash?: string) => {
  if (hash !== '#add-show') {
    return;
  }
  await nextTick();
  const target = document.getElementById('add-show');
  if (target && typeof target.scrollIntoView === 'function') {
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
};

watch(
  () =>
    route?.hash ?? (typeof window !== 'undefined' ? window.location.hash : ''),
  (hash) => {
    void scrollToHashTarget(hash);
  },
);

onMounted(() => {
  window.addEventListener('concerts:changed', handleConcertsChanged);
  const initialHash =
    route?.hash ?? (typeof window !== 'undefined' ? window.location.hash : '');
  void scrollToHashTarget(initialHash);
});

onBeforeUnmount(() => {
  clearSearchDebounceTimer();
  window.removeEventListener('concerts:changed', handleConcertsChanged);
});
</script>

<style scoped>
.ez-concerts {
  background: var(--ez-surface, #ffffff);
  color: var(--ez-ink, #0a0a0a);
}

.ez-cal-hero {
  background: var(--ez-ink, #0a0a0a);
  color: var(--ez-text-on-dark, #ffffff);
  padding: 48px 40px 44px;
}

.ez-cal-hero__inner {
  max-width: 1160px;
  margin: 0 auto;
}

.ez-cal-hero__eyebrow {
  margin: 0 0 12px;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--ez-mint, #6dd5a5);
}

.ez-cal-hero__title {
  margin: 0;
  max-width: 18ch;
  font-size: clamp(32px, 5vw, 52px);
  font-weight: 800;
  line-height: 1.05;
  letter-spacing: -0.03em;
  color: var(--ez-text-on-dark, #ffffff);
}

.ez-cal-hero__subtitle {
  margin: 14px 0 0;
  max-width: 60ch;
  font-size: 17px;
  line-height: 1.55;
  color: var(--ez-text-muted-on-dark, #c4c4c8);
}

.ez-cal-hero__controls {
  margin-top: 24px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.ez-cal-hero__search {
  max-width: 640px;
}

.ez-cal-hero__input {
  width: 100%;
  min-height: 52px;
  padding: 0 18px;
  border: 1px solid transparent;
  border-radius: var(--ez-radius-control, 12px);
  background: var(--ez-surface, #ffffff);
  color: var(--ez-ink, #0a0a0a);
  font-family: inherit;
  font-size: 15px;
  font-weight: 500;
  box-sizing: border-box;
}

.ez-city-pills {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.ez-city-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: 0 16px;
  border-radius: var(--ez-radius-pill, 999px);
  border: 1px solid #3f3f46;
  background: transparent;
  color: var(--ez-text-on-dark, #ffffff);
  font-size: 14px;
  font-weight: 600;
}

.ez-city-pill:hover {
  border-color: var(--ez-mint, #6dd5a5);
}

.ez-city-pill--active {
  background: var(--ez-mint, #6dd5a5);
  border-color: var(--ez-mint, #6dd5a5);
  color: var(--ez-ink, #0a0a0a);
  font-weight: 700;
}

.ez-concerts__body {
  max-width: 1240px;
  margin: 0 auto;
  padding: 32px 40px 56px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 32px;
}

.ez-concerts__message {
  margin: 0;
  padding: 12px 16px;
  border-radius: var(--ez-radius-control, 12px);
  font-size: 14px;
  font-weight: 600;
}

.ez-concerts__message--success {
  background: var(--ez-mint-soft, #d9f7e8);
  color: var(--ez-green-strong, #0b5a3c);
}

.ez-concerts__message--error {
  background: #fee2e2;
  color: #991b1b;
}

.ez-concerts__layout {
  display: flex;
  flex-wrap: wrap;
  gap: 32px;
  align-items: flex-start;
}

.ez-concerts__main {
  flex: 999 1 560px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.ez-concerts__results {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.ez-concerts__results-label {
  margin: 0;
  font-size: 16px;
  font-weight: 800;
  color: var(--ez-ink, #0a0a0a);
}

.ez-concerts__results-subtitle,
.ez-concerts__results-note {
  margin: 4px 0 0;
  font-size: 14px;
  color: var(--ez-text-muted, #4b5563);
}

.ez-concerts__reset-btn {
  min-height: 44px;
  padding: 0 16px;
  border-radius: var(--ez-radius-control, 12px);
  border: 1px solid var(--ez-border-strong, #d1d5db);
  background: var(--ez-surface, #ffffff);
  color: var(--ez-ink, #0a0a0a);
  font-size: 14px;
  font-weight: 700;
}

.ez-concerts__reset-btn:hover {
  border-color: var(--ez-ink, #0a0a0a);
}

.ez-concerts__groups {
  display: flex;
  flex-direction: column;
  gap: 28px;
}

.ez-day-group__header {
  display: flex;
  align-items: baseline;
  gap: 12px;
  margin-bottom: 12px;
}

.ez-day-group__day {
  margin: 0;
  font-size: 28px;
  font-weight: 800;
  line-height: 1.1;
  letter-spacing: -0.02em;
  color: var(--ez-ink, #0a0a0a);
}

.ez-day-group__date {
  font-size: 15px;
  font-weight: 600;
  color: var(--ez-text-muted, #4b5563);
}

.ez-day-group__list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.ez-concerts__empty {
  padding: 36px 24px;
  border-radius: var(--ez-radius-card, 16px);
  background: var(--ez-surface-soft, #f6f7f8);
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}

.ez-concerts__empty h2,
.ez-concerts__empty p {
  margin: 0;
}

.ez-concerts__empty p {
  color: var(--ez-text-muted, #4b5563);
}

.ez-sidebar {
  flex: 1 1 320px;
  max-width: 400px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.ez-action-card {
  padding: 24px;
  border-radius: var(--ez-radius-card, 16px);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ez-action-card--dark {
  background: var(--ez-ink, #0a0a0a);
  color: var(--ez-text-on-dark, #ffffff);
}

.ez-action-card--mint {
  background: var(--ez-mint, #6dd5a5);
  color: var(--ez-ink, #0a0a0a);
}

.ez-action-card--soft {
  background: var(--ez-surface-soft, #f6f7f8);
  color: var(--ez-ink, #0a0a0a);
}

.ez-action-card__eyebrow {
  margin: 0;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
}

.ez-action-card__eyebrow--mint {
  color: var(--ez-mint, #6dd5a5);
}

.ez-action-card__eyebrow--strong {
  color: var(--ez-green-strong, #0b5a3c);
}

.ez-action-card__eyebrow--green {
  color: var(--ez-green-text, #0b6b47);
}

.ez-action-card__title {
  margin: 0;
  font-size: 22px;
  font-weight: 800;
  line-height: 1.2;
}

.ez-action-card__copy {
  margin: 0;
  font-size: 15px;
  line-height: 1.5;
  opacity: 0.9;
}

.ez-card-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  align-self: flex-start;
  min-height: 44px;
  padding: 0 18px;
  margin-top: 6px;
  border-radius: var(--ez-radius-control, 12px);
  font-size: 14px;
  font-weight: 700;
  text-decoration: none;
}

.ez-card-btn--mint {
  background: var(--ez-mint, #6dd5a5);
  color: var(--ez-ink, #0a0a0a);
}

.ez-card-btn--dark {
  background: var(--ez-ink, #0a0a0a);
  color: var(--ez-text-on-dark, #ffffff);
}

.ez-concerts__submit-section {
  scroll-margin-top: 84px;
}

.ez-concerts__submit-gate {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  padding: 24px 28px;
  border-radius: var(--ez-radius-card, 16px);
  border: 1px solid var(--ez-border, #e5e7eb);
  background: var(--ez-surface-soft, #f6f7f8);
}

.ez-concerts__submit-gate-copy {
  max-width: 620px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

@media (max-width: 900px) {
  .ez-sidebar {
    max-width: 100%;
    width: 100%;
  }
}

@media (max-width: 640px) {
  .ez-cal-hero {
    padding: 36px 16px 32px;
  }

  .ez-concerts__body {
    padding: 24px 16px 40px;
  }
}
</style>
