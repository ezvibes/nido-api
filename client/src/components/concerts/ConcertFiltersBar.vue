<template>
  <section class="ez-filters" aria-label="Concert filters">
    <div class="ez-filters__inner">
      <div class="ez-filters__row">
        <div
          class="ez-filters__pills"
          role="group"
          aria-label="Date quick filters"
        >
          <button
            type="button"
            class="ez-filter-pill"
            :class="{ 'ez-filter-pill--active': datePreset === 'today' }"
            :aria-pressed="datePreset === 'today'"
            @click="toggleDatePreset('today')"
          >
            Today
          </button>
          <button
            type="button"
            class="ez-filter-pill"
            :class="{ 'ez-filter-pill--active': datePreset === 'weekend' }"
            :aria-pressed="datePreset === 'weekend'"
            @click="toggleDatePreset('weekend')"
          >
            This weekend
          </button>
          <button
            type="button"
            class="ez-filter-pill"
            :class="{ 'ez-filter-pill--active': datePreset === '7' }"
            :aria-pressed="datePreset === '7'"
            @click="toggleDatePreset('7')"
          >
            Next 7 days
          </button>
          <button
            type="button"
            class="ez-filter-pill"
            :class="{ 'ez-filter-pill--active': datePreset === 'custom' }"
            :aria-pressed="datePreset === 'custom'"
            @click="toggleDatePreset('custom')"
          >
            Pick dates
          </button>
        </div>

        <div class="ez-filters__controls">
          <button
            type="button"
            class="ez-filter-pill"
            :class="{ 'ez-filter-pill--active': freeOnly }"
            :aria-pressed="freeOnly"
            data-testid="free-shows-toggle"
            @click="$emit('update:freeOnly', !freeOnly)"
          >
            Free shows
          </button>

          <label class="ez-filters__select-wrap">
            <span class="sr-only">Genre</span>
            <select
              :value="genre"
              aria-label="Genre"
              class="ez-filters__select"
              data-testid="genre-filter-select"
              @change="onGenreChange"
            >
              <option value="">All genres</option>
              <option
                v-for="genreOption in availableGenres"
                :key="genreOption"
                :value="genreOption"
              >
                {{ genreOption }}
              </option>
            </select>
          </label>

          <label class="ez-filters__select-wrap">
            <span class="sr-only">Sort</span>
            <select
              :value="sort"
              aria-label="Sort"
              class="ez-filters__select"
              @change="onSortChange"
            >
              <option value="soonest">Soonest</option>
              <option value="featured">Featured</option>
              <option value="trending_week">Trending this week</option>
            </select>
          </label>

          <div
            class="ez-segmented"
            role="group"
            aria-label="Calendar view mode"
          >
            <button
              type="button"
              class="ez-segmented__btn"
              :class="{ 'ez-segmented__btn--active': viewMode === 'list' }"
              :aria-pressed="viewMode === 'list'"
              @click="$emit('update:viewMode', 'list')"
            >
              List
            </button>
            <button
              type="button"
              class="ez-segmented__btn"
              :class="{ 'ez-segmented__btn--active': viewMode === 'week' }"
              :aria-pressed="viewMode === 'week'"
              @click="$emit('update:viewMode', 'week')"
            >
              Week
            </button>
            <button
              type="button"
              class="ez-segmented__btn"
              :class="{ 'ez-segmented__btn--active': viewMode === 'month' }"
              :aria-pressed="viewMode === 'month'"
              @click="$emit('update:viewMode', 'month')"
            >
              Month
            </button>
          </div>
        </div>
      </div>

      <div
        v-show="datePreset === 'custom'"
        class="ez-filters__custom-dates"
        data-testid="custom-dates-panel"
      >
        <label class="ez-filters__date-field">
          <span>From</span>
          <input
            :value="customStartDate"
            type="date"
            aria-label="Start date"
            @input="onCustomStartInput"
          />
        </label>
        <label class="ez-filters__date-field">
          <span>To</span>
          <input
            :value="customEndDate"
            type="date"
            aria-label="End date"
            @input="onCustomEndInput"
          />
        </label>
        <label class="ez-filters__date-field">
          <span>Window</span>
          <select
            :value="dateRange"
            aria-label="Date range"
            @change="onDateRangeChange"
          >
            <option value="7">Next 7 days</option>
            <option value="30">Next 30 days</option>
            <option value="all">All upcoming</option>
          </select>
        </label>
        <label class="ez-filters__date-field">
          <span>Source</span>
          <select :value="source" aria-label="Source" @change="onSourceChange">
            <option value="all">All sources</option>
            <option value="synced">Synced only</option>
          </select>
        </label>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import type {
  CalendarViewMode,
  DateQuickPreset,
  DateRangeOption,
  SortOption,
  SourceOption,
} from '../../composables/useConcertFilters';

const props = withDefaults(
  defineProps<{
    dateRange: DateRangeOption;
    datePreset?: DateQuickPreset;
    customStartDate?: string;
    customEndDate?: string;
    genre?: string;
    availableGenres?: string[];
    freeOnly?: boolean;
    sort: SortOption;
    source: SourceOption;
    viewMode?: CalendarViewMode;
  }>(),
  {
    datePreset: 'all',
    customStartDate: '',
    customEndDate: '',
    genre: '',
    availableGenres: () => [],
    freeOnly: false,
    viewMode: 'list',
  },
);

const emit = defineEmits<{
  (event: 'update:dateRange', value: DateRangeOption): void;
  (event: 'update:datePreset', value: DateQuickPreset): void;
  (event: 'update:customStartDate', value: string): void;
  (event: 'update:customEndDate', value: string): void;
  (event: 'update:genre', value: string): void;
  (event: 'update:freeOnly', value: boolean): void;
  (event: 'update:sort', value: SortOption): void;
  (event: 'update:source', value: SourceOption): void;
  (event: 'update:viewMode', value: CalendarViewMode): void;
}>();

const toggleDatePreset = (preset: DateQuickPreset) => {
  const next = props.datePreset === preset ? 'all' : preset;
  emit('update:datePreset', next);
  if (next === '7') {
    emit('update:dateRange', '7');
  } else if (next === 'all') {
    emit('update:dateRange', '30');
  }
};

const onGenreChange = (event: Event) => {
  emit('update:genre', (event.target as HTMLSelectElement).value);
};

const onDateRangeChange = (event: Event) => {
  emit(
    'update:dateRange',
    (event.target as HTMLSelectElement).value as DateRangeOption,
  );
};

const onCustomStartInput = (event: Event) => {
  emit('update:customStartDate', (event.target as HTMLInputElement).value);
};

const onCustomEndInput = (event: Event) => {
  emit('update:customEndDate', (event.target as HTMLInputElement).value);
};

const onSortChange = (event: Event) => {
  emit('update:sort', (event.target as HTMLSelectElement).value as SortOption);
};

const onSourceChange = (event: Event) => {
  emit(
    'update:source',
    (event.target as HTMLSelectElement).value as SourceOption,
  );
};
</script>

<style scoped>
.ez-filters {
  background: var(--ez-surface, #ffffff);
  border-bottom: 1px solid var(--ez-border, #e5e7eb);
}

.ez-filters__inner {
  max-width: 1240px;
  margin: 0 auto;
  padding: 16px 40px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.ez-filters__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.ez-filters__pills,
.ez-filters__controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.ez-filter-pill {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: 0 16px;
  border-radius: var(--ez-radius-control, 12px);
  border: 1px solid var(--ez-border-strong, #d1d5db);
  background: var(--ez-surface, #ffffff);
  color: var(--ez-ink, #0a0a0a);
  font-size: 14px;
  font-weight: 600;
  white-space: nowrap;
}

.ez-filter-pill:hover {
  border-color: var(--ez-ink, #0a0a0a);
}

.ez-filter-pill--active {
  background: var(--ez-mint-soft, #d9f7e8);
  border-color: var(--ez-green-strong, #0b5a3c);
  color: var(--ez-green-strong, #0b5a3c);
  font-weight: 700;
}

.ez-filters__select-wrap {
  display: inline-flex;
}

.ez-filters__select {
  height: 44px;
  min-height: 44px;
  padding: 10px 14px;
  line-height: 1.3;
  box-sizing: border-box;
  border-radius: var(--ez-radius-control, 12px);
  border: 1px solid var(--ez-field-border, #9ca3af);
  background: var(--ez-surface, #ffffff);
  color: var(--ez-ink, #0a0a0a);
  font-family: inherit;
  font-size: 14px;
  font-weight: 600;
}

.ez-segmented {
  display: inline-flex;
  padding: 3px;
  border-radius: var(--ez-radius-control, 12px);
  border: 1px solid var(--ez-border-strong, #d1d5db);
  background: var(--ez-surface-soft, #f6f7f8);
}

.ez-segmented__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  min-width: 56px;
  padding: 0 14px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--ez-text-muted, #4b5563);
  font-size: 13px;
  font-weight: 700;
}

.ez-segmented__btn--active {
  background: var(--ez-mint-soft, #d9f7e8);
  color: var(--ez-green-strong, #0b5a3c);
}

.ez-filters__custom-dates {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  padding-top: 8px;
  border-top: 1px solid var(--ez-border, #e5e7eb);
}

.ez-filters__date-field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  font-weight: 700;
  color: var(--ez-text-muted, #4b5563);
}

.ez-filters__date-field input,
.ez-filters__date-field select {
  height: 44px;
  min-height: 44px;
  padding: 10px 12px;
  line-height: 1.3;
  box-sizing: border-box;
  border-radius: var(--ez-radius-control, 12px);
  border: 1px solid var(--ez-field-border, #9ca3af);
  background: var(--ez-surface, #ffffff);
  color: var(--ez-ink, #0a0a0a);
  font-family: inherit;
  font-size: 14px;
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

@media (max-width: 640px) {
  .ez-filters__inner {
    padding: 14px 16px;
  }
}
</style>
