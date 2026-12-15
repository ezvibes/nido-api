<template>
  <section class="concerts-page">
    <header class="concerts-page__hero">
      <div class="concerts-page__hero-overlay">
        <p class="concerts-page__eyebrow">EZ Vibes live music discovery</p>
        <h2>Concerts</h2>
      </div>
    </header>

    <p v-if="pageMessage" :class="pageMessageClass">{{ pageMessage }}</p>

    <section
      v-if="!user && !isDev"
      class="concerts-page__partner-cta"
      aria-label="Venue partner sign in"
    >
      <div class="concerts-page__partner-cta-copy">
        <p class="concerts-page__partner-eyebrow">
          Venue Partners &amp; Talent Buyers
        </p>
        <h3>Posting shows for your venue?</h3>
        <p>
          Sign in with Google to claim your venue and upload concert posters in
          seconds.
        </p>
      </div>
      <router-link
        to="/login"
        class="button-primary concerts-page__partner-btn"
      >
        Continue with Google
      </router-link>
    </section>

    <IngestionUploadPanel v-if="user || isDev" />

    <ConcertFiltersBar
      :search-text="searchText"
      :city="city"
      :date-range="dateRange"
      :sort="sort"
      :source="source"
      @update:search-text="searchText = $event"
      @update:city="handleCityChange"
      @update:date-range="dateRange = $event"
      @update:sort="sort = $event"
      @update:source="source = $event"
    />

    <section class="concerts-page__results">
      <div>
        <p class="concerts-page__results-label">
          {{ filteredConcerts.length }} concerts
        </p>
        <p class="concerts-page__results-subtitle">
          {{ isLoadingConcerts ? 'Loading upcoming concerts…' : sortSummary }}
        </p>
        <p
          v-if="
            !isLoadingConcerts &&
            serverTotal !== null &&
            persistedConcerts.length < serverTotal
          "
          class="concerts-page__results-note"
        >
          Showing first {{ persistedConcerts.length }} of
          {{ serverTotal }} matching concerts — refine filters to narrow results
        </p>
      </div>
      <button
        class="button-secondary"
        type="button"
        @click="handleResetFilters"
      >
        Reset filters
      </button>
    </section>

    <section v-if="filteredConcerts.length" class="concerts-page__list">
      <ConcertCard
        v-for="concert in filteredConcerts"
        :key="concert.id"
        :concert="concert"
        :is-upvoting="upvotingConcertIds.has(concert.id)"
        :can-upvote="Boolean(user) && isPersistedConcert(concert)"
        @toggle-upvote="handleToggleUpvote"
      />
    </section>

    <section v-else class="concerts-page__empty">
      <template v-if="concertsLoadError">
        <h2>Unable to load concerts.</h2>
        <p>{{ concertsLoadError }}</p>
        <button
          class="button-secondary"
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

    <NewsletterSignupBanner utm-source="nido_concerts_feed" />
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import ConcertCard from '../components/concerts/ConcertCard.vue';
import ConcertFiltersBar from '../components/concerts/ConcertFiltersBar.vue';
import IngestionUploadPanel from '../components/ingestion/IngestionUploadPanel.vue';
import NewsletterSignupBanner from '../components/newsletter/NewsletterSignupBanner.vue';
import { useConcertFilters } from '../composables/useConcertFilters';
import {
  fetchConcerts,
  removeConcertUpvote,
  upvoteConcert,
} from '../composables/useApi';
import { useAuth } from '../composables/useAuth';
import { useDocumentMeta } from '../composables/useDocumentMeta';
import { mapConcertToListItem, type ConcertListItem } from '../types/concerts';

const { user } = useAuth();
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
  sort,
  source,
  filteredConcerts,
  clearFilters,
} = useConcertFilters(persistedConcerts);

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
    ? 'concerts-page__message concerts-page__message--success'
    : 'concerts-page__message concerts-page__message--error',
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

onMounted(() => {
  window.addEventListener('concerts:changed', handleConcertsChanged);
});

onBeforeUnmount(() => {
  clearSearchDebounceTimer();
  window.removeEventListener('concerts:changed', handleConcertsChanged);
});
</script>

<style scoped>
.concerts-page {
  display: grid;
  gap: 1.5rem;
}

.concerts-page__hero {
  display: grid;
  place-items: center;
  min-height: clamp(19rem, 38vw, 30rem);
  overflow: hidden;
  border-radius: var(--ez-radius-card, 16px);
  background-color: var(--ez-ink, #0a0a0a);
  background-image: url('https://cb68d5340ef83a9d76eb.cdn6.editmysite.com/uploads/b/cb68d5340ef83a9d76eb36aa80e24b2ce574c25effd71d09013454911b4684ee/IMG_0418%202_1755022409.jpg?width=2400&optimize=medium');
  background-position: center;
  background-size: cover;
  border: 1px solid var(--ez-border, #e5e7eb);
}

.concerts-page__hero-overlay {
  width: 100%;
  box-sizing: border-box;
  padding: 2rem 1.25rem;
  background: rgba(10, 10, 10, 0.56);
  color: var(--ez-text-on-dark, #ffffff);
  text-align: center;
}

.concerts-page__hero h2 {
  margin: 0;
  font-family: var(--font-sans);
  font-size: clamp(1.75rem, 4.4vw, 3.35rem);
  font-weight: 800;
  line-height: 1.05;
  letter-spacing: -0.03em;
  text-wrap: balance;
}

.concerts-page__results p,
.concerts-page__empty h2,
.concerts-page__empty p {
  margin: 0;
}

.concerts-page__eyebrow {
  font-size: 0.8rem;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: rgba(255, 255, 255, 0.76);
  margin: 0 0 0.45rem;
}

.button-secondary {
  border-radius: 999px;
  padding: 0.75rem 1.1rem;
  font-weight: 600;
}

.button-secondary {
  border: 1px solid var(--border);
  background: white;
  color: var(--text-dark);
}

.concerts-page__results {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 1rem;
}

.concerts-page__results-label {
  font-size: 0.95rem;
  font-weight: 700;
}

.concerts-page__message {
  margin: 0;
  padding: 0.85rem 1rem;
  border-radius: 0.8rem;
  border: 1px solid var(--border);
}

.concerts-page__message--success {
  background: rgba(40, 93, 51, 0.08);
  color: #285d33;
}

.concerts-page__message--error {
  background: rgba(180, 35, 24, 0.08);
  color: #b42318;
}

.concerts-page__results-subtitle {
  color: var(--text-light);
}

.concerts-page__results-note {
  margin-top: 0.25rem;
  font-size: 0.85rem;
  color: var(--text-light);
}

.concerts-page__list {
  display: grid;
  gap: 1.25rem;
}

.concerts-page__empty {
  padding: 2.5rem 1.5rem;
  text-align: center;
  border: 1px dashed var(--border);
  border-radius: 1rem;
  background: rgba(255, 255, 255, 0.6);
}

.concerts-page__empty p {
  margin-top: 0.45rem;
  color: var(--text-light);
}

.concerts-page__partner-cta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding: 1.15rem 1.35rem;
  margin-bottom: 1.25rem;
  border-radius: 0.9rem;
  border: 1px solid var(--border);
  background: var(--card-bg, #ffffff);
}

.concerts-page__partner-eyebrow {
  margin: 0 0 0.2rem;
  font-size: 0.75rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--ez-green-text, #0b6b47);
}

.concerts-page__partner-cta-copy h3 {
  margin: 0 0 0.2rem;
  font-size: 1.1rem;
}

.concerts-page__partner-cta-copy p:last-child {
  margin: 0;
  color: var(--text-light);
  font-size: 0.92rem;
}

.concerts-page__partner-btn {
  white-space: nowrap;
  text-decoration: none;
}

@media (max-width: 759px) {
  .concerts-page__partner-cta {
    flex-direction: column;
    align-items: flex-start;
  }
}

@media (min-width: 760px) {
  .concerts-page__hero h2 {
    font-size: clamp(2.05rem, 4.1vw, 3.25rem);
    white-space: nowrap;
  }
}

@media (max-width: 759px) {
  .concerts-page__results {
    flex-direction: column;
    align-items: stretch;
  }
}
</style>
