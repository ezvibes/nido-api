<script setup lang="ts">
import { reactive, ref, watch } from 'vue';
import { useAuth } from '../composables/useAuth';
import {
  addCalendarDaysYmd,
  getUpcomingTuesdayYmdInNewYork,
} from '../utils/newsletterDate';
import {
  generateNewsletter,
  getEditorialPreferences,
  previewNewsletterSources,
  pushBeehiivDraft,
  triggerEditionDeltaRefresh,
  updateEditorialPreferences,
  type BeehiivDraftResponse,
  type EditionDeltaRefreshResponse,
  type GenerateNewsletterPayload,
  type GenerateNewsletterResponse,
  type NewsletterSourcePreviewResponse,
} from '../composables/useApi';

const { user } = useAuth();
const loading = ref(false);
const previewLoading = ref(false);
const pushingToBeehiiv = ref(false);
const error = ref('');
const success = ref('');
const beehiivError = ref('');
const beehiivDraftResult = ref<BeehiivDraftResponse | null>(null);
const result = ref<GenerateNewsletterResponse | null>(null);
const sourcePreview = ref<NewsletterSourcePreviewResponse | null>(null);

const defaultTuesdayYmd = getUpcomingTuesdayYmdInNewYork(new Date(), true);
const defaultSundayYmd = addCalendarDaysYmd(defaultTuesdayYmd, 5);

// Form Inputs
const form = reactive({
  startDate: defaultTuesdayYmd,
  endDate: defaultSundayYmd,
  dateRangeLabel: '',
  weekendRecap: '',
  featuredShow: '',
  featuredFestival: '',
  rawCalendarData: '',
  useDatabase: true,
  includeJambaseCalendar: true,
  includeGoogleCalendar: true,
  featuredOnly: false,
  topPicksOnly: false,
  augmentCalendar: false,
});

const excludedConcertIds = ref<string[]>([]);

// Persistent Firenze Editorial Preferences & Monday Delta Refresh (OPS-5 / #244)
const preferencesLoaded = ref(false);
const preferencesLoading = ref(false);
const preferencesSaving = ref(false);
const preferencesError = ref('');
const preferencesSavedMessage = ref('');
const preferencesForm = reactive({
  priorityArtistsText: '',
  partnerVenuesText: '',
  preferredRegionsText: '',
  preferredGenresText: '',
  weeklyRecapNote: '',
  weeklyFeaturedShowHint: '',
  weeklyPartnerShoutout: '',
});

const deltaRefreshLoading = ref(false);
const deltaRefreshError = ref('');
const deltaRefreshResult = ref<EditionDeltaRefreshResponse | null>(null);

function parseCommaOrLineList(raw: string): string[] {
  return raw
    .split(/[,\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseLineList(raw: string): string[] {
  return raw
    .split('\n')
    .map((item) => item.trim())
    .filter(Boolean);
}

async function loadEditorialPreferences(windowKey?: string) {
  if (typeof getEditorialPreferences !== 'function') {
    return;
  }
  preferencesLoading.value = true;
  preferencesError.value = '';
  try {
    const authToken = await token();
    const prefs = await getEditorialPreferences(authToken, windowKey);
    preferencesForm.priorityArtistsText = prefs.priorityArtists.join(', ');
    preferencesForm.partnerVenuesText = prefs.partnerVenues.join(', ');
    preferencesForm.preferredRegionsText = prefs.preferredRegions.join('\n');
    preferencesForm.preferredGenresText = prefs.preferredGenres.join(', ');
    const activeNotes =
      prefs.activeWeeklyNotes ??
      (windowKey ? prefs.weeklyNotes?.[windowKey] : undefined);
    preferencesForm.weeklyRecapNote = activeNotes?.weekendRecap ?? '';
    preferencesForm.weeklyFeaturedShowHint =
      activeNotes?.featuredShowHint ?? '';
    preferencesForm.weeklyPartnerShoutout = activeNotes?.partnerShoutout ?? '';
    preferencesLoaded.value = true;
  } catch (err: any) {
    preferencesError.value =
      err.response?.data?.message ||
      err.message ||
      'Unable to load editorial preferences.';
  } finally {
    preferencesLoading.value = false;
  }
}

watch(
  user,
  (u) => {
    if (u && !preferencesLoaded.value && form.startDate) {
      void loadEditorialPreferences(form.startDate);
    }
  },
  { immediate: true },
);

watch(
  () => form.startDate,
  (wk) => {
    if (user.value && /^\d{4}-\d{2}-\d{2}$/.test(wk)) {
      void loadEditorialPreferences(wk);
    }
  },
);

watch(
  preferencesForm,
  () => {
    if (preferencesSavedMessage.value) {
      preferencesSavedMessage.value = '';
    }
  },
  { deep: true },
);

async function handleSaveEditorialPreferences() {
  if (!preferencesLoaded.value) {
    return;
  }
  preferencesSaving.value = true;
  preferencesError.value = '';
  preferencesSavedMessage.value = '';
  try {
    const authToken = await token();
    const activeWindowKey = form.startDate || undefined;
    await updateEditorialPreferences(authToken, {
      priorityArtists: parseCommaOrLineList(
        preferencesForm.priorityArtistsText,
      ),
      partnerVenues: parseCommaOrLineList(preferencesForm.partnerVenuesText),
      preferredRegions: parseLineList(preferencesForm.preferredRegionsText),
      preferredGenres: parseCommaOrLineList(
        preferencesForm.preferredGenresText,
      ),
      ...(activeWindowKey
        ? {
            windowKey: activeWindowKey,
            weeklyNotes: {
              weekendRecap: preferencesForm.weeklyRecapNote || undefined,
              featuredShowHint:
                preferencesForm.weeklyFeaturedShowHint || undefined,
              partnerShoutout:
                preferencesForm.weeklyPartnerShoutout || undefined,
            },
          }
        : {}),
    });
    preferencesSavedMessage.value =
      'Saved Firenze editorial preferences to agent_memories.';
  } catch (err: any) {
    preferencesError.value =
      err.response?.data?.message ||
      err.message ||
      'Failed to save editorial preferences.';
  } finally {
    preferencesSaving.value = false;
  }
}

function deltaBannerClass(res: EditionDeltaRefreshResponse): string {
  if (res.starterDraftStatus === 'refused_confirmed') {
    return 'ops-banner--error';
  }
  if (
    res.starterDraftStatus === 'external_edit_conflict' ||
    res.starterDraftStatus === 'fallback_pack_only' ||
    res.conflict
  ) {
    return 'ops-banner--warning';
  }
  return 'ops-banner--success';
}

async function handleDeltaRefresh(forceOverwrite = false) {
  if (!form.startDate) return;
  deltaRefreshLoading.value = true;
  deltaRefreshError.value = '';
  try {
    const authToken = await token();
    deltaRefreshResult.value = await triggerEditionDeltaRefresh(
      authToken,
      form.startDate,
      { forceOverwrite, skipSourceSync: true },
    );
  } catch (err: any) {
    deltaRefreshResult.value = null;
    const responseErr = err.response?.data?.message;
    deltaRefreshError.value = Array.isArray(responseErr)
      ? responseErr.join(' ')
      : responseErr || err.message || 'Delta refresh failed.';
  } finally {
    deltaRefreshLoading.value = false;
  }
}

async function token() {
  if (!user.value) throw new Error('Sign in is required.');
  return user.value.getIdToken();
}

function buildPayload(): GenerateNewsletterPayload {
  const startIso = new Date(form.startDate + 'T00:00:00.000Z').toISOString();
  const endIso = new Date(form.endDate + 'T23:59:59.999Z').toISOString();

  return {
    startDate: startIso,
    endDate: endIso,
    windowKey: form.startDate || undefined,
    dateRangeLabel: form.dateRangeLabel || undefined,
    weekendRecap: form.weekendRecap || undefined,
    featuredShow: form.featuredShow || undefined,
    featuredFestival: form.featuredFestival || undefined,
    rawCalendarData:
      form.augmentCalendar && form.rawCalendarData
        ? form.rawCalendarData
        : undefined,
    useDatabase: form.useDatabase,
    includeJambaseCalendar: form.includeJambaseCalendar,
    includeGoogleCalendar: form.includeGoogleCalendar,
    featuredOnly: form.featuredOnly,
    topPicksOnly: form.topPicksOnly,
    excludeConcertIds: excludedConcertIds.value.length
      ? [...excludedConcertIds.value]
      : undefined,
  };
}

function sourceItemLabel(count: number) {
  return `source item${count === 1 ? '' : 's'} ready for generation`;
}

function isConcertExcluded(id?: string) {
  return !!id && excludedConcertIds.value.includes(id);
}

function toggleConcertExclusion(id?: string) {
  if (!id) return;

  excludedConcertIds.value = excludedConcertIds.value.includes(id)
    ? excludedConcertIds.value.filter((concertId) => concertId !== id)
    : [...excludedConcertIds.value, id];
}

async function handlePreviewSources() {
  previewLoading.value = true;
  error.value = '';
  success.value = '';
  beehiivError.value = '';
  beehiivDraftResult.value = null;

  try {
    const authToken = await token();
    result.value = null;
    sourcePreview.value = await previewNewsletterSources(
      authToken,
      buildPayload(),
    );
    success.value = sourcePreview.value.totalCount
      ? `Preview loaded with ${sourcePreview.value.totalCount} source item${sourcePreview.value.totalCount === 1 ? '' : 's'}.`
      : 'Preview loaded. No source concerts match these parameters.';
  } catch (err: any) {
    console.error(err);
    const responseErr = err.response?.data?.message;
    error.value = Array.isArray(responseErr)
      ? responseErr.join(' ')
      : responseErr || err.message || 'Unable to preview source concerts.';
  } finally {
    previewLoading.value = false;
  }
}

async function handleGenerate() {
  loading.value = true;
  error.value = '';
  success.value = '';
  beehiivError.value = '';
  beehiivDraftResult.value = null;

  try {
    const authToken = await token();
    const payload = buildPayload();
    sourcePreview.value = await previewNewsletterSources(authToken, payload);
    const response = await generateNewsletter(authToken, payload);
    result.value = response;
    success.value = 'Newsletter template generated successfully!';
  } catch (err: any) {
    console.error(err);
    const responseErr = err.response?.data?.message;
    error.value = Array.isArray(responseErr)
      ? responseErr.join(' ')
      : responseErr || err.message || 'Generation failed.';
  } finally {
    loading.value = false;
  }
}

// Clipboard Action
const copied = ref(false);
function handleCopy() {
  if (!result.value?.newsletterDraft) return;

  navigator.clipboard
    .writeText(result.value.newsletterDraft)
    .then(() => {
      copied.value = true;
      setTimeout(() => {
        copied.value = false;
      }, 2000);
    })
    .catch((err) => {
      console.error('Could not copy text: ', err);
      error.value = 'Failed to copy to clipboard.';
    });
}

function handleDownload() {
  if (!result.value?.newsletterDraft) return;
  const element = document.createElement('a');
  const file = new Blob([result.value.newsletterDraft], {
    type: 'text/markdown',
  });
  element.href = URL.createObjectURL(file);
  element.download = `weekly-top-picks-${form.startDate}-to-${form.endDate}.md`;
  document.body.appendChild(element);
  element.click();
  document.body.removeChild(element);
}

async function handlePushToBeehiiv() {
  if (!result.value?.newsletterDraft) return;
  pushingToBeehiiv.value = true;
  beehiivError.value = '';

  try {
    const authToken = await token();
    const title = form.dateRangeLabel
      ? `EZ Vibes Top Picks: ${form.dateRangeLabel}`
      : `EZ Vibes Top Picks: ${form.startDate} - ${form.endDate}`;

    const draft = await pushBeehiivDraft(authToken, {
      title,
      htmlContent: result.value.newsletterDraft,
    });

    beehiivDraftResult.value = draft;
  } catch (err: any) {
    console.error('Failed to push draft to Beehiiv: ', err);
    const responseErr = err.response?.data?.message;
    beehiivError.value = Array.isArray(responseErr)
      ? responseErr.join(' ')
      : responseErr || err.message || 'Failed to push draft to Beehiiv.';
  } finally {
    pushingToBeehiiv.value = false;
  }
}
</script>

<template>
  <div class="newsletter-page">
    <div class="page-header">
      <h2 class="page-title">Weekly Newsletter Curation</h2>
      <p class="page-description">
        Project <strong>TPS2</strong>: Dynamically pull verified NC shows,
        hydrate the curation prompt, and output copy-pasteable newsletter
        templates for Beehiiv.
      </p>
      <div class="ops-delta-bar">
        <button
          type="button"
          class="btn-delta-refresh"
          data-testid="weekly-picks-delta-refresh-btn"
          :disabled="deltaRefreshLoading || !form.startDate"
          @click="handleDeltaRefresh(false)"
        >
          {{
            deltaRefreshLoading
              ? 'Running Delta Refresh…'
              : 'Re-run Delta Refresh'
          }}
        </button>
        <span v-if="form.startDate" class="ops-window-badge">
          Window Key: <code>{{ form.startDate }}</code>
        </span>
      </div>
      <div
        v-if="deltaRefreshError"
        class="ops-banner ops-banner--error"
        data-testid="weekly-picks-delta-error"
      >
        {{ deltaRefreshError }}
      </div>
      <div
        v-if="deltaRefreshResult"
        class="ops-banner"
        :class="deltaBannerClass(deltaRefreshResult)"
        data-testid="weekly-picks-delta-result"
      >
        <p class="ops-banner__text">
          <strong>{{ deltaRefreshResult.starterDraftStatus }}:</strong>
          {{ deltaRefreshResult.message }}
        </p>
        <div class="ops-banner__actions">
          <a
            v-if="
              deltaRefreshResult.starterDraftStatus === 'staged' &&
              deltaRefreshResult.beehiiv?.editUrl
            "
            :href="deltaRefreshResult.beehiiv.editUrl"
            target="_blank"
            rel="noopener noreferrer"
            class="btn btn-beehiiv-link btn-sm"
            data-testid="weekly-picks-delta-beehiiv-link"
          >
            Open in Beehiiv Editor ↗
          </a>
          <button
            v-if="
              deltaRefreshResult.starterDraftStatus === 'fallback_pack_only'
            "
            type="button"
            class="btn-force-overwrite"
            data-testid="weekly-picks-retry-starter-draft-btn"
            :disabled="deltaRefreshLoading"
            @click="handleDeltaRefresh(false)"
          >
            Retry Starter Draft
          </button>
          <button
            v-if="
              deltaRefreshResult.starterDraftStatus ===
                'external_edit_conflict' && deltaRefreshResult.canForceOverwrite
            "
            type="button"
            class="btn-force-overwrite"
            data-testid="weekly-picks-force-overwrite-btn"
            :disabled="deltaRefreshLoading"
            @click="handleDeltaRefresh(true)"
          >
            Confirm Overwrite Beehiiv Draft
          </button>
          <button
            v-if="
              deltaRefreshResult.starterDraftStatus === 'external_edit_conflict'
            "
            type="button"
            class="btn btn-outline btn-sm"
            data-testid="weekly-picks-dismiss-delta-btn"
            @click="deltaRefreshResult = null"
          >
            Dismiss
          </button>
        </div>
      </div>
    </div>

    <!-- Persistent Firenze Editorial Preferences Panel -->
    <div
      class="panel-card preferences-panel"
      data-testid="editorial-preferences-panel"
    >
      <h3 class="panel-title">
        Firenze Editorial Preferences &amp; Weekly Notes
      </h3>
      <div class="form-row">
        <div class="form-group">
          <label for="prefPriorityArtists" class="form-label"
            >Priority / Radar Artists (comma-separated)</label
          >
          <textarea
            id="prefPriorityArtists"
            v-model="preferencesForm.priorityArtistsText"
            rows="2"
            class="form-control"
          ></textarea>
        </div>
        <div class="form-group">
          <label for="prefPartnerVenues" class="form-label"
            >Partner Venues (comma-separated)</label
          >
          <textarea
            id="prefPartnerVenues"
            v-model="preferencesForm.partnerVenuesText"
            rows="2"
            class="form-control"
          ></textarea>
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label for="prefRegions" class="form-label"
            >Preferred NC Regions (one per line)</label
          >
          <textarea
            id="prefRegions"
            v-model="preferencesForm.preferredRegionsText"
            rows="2"
            class="form-control"
          ></textarea>
        </div>
        <div class="form-group">
          <label for="prefGenres" class="form-label"
            >Preferred Genres (comma-separated)</label
          >
          <textarea
            id="prefGenres"
            v-model="preferencesForm.preferredGenresText"
            rows="2"
            class="form-control"
          ></textarea>
        </div>
      </div>
      <div class="form-row">
        <div class="form-group">
          <label for="prefWeeklyRecap" class="form-label"
            >Weekly Recap Note ({{ form.startDate || 'active window' }})</label
          >
          <textarea
            id="prefWeeklyRecap"
            v-model="preferencesForm.weeklyRecapNote"
            rows="2"
            placeholder="Leave blank to emit [EDITOR RECAP PLACEHOLDER] on Sunday."
            class="form-control"
          ></textarea>
        </div>
        <div class="form-group">
          <label for="prefFeaturedHint" class="form-label"
            >Featured Show Hint &amp; Partner Shoutout</label
          >
          <input
            id="prefFeaturedHint"
            v-model="preferencesForm.weeklyFeaturedShowHint"
            type="text"
            placeholder="Featured show hint (optional)"
            class="form-control"
          />
          <input
            id="prefPartnerShoutout"
            v-model="preferencesForm.weeklyPartnerShoutout"
            type="text"
            placeholder="Partner shoutout (optional)"
            class="form-control"
          />
        </div>
      </div>
      <div class="preferences-actions">
        <button
          type="button"
          class="btn-save-prefs"
          data-testid="save-editorial-preferences-btn"
          :disabled="
            !preferencesLoaded || preferencesSaving || preferencesLoading
          "
          @click="handleSaveEditorialPreferences"
        >
          {{
            preferencesSaving
              ? 'Saving Preferences…'
              : preferencesLoading
                ? 'Loading Preferences…'
                : 'Save Editorial Preferences'
          }}
        </button>
        <button
          v-if="!preferencesLoaded && preferencesError"
          type="button"
          class="btn btn-outline btn-sm"
          data-testid="retry-editorial-preferences-btn"
          :disabled="preferencesLoading"
          @click="loadEditorialPreferences(form.startDate)"
        >
          Retry Loading Preferences
        </button>
        <span
          v-if="preferencesLoading"
          class="prefs-status"
          data-testid="editorial-preferences-loading"
        >
          Loading saved editorial preferences…
        </span>
        <span
          v-if="preferencesSavedMessage"
          class="prefs-status prefs-status--ok"
          data-testid="editorial-preferences-saved"
        >
          {{ preferencesSavedMessage }}
        </span>
        <span
          v-if="preferencesError"
          class="prefs-status prefs-status--err"
          data-testid="editorial-preferences-error"
        >
          {{ preferencesError }}
        </span>
      </div>
    </div>

    <div class="grid-layout">
      <!-- Input Panel -->
      <div class="panel-card input-panel">
        <h3 class="panel-title">Curation Parameters</h3>
        <form @submit.prevent="handleGenerate" class="curation-form">
          <div class="form-row">
            <div class="form-group">
              <label for="startDate" class="form-label">Start Date</label>
              <input
                id="startDate"
                v-model="form.startDate"
                type="date"
                required
                class="form-control"
              />
            </div>
            <div class="form-group">
              <label for="endDate" class="form-label">End Date</label>
              <input
                id="endDate"
                v-model="form.endDate"
                type="date"
                required
                class="form-control"
              />
            </div>
          </div>

          <div class="form-group">
            <label for="dateRangeLabel" class="form-label"
              >Date Range Title Label (Optional)</label
            >
            <input
              id="dateRangeLabel"
              v-model="form.dateRangeLabel"
              type="text"
              placeholder="e.g. Tuesday, Aug 11 - Sunday, Aug 16, 2026"
              class="form-control"
            />
          </div>

          <div class="form-group">
            <label for="weekendRecap" class="form-label"
              >Weekend Recap Notes</label
            >
            <textarea
              id="weekendRecap"
              v-model="form.weekendRecap"
              rows="3"
              placeholder="What went down at shows this weekend? Connecting back to community, music, and mental health..."
              class="form-control"
            ></textarea>
          </div>

          <div class="form-group">
            <label for="featuredShow" class="form-label"
              >Featured Show Notes</label
            >
            <textarea
              id="featuredShow"
              v-model="form.featuredShow"
              rows="2"
              placeholder="Highlight details for this week's Featured Show (artist, venue, date, special info)..."
              class="form-control"
            ></textarea>
          </div>

          <div class="form-group">
            <label for="featuredFestival" class="form-label"
              >Featured Festival Notes</label
            >
            <textarea
              id="featuredFestival"
              v-model="form.featuredFestival"
              rows="2"
              placeholder="Highlight details for this week's Featured Festival..."
              class="form-control"
            ></textarea>
          </div>

          <!-- Configuration -->
          <div class="config-section">
            <h4 class="config-title">Data Ingestion Curation</h4>
            <div class="checkbox-group">
              <label class="checkbox-label">
                <input type="checkbox" v-model="form.useDatabase" />
                <span
                  >Fetch from verified Nido Database (NC, active,
                  approved)</span
                >
              </label>
            </div>
            <div class="checkbox-group">
              <label class="checkbox-label">
                <input type="checkbox" v-model="form.includeJambaseCalendar" />
                <span>Include JamBase NC Calendar Feed</span>
              </label>
            </div>
            <div class="checkbox-group">
              <label class="checkbox-label">
                <input type="checkbox" v-model="form.includeGoogleCalendar" />
                <span>Include EZ Vibes Google Calendar Feed</span>
              </label>
            </div>
            <div class="checkbox-group">
              <label class="checkbox-label">
                <input type="checkbox" v-model="form.featuredOnly" />
                <span>Only include Featured concerts</span>
              </label>
            </div>
            <div class="checkbox-group">
              <label class="checkbox-label">
                <input type="checkbox" v-model="form.topPicksOnly" />
                <span>Only include Top Picks</span>
              </label>
            </div>
            <div class="checkbox-group">
              <label class="checkbox-label">
                <input type="checkbox" v-model="form.augmentCalendar" />
                <span>Augment/Input raw calendar data (ICS url or text)</span>
              </label>
            </div>

            <transition name="expand">
              <div
                v-if="form.augmentCalendar"
                class="form-group calendar-input-container"
              >
                <label for="rawCalendarData" class="form-label"
                  >ICS URL, raw ICS string, or text dump</label
                >
                <textarea
                  id="rawCalendarData"
                  v-model="form.rawCalendarData"
                  rows="4"
                  placeholder="Paste public .ics link, BEGIN:VCALENDAR, JSON list or raw text description..."
                  class="form-control code-text"
                ></textarea>
              </div>
            </transition>
          </div>

          <div v-if="error" class="error-banner">{{ error }}</div>
          <div v-if="success" class="success-banner">{{ success }}</div>

          <div class="form-actions">
            <button
              type="button"
              :disabled="previewLoading || loading"
              class="btn btn-outline btn-block"
              @click="handlePreviewSources"
            >
              <span
                v-if="previewLoading"
                class="loader-spinner loader-spinner--dark"
              ></span>
              <span>{{
                previewLoading
                  ? 'Loading sources...'
                  : 'Preview Source Concerts'
              }}</span>
            </button>
            <button
              type="submit"
              :disabled="loading || previewLoading"
              class="btn btn-primary btn-block"
            >
              <span v-if="loading" class="loader-spinner"></span>
              <span>{{
                loading
                  ? 'Generating newsletter...'
                  : 'Generate Newsletter Draft'
              }}</span>
            </button>
          </div>
        </form>
      </div>

      <!-- Preview Panel -->
      <div class="panel-card preview-panel">
        <div class="preview-header">
          <h3 class="panel-title">Draft Preview</h3>
          <div class="preview-actions" v-if="result">
            <button
              type="button"
              :disabled="pushingToBeehiiv"
              class="btn btn-primary btn-sm btn-beehiiv"
              @click="handlePushToBeehiiv"
            >
              <span
                v-if="pushingToBeehiiv"
                class="loader-spinner loader-spinner--sm"
              ></span>
              <span>{{
                pushingToBeehiiv ? 'Staging...' : 'Push to Beehiiv'
              }}</span>
            </button>
            <button @click="handleCopy" class="btn btn-outline btn-sm">
              {{ copied ? 'Copied!' : 'Copy to Clipboard' }}
            </button>
            <button @click="handleDownload" class="btn btn-outline btn-sm">
              Download .md
            </button>
          </div>
        </div>

        <div v-if="beehiivDraftResult" class="beehiiv-staged-banner">
          <div class="beehiiv-staged-info">
            <span class="beehiiv-icon">🐝</span>
            <div>
              <p class="beehiiv-banner-title">Draft Staged to Beehiiv!</p>
              <p class="beehiiv-banner-sub">
                ID: <code>{{ beehiivDraftResult.id }}</code> • Status:
                <code>{{ beehiivDraftResult.status }}</code>
              </p>
            </div>
          </div>
          <a
            :href="
              beehiivDraftResult.edit_url ||
              `https://app.beehiiv.com/posts/${beehiivDraftResult.id}/edit`
            "
            target="_blank"
            rel="noopener noreferrer"
            class="btn btn-beehiiv-link btn-sm"
          >
            Open in Beehiiv Editor ↗
          </a>
        </div>
        <div v-if="beehiivError" class="error-banner mb-3">
          {{ beehiivError }}
        </div>
        <div v-if="error && !result && !loading" class="error-banner mb-3">
          {{ error }}
        </div>

        <div v-if="loading" class="preview-placeholder loading-placeholder">
          <div class="music-loader">
            <div class="bar"></div>
            <div class="bar"></div>
            <div class="bar"></div>
            <div class="bar"></div>
          </div>
          <p>Gemini Copywriter is curating your weekly picks...</p>
        </div>

        <div v-else-if="result" class="preview-container">
          <div class="tab-content">
            <div class="editor-header-hint">
              <span
                >✏️ Quick edits welcome below before staging to Beehiiv</span
              >
            </div>
            <textarea
              v-model="result.newsletterDraft"
              class="newsletter-output-editor"
              placeholder="Firenze newsletter draft..."
            ></textarea>
          </div>

          <div class="meta-section">
            <h4 class="meta-title">
              Source Items Evaluated ({{ result.concertsCount }})
            </h4>
            <p v-if="sourcePreview" class="meta-help">
              Matches the latest source preview for
              {{ sourcePreview.dateRangeLabel }}.
            </p>
          </div>
        </div>

        <div v-else-if="sourcePreview" class="preview-container">
          <div class="source-preview-summary">
            <p class="source-preview-count">{{ sourcePreview.totalCount }}</p>
            <p class="source-preview-label">
              {{ sourceItemLabel(sourcePreview.totalCount) }}
            </p>
            <p class="source-preview-detail">
              {{ sourcePreview.concertsCount }} approved Nido concerts
              <span v-if="sourcePreview.calendarEventsCount">
                + {{ sourcePreview.calendarEventsCount }} calendar items
              </span>
            </p>
          </div>

          <div class="meta-section">
            <h4 class="meta-title">
              Approved Nido Concerts ({{ sourcePreview.concertsCount }})
            </h4>
            <ul class="meta-concerts-list">
              <li
                v-for="concert in sourcePreview.concerts"
                :key="concert.id || concert.title"
                class="meta-concert-item"
                :class="{
                  'meta-concert-item--excluded': isConcertExcluded(concert.id),
                }"
              >
                <div class="concert-header-row">
                  <span class="concert-title-lbl">{{
                    concert.title || 'Untitled'
                  }}</span>
                  <span
                    class="concert-badge"
                    :class="{ 'badge-partner': concert.isPartnerArtist }"
                  >
                    {{ concert.isPartnerArtist ? 'Partner Artist' : 'General' }}
                  </span>
                </div>
                <div class="concert-meta-details">
                  <span>{{ concert.date }}</span> •
                  <span>{{ concert.venue }}</span>
                </div>
                <div class="concert-item-footer">
                  <div class="concert-source-badge">{{ concert.source }}</div>
                  <button
                    v-if="concert.id"
                    type="button"
                    class="exclude-toggle"
                    @click="toggleConcertExclusion(concert.id)"
                  >
                    {{
                      isConcertExcluded(concert.id)
                        ? 'Include in draft'
                        : 'Exclude from draft'
                    }}
                  </button>
                </div>
              </li>
            </ul>
            <p v-if="!sourcePreview.concerts.length" class="empty-inline">
              No approved Nido concerts match this range.
            </p>
          </div>

          <div v-if="sourcePreview.calendarEvents.length" class="meta-section">
            <h4 class="meta-title">
              Calendar Items ({{ sourcePreview.calendarEventsCount }})
            </h4>
            <ul class="meta-concerts-list">
              <li
                v-for="(concert, idx) in sourcePreview.calendarEvents"
                :key="`${concert.title}-${idx}`"
                class="meta-concert-item"
              >
                <div class="concert-header-row">
                  <span class="concert-title-lbl">{{
                    concert.title || 'Untitled'
                  }}</span>
                  <span class="concert-badge">Calendar</span>
                </div>
                <div class="concert-meta-details">
                  <span>{{ concert.date }}</span> •
                  <span>{{ concert.venue }}</span>
                </div>
                <div class="concert-source-badge">{{ concert.source }}</div>
              </li>
            </ul>
          </div>
        </div>

        <div v-else class="preview-placeholder empty-placeholder">
          <span class="empty-icon">📝</span>
          <p>
            Fill out the parameters and preview source concerts before
            generating the newsletter draft.
          </p>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.newsletter-page {
  padding: 1.5rem 0;
  color: var(--text);
}

.page-header {
  margin-bottom: 2rem;
}

.page-title {
  font-size: 2rem;
  font-weight: 800;
  margin: 0 0 0.5rem 0;
  color: var(--text-dark);
}

.page-description {
  color: var(--text-muted);
  font-size: 1rem;
  margin: 0;
  line-height: 1.6;
}

.grid-layout {
  display: grid;
  grid-template-columns: 1fr 1.2fr;
  gap: 2rem;
  align-items: start;
}

@media (max-width: 1024px) {
  .grid-layout {
    grid-template-columns: 1fr;
  }
}

.panel-card {
  background: var(--card-bg);
  border: 1px solid var(--border);
  border-radius: 12px;
  box-shadow: var(--shadow);
  padding: 1.5rem;
}

.panel-title {
  margin: 0 0 1.5rem 0;
  font-size: 1.25rem;
  font-weight: 700;
  color: var(--text-dark);
}

.curation-form {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
}

.form-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 1rem;
}

.form-group {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.form-label {
  font-size: 0.88rem;
  font-weight: 600;
  color: var(--text-muted);
}

.form-control {
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 0.625rem 0.875rem;
  font: inherit;
  font-size: 0.95rem;
  background: var(--surface-soft);
  color: var(--text);
  box-sizing: border-box;
  transition:
    border-color 0.2s,
    background 0.2s;
  width: 100%;
}

.form-control:focus {
  outline: none;
  border-color: var(--primary);
  background: var(--surface);
}

textarea.form-control {
  resize: vertical;
}

.code-text {
  font-family: monospace;
  font-size: 0.85rem;
}

.config-section {
  border-top: 1px solid var(--border);
  padding-top: 1.25rem;
  margin-top: 0.5rem;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.config-title {
  margin: 0 0 0.25rem 0;
  font-size: 0.9rem;
  font-weight: 700;
  color: var(--text-dark);
  text-transform: uppercase;
  letter-spacing: 0.5px;
}

.checkbox-group {
  display: flex;
  align-items: center;
}

.checkbox-label {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  font-size: 0.9rem;
  cursor: pointer;
  color: var(--text);
}

.checkbox-label input {
  width: 1rem;
  height: 1rem;
  accent-color: var(--primary);
}

.calendar-input-container {
  margin-top: 0.5rem;
}

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  border: 1px solid transparent;
  border-radius: 8px;
  padding: 0.75rem 1.25rem;
  font: inherit;
  font-size: 0.95rem;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.2s;
}

.btn-primary {
  background: var(--primary);
  color: #ffffff;
}

.btn-primary:hover:not(:disabled) {
  background: var(--primary-hover);
}

.btn-primary:disabled {
  opacity: 0.65;
  cursor: not-allowed;
}

.btn-outline {
  border-color: var(--border);
  background: transparent;
  color: var(--text-muted);
}

.btn-outline:hover {
  border-color: var(--primary);
  color: var(--primary);
}

.btn-sm {
  padding: 0.375rem 0.75rem;
  font-size: 0.85rem;
  border-radius: 6px;
}

.btn-block {
  width: 100%;
}

.form-actions {
  display: grid;
  gap: 0.75rem;
}

.error-banner {
  background: #fef2f2;
  border: 1px solid #fee2e2;
  color: #b91c1c;
  border-radius: 8px;
  padding: 0.75rem;
  font-size: 0.88rem;
}

.success-banner {
  background: #f0fdf4;
  border: 1px solid #dcfce7;
  color: #15803d;
  border-radius: 8px;
  padding: 0.75rem;
  font-size: 0.88rem;
}

/* Loader Styles */
.loader-spinner {
  width: 1rem;
  height: 1rem;
  border: 2px solid rgba(255, 255, 255, 0.3);
  border-radius: 50%;
  border-top-color: #ffffff;
  animation: spin 0.8s linear infinite;
}

.loader-spinner--dark {
  border-color: rgba(31, 41, 55, 0.2);
  border-top-color: var(--primary);
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

/* Preview Panel */
.preview-panel {
  display: flex;
  flex-direction: column;
  min-height: 750px;
}

.preview-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  border-bottom: 1px solid var(--border);
  padding-bottom: 1rem;
  margin-bottom: 1.5rem;
}

.preview-header .panel-title {
  margin: 0;
}

.preview-actions {
  display: flex;
  gap: 0.5rem;
}

.preview-placeholder {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1rem;
  color: var(--text-muted);
  text-align: center;
}

.empty-icon {
  font-size: 3rem;
}

.loading-placeholder p {
  font-size: 0.95rem;
  font-weight: 500;
}

/* Music loader animation */
.music-loader {
  display: flex;
  align-items: flex-end;
  gap: 4px;
  height: 24px;
}

.music-loader .bar {
  width: 4px;
  background: var(--primary);
  border-radius: 2px;
  animation: load-bounce 0.8s ease-in-out infinite alternate;
}

.music-loader .bar:nth-child(1) {
  height: 10%;
  animation-delay: 0.1s;
}
.music-loader .bar:nth-child(2) {
  height: 20%;
  animation-delay: 0.3s;
}
.music-loader .bar:nth-child(3) {
  height: 30%;
  animation-delay: 0.2s;
}
.music-loader .bar:nth-child(4) {
  height: 15%;
  animation-delay: 0.4s;
}

@keyframes load-bounce {
  0% {
    transform: scaleY(1);
  }
  100% {
    transform: scaleY(3);
  }
}

.preview-container {
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
  flex: 1;
}

.editor-header-hint {
  font-size: 0.8rem;
  color: var(--text-muted);
  margin-bottom: 0.5rem;
  display: flex;
  align-items: center;
  gap: 0.35rem;
}

.newsletter-output-editor {
  width: 100%;
  height: 650px;
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 1rem;
  font-family: monospace;
  font-size: 0.88rem;
  line-height: 1.5;
  background: var(--surface-soft);
  color: var(--text-dark);
  box-sizing: border-box;
  resize: vertical;
}

.newsletter-output-editor:focus {
  outline: none;
  border-color: var(--primary);
}

.meta-section {
  border-top: 1px solid var(--border);
  padding-top: 1.5rem;
}

.source-preview-summary {
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface-soft);
  padding: 1rem;
}

.source-preview-count {
  margin: 0;
  font-size: 2rem;
  font-weight: 800;
  color: var(--text-dark);
}

.source-preview-label,
.source-preview-detail,
.meta-help,
.empty-inline {
  margin: 0.25rem 0 0;
  color: var(--text-muted);
  font-size: 0.88rem;
}

.meta-title {
  margin: 0 0 1rem 0;
  font-size: 1rem;
  font-weight: 700;
  color: var(--text-dark);
}

.meta-concerts-list {
  list-style: none;
  padding: 0 0.25rem 0 0;
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  max-height: 440px;
  overflow-y: auto;
}

.meta-concert-item {
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 0.75rem;
  background: var(--surface-soft);
  position: relative;
}

.meta-concert-item--excluded {
  opacity: 0.62;
}

.concert-header-row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 0.25rem;
}

.concert-title-lbl {
  font-weight: 700;
  font-size: 0.92rem;
  color: var(--text-dark);
}

.concert-badge {
  font-size: 0.72rem;
  padding: 0.15rem 0.4rem;
  border-radius: 4px;
  background: var(--border);
  color: var(--text-muted);
  font-weight: 600;
}

.concert-badge.badge-partner {
  background: rgba(53, 211, 153, 0.15);
  color: #059669;
}

.concert-meta-details {
  font-size: 0.8rem;
  color: var(--text-muted);
}

.concert-item-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 0.75rem;
  margin-top: 0.35rem;
}

.concert-source-badge {
  font-size: 0.7rem;
  color: var(--text-muted);
  font-style: italic;
}

.exclude-toggle {
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--surface);
  color: var(--text-muted);
  cursor: pointer;
  font: inherit;
  font-size: 0.78rem;
  font-weight: 600;
  padding: 0.25rem 0.5rem;
  white-space: nowrap;
}

.exclude-toggle:hover {
  border-color: var(--primary);
  color: var(--primary);
}

/* Transition classes */
.expand-enter-active,
.expand-leave-active {
  transition: all 0.25s ease-out;
  max-height: 200px;
  overflow: hidden;
}
.expand-enter-from,
.expand-leave-to {
  max-height: 0;
  opacity: 0;
}

/* Beehiiv Staging Styles */
.btn-beehiiv {
  background: #0f172a;
  border-color: #0f172a;
  color: #80e0a0;
  font-weight: 700;
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
}

.btn-beehiiv:hover:not(:disabled) {
  background: #1e293b;
  border-color: #1e293b;
  color: #9dff99;
}

.beehiiv-staged-banner {
  background: #f0fdf4;
  border: 1px solid #80e0a0;
  border-radius: 8px;
  padding: 0.85rem 1rem;
  margin-bottom: 1rem;
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 1rem;
  flex-wrap: wrap;
}

.beehiiv-staged-info {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}

.beehiiv-icon {
  font-size: 1.5rem;
}

.beehiiv-banner-title {
  margin: 0;
  font-weight: 700;
  font-size: 0.95rem;
  color: #166534;
}

.beehiiv-banner-sub {
  margin: 0.15rem 0 0 0;
  font-size: 0.8rem;
  color: #15803d;
}

.beehiiv-banner-sub code {
  background: rgba(22, 101, 52, 0.1);
  padding: 0.1rem 0.3rem;
  border-radius: 4px;
}

.btn-beehiiv-link {
  background: #80e0a0;
  color: #064e3b;
  font-weight: 700;
  text-decoration: none;
  padding: 0.4rem 0.85rem;
  border-radius: 6px;
  border: 1px solid #80e0a0;
  transition: all 0.2s;
  display: inline-flex;
  align-items: center;
}

.btn-beehiiv-link:hover {
  background: #9dff99;
  color: #022c22;
}

.loader-spinner--sm {
  width: 0.75rem;
  height: 0.75rem;
  border-width: 1.5px;
}

.mb-3 {
  margin-bottom: 0.75rem;
}

.ops-delta-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
  margin-top: 1rem;
}

.btn-delta-refresh,
.btn-save-prefs,
.btn-force-overwrite {
  border-radius: 8px;
  padding: 0.5rem 1rem;
  font-weight: 600;
  cursor: pointer;
  border: 1px solid var(--border);
}

.btn-delta-refresh,
.btn-save-prefs {
  background: var(--accent, #2563eb);
  color: #fff;
  border-color: transparent;
}

.btn-force-overwrite {
  background: #d97706;
  color: #fff;
  border-color: transparent;
  margin-top: 0.5rem;
}

.ops-window-badge {
  font-size: 0.85rem;
  color: var(--text-muted);
}

.ops-banner {
  margin-top: 0.75rem;
  padding: 0.75rem 1rem;
  border-radius: 8px;
  font-size: 0.9rem;
}

.ops-banner--success {
  background: rgba(16, 185, 129, 0.12);
  border: 1px solid rgba(16, 185, 129, 0.4);
}

.ops-banner--warning {
  background: rgba(245, 158, 11, 0.14);
  border: 1px solid rgba(245, 158, 11, 0.5);
}

.ops-banner--error {
  background: rgba(239, 68, 68, 0.12);
  border: 1px solid rgba(239, 68, 68, 0.4);
}

.ops-banner__text {
  margin: 0;
}

.preferences-panel {
  margin-bottom: 1.5rem;
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.preferences-actions {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}

.prefs-status {
  font-size: 0.88rem;
}

.prefs-status--ok {
  color: #10b981;
}

.prefs-status--err {
  color: #ef4444;
}
</style>
