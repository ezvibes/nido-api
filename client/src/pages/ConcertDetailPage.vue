<template>
  <section class="ez-detail-page">
    <div class="ez-detail-page__inner">
      <nav class="ez-breadcrumb" aria-label="Breadcrumb">
        <router-link to="/concerts" class="ez-breadcrumb__link">
          ← Calendar
        </router-link>
        <template v-if="concert?.venue?.city">
          <span class="ez-breadcrumb__sep" aria-hidden="true">/</span>
          <router-link
            :to="`/concerts?city=${encodeURIComponent(concert.venue.city)}`"
            class="ez-breadcrumb__link"
          >
            {{ concert.venue.city }}
          </router-link>
        </template>
        <template v-if="artistHeadline">
          <span class="ez-breadcrumb__sep" aria-hidden="true">/</span>
          <span class="ez-breadcrumb__current" aria-current="page">
            {{ artistHeadline }}
          </span>
        </template>
      </nav>

      <div
        v-if="loading"
        class="ez-detail-page__state"
        data-testid="concert-detail-loading"
      >
        Loading concert details…
      </div>

      <div
        v-else-if="error || !concert"
        class="ez-detail-page__state ez-detail-page__state--error"
        data-testid="concert-detail-error"
      >
        <h1>Concert not found</h1>
        <p>
          {{
            error ||
            'This concert may have been removed or is not yet publicly available.'
          }}
        </p>
        <router-link to="/concerts" class="ez-detail-btn ez-detail-btn--dark">
          Browse Upcoming Concerts
        </router-link>
      </div>

      <article
        v-else
        class="concert-detail"
        data-testid="concert-detail-article"
      >
        <div class="concert-detail__hero">
          <div class="concert-detail__left">
            <div
              class="concert-detail__poster"
              :class="{ 'concert-detail__poster--zoomable': hasPoster }"
              :role="hasPoster ? 'button' : undefined"
              :tabindex="hasPoster ? 0 : undefined"
              :aria-label="hasPoster ? 'View full-size poster' : undefined"
              @click="hasPoster && (lightboxOpen = true)"
              @keydown.enter="hasPoster && (lightboxOpen = true)"
            >
              <img
                v-if="hasPoster"
                :src="resolvedPoster"
                :alt="`${concert.title} poster`"
                class="concert-detail__poster-img"
                @error="handleImageError"
              />
              <div
                v-else
                class="concert-detail__fallback"
                :class="genreThemeClass"
                :style="tonalTileStyle"
                aria-hidden="true"
              >
                <span class="concert-detail__fallback-initials">
                  {{ artistInitials }}
                </span>
              </div>
              <span v-if="hasPoster" class="concert-detail__zoom-hint">
                Click to enlarge
              </span>
            </div>

            <aside
              class="ez-detail-contributor"
              aria-label="Contribute show details"
            >
              <p class="ez-detail-contributor__title">Spot something off?</p>
              <p class="ez-detail-contributor__copy">
                Venues, bands, and fans help keep the NC calendar accurate.
              </p>
              <router-link
                :to="user ? '/concerts#add-show' : '/login'"
                class="ez-detail-contributor__link"
              >
                Suggest an edit or add a show →
              </router-link>
            </aside>
          </div>

          <div class="concert-detail__main">
            <time class="concert-detail__datetime" :datetime="concert.startsAt">
              {{ formattedDateRange }} ET
            </time>

            <h1 class="concert-detail__artist">{{ artistHeadline }}</h1>
            <p v-if="distinctEventTitle" class="concert-detail__subtitle">
              {{ distinctEventTitle }}
            </p>

            <div
              v-if="detailTags.length"
              class="concert-detail__badges"
              aria-label="Show tags"
            >
              <span
                v-for="tag in detailTags"
                :key="tag.label"
                class="concert-detail__badge"
                :class="`concert-detail__badge--${tag.variant}`"
              >
                {{ tag.label }}
              </span>
            </div>

            <div
              v-if="concert.venue"
              class="concert-detail__venue-block"
              data-testid="venue-section"
            >
              <p class="concert-detail__venue-summary">
                <strong>{{ concert.venue.name }}</strong>
                <span
                  v-if="venueCityState"
                  class="concert-detail__venue-location"
                >
                  <span aria-hidden="true">·&nbsp;</span>{{ venueCityState }}
                </span>
              </p>
              <p v-if="fullVenueAddress" class="concert-detail__venue-address">
                {{ fullVenueAddress }}
              </p>
              <p
                v-if="concert.venue.capacity"
                class="concert-detail__venue-capacity"
              >
                Capacity: {{ concert.venue.capacity.toLocaleString() }}
              </p>
              <a
                :href="googleMapsUrl"
                target="_blank"
                rel="noopener noreferrer"
                class="concert-detail__maps-link"
                data-testid="google-maps-link"
              >
                Directions in Google Maps ↗
              </a>
            </div>

            <dl class="ez-fact-grid" aria-label="Show facts">
              <div class="ez-fact-tile">
                <dt class="ez-fact-tile__label">Doors</dt>
                <dd class="ez-fact-tile__value">TBA</dd>
              </div>
              <div class="ez-fact-tile">
                <dt class="ez-fact-tile__label">Show</dt>
                <dd class="ez-fact-tile__value">{{ showTimeFact }}</dd>
              </div>
              <div class="ez-fact-tile">
                <dt class="ez-fact-tile__label">Price</dt>
                <dd class="ez-fact-tile__value">TBA</dd>
              </div>
              <div class="ez-fact-tile">
                <dt class="ez-fact-tile__label">Ages</dt>
                <dd class="ez-fact-tile__value">TBA</dd>
              </div>
            </dl>

            <div class="concert-detail__actions" aria-label="Concert actions">
              <a
                v-if="safeTicketUrl"
                :href="safeTicketUrl"
                target="_blank"
                rel="noopener noreferrer"
                class="ez-detail-btn ez-detail-btn--mint"
                data-testid="ticket-link"
                @click="handleTicketClick"
              >
                Get tickets →
              </a>

              <button
                type="button"
                class="ez-detail-btn ez-detail-btn--outline"
                :class="{
                  'ez-detail-btn--saved': concert.upvotedByMe,
                }"
                :aria-pressed="Boolean(concert.upvotedByMe)"
                :disabled="upvoting || !user"
                :title="user ? 'Save this show' : 'Sign in to save this show'"
                data-testid="upvote-button"
                @click="handleToggleUpvote"
              >
                <svg
                  viewBox="0 0 24 24"
                  width="18"
                  height="18"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="M12 20.5 4.9 13.8a4.7 4.7 0 0 1 6.6-6.6L12 7.7l.5-.5a4.7 4.7 0 1 1 6.6 6.6L12 20.5Z"
                    :fill="concert.upvotedByMe ? 'currentColor' : 'none'"
                    stroke="currentColor"
                    stroke-width="1.8"
                    stroke-linejoin="round"
                  />
                </svg>
                <span>Save ({{ concert.upvoteCount ?? 0 }})</span>
              </button>

              <a
                :href="googleCalendarUrl"
                target="_blank"
                rel="noopener noreferrer"
                class="ez-detail-btn ez-detail-btn--outline"
                data-testid="google-calendar-link"
                @click="handleGoogleCalendarClick"
              >
                Add to calendar
              </a>

              <button
                type="button"
                class="ez-detail-btn ez-detail-btn--outline"
                data-testid="download-ics-button"
                @click="handleDownloadIcs"
              >
                Download .ics
              </button>

              <button
                type="button"
                class="ez-detail-btn ez-detail-btn--outline"
                data-testid="share-button"
                @click="handleShare"
              >
                {{ shareConfirmed ? 'Link copied!' : 'Share' }}
              </button>
            </div>

            <section
              v-if="hasEditorialTake"
              class="ez-detail-card ez-detail-card--take"
              aria-labelledby="ez-take-heading"
              data-testid="ez-vibes-take"
            >
              <h2 id="ez-take-heading" class="ez-detail-card__title">
                The EZ Vibes take
              </h2>
              <p class="concert-detail__description">
                {{ concert.description }}
              </p>
            </section>
            <section
              v-else-if="concert.description"
              class="ez-detail-card"
              aria-labelledby="show-notes-heading"
            >
              <h2 id="show-notes-heading" class="ez-detail-card__title">
                Show notes
              </h2>
              <p class="concert-detail__description">
                {{ concert.description }}
              </p>
            </section>

            <section
              v-if="sortedLineup.length > 0 || sortedSets.length > 0"
              class="ez-detail-card"
              aria-labelledby="lineup-heading"
            >
              <h2 id="lineup-heading" class="ez-detail-card__title">Lineup</h2>

              <ul v-if="sortedLineup.length > 0" class="concert-detail__lineup">
                <li
                  v-for="entry in sortedLineup"
                  :key="entry.band.id"
                  class="concert-detail__lineup-item"
                >
                  <div class="concert-detail__lineup-info">
                    <span class="concert-detail__band-name">{{
                      entry.band.name
                    }}</span>
                    <span
                      class="concert-detail__role-pill"
                      :class="`concert-detail__role-pill--${entry.performanceRole || 'support'}`"
                    >
                      {{
                        entry.performanceRole === 'headliner'
                          ? 'Headliner'
                          : 'Support'
                      }}
                    </span>
                  </div>
                  <div
                    v-if="entry.band.genres && entry.band.genres.length > 0"
                    class="concert-detail__band-genres"
                  >
                    <span
                      v-for="g in entry.band.genres"
                      :key="g"
                      class="concert-detail__genre-tag"
                    >
                      {{ g }}
                    </span>
                  </div>
                </li>
              </ul>

              <div v-if="sortedSets.length > 0" class="concert-detail__sets">
                <h3 class="concert-detail__subsection-title">Schedule</h3>
                <ul class="concert-detail__set-list">
                  <li
                    v-for="set in sortedSets"
                    :key="set.id"
                    class="concert-detail__set-item"
                  >
                    <strong>{{ set.band?.name || 'Set' }}</strong>
                    <span v-if="set.stageName"> · {{ set.stageName }}</span>
                    <span class="concert-detail__set-time">
                      {{ formatTimeOnly(set.startsAt) }}
                      <template v-if="set.endsAt">
                        – {{ formatTimeOnly(set.endsAt) }}
                      </template>
                    </span>
                  </li>
                </ul>
              </div>
            </section>
          </div>
        </div>

        <NewsletterSignupBanner utm-source="nido_concert_detail" />

        <section
          v-if="relatedConcerts.length > 0 && concert.venue?.city"
          class="ez-related"
          aria-labelledby="more-in-city-heading"
          data-testid="more-in-city-section"
        >
          <div class="ez-related__header">
            <h2 id="more-in-city-heading" class="ez-related__title">
              More this week in {{ concert.venue.city }}
            </h2>
            <router-link
              :to="`/concerts?city=${encodeURIComponent(concert.venue.city)}`"
              class="ez-related__all"
            >
              See all →
            </router-link>
          </div>

          <div class="ez-related__grid">
            <router-link
              v-for="item in relatedConcerts"
              :key="item.id"
              :to="getConcertDetailPath(item)"
              class="ez-related-card"
            >
              <div class="ez-related-card__media">
                <img
                  v-if="item.posterUrl"
                  :src="resolvePosterUrl(item.posterUrl)"
                  :alt="`${item.title} poster`"
                  loading="lazy"
                />
                <div
                  v-else
                  class="ez-related-card__tile"
                  :style="getTonalTileStyle(item.id)"
                  aria-hidden="true"
                >
                  {{
                    computeArtistInitials(
                      resolveConcertHeadline(item).headline || item.title,
                    )
                  }}
                </div>
              </div>
              <div class="ez-related-card__body">
                <time class="ez-related-card__time" :datetime="item.startsAt">
                  {{ formatCompactDateTime(item.startsAt) }}
                </time>
                <strong class="ez-related-card__artist">
                  {{ resolveConcertHeadline(item).headline }}
                </strong>
                <span class="ez-related-card__venue">
                  {{ item.venue?.name || 'Venue TBA' }}
                </span>
              </div>
            </router-link>
          </div>
        </section>
      </article>
    </div>

    <div
      v-if="lightboxOpen && hasPoster"
      class="concert-detail__lightbox"
      role="dialog"
      aria-modal="true"
      aria-label="Full-size concert poster"
      data-testid="poster-lightbox"
      @click.self="lightboxOpen = false"
    >
      <div class="concert-detail__lightbox-inner">
        <button
          type="button"
          class="concert-detail__lightbox-close"
          aria-label="Close poster preview"
          @click="lightboxOpen = false"
        >
          Close
        </button>
        <img
          :src="resolvedPoster"
          :alt="`${concert?.title || 'Concert'} full-size poster`"
          class="concert-detail__lightbox-img"
        />
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { CONCERT_TIME_ZONE } from '../../../src/common/concert-time';
import { useRoute } from 'vue-router';
import {
  fetchConcertById,
  fetchConcerts,
  removeConcertUpvote,
  upvoteConcert,
} from '../composables/useApi';
import { useAuth } from '../composables/useAuth';
import { resolvePosterUrl, type ConcertApiItem } from '../types/concerts';
import NewsletterSignupBanner from '../components/newsletter/NewsletterSignupBanner.vue';
import { useDocumentMeta } from '../composables/useDocumentMeta';
import { trackDiscoveryEvent } from '../utils/analytics';
import {
  buildConcertIcsContent,
  buildConcertMetaSummary,
  buildConcertStructuredData,
  buildGoogleCalendarTemplateUrl,
  buildGoogleMapsVenueUrl,
  buildOutboundTicketUrl,
  computeArtistInitials,
  formatFullVenueAddress,
  getConcertDetailPath,
  getTonalTileStyle,
  resolveConcertHeadline,
  resolveGenreThemeVariant,
} from '../utils/concert-presentation';

const route = useRoute();
const { user } = useAuth();

const concert = ref<ConcertApiItem | null>(null);
const relatedConcerts = ref<ConcertApiItem[]>([]);
const loading = ref(true);
const error = ref('');
const imageError = ref(false);
const lightboxOpen = ref(false);
const upvoting = ref(false);
const shareConfirmed = ref(false);

const concertId = computed(() => String(route.params.id || '').trim());

const resolvedPoster = computed(() =>
  resolvePosterUrl(concert.value?.posterUrl),
);

const hasPoster = computed(
  () => Boolean(resolvedPoster.value) && !imageError.value,
);

const handleImageError = () => {
  imageError.value = true;
};

const safeTicketUrl = computed(() =>
  buildOutboundTicketUrl(concert.value?.ticketUrl),
);

const sortedLineup = computed(() => {
  if (!concert.value?.lineup) return [];
  return [...concert.value.lineup].sort(
    (a, b) => a.performanceOrder - b.performanceOrder,
  );
});

const sortedSets = computed(() => {
  if (!concert.value?.sets) return [];
  return [...concert.value.sets].sort(
    (a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime(),
  );
});

const headlineInfo = computed(() =>
  concert.value
    ? resolveConcertHeadline(concert.value)
    : { headline: '', distinctTitle: '' },
);

const artistHeadline = computed(() => headlineInfo.value.headline);
const distinctEventTitle = computed(() => headlineInfo.value.distinctTitle);

const artistInitials = computed(() =>
  computeArtistInitials(artistHeadline.value || concert.value?.title),
);

const genreThemeClass = computed(
  () =>
    `concert-detail__fallback--${resolveGenreThemeVariant(concert.value?.genre)}`,
);

const tonalTileStyle = computed(() =>
  getTonalTileStyle(concert.value?.id || 'default'),
);

const hasEditorialTake = computed(() => {
  if (!concert.value?.description?.trim()) return false;
  return Boolean(
    concert.value.isTopPick ||
    concert.value.isFeatured ||
    concert.value.editorialLockedAt,
  );
});

interface DetailTag {
  label: string;
  variant: 'pick' | 'featured' | 'genre';
}

const detailTags = computed<DetailTag[]>(() => {
  if (!concert.value) return [];
  const tags: DetailTag[] = [];
  if (concert.value.isTopPick) {
    tags.push({ label: 'Top Pick', variant: 'pick' });
  }
  if (concert.value.isFeatured) {
    tags.push({ label: 'Featured', variant: 'featured' });
  }
  if (concert.value.genre) {
    tags.push({ label: concert.value.genre, variant: 'genre' });
  }
  return tags;
});

const showTimeFact = computed(() => {
  if (!concert.value?.startsAt) return 'TBA';
  const formatted = formatTimeOnly(concert.value.startsAt);
  return formatted ? `${formatted} ET` : 'TBA';
});

const formattedDateRange = computed(() => {
  if (!concert.value?.startsAt) return '';
  const start = new Date(concert.value.startsAt);
  const startStr = new Intl.DateTimeFormat('en-US', {
    timeZone: CONCERT_TIME_ZONE,
    weekday: 'long',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(start);

  if (!concert.value.endsAt) return startStr;
  const end = new Date(concert.value.endsAt);
  const endStr = formatTimeOnly(concert.value.endsAt);
  return Number.isNaN(end.getTime()) ? startStr : `${startStr} – ${endStr}`;
});

function formatTimeOnly(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-US', {
    timeZone: CONCERT_TIME_ZONE,
    hour: 'numeric',
    minute: '2-digit',
  }).format(d);
}

function formatCompactDateTime(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-US', {
    timeZone: CONCERT_TIME_ZONE,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(d);
}

const venueCityState = computed(() => {
  const v = concert.value?.venue;
  if (!v) return '';
  return [v.city, v.region].filter(Boolean).join(', ');
});

const fullVenueAddress = computed(() =>
  formatFullVenueAddress(concert.value?.venue),
);

const googleMapsUrl = computed(() =>
  buildGoogleMapsVenueUrl(concert.value?.venue),
);

const googleCalendarUrl = computed(() =>
  concert.value
    ? buildGoogleCalendarTemplateUrl(concert.value)
    : 'https://calendar.google.com/calendar/render',
);

const canonicalConcertUrl = computed(() => {
  const origin =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://nido-api-9ed65.web.app';
  return concert.value?.id
    ? `${origin}${getConcertDetailPath(concert.value)}`
    : `${origin}/concerts`;
});

useDocumentMeta(() => {
  if (!concert.value) {
    return {
      title: error.value
        ? 'Concert Not Found | EZ Vibes Concerts'
        : 'EZ Vibes Concerts',
      canonicalUrl: canonicalConcertUrl.value,
      jsonLd: null,
    };
  }

  const { title, description } = buildConcertMetaSummary(concert.value);
  const posterImage = hasPoster.value ? resolvedPoster.value : null;
  return {
    title,
    description,
    canonicalUrl: canonicalConcertUrl.value,
    ogType: 'event',
    ogImage: posterImage,
    jsonLd: buildConcertStructuredData(
      concert.value,
      canonicalConcertUrl.value,
      posterImage,
    ),
  };
});

const handleTicketClick = () => {
  if (!concert.value) return;
  void trackDiscoveryEvent('concert_ticket_click', {
    source_surface: 'concert_detail',
    concert_id: concert.value.id,
    concert_city: concert.value.venue?.city || undefined,
  });
};

const handleGoogleCalendarClick = () => {
  if (!concert.value) return;
  void trackDiscoveryEvent('concert_calendar_export', {
    export_type: 'google_calendar',
    concert_id: concert.value.id,
  });
};

const handleDownloadIcs = () => {
  if (!concert.value) return;
  void trackDiscoveryEvent('concert_calendar_export', {
    export_type: 'ics',
    concert_id: concert.value.id,
  });
  const ics = buildConcertIcsContent(concert.value);
  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const slug =
    concert.value.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'concert';
  link.href = url;
  link.download = `${slug}.ics`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

const handleShare = async () => {
  if (!concert.value) return;
  const shareUrl = window.location.href;
  const shareData = {
    title: concert.value.title,
    text: `${artistHeadline.value}${concert.value.venue?.name ? ` at ${concert.value.venue.name}` : ''}`,
    url: shareUrl,
  };

  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function'
  ) {
    try {
      await navigator.share(shareData);
      void trackDiscoveryEvent('concert_share', {
        concert_id: concert.value.id,
        share_method: 'native',
      });
      return;
    } catch {
      // Fall back to clipboard
    }
  }

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(shareUrl);
    void trackDiscoveryEvent('concert_share', {
      concert_id: concert.value.id,
      share_method: 'clipboard',
    });
    shareConfirmed.value = true;
    window.setTimeout(() => {
      shareConfirmed.value = false;
    }, 2500);
  }
};

const handleToggleUpvote = async () => {
  if (!concert.value || !user.value || upvoting.value) return;
  upvoting.value = true;
  try {
    const token = await user.value.getIdToken();
    const response = concert.value.upvotedByMe
      ? await removeConcertUpvote(token, concert.value.id)
      : await upvoteConcert(token, concert.value.id);
    concert.value = {
      ...concert.value,
      upvoteCount: response.upvoteCount,
      upvotedByMe: response.upvotedByMe,
      trendingWeekUpvotes: response.trendingWeekUpvotes,
    };
  } catch (err) {
    console.error('Failed to update concert upvote:', err);
  } finally {
    upvoting.value = false;
  }
};

const loadRelatedConcerts = async (
  city: string,
  currentId: string,
  token?: string,
) => {
  if (!city.trim()) {
    relatedConcerts.value = [];
    return;
  }
  try {
    if (typeof fetchConcerts !== 'function') {
      relatedConcerts.value = [];
      return;
    }
    const now = new Date();
    const weekAhead = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const response = await fetchConcerts(token, {
      city: city.trim(),
      startsAfter: now.toISOString(),
      startsBefore: weekAhead.toISOString(),
      sort: 'soonest',
      pageSize: 4,
    });
    const list = Array.isArray(response?.data) ? response.data : [];
    relatedConcerts.value = list
      .filter((item) => item.id !== currentId)
      .slice(0, 3);
  } catch {
    relatedConcerts.value = [];
  }
};

const loadConcert = async () => {
  if (!concertId.value) {
    error.value = 'Missing concert ID.';
    loading.value = false;
    return;
  }
  loading.value = true;
  error.value = '';
  imageError.value = false;
  relatedConcerts.value = [];
  try {
    const token = user.value ? await user.value.getIdToken() : undefined;
    const loaded = await fetchConcertById(concertId.value, token);
    concert.value = loaded;
    if (loaded?.venue?.city) {
      void loadRelatedConcerts(loaded.venue.city, loaded.id, token);
    }
  } catch (err: any) {
    concert.value = null;
    error.value =
      err?.response?.status === 404
        ? 'This concert was not found or is not yet published.'
        : 'Unable to load concert details right now.';
  } finally {
    loading.value = false;
  }
};

watch([concertId, user], () => {
  void loadConcert();
});

onMounted(() => {
  void loadConcert();
});
</script>

<style scoped>
.ez-detail-page {
  background: var(--ez-surface, #ffffff);
  color: var(--ez-ink, #0a0a0a);
}

.ez-detail-page__inner {
  max-width: 1160px;
  margin: 0 auto;
  padding: 28px 40px 56px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.ez-breadcrumb {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  font-weight: 600;
  color: var(--ez-text-muted, #4b5563);
}

.ez-breadcrumb__link {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  color: var(--ez-ink, #0a0a0a);
  text-decoration: none;
}

.ez-breadcrumb__link:hover {
  text-decoration: underline;
}

.ez-breadcrumb__current {
  color: var(--ez-text-muted, #4b5563);
}

.ez-detail-page__state {
  padding: 40px 24px;
  border-radius: var(--ez-radius-card, 16px);
  background: var(--ez-surface-soft, #f6f7f8);
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
}

.ez-detail-page__state h1,
.ez-detail-page__state p {
  margin: 0;
}

.concert-detail {
  display: flex;
  flex-direction: column;
  gap: 40px;
}

.concert-detail__hero {
  display: flex;
  flex-wrap: wrap;
  gap: 36px;
  align-items: flex-start;
}

.concert-detail__left {
  flex: 0 1 360px;
  min-width: 280px;
  max-width: 400px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.concert-detail__poster {
  position: relative;
  width: 100%;
  aspect-ratio: 3 / 4;
  border-radius: var(--ez-radius-card, 16px);
  overflow: hidden;
  background: var(--ez-ink, #0a0a0a);
}

.concert-detail__poster--zoomable {
  cursor: zoom-in;
}

.concert-detail__poster-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.concert-detail__fallback {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
}

.concert-detail__fallback-initials {
  font-size: 64px;
  font-weight: 800;
  letter-spacing: -0.03em;
}

.concert-detail__zoom-hint {
  position: absolute;
  bottom: 12px;
  right: 12px;
  padding: 6px 12px;
  border-radius: var(--ez-radius-pill, 999px);
  background: rgba(10, 10, 10, 0.8);
  color: var(--ez-text-on-dark, #ffffff);
  font-size: 12px;
  font-weight: 600;
}

.ez-detail-contributor {
  padding: 16px;
  border-radius: var(--ez-radius-card, 16px);
  background: var(--ez-surface-soft, #f6f7f8);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ez-detail-contributor__title {
  margin: 0;
  font-size: 14px;
  font-weight: 800;
  color: var(--ez-ink, #0a0a0a);
}

.ez-detail-contributor__copy {
  margin: 0;
  font-size: 13px;
  color: var(--ez-text-muted, #4b5563);
}

.ez-detail-contributor__link {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  font-size: 13px;
  font-weight: 700;
  color: var(--ez-green-text, #0b6b47);
  text-decoration: none;
}

.ez-detail-contributor__link:hover {
  text-decoration: underline;
}

.concert-detail__main {
  flex: 1 1 420px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.concert-detail__datetime {
  font-size: 14px;
  font-weight: 700;
  color: var(--ez-green-text, #0b6b47);
}

.concert-detail__artist {
  margin: 0;
  font-size: clamp(30px, 4vw, 44px);
  font-weight: 800;
  line-height: 1.05;
  letter-spacing: -0.03em;
  color: var(--ez-ink, #0a0a0a);
}

.concert-detail__subtitle {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: var(--ez-text-muted, #4b5563);
}

.concert-detail__badges {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.concert-detail__badge {
  display: inline-flex;
  align-items: center;
  min-height: 28px;
  padding: 2px 12px;
  border-radius: var(--ez-radius-pill, 999px);
  font-size: 12px;
  font-weight: 700;
}

.concert-detail__badge--pick {
  background: var(--ez-mint-soft, #d9f7e8);
  color: var(--ez-green-strong, #0b5a3c);
}

.concert-detail__badge--featured {
  background: var(--ez-ink, #0a0a0a);
  color: var(--ez-mint, #6dd5a5);
}

.concert-detail__badge--genre {
  background: var(--ez-chip-gray-bg, #e5e7eb);
  color: var(--ez-chip-gray-text, #1f2937);
}

.concert-detail__venue-block {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.concert-detail__venue-summary,
.concert-detail__venue-address,
.concert-detail__venue-capacity {
  margin: 0;
  font-size: 15px;
  color: var(--ez-text-muted, #4b5563);
}

.concert-detail__venue-summary strong {
  color: var(--ez-ink, #0a0a0a);
}

.concert-detail__venue-location {
  white-space: nowrap;
}

.concert-detail__maps-link {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  min-height: 44px;
  font-size: 14px;
  font-weight: 700;
  color: var(--ez-green-text, #0b6b47);
  text-decoration: none;
}

.concert-detail__maps-link:hover {
  text-decoration: underline;
}

.ez-fact-grid {
  margin: 0;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}

.ez-fact-tile {
  padding: 12px 14px;
  border-radius: var(--ez-radius-control, 12px);
  background: var(--ez-surface-soft, #f6f7f8);
}

.ez-fact-tile__label {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--ez-text-muted, #4b5563);
}

.ez-fact-tile__value {
  margin: 4px 0 0;
  font-size: 14px;
  font-weight: 700;
  color: var(--ez-ink, #0a0a0a);
}

.concert-detail__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}

.ez-detail-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 44px;
  padding: 0 18px;
  border-radius: var(--ez-radius-control, 12px);
  border: 1px solid transparent;
  font-size: 14px;
  font-weight: 700;
  text-decoration: none;
  white-space: nowrap;
}

.ez-detail-btn--mint {
  background: var(--ez-mint, #6dd5a5);
  color: var(--ez-ink, #0a0a0a);
}

.ez-detail-btn--mint:hover {
  background: #59c894;
}

.ez-detail-btn--dark {
  background: var(--ez-ink, #0a0a0a);
  color: var(--ez-text-on-dark, #ffffff);
}

.ez-detail-btn--outline {
  border-color: var(--ez-border-strong, #d1d5db);
  background: var(--ez-surface, #ffffff);
  color: var(--ez-ink, #0a0a0a);
}

.ez-detail-btn--outline:hover {
  border-color: var(--ez-ink, #0a0a0a);
}

.ez-detail-btn--saved {
  background: var(--ez-mint-soft, #d9f7e8);
  border-color: var(--ez-green-strong, #0b5a3c);
  color: var(--ez-green-strong, #0b5a3c);
}

.ez-detail-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.ez-detail-card {
  padding: 20px;
  border-radius: var(--ez-radius-card, 16px);
  background: var(--ez-surface-soft, #f6f7f8);
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.ez-detail-card--take {
  background: var(--ez-ink, #0a0a0a);
  color: var(--ez-text-on-dark, #ffffff);
}

.ez-detail-card__title {
  margin: 0;
  font-size: 18px;
  font-weight: 800;
}

.ez-detail-card--take .ez-detail-card__title {
  color: var(--ez-mint, #6dd5a5);
}

.concert-detail__description {
  margin: 0;
  font-size: 15px;
  line-height: 1.6;
}

.concert-detail__lineup {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.concert-detail__lineup-item {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--ez-border, #e5e7eb);
}

.concert-detail__lineup-item:last-child {
  padding-bottom: 0;
  border-bottom: 0;
}

.concert-detail__lineup-info {
  display: flex;
  align-items: center;
  gap: 10px;
}

.concert-detail__band-name {
  font-size: 16px;
  font-weight: 700;
}

.concert-detail__role-pill {
  padding: 2px 10px;
  border-radius: var(--ez-radius-pill, 999px);
  font-size: 12px;
  font-weight: 700;
}

.concert-detail__role-pill--headliner {
  background: var(--ez-mint-soft, #d9f7e8);
  color: var(--ez-green-strong, #0b5a3c);
}

.concert-detail__role-pill--support {
  background: var(--ez-chip-gray-bg, #e5e7eb);
  color: var(--ez-chip-gray-text, #1f2937);
}

.concert-detail__band-genres {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.concert-detail__genre-tag {
  padding: 2px 8px;
  border-radius: var(--ez-radius-pill, 999px);
  background: var(--ez-surface, #ffffff);
  font-size: 12px;
  font-weight: 600;
  color: var(--ez-text-muted, #4b5563);
}

.concert-detail__subsection-title {
  margin: 8px 0 6px;
  font-size: 14px;
  font-weight: 700;
  color: var(--ez-text-muted, #4b5563);
}

.concert-detail__set-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 14px;
}

.concert-detail__set-time {
  margin-left: 8px;
  color: var(--ez-green-text, #0b6b47);
  font-weight: 600;
}

.ez-related {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.ez-related__header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
}

.ez-related__title {
  margin: 0;
  font-size: 24px;
  font-weight: 800;
  letter-spacing: -0.02em;
}

.ez-related__all {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  font-size: 14px;
  font-weight: 700;
  color: var(--ez-green-text, #0b6b47);
  white-space: nowrap;
  flex-shrink: 0;
}

.ez-related__grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
}

.ez-related-card {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 14px;
  border-radius: var(--ez-radius-card, 16px);
  background: var(--ez-surface-soft, #f6f7f8);
  text-decoration: none;
  color: inherit;
}

.ez-related-card__media {
  width: 64px;
  height: 64px;
  flex-shrink: 0;
  border-radius: var(--ez-radius-control, 12px);
  overflow: hidden;
}

.ez-related-card__media img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.ez-related-card__tile {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 18px;
  font-weight: 800;
}

.ez-related-card__body {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.ez-related-card__time {
  font-size: 12px;
  font-weight: 700;
  color: var(--ez-green-text, #0b6b47);
}

.ez-related-card__artist {
  font-size: 16px;
  font-weight: 800;
  color: var(--ez-ink, #0a0a0a);
}

.ez-related-card__venue {
  font-size: 13px;
  color: var(--ez-text-muted, #4b5563);
}

.concert-detail__lightbox {
  position: fixed;
  inset: 0;
  z-index: 60;
  background: rgba(10, 10, 10, 0.86);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}

.concert-detail__lightbox-inner {
  position: relative;
  max-width: 90vw;
  max-height: 90vh;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 12px;
}

.concert-detail__lightbox-close {
  min-height: 44px;
  padding: 0 16px;
  border-radius: var(--ez-radius-control, 12px);
  background: var(--ez-surface, #ffffff);
  color: var(--ez-ink, #0a0a0a);
  font-weight: 700;
}

.concert-detail__lightbox-img {
  max-width: 100%;
  max-height: 80vh;
  border-radius: var(--ez-radius-card, 16px);
  object-fit: contain;
}

@media (max-width: 960px) {
  .ez-detail-page__inner {
    padding: 28px 24px 56px;
  }

  .concert-detail__hero {
    gap: 28px;
  }

  .concert-detail__left {
    flex: 0 1 320px;
    min-width: 260px;
  }

  .concert-detail__main {
    flex: 1 1 380px;
  }
}

@media (max-width: 760px) {
  .ez-detail-page__inner {
    padding: 20px 16px 40px;
  }

  .concert-detail__hero {
    flex-direction: column;
  }

  .concert-detail__left {
    display: contents;
  }

  .concert-detail__poster {
    order: 1;
  }

  .concert-detail__main {
    order: 2;
    width: 100%;
    flex-basis: auto;
  }

  .ez-detail-contributor {
    order: 3;
    width: 100%;
    box-sizing: border-box;
  }

  .ez-fact-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .ez-related__grid {
    grid-template-columns: 1fr;
  }
}
</style>
