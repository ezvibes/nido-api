import { computed, ref, unref, type Ref } from 'vue';
import { CONCERT_TIME_ZONE } from '../../../src/common/concert-time';
import type { ConcertListItem } from '../types/concerts';
import { normalizeRegionSlug } from '../utils/state';

export type DateRangeOption = '7' | '30' | 'all';
export type DateQuickPreset = 'all' | 'today' | 'weekend' | '7' | 'custom';
export type SortOption = 'soonest' | 'featured' | 'trending_week';
export type SourceOption = 'all' | 'synced';
export type CalendarViewMode = 'list' | 'week' | 'month';

function toConcertDayKey(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: CONCERT_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

function getWeekendDayKeys(now: Date): Set<string> {
  const weekday = new Intl.DateTimeFormat('en-US', {
    timeZone: CONCERT_TIME_ZONE,
    weekday: 'short',
  }).format(now);
  const keys = new Set<string>();
  const dayOffsetMap: Record<string, number[]> = {
    Mon: [4, 5, 6],
    Tue: [3, 4, 5],
    Wed: [2, 3, 4],
    Thu: [1, 2, 3],
    Fri: [0, 1, 2],
    Sat: [0, 1],
    Sun: [0],
  };
  const offsets = dayOffsetMap[weekday] ?? [0, 1, 2];
  for (const offset of offsets) {
    keys.add(toConcertDayKey(new Date(now.getTime() + offset * 86_400_000)));
  }
  return keys;
}

export function isFreeConcert(concert: ConcertListItem): boolean {
  if (concert.displayTags.some((tag) => /\bfree\b/i.test(tag))) {
    return true;
  }
  return /\bfree\s+(?:show|admission|entry|concert)\b/i.test(
    `${concert.title} ${concert.description ?? ''}`,
  );
}

const CITY_METRO_CLUSTERS: Record<string, string[]> = {
  charlotte: [
    'charlotte',
    'concord',
    'gastonia',
    'huntersville',
    'cornelius',
    'davidson',
    'matthews',
    'monroe',
    'mint-hill',
    'mooresville',
    'statesville',
    'shelby',
    'rock-hill',
  ],
  asheville: [
    'asheville',
    'black-mountain',
    'brevard',
    'hendersonville',
    'weaverville',
    'waynesville',
    'swannanoa',
    'sylva',
    'marshall',
    'canton',
    'fletcher',
    'arden',
    'morganton',
  ],
  greensboro: [
    'greensboro',
    'winston-salem',
    'high-point',
    'burlington',
    'kernersville',
    'gibsonville',
    'clemmons',
    'elon',
    'lexington',
    'thomasville',
    'reidsville',
  ],
};

function normalizeLocationToken(val?: string | null): string {
  return (val || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export function useConcertFilters(
  concerts: ConcertListItem[] | Ref<ConcertListItem[]>,
) {
  const searchText = ref('');
  const city = ref('');
  const region = ref('');
  const dateRange = ref<DateRangeOption>('30');
  const datePreset = ref<DateQuickPreset>('all');
  const customStartDate = ref('');
  const customEndDate = ref('');
  const genre = ref('');
  const freeOnly = ref(false);
  const sort = ref<SortOption>('soonest');
  const source = ref<SourceOption>('all');

  const availableGenres = computed(() => {
    const sourceConcerts = unref(concerts);
    const seen = new Map<string, string>();
    for (const concert of sourceConcerts) {
      const raw = concert.genre?.trim();
      if (!raw) continue;
      const key = raw.toLowerCase();
      if (!seen.has(key)) {
        seen.set(key, raw);
      }
    }
    return [...seen.values()].sort((a, b) => a.localeCompare(b));
  });

  const filteredConcerts = computed(() => {
    const sourceConcerts = unref(concerts);
    const nowDate = new Date();
    const now = nowDate.getTime();
    let result = sourceConcerts.filter(
      (concert) => new Date(concert.startsAt).getTime() >= now,
    );

    if (dateRange.value !== 'all') {
      const days = Number.parseInt(dateRange.value, 10);
      const maxTime = now + days * 24 * 60 * 60 * 1000;
      result = result.filter(
        (concert) => new Date(concert.startsAt).getTime() <= maxTime,
      );
    }

    if (datePreset.value === 'today') {
      const todayKey = toConcertDayKey(nowDate);
      result = result.filter(
        (concert) => toConcertDayKey(new Date(concert.startsAt)) === todayKey,
      );
    } else if (datePreset.value === 'weekend') {
      const weekendKeys = getWeekendDayKeys(nowDate);
      result = result.filter((concert) =>
        weekendKeys.has(toConcertDayKey(new Date(concert.startsAt))),
      );
    } else if (datePreset.value === '7') {
      const maxTime = now + 7 * 24 * 60 * 60 * 1000;
      result = result.filter(
        (concert) => new Date(concert.startsAt).getTime() <= maxTime,
      );
    } else if (
      datePreset.value === 'custom' &&
      (customStartDate.value || customEndDate.value)
    ) {
      result = result.filter((concert) => {
        const dayKey = toConcertDayKey(new Date(concert.startsAt));
        if (customStartDate.value && dayKey < customStartDate.value) {
          return false;
        }
        if (customEndDate.value && dayKey > customEndDate.value) {
          return false;
        }
        return true;
      });
    }

    if (freeOnly.value) {
      result = result.filter((concert) => isFreeConcert(concert));
    }

    const activeGenre = genre.value.trim().toLowerCase();
    if (activeGenre) {
      result = result.filter(
        (concert) => (concert.genre || '').trim().toLowerCase() === activeGenre,
      );
    }

    if (source.value === 'synced') {
      result = result.filter(
        (concert) => concert.syncSource?.source === 'google_calendar',
      );
    }

    const activeCityToken = normalizeLocationToken(city.value);
    if (activeCityToken) {
      const clusterTokens = CITY_METRO_CLUSTERS[activeCityToken];
      if (clusterTokens?.length) {
        const allowed = new Set(clusterTokens);
        result = result.filter(
          (concert) =>
            allowed.has(normalizeLocationToken(concert.venue?.citySlug)) ||
            allowed.has(normalizeLocationToken(concert.venue?.city)),
        );
      } else {
        result = result.filter(
          (concert) =>
            normalizeLocationToken(concert.venue?.citySlug) ===
              activeCityToken ||
            normalizeLocationToken(concert.venue?.city) === activeCityToken,
        );
      }
    }

    const activeRegionToken = normalizeRegionSlug(region.value);
    if (activeRegionToken) {
      result = result.filter(
        (concert) =>
          normalizeRegionSlug(concert.venue?.regionSlug) ===
            activeRegionToken ||
          normalizeRegionSlug(concert.venue?.region) === activeRegionToken,
      );
    }

    const search = searchText.value.trim().toLowerCase();
    if (search) {
      const tokens = search.split(/\s+/).filter(Boolean);

      result = result.filter((concert) => {
        const haystack = [
          concert.title,
          concert.genre,
          concert.description ?? '',
          concert.sourceLabel,
          ...concert.displayTags,
          ...concert.lineup.map((entry) => entry.band.name),
          concert.venue?.name ?? '',
          concert.venue?.city ?? '',
          concert.venue?.region ?? '',
        ]
          .join(' ')
          .toLowerCase();

        return tokens.every((token) => haystack.includes(token));
      });
    }

    if (sort.value === 'featured') {
      return [...result].sort((a, b) => {
        const featuredDelta =
          Number(Boolean(b.isFeatured)) - Number(Boolean(a.isFeatured));
        if (featuredDelta !== 0) {
          return featuredDelta;
        }

        if (b.demoRank !== a.demoRank) {
          return b.demoRank - a.demoRank;
        }

        return new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime();
      });
    }

    if (sort.value === 'trending_week') {
      return [...result].sort((a, b) => {
        const trendingDelta =
          (b.trendingWeekUpvotes ?? 0) - (a.trendingWeekUpvotes ?? 0);
        if (trendingDelta !== 0) {
          return trendingDelta;
        }

        const totalDelta = (b.upvoteCount ?? 0) - (a.upvoteCount ?? 0);
        if (totalDelta !== 0) {
          return totalDelta;
        }

        return new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime();
      });
    }

    return [...result].sort(
      (a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime(),
    );
  });

  const clearFilters = () => {
    searchText.value = '';
    city.value = '';
    region.value = '';
    dateRange.value = '30';
    datePreset.value = 'all';
    customStartDate.value = '';
    customEndDate.value = '';
    genre.value = '';
    freeOnly.value = false;
    sort.value = 'soonest';
    source.value = 'all';
  };

  return {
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
  };
}
