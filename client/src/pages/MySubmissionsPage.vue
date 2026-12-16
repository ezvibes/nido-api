<template>
  <section class="my-submissions-page">
    <header class="my-submissions-page__header">
      <div>
        <h2 class="my-submissions-page__title">My Poster Submissions</h2>
        <p class="my-submissions-page__subtitle">
          Track your uploaded concert posters and view their live status in the
          event extraction pipeline.
        </p>
      </div>
      <button
        type="button"
        class="my-submissions-page__refresh"
        :disabled="loading"
        @click="loadSubmissions"
      >
        {{ loading ? 'Refreshing…' : 'Refresh status' }}
      </button>
    </header>

    <div
      v-if="loading && submissions.length === 0"
      class="my-submissions-page__state"
    >
      Loading your submissions…
    </div>

    <div
      v-else-if="error"
      class="my-submissions-page__state my-submissions-page__state--error"
    >
      {{ error }}
    </div>

    <div
      v-else-if="submissions.length === 0"
      class="my-submissions-page__empty"
    >
      <h3>No poster submissions yet</h3>
      <p>
        When you upload a poster on the Concerts page, your submission history
        and live extraction status will appear here.
      </p>
      <router-link to="/concerts" class="my-submissions-page__upload-link">
        Upload a Concert Poster →
      </router-link>
    </div>

    <div v-else class="my-submissions-page__list">
      <div v-for="item in submissions" :key="item.id" class="submission-card">
        <div class="submission-card__main">
          <div class="submission-card__title-row">
            <h3 class="submission-card__title">
              {{ getSubmissionTitle(item) }}
            </h3>
            <span
              :class="[
                'ingestion-status-pill',
                `ingestion-status-pill--${getJobStatusKey(item)}`,
              ]"
            >
              {{ getJobStatusLabel(item) }}
            </span>
          </div>
          <p class="submission-card__meta">
            {{ getSubmissionMeta(item) }}
          </p>
          <p class="submission-card__next">
            {{ getJobNextStepCopy(item) }}
          </p>

          <div class="ez-sub-tracker" aria-label="Submission progress">
            <div
              class="ez-sub-tracker__tile"
              :class="{
                'ez-sub-tracker__tile--active':
                  getTrackerStage(item) === 'received',
                'ez-sub-tracker__tile--done':
                  getTrackerStage(item) === 'in_review' ||
                  getTrackerStage(item) === 'live',
              }"
            >
              Received
            </div>
            <div
              class="ez-sub-tracker__tile"
              :class="{
                'ez-sub-tracker__tile--active':
                  getTrackerStage(item) === 'in_review',
                'ez-sub-tracker__tile--done': getTrackerStage(item) === 'live',
              }"
            >
              In review
            </div>
            <div
              class="ez-sub-tracker__tile"
              :class="{
                'ez-sub-tracker__tile--active':
                  getTrackerStage(item) === 'live',
                'ez-sub-tracker__tile--done': getTrackerStage(item) === 'live',
              }"
            >
              Live
            </div>
          </div>

          <div
            v-if="item.candidates && item.candidates.length > 0"
            class="submission-card__candidates"
          >
            <div
              v-for="cand in item.candidates"
              :key="cand.id"
              class="submission-cand-row"
            >
              <div class="submission-cand-row__info">
                <strong>{{ cand.title || 'Show Listing' }}</strong>
                <span class="submission-cand-row__venue">
                  {{ cand.venueName || 'Venue pending' }}
                  <span v-if="cand.date">
                    · {{ formatSummaryDate(cand.date) }}</span
                  >
                  <span v-if="cand.time"> · {{ cand.time.slice(0, 5) }}</span>
                </span>
              </div>
            </div>
          </div>
        </div>

        <div class="submission-card__actions">
          <router-link
            v-if="getPublishedConcertIdForJob(item)"
            :to="`/concerts/${getPublishedConcertIdForJob(item)}`"
            class="submission-card__link submission-card__link--published"
          >
            View Live Show →
          </router-link>
          <button
            v-else-if="
              getJobStatusKey(item) === 'failed' && item.concertUpload?.id
            "
            type="button"
            class="submission-card__retry-btn"
            :disabled="retryingJobId === item.id"
            @click="handleRetry(item)"
          >
            {{ retryingJobId === item.id ? 'Retrying…' : 'Retry' }}
          </button>
        </div>
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  createIngestionJob,
  fetchIngestionJob,
  fetchMyIngestionSubmissions,
  type IngestionJobResponse,
} from '../composables/useApi';
import { useAuth } from '../composables/useAuth';

const { user } = useAuth();
const submissions = ref<IngestionJobResponse[]>([]);
const loading = ref(false);
const error = ref('');
const retryingJobId = ref<string | null>(null);

const FAILED_JOB_STATUSES = ['failed', 'retryable_failure', 'terminal_failure'];
const IN_FLIGHT_JOB_STATUSES = [
  'queued',
  'processing',
  'asset_validated',
  'ocr_completed',
  'extraction_completed',
  'matches_proposed',
];

let pollingTimer: any = null;

const getJobStatusKey = (targetJob?: IngestionJobResponse | null) => {
  if (!targetJob) return 'submitted';
  const hasPublished =
    targetJob.status === 'completed' ||
    targetJob.concertUpload?.reviewStatus === 'approved' ||
    targetJob.candidates?.some((c) => c.status === 'published');
  if (hasPublished) return 'published';
  if (FAILED_JOB_STATUSES.includes(targetJob.status)) return 'failed';
  if (
    targetJob.status === 'rejected' ||
    targetJob.concertUpload?.reviewStatus === 'rejected'
  ) {
    return 'rejected';
  }
  if (targetJob.status === 'needs_review') return 'awaiting_review';
  if (
    IN_FLIGHT_JOB_STATUSES.includes(targetJob.status) &&
    targetJob.status !== 'queued'
  ) {
    return 'reading';
  }
  return 'submitted';
};

const getJobStatusLabel = (targetJob?: IngestionJobResponse | null) => {
  const key = getJobStatusKey(targetJob);
  switch (key) {
    case 'submitted':
      return 'Submitted';
    case 'reading':
      return 'Reading poster';
    case 'awaiting_review':
      return 'Awaiting review';
    case 'published':
      return 'Published';
    case 'rejected':
      return 'Not published';
    case 'failed':
      return 'Needs retry';
    default:
      return 'Submitted';
  }
};

const extractFormattedErrorMessages = (value: unknown): string[] => {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed ? [trimmed] : [];
  }
  if (Array.isArray(value)) {
    return value.flatMap((entry) => extractFormattedErrorMessages(entry));
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const nested =
      record.errors ??
      record.issues ??
      record.message ??
      record.msg ??
      record.error ??
      record.detail;
    if (Array.isArray(nested)) {
      return extractFormattedErrorMessages(nested);
    }
    if (typeof nested === 'string' && nested.trim()) {
      const field =
        typeof record.field === 'string'
          ? record.field.trim()
          : Array.isArray(record.path)
            ? record.path.map(String).join('.').trim()
            : '';
      const msg = nested.trim();
      if (field && !msg.toLowerCase().startsWith(field.toLowerCase())) {
        return [`${field}: ${msg}`];
      }
      return [msg];
    }
  }
  return [];
};

const formatSubmissionError = (rawError?: string | null): string => {
  const trimmed = rawError?.trim();
  if (!trimmed) return '';

  const parseJsonPayload = (candidate: string): string | null => {
    try {
      const parsed: unknown = JSON.parse(candidate);
      const messages = extractFormattedErrorMessages(parsed);
      return messages.length > 0 ? messages.join(' · ') : null;
    } catch {
      return null;
    }
  };

  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    const formatted = parseJsonPayload(trimmed);
    if (formatted) return formatted;
  }

  const jsonStart = trimmed.search(/[[{]/);
  if (jsonStart > 0) {
    const formatted = parseJsonPayload(trimmed.slice(jsonStart));
    if (formatted) return formatted;
  }

  return trimmed;
};

const getJobNextStepCopy = (targetJob: IngestionJobResponse) => {
  const key = getJobStatusKey(targetJob);
  if (key === 'published') {
    return 'Your show is live on the Nido concert calendar.';
  }
  if (key === 'awaiting_review') {
    return 'Details found! Nothing else to do — our editors will review and publish your show.';
  }
  if (key === 'reading') {
    return 'Reading show details from your poster graphic.';
  }
  if (key === 'failed') {
    return (
      formatSubmissionError(targetJob.errorMessage) ||
      'We could not finish reading this poster. Click Retry to try again.'
    );
  }
  if (key === 'rejected') {
    return 'This upload was reviewed and not added to the concert calendar.';
  }
  return 'Saved and queued to read poster details.';
};

const getPublishedConcertIdForJob = (item: IngestionJobResponse) => {
  const fromCand = item.candidates?.find(
    (c) => c.publishedConcertId,
  )?.publishedConcertId;
  return fromCand || item.concertUpload?.concertId || null;
};

const getSubmissionTitle = (item: IngestionJobResponse) => {
  const candTitle = item.candidates?.[0]?.title;
  return candTitle || item.concertUpload?.originalFilename || 'Concert Poster';
};

const formatSummaryDate = (value?: string) => {
  if (!value) return 'Not provided';
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    const [, y, m, d] = match;
    const date = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
    return date.toLocaleDateString(undefined, {
      timeZone: 'UTC',
      weekday: 'short',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(undefined, {
    weekday: 'short',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
};

const getSubmissionMeta = (item: IngestionJobResponse) => {
  const firstCand = item.candidates?.[0];
  const parts: string[] = [];
  if (firstCand?.venueName) {
    parts.push(firstCand.venueName);
  } else if (item.concertUpload?.city) {
    parts.push(
      [item.concertUpload.city, item.concertUpload.state]
        .filter(Boolean)
        .join(', '),
    );
  }
  if (firstCand?.date) {
    parts.push(formatSummaryDate(firstCand.date));
  }
  if (item.candidates && item.candidates.length > 1) {
    parts.push(`${item.candidates.length} shows found on poster`);
  }
  return parts.join(' · ') || 'Submitted poster graphic';
};

const loadSubmissions = async () => {
  if (!user.value || typeof fetchMyIngestionSubmissions !== 'function') {
    return;
  }
  loading.value = true;
  error.value = '';
  try {
    const token = await user.value.getIdToken();
    const list = await fetchMyIngestionSubmissions(token);
    submissions.value = Array.isArray(list) ? list : [];
    checkAndPollInFlightJobs();
  } catch {
    error.value = 'Unable to load your submissions right now.';
  } finally {
    loading.value = false;
  }
};

const checkAndPollInFlightJobs = () => {
  const hasInFlight = submissions.value.some((item) =>
    IN_FLIGHT_JOB_STATUSES.includes(item.status),
  );
  if (hasInFlight && !pollingTimer) {
    pollingTimer = setInterval(pollInFlightSubmissions, 1000);
  } else if (!hasInFlight && pollingTimer) {
    clearInterval(pollingTimer);
    pollingTimer = null;
  }
};

const pollInFlightSubmissions = async () => {
  if (!user.value) return;
  const inFlightItems = submissions.value.filter((item) =>
    IN_FLIGHT_JOB_STATUSES.includes(item.status),
  );
  if (inFlightItems.length === 0) {
    if (pollingTimer) {
      clearInterval(pollingTimer);
      pollingTimer = null;
    }
    return;
  }

  try {
    const token = await user.value.getIdToken();
    for (const item of inFlightItems) {
      const updated = await fetchIngestionJob(token, item.id);
      if (updated) {
        const idx = submissions.value.findIndex((s) => s.id === item.id);
        if (idx !== -1) {
          submissions.value[idx] = updated;
        }
      }
    }
  } catch {
    // ignore background polling errors
  }
};

const pollJobStatusUntilComplete = async (targetJobId: string) => {
  if (!user.value) return;
  const token = await user.value.getIdToken();
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      const updated = await fetchIngestionJob(token, targetJobId);
      if (updated) {
        const idx = submissions.value.findIndex((s) => s.id === targetJobId);
        if (idx !== -1) {
          submissions.value[idx] = updated;
        }
        if (!IN_FLIGHT_JOB_STATUSES.includes(updated.status)) {
          return;
        }
      }
    } catch {
      // ignore transient poll error
    }
    await new Promise((resolve) => window.setTimeout(resolve, 1000));
  }
};

const handleRetry = async (item: IngestionJobResponse) => {
  const uploadId = item.concertUpload?.id;
  if (!user.value || !uploadId || retryingJobId.value === item.id) return;
  retryingJobId.value = item.id;
  try {
    const token = await user.value.getIdToken();
    const newJob = await createIngestionJob(token, uploadId);
    const idx = submissions.value.findIndex((s) => s.id === item.id);
    if (idx !== -1) {
      submissions.value[idx] = newJob;
    }
    await pollJobStatusUntilComplete(newJob.id);
    await loadSubmissions();
  } catch {
    error.value = 'Failed to retry poster reading.';
  } finally {
    retryingJobId.value = null;
  }
};

watch(
  user,
  (nextUser) => {
    if (nextUser) {
      void loadSubmissions();
    } else {
      submissions.value = [];
    }
  },
  { immediate: true },
);

const getTrackerStage = (
  targetJob: IngestionJobResponse,
): 'received' | 'in_review' | 'live' => {
  const key = getJobStatusKey(targetJob);
  if (key === 'published') return 'live';
  if (key === 'reading' || key === 'awaiting_review') return 'in_review';
  return 'received';
};

onMounted(() => {
  void loadSubmissions();
});

onBeforeUnmount(() => {
  if (pollingTimer) {
    clearInterval(pollingTimer);
    pollingTimer = null;
  }
});
</script>

<style scoped>
.my-submissions-page {
  max-width: 1160px;
  margin: 0 auto;
  padding: 32px 40px 56px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.my-submissions-page__header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.my-submissions-page__title {
  margin: 0;
  font-size: 30px;
  font-weight: 800;
  letter-spacing: -0.02em;
  color: var(--ez-ink, #0a0a0a);
}

.my-submissions-page__subtitle {
  margin: 6px 0 0;
  font-size: 15px;
  color: var(--ez-text-muted, #4b5563);
}

.my-submissions-page__refresh {
  min-height: 44px;
  padding: 0 18px;
  border-radius: var(--ez-radius-control, 12px);
  border: 1px solid var(--ez-border-strong, #d1d5db);
  background: var(--ez-surface, #ffffff);
  color: var(--ez-ink, #0a0a0a);
  font-size: 14px;
  font-weight: 700;
}

.my-submissions-page__refresh:hover:not(:disabled) {
  border-color: var(--ez-ink, #0a0a0a);
}

.my-submissions-page__state,
.my-submissions-page__empty {
  padding: 36px 24px;
  border-radius: var(--ez-radius-card, 16px);
  background: var(--ez-surface-soft, #f6f7f8);
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}

.my-submissions-page__state--error {
  background: #fee2e2;
  color: #991b1b;
}

.my-submissions-page__upload-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: 0 18px;
  border-radius: var(--ez-radius-control, 12px);
  background: var(--ez-mint, #6dd5a5);
  color: var(--ez-ink, #0a0a0a);
  font-size: 14px;
  font-weight: 700;
}

.my-submissions-page__list {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.submission-card {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 18px;
  padding: 20px;
  border-radius: var(--ez-radius-card, 16px);
  background: var(--ez-surface-soft, #f6f7f8);
}

.submission-card__main {
  flex: 1 1 360px;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.submission-card__title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.submission-card__title {
  margin: 0;
  font-size: 20px;
  font-weight: 800;
  color: var(--ez-ink, #0a0a0a);
}

.submission-card__meta,
.submission-card__next {
  margin: 0;
  font-size: 14px;
  color: var(--ez-text-muted, #4b5563);
}

.ingestion-status-pill {
  padding: 4px 12px;
  border-radius: var(--ez-radius-pill, 999px);
  font-size: 12px;
  font-weight: 700;
  background: var(--ez-chip-gray-bg, #e5e7eb);
  color: var(--ez-chip-gray-text, #1f2937);
}

.ingestion-status-pill--published {
  background: var(--ez-mint-soft, #d9f7e8);
  color: var(--ez-green-strong, #0b5a3c);
}

.ingestion-status-pill--failed,
.ingestion-status-pill--rejected {
  background: #fee2e2;
  color: #991b1b;
}

.ez-sub-tracker {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
  margin-top: 4px;
}

.ez-sub-tracker__tile {
  padding: 10px 12px;
  border-radius: var(--ez-radius-control, 12px);
  background: var(--ez-surface, #ffffff);
  border: 1px solid var(--ez-border, #e5e7eb);
  text-align: center;
  font-size: 13px;
  font-weight: 700;
  color: var(--ez-text-muted, #4b5563);
}

.ez-sub-tracker__tile--active {
  background: var(--ez-ink, #0a0a0a);
  border-color: var(--ez-ink, #0a0a0a);
  color: var(--ez-mint, #6dd5a5);
}

.ez-sub-tracker__tile--done {
  background: var(--ez-mint-soft, #d9f7e8);
  border-color: var(--ez-green-strong, #0b5a3c);
  color: var(--ez-green-strong, #0b5a3c);
}

.submission-card__candidates {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 6px;
}

.submission-cand-row {
  padding: 12px;
  border-radius: var(--ez-radius-control, 12px);
  background: var(--ez-surface, #ffffff);
  border: 1px solid var(--ez-border, #e5e7eb);
}

.submission-cand-row__info {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.submission-cand-row__venue {
  font-size: 13px;
  color: var(--ez-text-muted, #4b5563);
}

.submission-card__actions {
  display: flex;
  align-items: flex-start;
}

.submission-card__link,
.submission-card__retry-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: 0 16px;
  border-radius: var(--ez-radius-control, 12px);
  font-size: 14px;
  font-weight: 700;
}

.submission-card__link--published {
  background: var(--ez-ink, #0a0a0a);
  color: var(--ez-text-on-dark, #ffffff);
}

.submission-card__retry-btn {
  border: 1px solid var(--ez-border-strong, #d1d5db);
  background: var(--ez-surface, #ffffff);
  color: var(--ez-ink, #0a0a0a);
}

@media (max-width: 640px) {
  .my-submissions-page {
    padding: 24px 16px 40px;
  }

  .ez-sub-tracker {
    grid-template-columns: 1fr;
  }
}
</style>
