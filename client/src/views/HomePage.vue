<template>
  <div class="ez-home">
    <section class="ez-hero" aria-labelledby="home-hero-title">
      <div class="ez-hero__inner">
        <p class="ez-hero__eyebrow">NC CONCERT CALENDAR</p>
        <h1 id="home-hero-title" class="ez-hero__title">
          What's happening in NC live music
        </h1>
        <p class="ez-hero__subtitle">
          Every show worth showing up for, from Raleigh to Wilmington. Curated
          by EZ Vibes, with help from the community.
        </p>

        <div class="ez-hero__controls">
          <form class="ez-hero__search" @submit.prevent="handleSearchSubmit">
            <label class="sr-only" for="home-concert-search">
              Search artists, venues, or cities
            </label>
            <input
              id="home-concert-search"
              v-model="searchQuery"
              type="search"
              placeholder="Search artists, venues, or cities"
              class="ez-hero__input"
              data-testid="home-search-input"
            />
            <button type="submit" class="ez-hero__search-btn">
              Search shows
            </button>
          </form>

          <div
            class="ez-city-chips"
            role="group"
            aria-label="Filter upcoming shows by North Carolina city"
          >
            <button
              v-for="city in cityOptions"
              :key="city.slug"
              type="button"
              class="ez-city-chip"
              :class="{ 'ez-city-chip--active': selectedCity === city.slug }"
              :aria-pressed="selectedCity === city.slug"
              @click="selectCity(city.slug)"
            >
              {{ city.label }}
            </button>
          </div>
        </div>
      </div>
    </section>

    <div class="ez-home__body">
      <div class="ez-home__grid">
        <section
          class="ez-upcoming"
          aria-labelledby="upcoming-nc-heading"
          data-testid="home-upcoming-section"
        >
          <div class="ez-upcoming__header">
            <h2 id="upcoming-nc-heading" class="ez-section-title">
              {{ upcomingHeading }}
            </h2>
            <router-link :to="calendarTarget" class="ez-upcoming__all-link">
              Browse full calendar
            </router-link>
          </div>

          <div
            v-if="isLoadingUpcoming"
            class="ez-upcoming__loading"
            aria-live="polite"
          >
            Loading upcoming North Carolina shows...
          </div>

          <ul
            v-else-if="upcomingConcerts.length"
            class="ez-show-list"
            data-testid="home-upcoming-grid"
          >
            <li
              v-for="concert in upcomingConcerts"
              :key="concert.id"
              class="ez-show-row"
            >
              <div class="ez-show-row__media">
                <img
                  v-if="concert.posterUrl && !brokenPosters.has(concert.id)"
                  :src="concert.posterUrl"
                  :alt="`${concert.title} poster`"
                  loading="lazy"
                  class="ez-show-row__img"
                  @error="markPosterBroken(concert.id)"
                />
                <div
                  v-else
                  class="ez-show-row__tile"
                  :style="getTonalTileStyle(concert.id)"
                  aria-hidden="true"
                >
                  {{ getConcertInitials(concert) }}
                </div>
              </div>

              <div class="ez-show-row__main">
                <time class="ez-show-row__time" :datetime="concert.startsAt">
                  {{ formatShowTime(concert.startsAt) }}
                </time>
                <h3 class="ez-show-row__title">
                  <router-link
                    :to="getConcertDetailPath(concert)"
                    class="ez-show-row__link"
                  >
                    {{ getConcertHeadline(concert) }}
                  </router-link>
                </h3>
                <p class="ez-show-row__meta">
                  {{ formatVenueLine(concert) }}
                </p>
                <span v-if="concert.genre" class="ez-show-row__chip">
                  {{ concert.genre }}
                </span>
              </div>

              <div class="ez-show-row__actions">
                <a
                  v-if="getSafeTicketUrl(concert.ticketUrl)"
                  :href="getSafeTicketUrl(concert.ticketUrl)!"
                  target="_blank"
                  rel="noopener noreferrer"
                  class="ez-row-btn ez-row-btn--dark"
                >
                  Get tickets
                </a>
                <router-link
                  v-else
                  :to="getConcertDetailPath(concert)"
                  class="ez-row-btn ez-row-btn--outline"
                >
                  View details
                </router-link>
              </div>
            </li>
          </ul>

          <div
            v-else
            class="ez-upcoming__empty"
            data-testid="home-upcoming-empty"
          >
            <h3>No upcoming shows match that filter</h3>
            <p>
              Explore the full North Carolina concert calendar or add a show
              from your venue or band.
            </p>
            <div class="ez-upcoming__empty-actions">
              <router-link to="/concerts" class="ez-card-btn ez-card-btn--dark">
                Browse full calendar
              </router-link>
              <router-link
                :to="addShowTarget"
                class="ez-card-btn ez-card-btn--outline"
              >
                Add a show
              </router-link>
            </div>
          </div>
        </section>

        <aside class="ez-sidebar" aria-label="Featured actions">
          <div class="ez-action-card ez-action-card--dark">
            <p class="ez-action-card__eyebrow ez-action-card__eyebrow--mint">
              Weekly editorial
            </p>
            <h3 class="ez-action-card__title">Top Picks</h3>
            <p class="ez-action-card__copy">
              Our editors' shortlist of standout North Carolina shows every
              week, straight from local stages.
            </p>
            <a
              href="https://ezvibes.us/top-picks"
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
            <h3 class="ez-action-card__title">Know a show we're missing?</h3>
            <p class="ez-action-card__copy">
              Bands, promoters, and venues can upload concert posters and
              publish dates in seconds.
            </p>
            <router-link
              :to="addShowTarget"
              class="ez-card-btn ez-card-btn--dark"
            >
              Add a show
            </router-link>
          </div>

          <div class="ez-action-card ez-action-card--soft">
            <p class="ez-action-card__eyebrow ez-action-card__eyebrow--green">
              Save &amp; submit
            </p>
            <h3 class="ez-action-card__title">Take it with you</h3>
            <p class="ez-action-card__copy">
              Sign in to bookmark upcoming shows, upvote favorites, and manage
              your venue submissions.
            </p>
            <button
              v-if="!user"
              type="button"
              class="ez-card-btn ez-card-btn--dark"
              data-testid="hero-google-signin"
              @click="signInWithGoogle"
            >
              Continue with Google
            </button>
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

      <div class="ez-home__newsletter">
        <NewsletterSignupBanner utm-source="nido_home" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { CONCERT_TIME_ZONE } from '../../../src/common/concert-time';
import NewsletterSignupBanner from '../components/newsletter/NewsletterSignupBanner.vue';
import { fetchConcerts } from '../composables/useApi';
import { useAuth } from '../composables/useAuth';
import { useDocumentMeta } from '../composables/useDocumentMeta';
import { mapConcertToListItem, type ConcertListItem } from '../types/concerts';
import {
  buildOutboundTicketUrl,
  computeArtistInitials,
  getConcertDetailPath,
  resolveConcertHeadline,
} from '../utils/concert-presentation';

const { user, signInWithGoogle } = useAuth();
const router = useRouter();

useDocumentMeta(() => {
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://nido-api-9ed65.web.app';
  return {
    title: 'EZ Vibes | NC Concert Calendar & Live Music',
    description:
      'Every show worth showing up for, from Raleigh to Wilmington. Curated by EZ Vibes, with help from the community.',
    canonicalUrl: `${origin}/`,
    ogType: 'website',
    jsonLd: null,
  };
});

const cityOptions = [
  { label: 'All NC', slug: '' },
  { label: 'Raleigh', slug: 'raleigh' },
  { label: 'Durham', slug: 'durham' },
  { label: 'Chapel Hill', slug: 'chapel-hill' },
  { label: 'Wilmington', slug: 'wilmington' },
];

const tonalPalettes = [
  { backgroundColor: '#16312c', color: '#6dd5a5' },
  { backgroundColor: '#2b1a4a', color: '#d9c2ff' },
  { backgroundColor: '#3a1d12', color: '#ffc9a8' },
  { backgroundColor: '#0f2a44', color: '#a8d4ff' },
  { backgroundColor: '#3d1127', color: '#ffb3d1' },
  { backgroundColor: '#2d2a0e', color: '#f0e68c' },
];

const searchQuery = ref('');
const selectedCity = ref('');
const upcomingConcerts = ref<ConcertListItem[]>([]);
const isLoadingUpcoming = ref(true);
const brokenPosters = ref(new Set<string>());

const addShowTarget = computed(() => (user.value ? '/concerts' : '/login'));

const calendarTarget = computed(() =>
  selectedCity.value
    ? `/concerts?city=${encodeURIComponent(selectedCity.value)}`
    : '/concerts?region=nc',
);

const upcomingHeading = computed(() => {
  if (!selectedCity.value) {
    return 'Upcoming shows';
  }
  const match = cityOptions.find((c) => c.slug === selectedCity.value);
  return match ? `Upcoming in ${match.label}` : 'Upcoming shows';
});

const getTonalTileStyle = (id: string) => {
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return tonalPalettes[hash % tonalPalettes.length];
};

const getConcertHeadline = (concert: ConcertListItem) =>
  resolveConcertHeadline(concert).headline;

const getConcertInitials = (concert: ConcertListItem) =>
  computeArtistInitials(getConcertHeadline(concert) || concert.title);

const getSafeTicketUrl = (ticketUrl?: string | null) =>
  buildOutboundTicketUrl(ticketUrl);

const formatShowTime = (startsAt: string) =>
  new Intl.DateTimeFormat('en-US', {
    timeZone: CONCERT_TIME_ZONE,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(startsAt));

const formatVenueLine = (concert: ConcertListItem) => {
  const venueName = concert.venue?.name || 'Venue TBA';
  const city = concert.venue?.city;
  const region = concert.venue?.region;
  const location = [city, region].filter(Boolean).join(', ');
  return location ? `${venueName} · ${location}` : venueName;
};

const markPosterBroken = (id: string) => {
  const next = new Set(brokenPosters.value);
  next.add(id);
  brokenPosters.value = next;
};

const loadUpcomingConcerts = async () => {
  isLoadingUpcoming.value = true;
  try {
    const token = user.value
      ? await user.value.getIdToken?.().catch(() => undefined)
      : undefined;
    const response = await fetchConcerts(token, {
      sort: 'soonest',
      startsAfter: new Date().toISOString(),
      pageSize: 6,
      ...(selectedCity.value ? { city: selectedCity.value } : { region: 'nc' }),
    });
    const items = Array.isArray(response?.data) ? response.data : [];
    upcomingConcerts.value = items
      .slice(0, 6)
      .map((item) => mapConcertToListItem(item));
  } catch {
    upcomingConcerts.value = [];
  } finally {
    isLoadingUpcoming.value = false;
  }
};

const selectCity = (citySlug: string) => {
  selectedCity.value = citySlug;
  void loadUpcomingConcerts();
};

const handleSearchSubmit = () => {
  const q = searchQuery.value.trim();
  const query: Record<string, string> = {};
  if (q) {
    query.q = q;
  }
  if (selectedCity.value) {
    query.city = selectedCity.value;
  } else {
    query.region = 'nc';
  }
  void router.push({ path: '/concerts', query });
};

onMounted(() => {
  void loadUpcomingConcerts();
});
</script>

<style scoped>
.ez-home {
  background: var(--ez-surface, #ffffff);
  color: var(--ez-ink, #0a0a0a);
}

.ez-hero {
  background: var(--ez-ink, #0a0a0a);
  color: var(--ez-text-on-dark, #ffffff);
  padding: 56px 40px 40px;
}

.ez-hero__inner {
  max-width: 1160px;
  margin: 0 auto;
}

.ez-hero__eyebrow {
  margin: 0 0 12px;
  font-size: 13px;
  font-weight: 800;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--ez-mint, #6dd5a5);
}

.ez-hero__title {
  margin: 0;
  max-width: 780px;
  font-size: clamp(36px, 5vw, 60px);
  font-weight: 800;
  line-height: 1.05;
  letter-spacing: -0.03em;
  color: var(--ez-text-on-dark, #ffffff);
}

.ez-hero__subtitle {
  margin: 16px 0 0;
  max-width: 620px;
  font-size: 18px;
  line-height: 1.55;
  color: var(--ez-text-muted-on-dark, #c4c4c8);
}

.ez-hero__controls {
  margin-top: 28px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 14px;
}

.ez-hero__search {
  display: flex;
  flex: 1 1 320px;
  max-width: 440px;
  gap: 8px;
}

.ez-hero__input {
  flex: 1 1 auto;
  min-width: 0;
  height: 52px;
  padding: 0 16px;
  border-radius: var(--ez-radius-control, 12px);
  border: 1px solid var(--ez-field-border, #9ca3af);
  background: var(--ez-surface, #ffffff);
  color: var(--ez-ink, #0a0a0a);
  font-family: inherit;
  font-size: 15px;
  box-sizing: border-box;
}

.ez-hero__input::placeholder {
  color: var(--ez-text-muted, #4b5563);
}

.ez-hero__search-btn {
  height: 52px;
  min-width: 44px;
  padding: 0 18px;
  border-radius: var(--ez-radius-control, 12px);
  border: 1px solid var(--ez-mint, #6dd5a5);
  background: var(--ez-mint, #6dd5a5);
  color: var(--ez-ink, #0a0a0a);
  font-size: 14px;
  font-weight: 700;
  white-space: nowrap;
}

.ez-hero__search-btn:hover {
  background: #59c894;
}

.ez-city-chips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.ez-city-chip {
  min-height: 44px;
  padding: 0 18px;
  border-radius: var(--ez-radius-pill, 999px);
  border: 1px solid #2e2e32;
  background: #17171a;
  color: var(--ez-text-on-dark, #ffffff);
  font-size: 14px;
  font-weight: 600;
  white-space: nowrap;
}

.ez-city-chip:hover {
  border-color: var(--ez-mint, #6dd5a5);
}

.ez-city-chip--active {
  background: var(--ez-mint, #6dd5a5);
  border-color: var(--ez-mint, #6dd5a5);
  color: var(--ez-ink, #0a0a0a);
  font-weight: 700;
}

.ez-home__body {
  max-width: 1160px;
  margin: 0 auto;
  padding: 40px 40px 56px;
}

.ez-home__grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 340px;
  gap: 32px;
  align-items: start;
}

.ez-upcoming__header {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 20px;
}

.ez-section-title {
  margin: 0;
  font-size: 26px;
  font-weight: 800;
  letter-spacing: -0.02em;
  color: var(--ez-ink, #0a0a0a);
}

.ez-upcoming__all-link {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  font-size: 14px;
  font-weight: 700;
  color: var(--ez-green-text, #0b6b47);
  text-decoration: underline;
  text-underline-offset: 3px;
}

.ez-upcoming__loading {
  padding: 32px 24px;
  border-radius: var(--ez-radius-card, 16px);
  border: 1px solid var(--ez-border, #e5e7eb);
  background: var(--ez-surface-soft, #f6f7f8);
  color: var(--ez-text-muted, #4b5563);
  font-weight: 600;
}

.ez-show-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.ez-show-row {
  display: grid;
  grid-template-columns: 76px minmax(0, 1fr) auto;
  align-items: center;
  gap: 16px;
  padding: 14px 16px;
  border-radius: var(--ez-radius-card, 16px);
  border: 1px solid var(--ez-border, #e5e7eb);
  background: var(--ez-surface, #ffffff);
}

.ez-show-row__media {
  width: 76px;
  height: 76px;
  border-radius: 12px;
  overflow: hidden;
  flex-shrink: 0;
}

.ez-show-row__img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.ez-show-row__tile {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 22px;
  font-weight: 800;
  letter-spacing: -0.02em;
}

.ez-show-row__main {
  min-width: 0;
}

.ez-show-row__time {
  display: block;
  font-size: 13px;
  font-weight: 700;
  color: var(--ez-green-text, #0b6b47);
  margin-bottom: 4px;
}

.ez-show-row__title {
  margin: 0 0 4px;
  font-size: 18px;
  font-weight: 800;
  letter-spacing: -0.015em;
  line-height: 1.25;
}

.ez-show-row__link {
  color: var(--ez-ink, #0a0a0a);
  text-decoration: none;
}

.ez-show-row__link:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}

.ez-show-row__meta {
  margin: 0;
  font-size: 14px;
  color: var(--ez-text-muted, #4b5563);
}

.ez-show-row__chip {
  display: inline-block;
  margin-top: 8px;
  padding: 3px 10px;
  border-radius: var(--ez-radius-pill, 999px);
  background: var(--ez-chip-gray-bg, #e5e7eb);
  color: var(--ez-chip-gray-text, #1f2937);
  font-size: 12px;
  font-weight: 700;
}

.ez-show-row__actions {
  flex-shrink: 0;
}

.ez-row-btn {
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
}

.ez-row-btn--dark {
  background: var(--ez-ink, #0a0a0a);
  color: var(--ez-text-on-dark, #ffffff);
}

.ez-row-btn--dark:hover {
  background: #262626;
  color: var(--ez-text-on-dark, #ffffff);
}

.ez-row-btn--outline {
  border-color: var(--ez-border-strong, #d1d5db);
  background: var(--ez-surface, #ffffff);
  color: var(--ez-ink, #0a0a0a);
}

.ez-row-btn--outline:hover {
  border-color: var(--ez-ink, #0a0a0a);
}

.ez-upcoming__empty {
  padding: 32px 24px;
  border-radius: var(--ez-radius-card, 16px);
  border: 1px solid var(--ez-border, #e5e7eb);
  background: var(--ez-surface-soft, #f6f7f8);
}

.ez-upcoming__empty h3 {
  margin: 0 0 8px;
  font-size: 20px;
  font-weight: 800;
  color: var(--ez-ink, #0a0a0a);
}

.ez-upcoming__empty p {
  margin: 0 0 20px;
  color: var(--ez-text-muted, #4b5563);
  font-size: 15px;
}

.ez-upcoming__empty-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}

.ez-sidebar {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.ez-action-card {
  padding: 24px;
  border-radius: var(--ez-radius-card, 16px);
  display: flex;
  flex-direction: column;
  align-items: flex-start;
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
  border: 1px solid var(--ez-border, #e5e7eb);
}

.ez-action-card__eyebrow {
  margin: 0;
  font-size: 12px;
  font-weight: 800;
  letter-spacing: 0.08em;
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
  letter-spacing: -0.02em;
  line-height: 1.2;
}

.ez-action-card__copy {
  margin: 0 0 6px;
  font-size: 14px;
  line-height: 1.5;
  opacity: 0.9;
}

.ez-card-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: 0 18px;
  border-radius: var(--ez-radius-control, 12px);
  font-size: 14px;
  font-weight: 700;
  text-decoration: none;
  border: 1px solid transparent;
  cursor: pointer;
}

.ez-card-btn--mint {
  background: var(--ez-mint, #6dd5a5);
  color: var(--ez-ink, #0a0a0a);
}

.ez-card-btn--mint:hover {
  background: #59c894;
}

.ez-card-btn--dark {
  background: var(--ez-ink, #0a0a0a);
  color: var(--ez-text-on-dark, #ffffff);
}

.ez-card-btn--dark:hover {
  background: #262626;
  color: var(--ez-text-on-dark, #ffffff);
}

.ez-card-btn--outline {
  background: var(--ez-surface, #ffffff);
  border-color: var(--ez-border-strong, #d1d5db);
  color: var(--ez-ink, #0a0a0a);
}

.ez-home__newsletter {
  margin-top: 40px;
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

@media (max-width: 960px) {
  .ez-home__grid {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 640px) {
  .ez-hero {
    padding: 40px 16px 32px;
  }

  .ez-hero__search {
    max-width: none;
    flex-direction: column;
  }

  .ez-home__body {
    padding: 28px 16px 40px;
  }

  .ez-show-row {
    grid-template-columns: 64px minmax(0, 1fr);
  }

  .ez-show-row__media {
    width: 64px;
    height: 64px;
  }

  .ez-show-row__actions {
    grid-column: 1 / -1;
  }

  .ez-row-btn {
    width: 100%;
    box-sizing: border-box;
  }
}
</style>
