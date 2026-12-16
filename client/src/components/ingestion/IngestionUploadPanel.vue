<template>
  <section class="ez-submit-panel" aria-labelledby="add-show-heading">
    <div class="ez-submit-panel__header">
      <p class="ez-submit-panel__eyebrow">Add a show</p>
      <h2 id="add-show-heading" class="ez-submit-panel__title">
        Upload a concert flyer
      </h2>
      <p class="ez-submit-panel__subtitle">
        Drop your poster below and our team will review and publish it to the NC
        concert calendar.
      </p>
    </div>

    <ol
      class="ez-stepper"
      aria-label="Submission steps"
      data-testid="add-show-stepper"
    >
      <li
        class="ez-stepper__item"
        :class="{
          'ez-stepper__item--active': currentStep === 1,
          'ez-stepper__item--done': currentStep > 1,
        }"
      >
        <span class="ez-stepper__circle" aria-hidden="true">1</span>
        <span class="ez-stepper__label">Upload flyer</span>
      </li>
      <li
        class="ez-stepper__item"
        :class="{
          'ez-stepper__item--active': currentStep === 2,
          'ez-stepper__item--done': currentStep > 2,
        }"
      >
        <span class="ez-stepper__circle" aria-hidden="true">2</span>
        <span class="ez-stepper__label">Check details</span>
      </li>
      <li
        class="ez-stepper__item"
        :class="{
          'ez-stepper__item--active': currentStep === 3,
        }"
      >
        <span class="ez-stepper__circle" aria-hidden="true">3</span>
        <span class="ez-stepper__label">Submitted</span>
      </li>
    </ol>

    <form class="ez-submit-panel__form" @submit.prevent="handleSubmit">
      <div v-if="activeClaimedVenueName" class="ez-partner-pill">
        <span>
          Posting for: <strong>{{ activeClaimedVenueName }}</strong>
        </span>
        <button
          type="button"
          class="ez-partner-pill__change"
          @click="handleChangeClaimedVenue"
        >
          Change
        </button>
      </div>

      <div
        class="ez-dropzone"
        :class="{
          'ez-dropzone--active': isDragActive,
          'ez-dropzone--filled': !!selectedFile,
        }"
        role="button"
        tabindex="0"
        aria-label="Choose poster image or drag and drop one here"
        @click="openFilePicker"
        @keydown.enter.prevent="openFilePicker"
        @keydown.space.prevent="openFilePicker"
        @dragenter.prevent="isDragActive = true"
        @dragover.prevent="isDragActive = true"
        @dragleave.prevent="handleDragLeave"
        @drop.prevent="handleDrop"
      >
        <input
          ref="fileInput"
          class="ez-dropzone__input"
          type="file"
          :accept="acceptedFileTypes"
          @change="handleFileChange"
        />
        <input
          ref="cameraInput"
          class="ez-dropzone__input"
          type="file"
          accept="image/*"
          capture="environment"
          @change="handleFileChange"
        />

        <div class="ez-dropzone__copy">
          <p class="ez-dropzone__eyebrow">Concert flyer or poster</p>
          <p class="ez-dropzone__title">
            {{
              selectedFile
                ? selectedFile.name
                : 'Drop a flyer here, or choose a file'
            }}
          </p>
          <p class="ez-dropzone__subtitle">
            Supports JPG, PNG, WEBP, GIF, and HEIC up to 50 MB.
          </p>
          <span v-if="selectedFile" class="ez-dropzone__file-pill">
            {{ formattedFileSize }}
          </span>
        </div>

        <div class="ez-dropzone__actions">
          <button
            type="button"
            class="ez-submit-btn ez-submit-btn--mint"
            @click.stop="openFilePicker"
          >
            {{ selectedFile ? 'Replace flyer' : 'Choose a flyer' }}
          </button>
          <button
            type="button"
            class="ez-submit-btn ez-submit-btn--outline"
            @click.stop="openCameraPicker"
          >
            Take a photo
          </button>
          <button
            type="button"
            class="ez-submit-btn ez-submit-btn--ghost"
            data-testid="enter-details-by-hand"
            @click.stop="enterDetailsByHand"
          >
            Enter the details by hand
          </button>
        </div>
      </div>

      <div class="ez-explainer-grid" aria-label="How adding a show works">
        <div class="ez-explainer-card">
          <span class="ez-explainer-card__num">1</span>
          <p class="ez-explainer-card__text">You upload a flyer.</p>
        </div>
        <div class="ez-explainer-card">
          <span class="ez-explainer-card__num">2</span>
          <p class="ez-explainer-card__text">
            We read it. You check the details.
          </p>
        </div>
        <div class="ez-explainer-card">
          <span class="ez-explainer-card__num">3</span>
          <p class="ez-explainer-card__text">
            The EZ Vibes team reviews it, then it goes live.
          </p>
        </div>
      </div>

      <div class="ez-details-box">
        <button
          type="button"
          class="ez-details-box__toggle"
          :aria-expanded="showOptionalDetails"
          @click="showOptionalDetails = !showOptionalDetails"
        >
          <span>
            {{
              showOptionalDetails
                ? 'Hide show details'
                : 'Check or add show details (optional)'
            }}
          </span>
          <span class="ez-details-box__badge">
            {{ showOptionalDetails ? 'Open' : 'Optional' }}
          </span>
        </button>

        <div v-show="showOptionalDetails" class="ez-details-box__body">
          <p class="ez-details-box__subtitle">
            Provide known details to help our team match and publish the show
            faster.
          </p>

          <div class="ez-fields-grid">
            <label class="ez-field">
              <span class="ez-field__label">Date</span>
              <input
                v-model="concertDate"
                type="date"
                aria-label="Concert date"
                class="ez-field__input"
              />
            </label>

            <label class="ez-field">
              <span class="ez-field__label">Venue</span>
              <select
                v-model="venueId"
                aria-label="Venue"
                class="ez-field__input"
                @change="onVenueChange"
              >
                <option value="">Select a venue (optional)</option>
                <option v-for="v in venues" :key="v.id" :value="v.id">
                  {{ v.name }} ({{ v.city }}, {{ v.region || v.city }})
                </option>
              </select>
            </label>

            <div class="ez-field ez-field--genre">
              <GenreCombobox
                v-model="genre"
                :options="userGenreOptions"
                placeholder="Select a genre"
                :loading="genreLoadState === 'loading'"
                :allow-custom="false"
                :max-visible-options="25"
                :described-by="genreHelpMessage ? 'genre-help' : undefined"
              />
              <small
                v-if="genreHelpMessage"
                id="genre-help"
                class="ez-field__help"
              >
                {{ genreHelpMessage }}
              </small>
            </div>

            <label class="ez-field">
              <span class="ez-field__label">Band / Artist</span>
              <select
                v-model="bandId"
                aria-label="Band or artist"
                class="ez-field__input"
              >
                <option value="">Select an artist (optional)</option>
                <option v-for="b in bands" :key="b.id" :value="b.id">
                  {{ b.name }}
                </option>
              </select>
            </label>

            <label class="ez-field">
              <span class="ez-field__label">City</span>
              <input
                v-model="city"
                type="text"
                placeholder="Raleigh"
                class="ez-field__input"
              />
            </label>

            <label class="ez-field">
              <span class="ez-field__label">State</span>
              <input
                v-model="state"
                type="text"
                maxlength="2"
                placeholder="NC"
                class="ez-field__input"
              />
            </label>

            <label class="ez-field ez-field--wide">
              <span class="ez-field__label">Ticket Link / URL</span>
              <input
                v-model="ticketUrl"
                type="url"
                placeholder="https://etix.com/... or https://dice.fm/..."
                class="ez-field__input"
              />
            </label>
          </div>
        </div>
      </div>

      <p v-if="message" :class="messageClass">{{ message }}</p>

      <div class="ez-submit-panel__actions">
        <button
          type="submit"
          class="ez-submit-btn ez-submit-btn--mint ez-submit-btn--lg"
          :disabled="isSubmitDisabled"
        >
          {{ isSubmitting ? 'Submitting…' : 'Submit for review' }}
        </button>
      </div>
    </form>

    <div
      v-if="showProgress"
      class="ez-progress"
      role="status"
      aria-live="polite"
    >
      <div class="ez-tracker" data-testid="submission-status-tracker">
        <div
          class="ez-tracker__tile"
          :class="{
            'ez-tracker__tile--active': trackerStage === 'received',
            'ez-tracker__tile--done':
              trackerStage === 'in_review' || trackerStage === 'live',
          }"
        >
          <span class="ez-tracker__title">Received</span>
        </div>
        <div
          class="ez-tracker__tile"
          :class="{
            'ez-tracker__tile--active': trackerStage === 'in_review',
            'ez-tracker__tile--done': trackerStage === 'live',
          }"
        >
          <span class="ez-tracker__title">In review</span>
        </div>
        <div
          class="ez-tracker__tile"
          :class="{
            'ez-tracker__tile--active': trackerStage === 'live',
            'ez-tracker__tile--done': trackerStage === 'live',
          }"
        >
          <span class="ez-tracker__title">Live</span>
        </div>
      </div>

      <div class="ez-progress__header">
        <div class="ez-progress__title-row">
          <div v-if="isJobLoading" class="ez-spinner" aria-hidden="true"></div>
          <p class="ez-progress__title">{{ progressTitle }}</p>
        </div>
        <span
          :class="['ez-status-pill', `ez-status-pill--${contributorStatusKey}`]"
        >
          {{ contributorStatusLabel }}
        </span>
      </div>
      <p class="ez-progress__copy">{{ progressCopy }}</p>

      <div v-if="activeCandidates.length > 0" class="ez-extracted-list">
        <div
          v-for="cand in activeCandidates"
          :key="cand.id"
          class="ez-extracted-card"
        >
          <div class="ez-extracted-card__top">
            <strong>{{ cand.title || 'Show Listing' }}</strong>
            <span
              :class="[
                'ez-confidence-tag',
                cand.warnings && cand.warnings.length > 0
                  ? 'ez-confidence-tag--check'
                  : 'ez-confidence-tag--ok',
              ]"
            >
              {{
                cand.warnings && cand.warnings.length > 0
                  ? 'Check'
                  : 'Details found'
              }}
            </span>
          </div>
          <p class="ez-extracted-card__meta">
            {{ cand.venueName || selectedVenueName || 'Venue pending review' }}
            <span v-if="cand.date"> · {{ formatSummaryDate(cand.date) }}</span>
            <span v-if="cand.time"> · {{ cand.time.slice(0, 5) }}</span>
          </p>
          <p
            v-if="cand.bandNames && cand.bandNames.length > 0"
            class="ez-extracted-card__lineup"
          >
            Lineup: {{ cand.bandNames.join(', ') }}
          </p>
          <p
            v-if="cand.warnings && cand.warnings.length > 0"
            class="ez-extracted-card__warning"
          >
            Note for editor: {{ cand.warnings[0] }}
          </p>
        </div>
      </div>

      <div class="ez-progress__actions">
        <a
          v-if="publishedConcertId"
          href="/concerts"
          class="ez-progress__link ez-progress__link--primary"
        >
          View on Concert Calendar →
        </a>
        <router-link
          v-if="isAdmin && !isSubmitting && (uploadResult || job)"
          to="/admin/ingestion/uploads"
          class="ez-progress__link"
          data-testid="admin-ocr-review-link"
        >
          Review in OCR Admin →
        </router-link>
        <router-link to="/my-submissions" class="ez-progress__link">
          View my poster submissions →
        </router-link>
        <button
          v-if="contributorStatusKey === 'failed' && activeUploadId"
          type="button"
          class="ez-submit-btn ez-submit-btn--outline"
          :disabled="isRetrying"
          @click="handleRetry(activeUploadId)"
        >
          {{ isRetrying ? 'Retrying…' : 'Retry reading poster' }}
        </button>
      </div>
    </div>

    <div v-if="uploadResult" class="ez-summary">
      <p class="ez-summary__title">Latest submission details</p>
      <dl class="ez-summary__details">
        <div>
          <dt>Status</dt>
          <dd>{{ contributorStatusLabel }}</dd>
        </div>
        <div>
          <dt>Poster file</dt>
          <dd>{{ uploadResult.originalFilename }}</dd>
        </div>
        <div>
          <dt>Date hint</dt>
          <dd>{{ formatSummaryDate(uploadResult.concertDate) }}</dd>
        </div>
        <div>
          <dt>Venue hint</dt>
          <dd>
            {{ selectedVenueName || uploadResult.venueId || 'Not provided' }}
          </dd>
        </div>
        <div>
          <dt>Genre</dt>
          <dd>{{ uploadResult.genre ?? 'Not provided' }}</dd>
        </div>
        <div>
          <dt>Band hint</dt>
          <dd>
            {{ selectedBandName || uploadResult.bandId || 'Not provided' }}
          </dd>
        </div>
        <div>
          <dt>Location</dt>
          <dd>{{ uploadLocation }}</dd>
        </div>
      </dl>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { AxiosError } from 'axios';
import {
  createIngestionJob,
  fetchBands,
  fetchConcertGenres,
  fetchIngestionJob,
  fetchMyIngestionSubmissions,
  fetchVenues,
  type BandListItem,
  type IngestionJobResponse,
  type IngestionUploadResult,
  type VenueListItem,
  uploadIngestionImage,
} from '../../composables/useApi';
import { useAuth } from '../../composables/useAuth';
import { isAdminEmail } from '../../utils/admin';
import { trackDiscoveryEvent } from '../../utils/analytics';
import { normalizeStateCode } from '../../utils/state';
import GenreCombobox from '../GenreCombobox.vue';

const { user, backendUser } = useAuth();
const isAdmin = computed(() => isAdminEmail(user.value?.email));

const MAX_FILE_SIZE_BYTES = 50 * 1024 * 1024;
const acceptedMimeTypes = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/tiff',
  'image/bmp',
  'image/heic',
  'image/heif',
  'image/avif',
];

const selectedFile = ref<File | null>(null);
const fileInput = ref<HTMLInputElement | null>(null);
const cameraInput = ref<HTMLInputElement | null>(null);
const isDragActive = ref(false);
const showOptionalDetails = ref(false);
const concertDate = ref('');
const venueId = ref('');
const bandId = ref('');
const city = ref('');
const state = ref('NC');
const genre = ref('');
const ticketUrl = ref('');
const genres = ref<string[]>([]);
const venues = ref<VenueListItem[]>([]);
const bands = ref<BandListItem[]>([]);
const genreLoadState = ref<'loading' | 'loaded' | 'empty' | 'failed'>(
  'loading',
);
const message = ref('');
const messageType = ref<'success' | 'error'>('success');
const isSubmitting = ref(false);
const isRetrying = ref(false);
const hasTimedOut = ref(false);
const uploadResult = ref<IngestionUploadResult | null>(null);
const job = ref<IngestionJobResponse | null>(null);
const recentSubmissions = ref<IngestionJobResponse[]>([]);
const submissionsLoading = ref(false);

const jobId = computed(() => job.value?.id ?? '');
const currentStatus = computed(() => job.value?.status ?? 'not_started');
const activeUploadId = computed(
  () =>
    uploadResult.value?.concertUploadId || job.value?.concertUpload?.id || '',
);
const activeCandidates = computed(() => job.value?.candidates ?? []);
const publishedConcertId = computed(() => {
  const fromCand = activeCandidates.value.find(
    (c) => c.publishedConcertId,
  )?.publishedConcertId;
  return fromCand || job.value?.concertUpload?.concertId || null;
});

const FAILED_JOB_STATUSES = ['failed', 'retryable_failure', 'terminal_failure'];
const IN_FLIGHT_JOB_STATUSES = [
  'queued',
  'processing',
  'asset_validated',
  'ocr_completed',
  'extraction_completed',
  'matches_proposed',
];

const getJobStatusKey = (targetJob?: IngestionJobResponse | null) => {
  if (!targetJob) {
    return isSubmitting.value ? 'uploading' : 'submitted';
  }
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
    case 'uploading':
      return 'Uploading';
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
      targetJob.errorMessage ||
      'We could not finish reading this poster. Click Retry to try again.'
    );
  }
  if (key === 'rejected') {
    return 'This upload was reviewed and not added to the concert calendar.';
  }
  return 'Saved and queued to read poster details.';
};

const contributorStatusKey = computed(() => {
  if (isSubmitting.value) return 'uploading';
  if (hasTimedOut.value) return 'failed';
  return getJobStatusKey(job.value);
});
const contributorStatusLabel = computed(() => {
  if (isSubmitting.value) return 'Uploading';
  if (hasTimedOut.value) return 'Needs retry';
  return getJobStatusLabel(job.value);
});

const isJobLoading = computed(
  () =>
    isSubmitting.value ||
    (!hasTimedOut.value &&
      IN_FLIGHT_JOB_STATUSES.includes(currentStatus.value)),
);
const showProgress = computed(
  () => isSubmitting.value || !!uploadResult.value || !!job.value,
);
const progressTitle = computed(() => {
  if (isSubmitting.value) {
    return 'Uploading poster...';
  }
  const key = contributorStatusKey.value;
  if (key === 'published') {
    return 'Published to Concert Calendar';
  }
  if (key === 'awaiting_review') {
    return 'Details found · Awaiting editor review';
  }
  if (key === 'reading') {
    return 'Reading poster...';
  }
  if (key === 'failed') {
    return 'We hit a snag reading this poster';
  }
  return 'Poster submitted';
});
const progressCopy = computed(() => {
  if (isSubmitting.value) {
    return 'Saving your poster image and starting extraction.';
  }
  if (hasTimedOut.value) {
    return 'Reading this poster took longer than expected. Click Retry to try again, or check My Submissions.';
  }
  if (job.value) {
    return getJobNextStepCopy(job.value);
  }
  return 'Nothing else to do — our editors will take it from here.';
});
const uploadLocation = computed(
  () =>
    [uploadResult.value?.city, uploadResult.value?.state]
      .filter(Boolean)
      .join(', ') || 'Not provided',
);
const userGenreOptions = computed(() => [
  ...genres.value.filter(
    (option) => option.trim().toLocaleLowerCase() !== 'other',
  ),
  'Other',
]);
const genreHelpMessage = computed(() => {
  if (genreLoadState.value === 'loading') {
    return 'Loading current genres…';
  }
  if (genreLoadState.value === 'failed') {
    return 'Genres are unavailable right now. You can still upload without one.';
  }
  if (genreLoadState.value === 'empty') {
    return 'No genres are available yet. You can still upload without one.';
  }
  return '';
});
const acceptedFileTypes = acceptedMimeTypes.join(',');
const formattedFileSize = computed(() => {
  if (!selectedFile.value) {
    return '';
  }

  const fileSizeMb = selectedFile.value.size / (1024 * 1024);
  return `${fileSizeMb.toFixed(fileSizeMb >= 10 ? 0 : 1)} MB`;
});
const isDev = import.meta.env.DEV;
const isSubmitDisabled = computed(
  () => (!user.value && !isDev) || !selectedFile.value || isSubmitting.value,
);
const messageClass = computed(() =>
  messageType.value === 'success'
    ? 'ingestion-panel__message ingestion-panel__message--success'
    : 'ingestion-panel__message ingestion-panel__message--error',
);

const loadGenres = async () => {
  try {
    const response = await fetchConcertGenres();
    genres.value = response.genres;
    genreLoadState.value = genres.value.length ? 'loaded' : 'empty';
  } catch {
    if (isDev && import.meta.env.MODE !== 'test') {
      genres.value = [
        'Electronic',
        'Rock',
        'Indie Rock',
        'Jazz',
        'Hip-Hop',
        'Folk',
        'Metal',
        'Soul',
      ];
      genreLoadState.value = 'loaded';
    } else {
      genres.value = [];
      genreLoadState.value = 'failed';
    }
  }
};

const loadVenues = async () => {
  if (typeof fetchVenues !== 'function') return;
  try {
    const response = await fetchVenues();
    venues.value = Array.isArray(response) ? response : [];
  } catch {
    venues.value = [];
  }
  if (isDev && import.meta.env.MODE !== 'test' && venues.value.length === 0) {
    venues.value = [
      {
        id: 'v-1',
        name: 'The Pour House Music Hall',
        city: 'Raleigh',
        citySlug: 'raleigh',
        region: 'NC',
        regionSlug: 'nc',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'v-2',
        name: "Cat's Cradle",
        city: 'Carrboro',
        citySlug: 'carrboro',
        region: 'NC',
        regionSlug: 'nc',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'v-3',
        name: 'Lincoln Theatre',
        city: 'Raleigh',
        citySlug: 'raleigh',
        region: 'NC',
        regionSlug: 'nc',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'v-4',
        name: 'The Orange Peel',
        city: 'Asheville',
        citySlug: 'asheville',
        region: 'NC',
        regionSlug: 'nc',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ];
  }
};

const loadBands = async () => {
  if (typeof fetchBands !== 'function') return;
  try {
    const response = await fetchBands();
    bands.value = Array.isArray(response) ? response : [];
  } catch {
    bands.value = [];
  }
  if (isDev && import.meta.env.MODE !== 'test' && bands.value.length === 0) {
    bands.value = [
      { id: 'b-1', name: 'Doctor S', slug: 'doctor-s', genres: ['Rock'] },
      {
        id: 'b-2',
        name: 'Archers of Loaf',
        slug: 'archers-of-loaf',
        genres: ['Indie Rock'],
      },
      {
        id: 'b-3',
        name: 'Sylvan Esso',
        slug: 'sylvan-esso',
        genres: ['Electronic'],
      },
      {
        id: 'b-4',
        name: 'Wednesday',
        slug: 'wednesday',
        genres: ['Indie Rock'],
      },
    ];
  }
};

const onVenueChange = () => {
  const matched = venues.value.find((v) => v.id === venueId.value);
  if (matched) {
    if (!city.value.trim() && matched.city) {
      city.value = matched.city;
    }
    const regionCode =
      matched.regionSlug?.trim().length === 2
        ? matched.regionSlug.trim().toUpperCase()
        : normalizeStateCode(matched.region);
    state.value = regionCode || 'NC';
  }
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

const selectedVenueName = computed(() => {
  const currentVenueId = uploadResult.value?.venueId || venueId.value;
  if (!currentVenueId) return '';
  const v = venues.value.find((item) => item.id === currentVenueId);
  return v
    ? `${v.name} (${v.city}, ${v.region || v.city})`
    : uploadResult.value?.venueId
      ? 'Selected venue'
      : '';
});

const selectedBandName = computed(() => {
  const currentBandId = uploadResult.value?.bandId || bandId.value;
  if (!currentBandId) return '';
  const b = bands.value.find((item) => item.id === currentBandId);
  return b ? b.name : uploadResult.value?.bandId ? 'Selected band' : '';
});

const loadMySubmissions = async () => {
  if (!user.value || typeof fetchMyIngestionSubmissions !== 'function') {
    return;
  }
  submissionsLoading.value = true;
  try {
    const token = await user.value.getIdToken();
    const list = await fetchMyIngestionSubmissions(token);
    recentSubmissions.value = Array.isArray(list) ? list : [];
  } catch {
    // Non-blocking for upload form
  } finally {
    submissionsLoading.value = false;
  }
};

const hasOverriddenClaimedVenue = ref(false);

const claimedVenue = computed(() => {
  const claimedId = backendUser?.value?.claimedVenueId;
  if (!claimedId) {
    return null;
  }
  return (
    backendUser?.value?.claimedVenue ??
    venues.value.find((v) => v.id === claimedId) ??
    null
  );
});

const activeClaimedVenueName = computed(() => {
  const claimedId = backendUser?.value?.claimedVenueId;
  if (!claimedId || hasOverriddenClaimedVenue.value) {
    return '';
  }
  if (venueId.value && venueId.value !== claimedId) {
    return '';
  }
  return claimedVenue.value?.name || 'Your claimed venue';
});

const applyClaimedVenuePrefill = () => {
  const claimedId = backendUser?.value?.claimedVenueId;
  if (!claimedId || hasOverriddenClaimedVenue.value || venueId.value) {
    return;
  }
  venueId.value = claimedId;
  if (claimedVenue.value) {
    if (!city.value.trim() && claimedVenue.value.city) {
      city.value = claimedVenue.value.city;
    }
    const regionCode =
      claimedVenue.value.regionSlug?.trim().length === 2
        ? claimedVenue.value.regionSlug.trim().toUpperCase()
        : normalizeStateCode(claimedVenue.value.region);
    state.value = regionCode || 'NC';
  } else {
    state.value = state.value || 'NC';
  }
};

const handleChangeClaimedVenue = () => {
  hasOverriddenClaimedVenue.value = true;
  showOptionalDetails.value = true;
};

onMounted(() => {
  void loadGenres();
  void loadVenues();
  void loadBands();
  void loadMySubmissions();
  applyClaimedVenuePrefill();
});

watch(
  [() => backendUser?.value?.claimedVenueId, () => venues.value],
  () => {
    applyClaimedVenuePrefill();
  },
  { immediate: true },
);

watch(
  () => user.value,
  (nextUser) => {
    if (nextUser) {
      void loadMySubmissions();
    } else {
      recentSubmissions.value = [];
    }
  },
);

const resetFileInput = () => {
  if (fileInput.value) {
    fileInput.value.value = '';
  }
};

const setErrorMessage = (value: string) => {
  messageType.value = 'error';
  message.value = value;
};

const validateFile = (file: File | null) => {
  if (!file) {
    return null;
  }

  if (!acceptedMimeTypes.includes(file.type)) {
    setErrorMessage(
      'Please upload a standard image file such as JPG, PNG, WEBP, GIF, TIFF, BMP, HEIC, or AVIF.',
    );
    resetFileInput();
    return null;
  }

  if (file.size > MAX_FILE_SIZE_BYTES) {
    setErrorMessage('Image size must be 50 MB or smaller.');
    resetFileInput();
    return null;
  }

  message.value = '';
  return file;
};

const setSelectedFile = (file: File | null) => {
  selectedFile.value = validateFile(file);
};

const openFilePicker = () => {
  fileInput.value?.click();
};

const openCameraPicker = () => {
  cameraInput.value?.click();
};

const enterDetailsByHand = () => {
  showOptionalDetails.value = true;
};

const currentStep = computed(() => {
  if (uploadResult.value || job.value) {
    return 3;
  }
  if (selectedFile.value || showOptionalDetails.value) {
    return 2;
  }
  return 1;
});

const trackerStage = computed<'received' | 'in_review' | 'live'>(() => {
  const key = contributorStatusKey.value;
  if (key === 'published') {
    return 'live';
  }
  if (key === 'reading' || key === 'awaiting_review') {
    return 'in_review';
  }
  return 'received';
});

const handleFileChange = (event: Event) => {
  const input = event.target as HTMLInputElement;
  setSelectedFile(input.files?.[0] ?? null);
};

const handleDragLeave = (event: DragEvent) => {
  const nextTarget = event.relatedTarget as Node | null;
  if (nextTarget && (event.currentTarget as HTMLElement).contains(nextTarget)) {
    return;
  }

  isDragActive.value = false;
};

const handleDrop = (event: DragEvent) => {
  isDragActive.value = false;
  setSelectedFile(event.dataTransfer?.files?.[0] ?? null);
};

const getErrorMessage = (error: unknown) => {
  if (error instanceof AxiosError) {
    return error.response?.data?.message ?? 'Upload failed.';
  }

  if (error instanceof Error) {
    return error.message;
  }

  return 'Upload failed.';
};

const refreshJob = async () => {
  if (!user.value || !jobId.value) {
    return;
  }

  try {
    const token = await user.value.getIdToken();
    job.value = await fetchIngestionJob(token, jobId.value);
  } catch (error) {
    messageType.value = 'error';
    message.value = getErrorMessage(error);
  }
};

const pollJobStatus = async () => {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    await refreshJob();
    if (job.value && !IN_FLIGHT_JOB_STATUSES.includes(job.value.status)) {
      hasTimedOut.value = false;
      return;
    }
    await new Promise((resolve) => window.setTimeout(resolve, 1000));
  }
  if (job.value && IN_FLIGHT_JOB_STATUSES.includes(job.value.status)) {
    hasTimedOut.value = true;
    messageType.value = 'error';
    message.value =
      'Reading this poster timed out. It may still be processing in the background, or you can retry below.';
  }
};

const handleRetry = async (targetUploadId: string) => {
  if (!user.value || !targetUploadId || isRetrying.value) {
    return;
  }
  isRetrying.value = true;
  hasTimedOut.value = false;
  message.value = '';
  try {
    const token = await user.value.getIdToken();
    const newJob = await createIngestionJob(token, targetUploadId);
    job.value = newJob;
    messageType.value = 'success';
    message.value = 'Retrying poster extraction…';
    await pollJobStatus();
    await loadMySubmissions();
  } catch (error) {
    messageType.value = 'error';
    message.value = getErrorMessage(error);
  } finally {
    isRetrying.value = false;
  }
};

const handleSubmit = async () => {
  if (!selectedFile.value || isSubmitDisabled.value) {
    return;
  }

  if (!user.value) {
    if (isDev) {
      isSubmitting.value = true;
      window.setTimeout(() => {
        uploadResult.value = {
          concertUploadId: 'preview-upload-123',
          bucket: 'preview-bucket',
          objectName: selectedFile.value!.name,
          storageUri: `gs://preview-bucket/${selectedFile.value!.name}`,
          contentType: selectedFile.value!.type || 'image/jpeg',
          size: selectedFile.value!.size,
          originalFilename: selectedFile.value!.name,
          city: city.value.trim() || undefined,
          state: normalizeStateCode(state.value),
          genre: genre.value || undefined,
          concertDate: concertDate.value
            ? new Date(`${concertDate.value}T00:00:00Z`).toISOString()
            : undefined,
          venueId: venueId.value || undefined,
          bandId: bandId.value || undefined,
          source: 'flyer_upload',
          uploadedAt: new Date().toISOString(),
        };
        messageType.value = 'success';
        message.value =
          'Local preview: Poster simulated upload complete! See details below.';
        isSubmitting.value = false;
      }, 400);
    }
    return;
  }

  isSubmitting.value = true;
  hasTimedOut.value = false;
  message.value = '';
  job.value = null;

  void trackDiscoveryEvent('concert_submission_started', {
    source_surface: 'ingestion_upload_panel',
  });

  try {
    const token = await user.value.getIdToken();
    uploadResult.value = await uploadIngestionImage(token, {
      file: selectedFile.value,
      city: city.value.trim() || undefined,
      state: normalizeStateCode(state.value),
      ...(genre.value ? { genre: genre.value } : {}),
      concertDate: concertDate.value
        ? new Date(`${concertDate.value}T00:00:00Z`).toISOString()
        : undefined,
      venueId: venueId.value || undefined,
      bandId: bandId.value || undefined,
      ...(ticketUrl.value.trim() ? { ticketUrl: ticketUrl.value.trim() } : {}),
      source: 'flyer_upload',
    });
    void trackDiscoveryEvent('concert_submission_completed', {
      source_surface: 'ingestion_upload_panel',
      has_venue: Boolean(venueId.value),
      has_band: Boolean(bandId.value),
      has_genre: Boolean(genre.value),
    });
    job.value = await createIngestionJob(
      token,
      uploadResult.value.concertUploadId,
    );
    messageType.value = 'success';
    message.value = 'Poster uploaded! Reading show details now.';
    await pollJobStatus();
    await loadMySubmissions();
  } catch (error) {
    messageType.value = 'error';
    message.value = getErrorMessage(error);
  } finally {
    isSubmitting.value = false;
  }
};
</script>

<style scoped>
.ez-submit-panel {
  display: flex;
  flex-direction: column;
  gap: 20px;
  padding: 28px;
  border-radius: var(--ez-radius-card, 16px);
  background: var(--ez-surface, #ffffff);
  border: 1px solid var(--ez-border, #e5e7eb);
}

.ez-submit-panel__eyebrow {
  margin: 0 0 6px;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--ez-green-text, #0b6b47);
}

.ez-submit-panel__title {
  margin: 0;
  font-size: 28px;
  font-weight: 800;
  line-height: 1.15;
  letter-spacing: -0.02em;
  color: var(--ez-ink, #0a0a0a);
}

.ez-submit-panel__subtitle {
  margin: 6px 0 0;
  font-size: 15px;
  color: var(--ez-text-muted, #4b5563);
}

.ez-stepper {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 16px;
}

.ez-stepper__item {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  font-size: 14px;
  font-weight: 700;
  color: var(--ez-text-muted, #4b5563);
}

.ez-stepper__circle {
  width: 34px;
  height: 34px;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: var(--ez-surface-soft, #f6f7f8);
  border: 1px solid var(--ez-border-strong, #d1d5db);
  color: var(--ez-ink, #0a0a0a);
  font-size: 14px;
  font-weight: 800;
}

.ez-stepper__item--active {
  color: var(--ez-ink, #0a0a0a);
}

.ez-stepper__item--active .ez-stepper__circle {
  background: var(--ez-mint, #6dd5a5);
  border-color: var(--ez-mint, #6dd5a5);
  color: var(--ez-ink, #0a0a0a);
}

.ez-stepper__item--done {
  color: var(--ez-green-strong, #0b5a3c);
}

.ez-stepper__item--done .ez-stepper__circle {
  background: var(--ez-green-strong, #0b5a3c);
  border-color: var(--ez-green-strong, #0b5a3c);
  color: var(--ez-text-on-dark, #ffffff);
}

.ez-submit-panel__form {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.ez-partner-pill {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  gap: 10px;
  padding: 8px 14px;
  border-radius: var(--ez-radius-pill, 999px);
  background: var(--ez-mint-soft, #d9f7e8);
  color: var(--ez-green-strong, #0b5a3c);
  font-size: 14px;
}

.ez-partner-pill__change {
  min-height: 44px;
  padding: 0 8px;
  border: 0;
  background: transparent;
  color: var(--ez-green-strong, #0b5a3c);
  font-weight: 700;
  text-decoration: underline;
}

.ez-dropzone {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 16px;
  padding: 32px 24px;
  border: 2px dashed var(--ez-border-strong, #d1d5db);
  border-radius: 20px;
  background: var(--ez-surface-soft, #f6f7f8);
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    background-color 0.15s ease;
}

.ez-dropzone--active,
.ez-dropzone:hover {
  border-color: var(--ez-ink, #0a0a0a);
}

.ez-dropzone--filled {
  border-color: var(--ez-green-strong, #0b5a3c);
  background: var(--ez-mint-soft, #d9f7e8);
}

.ez-dropzone__input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}

.ez-dropzone__eyebrow {
  margin: 0 0 4px;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--ez-green-text, #0b6b47);
}

.ez-dropzone__title {
  margin: 0;
  font-size: 18px;
  font-weight: 800;
  color: var(--ez-ink, #0a0a0a);
}

.ez-dropzone__subtitle {
  margin: 4px 0 0;
  font-size: 14px;
  color: var(--ez-text-muted, #4b5563);
}

.ez-dropzone__file-pill {
  display: inline-block;
  margin-top: 8px;
  padding: 4px 10px;
  border-radius: var(--ez-radius-pill, 999px);
  background: var(--ez-surface, #ffffff);
  font-size: 12px;
  font-weight: 700;
  color: var(--ez-ink, #0a0a0a);
}

.ez-dropzone__actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
}

.ez-submit-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 44px;
  padding: 0 18px;
  border-radius: var(--ez-radius-control, 12px);
  border: 1px solid transparent;
  font-size: 14px;
  font-weight: 700;
}

.ez-submit-btn--lg {
  min-height: 48px;
  padding: 0 24px;
  font-size: 15px;
}

.ez-submit-btn--mint {
  background: var(--ez-mint, #6dd5a5);
  color: var(--ez-ink, #0a0a0a);
}

.ez-submit-btn--mint:hover:not(:disabled) {
  background: #59c894;
}

.ez-submit-btn--outline {
  border-color: var(--ez-border-strong, #d1d5db);
  background: var(--ez-surface, #ffffff);
  color: var(--ez-ink, #0a0a0a);
}

.ez-submit-btn--outline:hover:not(:disabled) {
  border-color: var(--ez-ink, #0a0a0a);
}

.ez-submit-btn--ghost {
  background: transparent;
  color: var(--ez-ink, #0a0a0a);
  text-decoration: underline;
}

.ez-submit-btn:disabled {
  opacity: 1;
  background: #e5e7eb;
  border-color: #d1d5db;
  color: #374151;
  cursor: not-allowed;
}

.ez-explainer-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

.ez-explainer-card {
  padding: 18px;
  border-radius: var(--ez-radius-card, 16px);
  background: var(--ez-ink, #0a0a0a);
  color: var(--ez-text-on-dark, #ffffff);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.ez-explainer-card__num {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 999px;
  background: var(--ez-mint, #6dd5a5);
  color: var(--ez-ink, #0a0a0a);
  font-size: 13px;
  font-weight: 800;
}

.ez-explainer-card__text {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.4;
}

.ez-details-box {
  border: 1px solid var(--ez-border, #e5e7eb);
  border-radius: var(--ez-radius-card, 16px);
  background: var(--ez-surface, #ffffff);
  overflow: hidden;
}

.ez-details-box__toggle {
  width: 100%;
  min-height: 50px;
  padding: 12px 18px;
  border: 0;
  border-radius: 0;
  background: var(--ez-surface-soft, #f6f7f8);
  color: var(--ez-ink, #0a0a0a);
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 14px;
  font-weight: 700;
}

.ez-details-box__badge {
  padding: 4px 10px;
  border-radius: var(--ez-radius-pill, 999px);
  background: var(--ez-chip-gray-bg, #e5e7eb);
  color: var(--ez-chip-gray-text, #1f2937);
  font-size: 12px;
  font-weight: 700;
}

.ez-details-box__body {
  padding: 18px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.ez-details-box__subtitle {
  margin: 0;
  font-size: 14px;
  color: var(--ez-text-muted, #4b5563);
}

.ez-fields-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}

.ez-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ez-field--wide {
  grid-column: 1 / -1;
}

.ez-field__label {
  font-size: 13px;
  font-weight: 700;
  color: var(--ez-ink, #0a0a0a);
}

.ez-field__input {
  width: 100%;
  min-height: 50px;
  padding: 0 14px;
  border-radius: var(--ez-radius-control, 12px);
  border: 1px solid var(--ez-field-border, #9ca3af);
  background: var(--ez-surface, #ffffff);
  color: var(--ez-ink, #0a0a0a);
  font-family: inherit;
  font-size: 15px;
  box-sizing: border-box;
}

select.ez-field__input {
  height: 50px;
  padding: 12px 14px;
  line-height: 1.3;
}

.ez-field__help {
  font-size: 12px;
  color: var(--ez-text-muted, #4b5563);
}

.ingestion-panel__message {
  margin: 0;
  padding: 12px 16px;
  border-radius: var(--ez-radius-control, 12px);
  font-size: 14px;
  font-weight: 600;
}

.ingestion-panel__message--success {
  background: var(--ez-mint-soft, #d9f7e8);
  color: var(--ez-green-strong, #0b5a3c);
}

.ingestion-panel__message--error {
  background: #fee2e2;
  color: #991b1b;
}

.ez-submit-panel__actions {
  display: flex;
  justify-content: flex-start;
}

.ez-progress {
  padding: 20px;
  border-radius: var(--ez-radius-card, 16px);
  background: var(--ez-surface-soft, #f6f7f8);
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.ez-tracker {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}

.ez-tracker__tile {
  padding: 12px;
  border-radius: var(--ez-radius-control, 12px);
  background: var(--ez-surface, #ffffff);
  border: 1px solid var(--ez-border, #e5e7eb);
  text-align: center;
  font-size: 13px;
  font-weight: 700;
  color: var(--ez-text-muted, #4b5563);
}

.ez-tracker__tile--active {
  background: var(--ez-ink, #0a0a0a);
  border-color: var(--ez-ink, #0a0a0a);
  color: var(--ez-mint, #6dd5a5);
}

.ez-tracker__tile--done {
  background: var(--ez-mint-soft, #d9f7e8);
  border-color: var(--ez-green-strong, #0b5a3c);
  color: var(--ez-green-strong, #0b5a3c);
}

.ez-progress__header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.ez-progress__title-row {
  display: flex;
  align-items: center;
  gap: 10px;
}

.ez-spinner {
  width: 18px;
  height: 18px;
  border: 2px solid var(--ez-border-strong, #d1d5db);
  border-top-color: var(--ez-ink, #0a0a0a);
  border-radius: 50%;
  animation: ez-spin 0.8s linear infinite;
}

@keyframes ez-spin {
  to {
    transform: rotate(360deg);
  }
}

.ez-progress__title {
  margin: 0;
  font-size: 16px;
  font-weight: 800;
}

.ez-progress__copy {
  margin: 0;
  font-size: 14px;
  color: var(--ez-text-muted, #4b5563);
}

.ez-status-pill {
  padding: 4px 12px;
  border-radius: var(--ez-radius-pill, 999px);
  font-size: 12px;
  font-weight: 700;
  background: var(--ez-chip-gray-bg, #e5e7eb);
  color: var(--ez-chip-gray-text, #1f2937);
}

.ez-status-pill--published {
  background: var(--ez-mint-soft, #d9f7e8);
  color: var(--ez-green-strong, #0b5a3c);
}

.ez-status-pill--failed,
.ez-status-pill--rejected {
  background: #fee2e2;
  color: #991b1b;
}

.ez-extracted-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.ez-extracted-card {
  padding: 14px;
  border-radius: var(--ez-radius-control, 12px);
  background: var(--ez-surface, #ffffff);
  border: 1px solid var(--ez-border, #e5e7eb);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ez-extracted-card__top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.ez-confidence-tag {
  padding: 3px 10px;
  border-radius: var(--ez-radius-pill, 999px);
  font-size: 12px;
  font-weight: 700;
}

.ez-confidence-tag--check {
  background: var(--ez-check-bg, #fef3c7);
  border: 1px solid var(--ez-check-border, #f59e0b);
  color: var(--ez-check-text, #92400e);
}

.ez-confidence-tag--ok {
  background: var(--ez-mint-soft, #d9f7e8);
  color: var(--ez-green-strong, #0b5a3c);
}

.ez-extracted-card__meta,
.ez-extracted-card__lineup,
.ez-extracted-card__warning {
  margin: 0;
  font-size: 13px;
  color: var(--ez-text-muted, #4b5563);
}

.ez-extracted-card__warning {
  color: var(--ez-check-text, #92400e);
  font-weight: 600;
}

.ez-progress__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
}

.ez-progress__link {
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  font-size: 14px;
  font-weight: 700;
  color: var(--ez-green-text, #0b6b47);
}

.ez-summary {
  padding: 18px;
  border-radius: var(--ez-radius-card, 16px);
  background: var(--ez-surface-soft, #f6f7f8);
}

.ez-summary__title {
  margin: 0 0 10px;
  font-size: 14px;
  font-weight: 800;
}

.ez-summary__details {
  margin: 0;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  gap: 10px;
}

.ez-summary__details dt {
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--ez-text-muted, #4b5563);
}

.ez-summary__details dd {
  margin: 2px 0 0;
  font-size: 14px;
  font-weight: 600;
}

@media (max-width: 720px) {
  .ez-submit-panel {
    padding: 20px 16px;
  }

  .ez-explainer-grid,
  .ez-fields-grid,
  .ez-tracker {
    grid-template-columns: 1fr;
  }
}
</style>
