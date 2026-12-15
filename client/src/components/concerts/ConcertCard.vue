<template>
  <article class="concert-card">
    <div class="concert-card__poster">
      <img
        v-if="hasPoster"
        :src="concert.posterUrl!"
        :alt="`${concert.title} poster`"
        loading="lazy"
        @error="handleImageError"
      />
      <div
        v-else
        class="concert-card__fallback"
        :class="genreThemeClass"
        :style="tonalTileStyle"
        aria-hidden="true"
      >
        <span class="concert-card__fallback-initials">
          {{ artistInitials }}
        </span>
      </div>
    </div>

    <div class="concert-card__body">
      <time class="concert-card__time" :datetime="concert.startsAt">
        {{ formattedStartTime }}
      </time>
      <h3 class="concert-card__artist">
        <router-link
          :to="`/concerts/${concert.id}`"
          class="concert-card__artist-link"
        >
          {{ artistLabel }}
        </router-link>
      </h3>
      <p v-if="eventLabel" class="concert-card__event">{{ eventLabel }}</p>
      <p class="concert-card__venue-line">
        <span class="concert-card__venue">{{ primaryVenueName }}</span>
        <span class="concert-card__sep" aria-hidden="true"> · </span>
        <span class="concert-card__location">{{ locationLabel }}</span>
      </p>
      <div
        v-if="orderedTags.length"
        class="concert-card__badges"
        aria-label="Concert details"
      >
        <span
          v-for="tag in orderedTags"
          :key="tag.label"
          class="concert-card__badge"
          :class="`concert-card__badge--${tag.variant}`"
        >
          {{ tag.label }}
        </span>
      </div>
    </div>

    <div class="concert-card__actions">
      <button
        class="concert-card__upvote"
        :class="{ 'concert-card__upvote--active': concert.upvotedByMe }"
        type="button"
        :aria-pressed="Boolean(concert.upvotedByMe)"
        :aria-label="
          concert.upvotedByMe
            ? `Remove save (${concert.upvoteCount ?? 0})`
            : `Save show (${concert.upvoteCount ?? 0})`
        "
        :disabled="isUpvoting || !canUpvote"
        @click="$emit('toggle-upvote', concert)"
      >
        <svg
          class="concert-card__upvote-icon"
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
        <span class="concert-card__upvote-count">{{
          concert.upvoteCount ?? 0
        }}</span>
      </button>

      <a
        v-if="safeTicketUrl"
        :href="safeTicketUrl"
        target="_blank"
        rel="noopener noreferrer"
        class="concert-card__tickets concert-card__tickets--active"
        @click="handleTicketClick"
      >
        Get Tickets
      </a>
      <button
        v-else
        class="concert-card__tickets"
        type="button"
        disabled
        aria-label="Tickets unavailable"
      >
        Tickets
      </button>

      <router-link
        :to="`/concerts/${concert.id}`"
        class="concert-card__details-link"
      >
        Details →
      </router-link>
    </div>
  </article>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { CONCERT_TIME_ZONE } from '../../../../src/common/concert-time';
import { isFreeConcert } from '../../composables/useConcertFilters';
import type { ConcertListItem } from '../../types/concerts';
import { trackDiscoveryEvent } from '../../utils/analytics';
import {
  buildOutboundTicketUrl,
  computeArtistInitials,
  getTonalTileStyle,
  resolveConcertHeadline,
  resolveGenreThemeVariant,
} from '../../utils/concert-presentation';

const props = defineProps<{
  concert: ConcertListItem;
  isUpvoting?: boolean;
  canUpvote?: boolean;
}>();

defineEmits<{
  (event: 'toggle-upvote', value: ConcertListItem): void;
}>();

const imageError = ref(false);

const safeTicketUrl = computed(() =>
  buildOutboundTicketUrl(props.concert.ticketUrl),
);

const handleTicketClick = () => {
  void trackDiscoveryEvent('concert_ticket_click', {
    source_surface: 'concerts_feed',
    concert_id: props.concert.id,
    concert_city: props.concert.venue?.city || undefined,
  });
};

watch(
  () => props.concert.posterUrl,
  () => {
    imageError.value = false;
  },
);

const hasPoster = computed(
  () => Boolean(props.concert.posterUrl) && !imageError.value,
);

const handleImageError = () => {
  imageError.value = true;
};

const genreThemeClass = computed(
  () =>
    `concert-card__fallback--${resolveGenreThemeVariant(props.concert.genre)}`,
);

const tonalTileStyle = computed(() => getTonalTileStyle(props.concert.id));

const artistInitials = computed(() =>
  computeArtistInitials(artistLabel.value || props.concert.title),
);

const primaryVenue = computed(() => props.concert.venue);
const isSynced = computed(
  () => props.concert.syncSource?.source === 'google_calendar',
);

interface CardTag {
  label: string;
  variant: 'pick' | 'free' | 'genre' | 'neutral';
}

const orderedTags = computed<CardTag[]>(() => {
  const tags: CardTag[] = [];
  const seen = new Set<string>();

  const pushTag = (label: string, variant: CardTag['variant']) => {
    const trimmed = label.trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    tags.push({ label: trimmed, variant });
  };

  if (props.concert.isTopPick) {
    pushTag('Top Pick', 'pick');
  }
  if (isFreeConcert(props.concert)) {
    pushTag('FREE', 'free');
  }
  if (props.concert.genre) {
    pushTag(props.concert.genre, 'genre');
  }
  for (const tag of props.concert.displayTags) {
    pushTag(tag, 'genre');
  }
  if (isSynced.value) {
    pushTag('Google Calendar Sync', 'neutral');
  }

  return tags;
});

const headlineInfo = computed(() => resolveConcertHeadline(props.concert));
const artistLabel = computed(() => headlineInfo.value.headline);
const eventLabel = computed(() => headlineInfo.value.distinctTitle);

const primaryVenueName = computed(
  () => primaryVenue.value?.name ?? 'Venue TBA',
);

const locationLabel = computed(() => {
  if (!primaryVenue.value) {
    return 'Location TBA';
  }
  const pieces = [primaryVenue.value.city, primaryVenue.value.region].filter(
    Boolean,
  );
  return pieces.length ? pieces.join(', ') : 'Location TBA';
});

const formattedStartTime = computed(() =>
  new Intl.DateTimeFormat('en-US', {
    timeZone: CONCERT_TIME_ZONE,
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(props.concert.startsAt)),
);
</script>

<style scoped>
.concert-card {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 18px;
  padding: 16px;
  border-radius: var(--ez-radius-card, 16px);
  background: var(--ez-surface-soft, #f6f7f8);
  border: 1px solid transparent;
  transition: border-color 0.15s ease;
}

.concert-card:hover {
  border-color: var(--ez-border-strong, #d1d5db);
}

.concert-card__poster {
  width: 88px;
  height: 88px;
  flex-shrink: 0;
  border-radius: var(--ez-radius-control, 12px);
  overflow: hidden;
  background: var(--ez-ink, #0a0a0a);
}

.concert-card__poster img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.concert-card__fallback {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
}

.concert-card__fallback-initials {
  font-size: 24px;
  font-weight: 800;
  letter-spacing: -0.02em;
}

.concert-card__body {
  flex: 1 1 240px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.concert-card__time {
  font-size: 13px;
  font-weight: 700;
  color: var(--ez-green-text, #0b6b47);
}

.concert-card__artist {
  margin: 0;
  font-size: 20px;
  font-weight: 800;
  line-height: 1.2;
  letter-spacing: -0.02em;
  color: var(--ez-ink, #0a0a0a);
}

.concert-card__artist-link {
  color: inherit;
  text-decoration: none;
}

.concert-card__artist-link:hover {
  text-decoration: underline;
  text-decoration-thickness: 2px;
  text-underline-offset: 3px;
}

.concert-card__event {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--ez-text-muted, #4b5563);
}

.concert-card__venue-line {
  margin: 0;
  font-size: 14px;
  font-weight: 500;
  color: var(--ez-text-muted, #4b5563);
}

.concert-card__venue {
  color: var(--ez-ink, #0a0a0a);
  font-weight: 600;
}

.concert-card__badges {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 4px;
}

.concert-card__badge {
  display: inline-flex;
  align-items: center;
  min-height: 26px;
  padding: 2px 10px;
  border-radius: var(--ez-radius-pill, 999px);
  font-size: 12px;
  font-weight: 700;
}

.concert-card__badge--pick {
  background: var(--ez-mint-soft, #d9f7e8);
  color: var(--ez-green-strong, #0b5a3c);
}

.concert-card__badge--free {
  background: var(--ez-ink, #0a0a0a);
  color: var(--ez-mint, #6dd5a5);
}

.concert-card__badge--genre,
.concert-card__badge--neutral {
  background: var(--ez-chip-gray-bg, #e5e7eb);
  color: var(--ez-chip-gray-text, #1f2937);
}

.concert-card__actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.concert-card__upvote {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 44px;
  min-height: 44px;
  padding: 0 12px;
  border: 1px solid var(--ez-border-strong, #d1d5db);
  border-radius: var(--ez-radius-control, 12px);
  background: var(--ez-surface, #ffffff);
  color: var(--ez-ink, #0a0a0a);
  font-size: 13px;
  font-weight: 700;
}

.concert-card__upvote--active {
  background: var(--ez-mint-soft, #d9f7e8);
  border-color: var(--ez-green-strong, #0b5a3c);
  color: var(--ez-green-strong, #0b5a3c);
}

.concert-card__upvote:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.concert-card__tickets {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: 0 14px;
  border-radius: var(--ez-radius-control, 12px);
  border: 1px solid var(--ez-border-strong, #d1d5db);
  background: var(--ez-surface, #ffffff);
  color: var(--ez-text-muted, #4b5563);
  font-size: 13px;
  font-weight: 700;
  text-decoration: none;
  white-space: nowrap;
}

.concert-card__tickets--active {
  border-color: var(--ez-ink, #0a0a0a);
  color: var(--ez-ink, #0a0a0a);
}

.concert-card__tickets--active:hover {
  background: var(--ez-surface-soft, #f6f7f8);
}

.concert-card__tickets:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.concert-card__details-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: 0 16px;
  border-radius: var(--ez-radius-control, 12px);
  background: var(--ez-ink, #0a0a0a);
  color: var(--ez-text-on-dark, #ffffff);
  font-size: 13px;
  font-weight: 700;
  text-decoration: none;
  white-space: nowrap;
}

.concert-card__details-link:hover {
  background: #262626;
  color: var(--ez-text-on-dark, #ffffff);
}

@media (max-width: 640px) {
  .concert-card {
    align-items: flex-start;
    gap: 14px;
  }

  .concert-card__poster {
    width: 72px;
    height: 72px;
  }

  .concert-card__actions {
    width: 100%;
    justify-content: flex-start;
  }

  .concert-card__details-link {
    display: none;
  }
}
</style>
