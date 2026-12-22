<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useAuth } from '../composables/useAuth';
import {
  fetchAgentOpsApprovals,
  fetchAgentOpsRuns,
  fetchAgentSupervisorStatus,
  resolveAgentActionItem,
  resolveAgentOpsApproval,
  steerAgentSession,
  triggerEditionDeltaRefresh,
  type AgentActionItem,
  type AgentDirectoryEntry,
  type AgentMissionSummary,
  type AgentOpsApprovalRequest,
  type AgentOpsRun,
  type AgentOpsUsageTotals,
  type AgentRunRecord,
  type AgentSupervisorStatusResponse,
  type EditionDeltaRefreshResponse,
  type ResolveAgentActionItemPayload,
} from '../composables/useApi';
import { isAdminEmail } from '../utils/admin';
import { getUpcomingTuesdayYmdInNewYork } from '../utils/newsletterDate';

type DashboardTab = 'overview' | 'activity' | 'attention' | 'missions';

const { user, getIdToken } = useAuth();
const isAdmin = computed(() => isAdminEmail(user.value?.email ?? null));

const activeTab = ref<DashboardTab>('overview');
const loading = ref(false);
const errorMessage = ref('');
const actionFeedbackBanner = ref('');
const fixtureMode = ref(false);

const snapshot = ref<AgentSupervisorStatusResponse | null>(null);

// Filters for Activity tab
const filterAgentKey = ref('all');
const filterRunStatus = ref('all');

// Drawer state for Glass Box Run & Tool Inspector
const selectedRun = ref<AgentRunRecord | null>(null);
const selectedAgentForDrawer = ref<AgentDirectoryEntry | null>(null);
const showTechnicalIds = ref(false);
const steeringInput = ref('');
const steeringSubmitting = ref(false);

// Action Item resolution state
const resolvingItemId = ref<string | null>(null);
const rejectFeedbackMap = ref<Record<string, string>>({});

// Durable Agent Ops Runs & Pending Approvals state (NIDO-003 / #151)
const OPS_APPROVALS_PAGE_SIZE = 50;
const opsRuns = ref<AgentOpsRun[]>([]);
const opsApprovals = ref<AgentOpsApprovalRequest[]>([]);
const opsApprovalsHasMore = ref(false);
const loadingMoreOpsApprovals = ref(false);
const resolvingOpsApprovalId = ref<string | null>(null);
const opsApprovalNotes = ref<Record<string, string>>({});
const opsErrorMessage = ref('');

// Monday Delta Refresh state (OPS-5 / #244)
function getDefaultUpcomingTuesdayKey(): string {
  return getUpcomingTuesdayYmdInNewYork(new Date(), true);
}

const deltaRefreshWindowKey = ref(getDefaultUpcomingTuesdayKey());
const deltaRefreshLoading = ref(false);
const deltaRefreshResult = ref<EditionDeltaRefreshResponse | null>(null);

async function handleSupervisorDeltaRefresh(forceOverwrite = false) {
  if (!deltaRefreshWindowKey.value) return;
  deltaRefreshLoading.value = true;
  errorMessage.value = '';
  actionFeedbackBanner.value = '';
  try {
    const token = await getIdToken();
    if (!token) throw new Error('Sign in is required.');
    const res = await triggerEditionDeltaRefresh(
      token,
      deltaRefreshWindowKey.value,
      { forceOverwrite, skipSourceSync: true },
    );
    deltaRefreshResult.value = res;
    if (res.starterDraftStatus === 'staged') {
      actionFeedbackBanner.value = res.message;
    } else if (res.starterDraftStatus === 'refused_confirmed') {
      errorMessage.value = res.message;
    }
    await loadSupervisorSnapshot({ silent: true });
  } catch (err: any) {
    deltaRefreshResult.value = null;
    errorMessage.value =
      err.response?.data?.message || err.message || 'Delta refresh failed.';
  } finally {
    deltaRefreshLoading.value = false;
  }
}

const pendingOpsApprovals = computed<AgentOpsApprovalRequest[]>(() =>
  opsApprovals.value.filter((item) => item.status === 'pending'),
);

let pollTimer: ReturnType<typeof setInterval> | null = null;

const agents = computed<AgentDirectoryEntry[]>(
  () => snapshot.value?.agents ?? [],
);
const actionItems = computed<AgentActionItem[]>(
  () => snapshot.value?.actionItems ?? [],
);
const pendingActionItems = computed<AgentActionItem[]>(() =>
  actionItems.value.filter((item) => item.status === 'pending'),
);
const recentRuns = computed<AgentRunRecord[]>(
  () => snapshot.value?.recentRuns ?? [],
);
const missions = computed<AgentMissionSummary[]>(
  () => snapshot.value?.missions ?? [],
);

// Dedicated RDU Builder Station Computeds
const rduAgent = computed(() => agents.value.find((a) => a.key === 'rdu'));
const rduPrActionItem = computed(() =>
  pendingActionItems.value.find(
    (item) => item.agentKey === 'rdu' || item.id.startsWith('rdu-pr-'),
  ),
);
const copiedPrUrl = ref(false);
const copiedCli = ref(false);

function copyPrLinkToClipboard(url: string) {
  if (!url) return;
  navigator.clipboard.writeText(url);
  copiedPrUrl.value = true;
  actionFeedbackBanner.value = 'Pull Request URL copied to clipboard.';
  setTimeout(() => {
    copiedPrUrl.value = false;
    if (actionFeedbackBanner.value.includes('Pull Request URL')) {
      actionFeedbackBanner.value = '';
    }
  }, 2500);
}

function copyCliCommand(cmd: string) {
  if (!cmd) return;
  navigator.clipboard.writeText(cmd);
  copiedCli.value = true;
  actionFeedbackBanner.value = 'RDU CLI command copied to clipboard.';
  setTimeout(() => {
    copiedCli.value = false;
    if (actionFeedbackBanner.value.includes('RDU CLI')) {
      actionFeedbackBanner.value = '';
    }
  }, 2500);
}

const filteredRuns = computed<AgentRunRecord[]>(() => {
  return recentRuns.value.filter((run) => {
    if (
      filterAgentKey.value !== 'all' &&
      run.agentKey !== filterAgentKey.value
    ) {
      return false;
    }
    if (
      filterRunStatus.value !== 'all' &&
      run.status !== filterRunStatus.value
    ) {
      return false;
    }
    return true;
  });
});

async function loadSupervisorSnapshot(options?: { silent?: boolean }) {
  if (!isAdmin.value) {
    return;
  }
  if (!options?.silent) {
    loading.value = true;
  }
  errorMessage.value = '';

  try {
    const token = await getIdToken();
    if (!token) {
      errorMessage.value = 'Authentication token unavailable. Please sign in.';
      return;
    }

    const [statusResult, opsRunsResult, opsApprovalsResult] =
      await Promise.allSettled([
        fetchAgentSupervisorStatus(token, {
          fixture: fixtureMode.value ? true : undefined,
        }),
        fetchAgentOpsRuns(token, { limit: 20 }),
        fetchAgentOpsApprovals(token, {
          status: 'pending',
          limit: OPS_APPROVALS_PAGE_SIZE,
        }),
      ]);

    if (statusResult.status === 'rejected') {
      throw statusResult.reason;
    }

    const data = statusResult.value;
    snapshot.value = data;
    const opsErrors: string[] = [];

    if (opsRunsResult.status === 'fulfilled') {
      opsRuns.value = Array.isArray(opsRunsResult.value)
        ? opsRunsResult.value
        : [];
    } else {
      const err: any = opsRunsResult.reason;
      opsErrors.push(
        err?.response?.data?.message ||
          err?.message ||
          'Unable to load durable agent runs.',
      );
    }

    if (opsApprovalsResult.status === 'fulfilled') {
      const items = Array.isArray(opsApprovalsResult.value)
        ? opsApprovalsResult.value
        : [];
      opsApprovals.value = items;
      opsApprovalsHasMore.value = items.length === OPS_APPROVALS_PAGE_SIZE;
    } else {
      const err: any = opsApprovalsResult.reason;
      opsErrors.push(
        err?.response?.data?.message ||
          err?.message ||
          'Unable to load pending approvals.',
      );
    }

    opsErrorMessage.value = opsErrors.join(' ');

    // Keep selected run drawer synced if open
    if (selectedRun.value) {
      const updated = data.recentRuns.find(
        (r) => r.id === selectedRun.value?.id,
      );
      if (updated) {
        selectedRun.value = updated;
      }
    }
  } catch (err: any) {
    errorMessage.value =
      err?.response?.data?.message ||
      err?.message ||
      'Unable to load Agent Control Center telemetry.';
  } finally {
    if (!options?.silent) {
      loading.value = false;
    }
  }
}

async function toggleFixtureMode() {
  fixtureMode.value = !fixtureMode.value;
  selectedRun.value = null;
  selectedAgentForDrawer.value = null;
  await loadSupervisorSnapshot();
}

function openAgentInspector(agent: AgentDirectoryEntry) {
  selectedAgentForDrawer.value = agent;
  const matchingRun =
    recentRuns.value.find((r) => r.id === agent.currentTask?.runId) ||
    recentRuns.value.find((r) => r.agentKey === agent.key) ||
    null;
  selectedRun.value = matchingRun;
}

function openRunInspector(run: AgentRunRecord) {
  selectedRun.value = run;
  selectedAgentForDrawer.value =
    agents.value.find((a) => a.key === run.agentKey) || null;
}

function closeInspector() {
  selectedRun.value = null;
  selectedAgentForDrawer.value = null;
  steeringInput.value = '';
}

async function handleResolveAction(
  item: AgentActionItem,
  action: ResolveAgentActionItemPayload['action'],
) {
  resolvingItemId.value = item.id;
  errorMessage.value = '';
  actionFeedbackBanner.value = '';

  try {
    const token = await getIdToken();
    if (!token) {
      throw new Error('Authentication token required.');
    }

    const feedbackText = rejectFeedbackMap.value[item.id]?.trim() || undefined;
    const targetConcertId = item.probableDuplicates?.[0]?.id;

    const result = await resolveAgentActionItem(token, item.id, {
      action,
      targetConcertId,
      feedback: feedbackText,
      reviewDurationMs: 2200,
      publishData: item.extractedData
        ? {
            title: item.extractedData.title,
            date: item.extractedData.date,
            time: item.extractedData.time,
            venueId: item.extractedData.venueId || undefined,
            venueName: item.extractedData.venueName,
            bandNames: item.extractedData.bandNames,
            genre: item.extractedData.genre,
            notes: feedbackText,
          }
        : undefined,
    });

    actionFeedbackBanner.value = `Resolved "${item.title}" with action "${result.action}".`;
    await loadSupervisorSnapshot({ silent: true });
  } catch (err: any) {
    errorMessage.value =
      err?.response?.data?.message ||
      err?.message ||
      `Failed to resolve action item (${action}).`;
  } finally {
    resolvingItemId.value = null;
  }
}

async function handleSendSteering() {
  const targetAgentKey =
    selectedAgentForDrawer.value?.key || selectedRun.value?.agentKey;
  if (!targetAgentKey || !steeringInput.value.trim()) {
    return;
  }

  steeringSubmitting.value = true;
  errorMessage.value = '';
  try {
    const token = await getIdToken();
    if (!token) {
      throw new Error('Authentication token required.');
    }
    const res = await steerAgentSession(token, targetAgentKey, {
      instruction: steeringInput.value.trim(),
      runId: selectedRun.value?.id,
    });
    actionFeedbackBanner.value = `Steering note recorded for ${targetAgentKey}: "${res.sanitizedInstruction}"`;
    steeringInput.value = '';
    await loadSupervisorSnapshot({ silent: true });
  } catch (err: any) {
    errorMessage.value =
      err?.response?.data?.message ||
      err?.message ||
      'Failed to send steering instruction.';
  } finally {
    steeringSubmitting.value = false;
  }
}

function formatDuration(ms?: number | null): string {
  if (!ms || ms <= 0) return '—';
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatTimestamp(iso?: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function statusBadgeClass(status: string): string {
  switch (status) {
    case 'RUNNING':
    case 'running':
      return 'badge--running';
    case 'WAITING_FOR_HUMAN':
    case 'waiting_for_approval':
      return 'badge--waiting';
    case 'ERROR':
    case 'failed':
      return 'badge--error';
    case 'succeeded':
    case 'verified':
      return 'badge--succeeded';
    default:
      return 'badge--idle';
  }
}

function statusDotLabel(status: string): string {
  switch (status) {
    case 'RUNNING':
      return 'RUNNING';
    case 'WAITING_FOR_HUMAN':
      return 'WAITING FOR HUMAN';
    case 'ERROR':
      return 'ERROR';
    default:
      return 'IDLE';
  }
}

function readinessBadgeClass(readiness: string): string {
  switch (readiness) {
    case 'available_runtime':
      return 'readiness--runtime';
    case 'partially_implemented':
      return 'readiness--partial';
    case 'operating_role':
      return 'readiness--role';
    default:
      return 'readiness--proposed';
  }
}

function computeRunCacheHitPercent(
  inputTokens?: number | 'unavailable' | null,
  cachedInputTokens?: number | 'unavailable' | null,
): number | null {
  if (
    typeof inputTokens !== 'number' ||
    !Number.isFinite(inputTokens) ||
    inputTokens <= 0 ||
    typeof cachedInputTokens !== 'number' ||
    !Number.isFinite(cachedInputTokens) ||
    cachedInputTokens < 0
  ) {
    return null;
  }
  return Math.min(
    100,
    Math.round((cachedInputTokens / inputTokens) * 1000) / 10,
  );
}

function formatOpsRunUsageSummary(
  usage?: AgentOpsUsageTotals | null,
): string | null {
  if (!usage) return null;
  const parts: string[] = [];
  if (
    typeof usage.inputTokens === 'number' &&
    Number.isFinite(usage.inputTokens)
  ) {
    const cachePct = computeRunCacheHitPercent(
      usage.inputTokens,
      usage.cachedInputTokens,
    );
    const inputLabel = `${usage.inputTokens.toLocaleString('en-US')} in`;
    parts.push(
      cachePct !== null ? `${inputLabel} (${cachePct}% cached)` : inputLabel,
    );
  }
  if (
    typeof usage.estimatedCostUsd === 'number' &&
    Number.isFinite(usage.estimatedCostUsd)
  ) {
    parts.push(`$${usage.estimatedCostUsd.toFixed(4)}`);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

function formatRunCacheLabel(run: AgentRunRecord): string | null {
  const hitPct =
    typeof run.cacheHitPercent === 'number' &&
    Number.isFinite(run.cacheHitPercent)
      ? run.cacheHitPercent
      : computeRunCacheHitPercent(run.inputTokens, run.cachedInputTokens);
  if (
    typeof run.cachedInputTokens === 'number' &&
    Number.isFinite(run.cachedInputTokens)
  ) {
    const tokenText = `${run.cachedInputTokens.toLocaleString('en-US')} cached`;
    return hitPct !== null ? `${tokenText} (${hitPct}%)` : tokenText;
  }
  if (hitPct !== null) {
    return `${hitPct}% cached`;
  }
  return null;
}

function latestOpsEventMessage(run: AgentOpsRun): string {
  const events = run.events ?? [];
  const latest = events[events.length - 1];
  if (!latest) {
    return 'Awaiting progress events';
  }
  return latest.message || latest.eventType;
}

function opsApprovalWarnings(approval: AgentOpsApprovalRequest): string[] {
  const missing = approval.payload?.missingDetails;
  return Array.isArray(missing)
    ? missing.filter((item): item is string => typeof item === 'string')
    : [];
}

function opsApprovalVerifiedDetails(
  approval: AgentOpsApprovalRequest,
): string[] {
  const details: string[] = [];
  const sourceFacts = approval.payload?.sourceFacts;
  if (Array.isArray(sourceFacts)) {
    for (const fact of sourceFacts) {
      if (fact && typeof fact === 'object') {
        const record = fact as Record<string, unknown>;
        const title = typeof record.title === 'string' ? record.title : '';
        const venue =
          typeof record.venueName === 'string' ? record.venueName : '';
        const date =
          typeof record.localDate === 'string' ? record.localDate : '';
        if (title) {
          details.push([title, venue, date].filter(Boolean).join(' • '));
        }
      }
    }
  }
  const candidateTitles = approval.payload?.candidateTitles;
  if (Array.isArray(candidateTitles)) {
    for (const title of candidateTitles) {
      if (typeof title === 'string' && title.trim()) {
        details.push(title);
      }
    }
  }
  return details;
}

interface OpsApprovalContentPreview {
  editableCaptionDraft: string | null;
  slideOrReelStructure: string[];
  primaryCta: string | null;
  accompanyingStory: string | null;
  newsletterConnection: string | null;
  timelinessRationale: string | null;
}

function opsApprovalContentPreview(
  approval: AgentOpsApprovalRequest,
): OpsApprovalContentPreview | null {
  const payload = approval.payload ?? {};
  const str = (key: string): string | null => {
    const val = payload[key];
    return typeof val === 'string' && val.trim().length > 0 ? val : null;
  };
  const slideOrReelStructure = Array.isArray(payload.slideOrReelStructure)
    ? payload.slideOrReelStructure.filter(
        (item): item is string =>
          typeof item === 'string' && item.trim().length > 0,
      )
    : [];

  const preview: OpsApprovalContentPreview = {
    editableCaptionDraft: str('editableCaptionDraft'),
    slideOrReelStructure,
    primaryCta: str('primaryCta'),
    accompanyingStory: str('accompanyingStory'),
    newsletterConnection: str('newsletterConnection'),
    timelinessRationale: str('timelinessRationale'),
  };

  const hasContent =
    preview.editableCaptionDraft !== null ||
    preview.slideOrReelStructure.length > 0 ||
    preview.primaryCta !== null ||
    preview.accompanyingStory !== null ||
    preview.newsletterConnection !== null ||
    preview.timelinessRationale !== null;

  return hasContent ? preview : null;
}

async function loadMoreOpsApprovals() {
  if (loadingMoreOpsApprovals.value || !isAdmin.value) {
    return;
  }
  loadingMoreOpsApprovals.value = true;
  opsErrorMessage.value = '';

  try {
    const token = await getIdToken();
    if (!token) {
      opsErrorMessage.value =
        'Authentication token unavailable. Please sign in.';
      return;
    }

    const more = await fetchAgentOpsApprovals(token, {
      status: 'pending',
      limit: OPS_APPROVALS_PAGE_SIZE,
      offset: opsApprovals.value.length,
    });
    const existingIds = new Set(opsApprovals.value.map((item) => item.id));
    const uniqueMore = Array.isArray(more)
      ? more.filter((item) => !existingIds.has(item.id))
      : [];
    opsApprovals.value = [...opsApprovals.value, ...uniqueMore];
    opsApprovalsHasMore.value =
      Array.isArray(more) && more.length === OPS_APPROVALS_PAGE_SIZE;
  } catch (err: any) {
    opsErrorMessage.value =
      err?.response?.data?.message ||
      err?.message ||
      'Unable to load additional pending approvals.';
  } finally {
    loadingMoreOpsApprovals.value = false;
  }
}

async function handleResolveOpsApproval(
  approvalId: string,
  status: 'approved' | 'revision_requested' | 'rejected',
) {
  resolvingOpsApprovalId.value = approvalId;
  opsErrorMessage.value = '';
  actionFeedbackBanner.value = '';

  try {
    const token = await getIdToken();
    if (!token) {
      opsErrorMessage.value =
        'Authentication token unavailable. Please sign in.';
      return;
    }
    const decisionNote =
      opsApprovalNotes.value[approvalId]?.trim() || undefined;
    const result = await resolveAgentOpsApproval(token, approvalId, {
      status,
      decisionNote,
    });
    delete opsApprovalNotes.value[approvalId];
    actionFeedbackBanner.value = `Approval "${result.approval.title}" marked ${result.approval.status}.`;
    await loadSupervisorSnapshot({ silent: true });
  } catch (err: any) {
    opsErrorMessage.value =
      err?.response?.data?.message ||
      err?.message ||
      'Unable to resolve approval request.';
  } finally {
    resolvingOpsApprovalId.value = null;
  }
}

onMounted(async () => {
  await loadSupervisorSnapshot();
  pollTimer = setInterval(() => {
    void loadSupervisorSnapshot({ silent: true });
  }, 15000);
});

onBeforeUnmount(() => {
  if (pollTimer) {
    clearInterval(pollTimer);
  }
});
</script>

<template>
  <section class="supervisor-page" aria-labelledby="supervisor-heading">
    <!-- Unauthorized Guard -->
    <div
      v-if="!isAdmin"
      class="supervisor-card supervisor-card--unauthorized"
      role="alert"
    >
      <h2>Admin Authorization Required</h2>
      <p>
        The Nido Agent Control Center is restricted to authorized platform
        administrators.
      </p>
      <router-link to="/concerts" class="btn btn--secondary">
        Return to Concerts
      </router-link>
    </div>

    <template v-else>
      <!-- Top Executive Header -->
      <header class="supervisor-header">
        <div>
          <div class="supervisor-eyebrow">
            <span class="env-pill">
              ENV: {{ snapshot?.summary.environment || 'dev' }}
            </span>
            <span
              v-if="snapshot?.summary.freshness"
              class="freshness-pill"
              :class="`freshness-pill--${snapshot.summary.freshness.status}`"
            >
              Freshness: {{ snapshot.summary.freshness.status }} ·
              {{ formatTimestamp(snapshot.summary.generatedAt) }}
            </span>
            <span v-if="fixtureMode" class="fixture-pill">
              Sanitized Demo Fixture Mode
            </span>
          </div>
          <h1 id="supervisor-heading" class="supervisor-title">
            Agent Control Center &amp; Action Hub
          </h1>
          <p class="supervisor-subtitle">
            Monitor Nido’s TypeScript / <code>@google/adk</code> city-agent
            network, inspect structured tool executions, and resolve
            human-in-the-loop publication gates.
          </p>
        </div>

        <div class="supervisor-header__actions">
          <button
            type="button"
            class="btn btn--ghost"
            :disabled="deltaRefreshLoading || !deltaRefreshWindowKey"
            data-testid="supervisor-delta-refresh-btn"
            @click="handleSupervisorDeltaRefresh(false)"
          >
            {{
              deltaRefreshLoading
                ? 'Refreshing Edition…'
                : 'Re-run Delta Refresh'
            }}
          </button>
          <button
            type="button"
            class="btn btn--ghost"
            :aria-pressed="fixtureMode"
            data-testid="toggle-fixture-btn"
            @click="toggleFixtureMode"
          >
            {{ fixtureMode ? 'Exit Demo Fixtures' : 'Load Demo Walkthrough' }}
          </button>
          <button
            type="button"
            class="btn btn--primary"
            :disabled="loading"
            data-testid="refresh-supervisor-btn"
            @click="loadSupervisorSnapshot()"
          >
            {{ loading ? 'Refreshing…' : 'Refresh Status' }}
          </button>
        </div>
      </header>

      <!-- Monday Delta Refresh Status & Conflict Notices -->
      <div
        v-if="
          deltaRefreshResult &&
          (deltaRefreshResult.starterDraftStatus === 'external_edit_conflict' ||
            deltaRefreshResult.starterDraftStatus === 'fallback_pack_only' ||
            deltaRefreshResult.starterDraftStatus === 'refused_confirmed')
        "
        class="banner"
        :class="
          deltaRefreshResult.starterDraftStatus === 'refused_confirmed'
            ? 'banner--error'
            : 'banner--info'
        "
        role="alert"
        data-testid="supervisor-delta-conflict-banner"
      >
        <span>
          <strong>{{ deltaRefreshResult.starterDraftStatus }}:</strong>
          {{ deltaRefreshResult.message }}
        </span>
        <button
          v-if="deltaRefreshResult.starterDraftStatus === 'fallback_pack_only'"
          type="button"
          class="btn btn--primary"
          data-testid="supervisor-retry-starter-draft-btn"
          :disabled="deltaRefreshLoading"
          @click="handleSupervisorDeltaRefresh(false)"
        >
          Retry Starter Draft
        </button>
        <button
          v-if="
            deltaRefreshResult.starterDraftStatus ===
              'external_edit_conflict' && deltaRefreshResult.canForceOverwrite
          "
          type="button"
          class="btn btn--primary"
          data-testid="supervisor-force-overwrite-btn"
          :disabled="deltaRefreshLoading"
          @click="handleSupervisorDeltaRefresh(true)"
        >
          Confirm Overwrite Beehiiv Draft
        </button>
        <button
          v-if="
            deltaRefreshResult.starterDraftStatus === 'external_edit_conflict'
          "
          type="button"
          class="banner__dismiss"
          data-testid="supervisor-dismiss-delta-btn"
          @click="deltaRefreshResult = null"
        >
          Dismiss
        </button>
      </div>

      <!-- Partial Data / Fixture Warnings -->
      <div
        v-if="snapshot?.summary.freshness.warnings?.length"
        class="banner banner--info"
        role="status"
      >
        <p
          v-for="(warning, idx) in snapshot.summary.freshness.warnings"
          :key="idx"
        >
          {{ warning }}
        </p>
      </div>

      <!-- Feedback & Error Banners -->
      <div
        v-if="actionFeedbackBanner"
        class="banner banner--success"
        role="status"
        data-testid="action-feedback-banner"
      >
        <span>{{ actionFeedbackBanner }}</span>
        <a
          v-if="
            deltaRefreshResult?.starterDraftStatus === 'staged' &&
            deltaRefreshResult.beehiiv?.editUrl
          "
          :href="deltaRefreshResult.beehiiv.editUrl"
          target="_blank"
          rel="noopener noreferrer"
          class="btn btn--ghost"
          data-testid="supervisor-delta-beehiiv-link"
        >
          Open in Beehiiv Editor ↗
        </a>
        <button
          type="button"
          class="banner__dismiss"
          @click="actionFeedbackBanner = ''"
        >
          Dismiss
        </button>
      </div>

      <div
        v-if="errorMessage"
        class="banner banner--error"
        role="alert"
        data-testid="supervisor-error-banner"
      >
        <span>{{ errorMessage }}</span>
      </div>

      <!-- First Viewport: 4 Concise Operational Signals -->
      <div
        v-if="snapshot"
        class="kpi-grid"
        aria-label="Operational summary metrics"
      >
        <article class="kpi-card">
          <span class="kpi-card__label">Active Runs (Now)</span>
          <strong class="kpi-card__value" data-testid="kpi-active-runs">
            {{ snapshot.summary.kpis.activeRuns }}
          </strong>
          <span class="kpi-card__meta">
            {{ snapshot.summary.kpis.totalRuns24h }} total runs (24h window)
          </span>
        </article>

        <article
          class="kpi-card"
          :class="{
            'kpi-card--highlight': snapshot.summary.kpis.waitingForApproval > 0,
          }"
        >
          <span class="kpi-card__label">Waiting for Human Approval</span>
          <strong class="kpi-card__value" data-testid="kpi-waiting-approval">
            {{ snapshot.summary.kpis.waitingForApproval }}
          </strong>
          <span class="kpi-card__meta">
            <template
              v-if="snapshot.summary.kpis.oldestApprovalAgeMinutes !== null"
            >
              Oldest gate:
              {{ snapshot.summary.kpis.oldestApprovalAgeMinutes }}m ago
            </template>
            <template v-else>Queue clear</template>
          </span>
        </article>

        <article class="kpi-card">
          <span class="kpi-card__label">7-Day Completion Rate</span>
          <strong class="kpi-card__value" data-testid="kpi-completion-rate">
            {{ snapshot.summary.kpis.completionRate7d }}%
          </strong>
          <span class="kpi-card__meta">
            Median
            {{ formatDuration(snapshot.summary.kpis.medianDurationMs7d) }} · p95
            {{ formatDuration(snapshot.summary.kpis.p95DurationMs7d) }} (7d)
          </span>
        </article>

        <article class="kpi-card">
          <span class="kpi-card__label">Attention Required</span>
          <strong class="kpi-card__value" data-testid="kpi-attention-count">
            {{ snapshot.summary.kpis.attentionCount }}
          </strong>
          <span class="kpi-card__meta">
            {{ snapshot.summary.usage24h.modelCalls }} model calls ·
            {{ snapshot.summary.usage24h.toolCalls }} tool calls (24h)
            <span
              v-if="
                snapshot.summary.usage24h.cacheHitPercent !== null &&
                snapshot.summary.usage24h.cacheHitPercent !== undefined
              "
              data-testid="kpi-cache-hit"
            >
              · {{ snapshot.summary.usage24h.cacheHitPercent }}% cache hit
            </span>
          </span>
        </article>
      </div>

      <!-- Segmented View Navigation Tabs -->
      <nav class="supervisor-tabs" aria-label="Agent Control Center sections">
        <button
          type="button"
          class="supervisor-tab"
          :class="{ 'supervisor-tab--active': activeTab === 'overview' }"
          data-testid="tab-overview"
          @click="activeTab = 'overview'"
        >
          Fleet Overview ({{ agents.length }})
        </button>
        <button
          type="button"
          class="supervisor-tab"
          :class="{ 'supervisor-tab--active': activeTab === 'attention' }"
          data-testid="tab-attention"
          @click="activeTab = 'attention'"
        >
          Decision Center
          <span
            v-if="pendingActionItems.length > 0"
            class="tab-badge"
            data-testid="attention-badge-count"
          >
            {{ pendingActionItems.length }}
          </span>
        </button>
        <button
          type="button"
          class="supervisor-tab"
          :class="{ 'supervisor-tab--active': activeTab === 'activity' }"
          data-testid="tab-activity"
          @click="activeTab = 'activity'"
        >
          Activity &amp; Runs ({{ recentRuns.length }})
        </button>
        <button
          type="button"
          class="supervisor-tab"
          :class="{ 'supervisor-tab--active': activeTab === 'missions' }"
          data-testid="tab-missions"
          @click="activeTab = 'missions'"
        >
          Missions ({{ missions.length }})
        </button>
      </nav>

      <!-- TAB 1: FLEET OVERVIEW ("Air Traffic Control") -->
      <section
        v-if="activeTab === 'overview'"
        aria-labelledby="fleet-roster-heading"
        class="supervisor-section"
      >
        <!-- FEATURED DEDICATED SECTION: RDU ENGINEERING & BUILD STATION -->
        <article class="rdu-station-banner" data-testid="rdu-station-banner">
          <div class="rdu-station__header">
            <div class="rdu-station__identity">
              <span class="city-pill rdu-city-pill">RDU</span>
              <div>
                <h2 class="rdu-station__title">
                  RDU Engineering &amp; Build Station
                </h2>
                <p class="rdu-station__subtitle">
                  Dedicated Software Engineer &amp; QA Builder · Research
                  Triangle, NC
                </p>
              </div>
            </div>
            <div class="rdu-station__badges">
              <span class="readiness-pill readiness-pill--available"
                >Available Runtime</span
              >
              <span
                class="status-badge"
                :class="statusBadgeClass(rduAgent?.status || 'IDLE')"
              >
                <span class="status-dot" aria-hidden="true"></span>
                {{ statusDotLabel(rduAgent?.status || 'IDLE') }}
              </span>
            </div>
          </div>

          <!-- Active Task In Progress -->
          <div
            v-if="rduAgent?.currentTask"
            class="rdu-station__active-task"
            data-testid="rdu-active-task-box"
          >
            <div class="rdu-station__task-header">
              <div>
                <span class="rdu-station__tag">Active Mission</span>
                <h3 class="rdu-station__task-title">
                  {{ rduAgent.currentTask.missionSummary }}
                </h3>
              </div>
              <div class="rdu-station__metrics">
                <span
                  >⏱️ {{ formatDuration(rduAgent.currentTask.elapsedMs) }}</span
                >
                <span
                  >🧠 {{ rduAgent.currentTask.modelCalls }} model calls</span
                >
                <span>🛠️ {{ rduAgent.currentTask.toolCalls }} tool calls</span>
              </div>
            </div>
            <div class="rdu-station__step-box">
              <strong>Active Step:</strong>
              {{ rduAgent.currentTask.activeStep }}
            </div>
          </div>

          <!-- Staged PR Ready for Review & Merge -->
          <div
            v-else-if="rduPrActionItem"
            class="rdu-station__staged-pr"
            data-testid="rdu-staged-pr-box"
          >
            <div class="rdu-station__pr-header">
              <div>
                <span class="rdu-station__tag rdu-station__tag--staged"
                  >Pull Request Ready</span
                >
                <h3 class="rdu-station__task-title">
                  {{ rduPrActionItem.title }}
                </h3>
              </div>
              <span class="priority-pill priority-pill--high"
                >High Priority</span
              >
            </div>

            <p class="rdu-station__pr-summary">
              {{ rduPrActionItem.summary }}
            </p>

            <div
              v-if="rduPrActionItem.missionPr?.diffStat"
              class="rdu-station__diff-stat"
            >
              <code>{{ rduPrActionItem.missionPr.diffStat }}</code>
            </div>

            <div class="rdu-station__pr-actions">
              <!-- Copy PR Link Button -->
              <button
                v-if="rduPrActionItem.missionPr?.prUrl"
                type="button"
                class="btn btn--secondary btn--sm copy-pr-btn"
                data-testid="rdu-copy-pr-btn"
                @click="copyPrLinkToClipboard(rduPrActionItem.missionPr.prUrl)"
              >
                <span v-if="copiedPrUrl">✅ Copied to Clipboard!</span>
                <span v-else>📋 Copy PR Link</span>
              </button>

              <!-- Direct GitHub Link -->
              <a
                v-if="rduPrActionItem.missionPr?.prUrl"
                :href="rduPrActionItem.missionPr.prUrl"
                target="_blank"
                rel="noopener noreferrer"
                class="btn btn--ghost btn--sm"
                data-testid="rdu-open-pr-link"
              >
                🔗 Open PR on GitHub ↗
              </a>

              <!-- One-Click Review in Decision Center -->
              <button
                type="button"
                class="btn btn--primary btn--sm"
                data-testid="rdu-review-decision-btn"
                @click="activeTab = 'attention'"
              >
                ⚡ Review in Decision Center
              </button>
            </div>
          </div>

          <!-- Idle State -->
          <div v-else class="rdu-station__idle" data-testid="rdu-idle-box">
            <div class="rdu-station__idle-content">
              <div>
                <p class="rdu-idle-text">
                  RDU is idle and ready for new engineering and QA missions.
                  Dispatch directly using the <code>agent:rdu</code> label or
                  run locally:
                </p>
                <div class="rdu-station__cli-hint">
                  <code>npm run dev:rdu -- --issue &lt;number&gt;</code>
                  <button
                    type="button"
                    class="btn btn--ghost btn--sm"
                    @click="copyCliCommand('npm run dev:rdu -- --issue ')"
                  >
                    {{ copiedCli ? '✅ Copied!' : '📋 Copy CLI Command' }}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </article>

        <div class="section-header">
          <div>
            <h2 id="fleet-roster-heading">
              City-Agent Fleet &amp; Readiness Roster
            </h2>
            <p class="section-subtitle">
              Distinguishes deployed <code>@google/adk</code> and Cloud Tasks
              runtimes from documented operating roles.
            </p>
          </div>
          <label class="toggle-control">
            <input v-model="showTechnicalIds" type="checkbox" />
            <span>Show technical identifiers</span>
          </label>
        </div>

        <div class="agent-grid" data-testid="agent-roster-grid">
          <article
            v-for="agent in agents"
            :key="agent.key"
            class="agent-card"
            :data-testid="`agent-card-${agent.key}`"
          >
            <header class="agent-card__header">
              <div>
                <div class="agent-card__badges">
                  <span class="city-pill">{{ agent.cityCode }}</span>
                  <span
                    class="readiness-pill"
                    :class="readinessBadgeClass(agent.readiness)"
                  >
                    {{ agent.readinessLabel }}
                  </span>
                </div>
                <h3 class="agent-card__title">{{ agent.name }}</h3>
                <p class="agent-card__role">{{ agent.role }}</p>
              </div>

              <span
                class="status-badge"
                :class="statusBadgeClass(agent.status)"
              >
                <span class="status-dot" aria-hidden="true"></span>
                {{ statusDotLabel(agent.status) }}
              </span>
            </header>

            <p class="agent-card__responsibility">
              {{ agent.responsibility }}
            </p>

            <!-- Active Task Card when RUNNING or WAITING_FOR_HUMAN -->
            <div
              v-if="agent.currentTask"
              class="active-task-box"
              :data-testid="`active-task-${agent.key}`"
            >
              <div class="active-task-box__top">
                <strong>{{ agent.currentTask.missionSummary }}</strong>
                <span
                  v-if="agent.currentTask.delegatedFrom"
                  class="delegation-tag"
                >
                  {{ agent.currentTask.delegatedFrom }} → {{ agent.name }}
                </span>
              </div>
              <p class="active-task-box__step">
                Step: {{ agent.currentTask.activeStep }}
              </p>
              <div class="active-task-box__metrics">
                <span
                  >Elapsed:
                  {{ formatDuration(agent.currentTask.elapsedMs) }}</span
                >
                <span>Model calls: {{ agent.currentTask.modelCalls }}</span>
                <span>Tools: {{ agent.currentTask.toolCalls }}</span>
                <span v-if="agent.currentTask.estimatedTokens">
                  Tokens: {{ agent.currentTask.estimatedTokens }}
                </span>
              </div>
            </div>

            <!-- Last Verified Outcome -->
            <div v-else-if="agent.lastVerifiedOutcome" class="outcome-box">
              <span class="outcome-box__label">Latest verified outcome:</span>
              <p class="outcome-box__summary">
                {{ agent.lastVerifiedOutcome.summary }}
              </p>
            </div>

            <!-- Technical Metadata Disclosure -->
            <div v-if="showTechnicalIds" class="technical-meta">
              <div>
                <strong>Key:</strong> <code>{{ agent.key }}</code>
              </div>
              <div>
                <strong>Model:</strong> <code>{{ agent.model }}</code>
              </div>
              <div>
                <strong>Docs:</strong>
                <code>{{ agent.documentationPath }}</code>
              </div>
              <div>
                <strong>Tools:</strong>
                <code>{{ agent.tools.join(', ') }}</code>
              </div>
            </div>

            <footer class="agent-card__footer">
              <button
                type="button"
                class="btn btn--secondary btn--sm"
                :data-testid="`inspect-agent-${agent.key}`"
                @click="openAgentInspector(agent)"
              >
                Inspect Trace &amp; Tools
              </button>

              <button
                v-if="agent.nextAction.actionItemCount"
                type="button"
                class="btn btn--primary btn--sm"
                @click="activeTab = 'attention'"
              >
                {{ agent.nextAction.label }}
              </button>
              <router-link
                v-else-if="
                  agent.nextAction.route &&
                  !agent.nextAction.route.startsWith('/admin/agents')
                "
                :to="agent.nextAction.route"
                class="btn btn--ghost btn--sm"
              >
                {{ agent.nextAction.label }}
              </router-link>
            </footer>
          </article>
        </div>

        <!-- Durable NIDO-003 Runs & Pending Approvals (#151) -->
        <div
          class="supervisor-section nido-ops-section"
          data-testid="nido-003-ops-section"
          style="margin-top: 2rem"
        >
          <div class="section-header">
            <div>
              <h2>NIDO-003 Jobs &amp; Pending Approvals</h2>
              <p class="section-subtitle">
                Durable persisted <code>agent_runs</code> and human-in-the-loop
                <code>agent_approval_requests</code> for weekly briefs and
                social concepts.
              </p>
            </div>
          </div>

          <div
            v-if="opsErrorMessage"
            class="alert alert--error ops-error-banner"
            role="alert"
            data-testid="ops-error-banner"
          >
            <span>{{ opsErrorMessage }}</span>
            <button
              type="button"
              class="btn btn--secondary btn--sm"
              data-testid="ops-retry-btn"
              @click="loadSupervisorSnapshot()"
            >
              Retry
            </button>
          </div>

          <div class="nido-ops-grid">
            <div class="nido-ops-panel">
              <h3>Pending Approvals ({{ pendingOpsApprovals.length }})</h3>
              <p v-if="pendingOpsApprovals.length === 0" class="empty-copy">
                No pending durable approval requests.
              </p>
              <div
                v-else
                class="ops-approval-list"
                data-testid="ops-pending-approvals-list"
              >
                <article
                  v-for="approval in pendingOpsApprovals"
                  :key="approval.id"
                  class="ops-card"
                  :data-testid="`ops-approval-${approval.id}`"
                >
                  <header class="ops-card__header">
                    <div>
                      <span class="badge badge--waiting">{{
                        approval.outputType
                      }}</span>
                      <h4>{{ approval.title }}</h4>
                    </div>
                  </header>
                  <p v-if="approval.summary" class="ops-card__summary">
                    {{ approval.summary }}
                  </p>
                  <ul
                    v-if="opsApprovalVerifiedDetails(approval).length > 0"
                    class="ops-card__details"
                  >
                    <li
                      v-for="detail in opsApprovalVerifiedDetails(approval)"
                      :key="detail"
                    >
                      {{ detail }}
                    </li>
                  </ul>
                  <p
                    v-if="opsApprovalWarnings(approval).length > 0"
                    class="ops-card__warnings"
                  >
                    <strong>Missing / Warnings:</strong>
                    {{ opsApprovalWarnings(approval).join(', ') }}
                  </p>
                  <details
                    v-if="opsApprovalContentPreview(approval)"
                    class="ops-card__preview"
                    data-testid="ops-content-preview"
                  >
                    <summary>Inspect generated content</summary>
                    <div class="ops-card__preview-body">
                      <p
                        v-if="
                          opsApprovalContentPreview(approval)
                            ?.timelinessRationale
                        "
                      >
                        <strong>Timeliness:</strong>
                        {{
                          opsApprovalContentPreview(approval)
                            ?.timelinessRationale
                        }}
                      </p>
                      <div
                        v-if="
                          opsApprovalContentPreview(approval)
                            ?.slideOrReelStructure.length
                        "
                      >
                        <strong>Structure:</strong>
                        <ol class="ops-card__structure-list">
                          <li
                            v-for="beat in opsApprovalContentPreview(approval)
                              ?.slideOrReelStructure"
                            :key="beat"
                          >
                            {{ beat }}
                          </li>
                        </ol>
                      </div>
                      <div
                        v-if="
                          opsApprovalContentPreview(approval)
                            ?.editableCaptionDraft
                        "
                      >
                        <strong>Caption Draft:</strong>
                        <pre class="ops-card__caption">{{
                          opsApprovalContentPreview(approval)
                            ?.editableCaptionDraft
                        }}</pre>
                      </div>
                      <p v-if="opsApprovalContentPreview(approval)?.primaryCta">
                        <strong>Primary CTA:</strong>
                        {{ opsApprovalContentPreview(approval)?.primaryCta }}
                      </p>
                      <p
                        v-if="
                          opsApprovalContentPreview(approval)?.accompanyingStory
                        "
                      >
                        <strong>Accompanying Story:</strong>
                        {{
                          opsApprovalContentPreview(approval)?.accompanyingStory
                        }}
                      </p>
                      <p
                        v-if="
                          opsApprovalContentPreview(approval)
                            ?.newsletterConnection
                        "
                      >
                        <strong>Newsletter Connection:</strong>
                        {{
                          opsApprovalContentPreview(approval)
                            ?.newsletterConnection
                        }}
                      </p>
                    </div>
                  </details>
                  <div class="ops-card__actions">
                    <input
                      v-model="opsApprovalNotes[approval.id]"
                      type="text"
                      class="ops-note-input"
                      placeholder="Optional decision note..."
                      :disabled="resolvingOpsApprovalId === approval.id"
                      :data-testid="`ops-note-${approval.id}`"
                    />
                    <div class="ops-card__buttons">
                      <button
                        type="button"
                        class="btn btn--primary btn--sm"
                        :disabled="resolvingOpsApprovalId === approval.id"
                        :data-testid="`ops-approve-${approval.id}`"
                        @click="
                          handleResolveOpsApproval(approval.id, 'approved')
                        "
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        class="btn btn--secondary btn--sm"
                        :disabled="resolvingOpsApprovalId === approval.id"
                        :data-testid="`ops-revision-${approval.id}`"
                        @click="
                          handleResolveOpsApproval(
                            approval.id,
                            'revision_requested',
                          )
                        "
                      >
                        Request Revision
                      </button>
                      <button
                        type="button"
                        class="btn btn--ghost btn--sm"
                        :disabled="resolvingOpsApprovalId === approval.id"
                        :data-testid="`ops-reject-${approval.id}`"
                        @click="
                          handleResolveOpsApproval(approval.id, 'rejected')
                        "
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                </article>
              </div>
              <button
                v-if="opsApprovalsHasMore"
                type="button"
                class="btn btn--secondary btn--sm"
                :disabled="loadingMoreOpsApprovals"
                data-testid="ops-load-more-approvals"
                @click="loadMoreOpsApprovals"
              >
                {{
                  loadingMoreOpsApprovals
                    ? 'Loading...'
                    : 'Load more pending approvals'
                }}
              </button>
            </div>

            <div class="nido-ops-panel">
              <h3>Recent Durable Runs ({{ opsRuns.length }})</h3>
              <p v-if="opsRuns.length === 0" class="empty-copy">
                No persisted agent runs yet.
              </p>
              <div v-else class="ops-run-list" data-testid="ops-runs-list">
                <article
                  v-for="run in opsRuns"
                  :key="run.id"
                  class="ops-card"
                  :data-testid="`ops-run-${run.id}`"
                >
                  <header class="ops-card__header">
                    <span class="badge" :class="statusBadgeClass(run.status)">
                      {{ run.status }}
                    </span>
                    <code>{{ run.workflowId || run.agentKey }}</code>
                    <span v-if="run.missionKey" class="ops-mission-tag">
                      {{ run.missionKey }}
                    </span>
                  </header>
                  <p class="ops-card__summary">
                    {{ latestOpsEventMessage(run) }}
                  </p>
                  <p class="ops-card__meta">
                    Created {{ formatTimestamp(run.createdAt) }}
                  </p>
                  <p
                    v-if="formatOpsRunUsageSummary(run.usageTotals)"
                    class="ops-card__meta"
                    :data-testid="`ops-run-usage-${run.id}`"
                  >
                    {{ formatOpsRunUsageSummary(run.usageTotals) }}
                  </p>
                </article>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- TAB 2: DECISION CENTER (Human-in-the-Loop Action Items Queue) -->
      <section
        v-if="activeTab === 'attention'"
        aria-labelledby="decision-center-heading"
        class="supervisor-section"
      >
        <div class="section-header">
          <div>
            <h2 id="decision-center-heading">
              Human-in-the-Loop Decision Center
            </h2>
            <p class="section-subtitle">
              Approve or reject Firenze newsletter drafts and resolve Venezia
              poster candidates &amp; probable duplicate conflicts.
            </p>
          </div>
        </div>

        <div
          v-if="pendingActionItems.length === 0"
          class="empty-state"
          data-testid="empty-action-items"
        >
          <h3>All Human-in-the-Loop Gates Clear</h3>
          <p>
            No newsletter drafts or extracted poster candidates are currently
            waiting for operator intervention.
          </p>
        </div>

        <div v-else class="action-queue">
          <article
            v-for="item in pendingActionItems"
            :key="item.id"
            class="action-card"
            :data-testid="`action-item-${item.id}`"
          >
            <header class="action-card__header">
              <div>
                <div class="action-card__badges">
                  <span class="city-pill">{{ item.agentName }}</span>
                  <span
                    class="priority-pill"
                    :class="`priority-pill--${item.priority}`"
                  >
                    {{ item.priority.toUpperCase() }} PRIORITY
                  </span>
                  <span class="age-pill">{{ item.ageMinutes }}m ago</span>
                </div>
                <h3 class="action-card__title">{{ item.title }}</h3>
                <p class="action-card__summary">{{ item.summary }}</p>
              </div>
            </header>

            <!-- Firenze Newsletter Draft Confirmation Gate -->
            <div
              v-if="item.newsletterDraft"
              class="draft-preview-box"
              data-testid="firenze-draft-gate"
            >
              <div class="draft-preview-box__meta">
                <span>
                  <strong>Edition:</strong>
                  {{ item.newsletterDraft.dateRangeLabel }}
                </span>
                <span>
                  <strong>Approved Shows Included:</strong>
                  {{ item.newsletterDraft.concertsCount }}
                </span>
                <span> <strong>Target:</strong> Beehiiv Draft API v2 </span>
              </div>
              <div class="draft-preview-box__code">
                <code>{{ item.newsletterDraft.htmlPreview }}</code>
              </div>

              <div class="action-card__controls">
                <input
                  v-model="rejectFeedbackMap[item.id]"
                  type="text"
                  class="feedback-input"
                  placeholder="Optional editorial feedback or revision note…"
                  :aria-label="`Editorial feedback for ${item.title}`"
                />
                <div class="button-row">
                  <button
                    type="button"
                    class="btn btn--primary"
                    :disabled="resolvingItemId === item.id"
                    :data-testid="`approve-draft-${item.id}`"
                    @click="handleResolveAction(item, 'approve_beehiiv_draft')"
                  >
                    Approve &amp; Stage to Beehiiv
                  </button>
                  <button
                    type="button"
                    class="btn btn--danger"
                    :disabled="resolvingItemId === item.id"
                    :data-testid="`reject-draft-${item.id}`"
                    @click="handleResolveAction(item, 'reject_with_feedback')"
                  >
                    Reject with Feedback
                  </button>
                </div>
              </div>
            </div>

            <!-- Venezia Poster Extraction & Duplicate Conflict Resolver -->
            <div
              v-if="item.extractedData"
              class="comparison-grid"
              data-testid="venezia-conflict-resolver"
            >
              <div class="comparison-col">
                <h4>Venezia Extracted Candidate</h4>
                <dl class="meta-list">
                  <div>
                    <dt>Title</dt>
                    <dd>{{ item.extractedData.title }}</dd>
                  </div>
                  <div>
                    <dt>Date &amp; Time</dt>
                    <dd>
                      {{ item.extractedData.date }} at
                      {{ item.extractedData.time }}
                    </dd>
                  </div>
                  <div>
                    <dt>Venue</dt>
                    <dd>
                      {{ item.extractedData.venueName }}
                      <span v-if="item.extractedData.city">
                        ({{ item.extractedData.city }},
                        {{ item.extractedData.state || 'NC' }})
                      </span>
                    </dd>
                  </div>
                  <div>
                    <dt>Lineup</dt>
                    <dd>
                      {{
                        item.extractedData.bandNames.length
                          ? item.extractedData.bandNames.join(', ')
                          : 'Headliner in title'
                      }}
                    </dd>
                  </div>
                  <div>
                    <dt>Model &amp; Confidence</dt>
                    <dd>
                      <code>{{
                        item.extractedData.modelName || 'gemini-3.8-flash'
                      }}</code>
                      <span v-if="item.extractedData.confidence">
                        ({{ Math.round(item.extractedData.confidence * 100) }}%)
                      </span>
                    </dd>
                  </div>
                </dl>
              </div>

              <div
                v-if="item.probableDuplicates?.length"
                class="comparison-col comparison-col--duplicate"
              >
                <h4>Probable Catalog Match in PostgreSQL</h4>
                <div
                  v-for="dup in item.probableDuplicates"
                  :key="dup.id"
                  class="duplicate-match-item"
                >
                  <strong>{{ dup.title }}</strong>
                  <span>Venue: {{ dup.venueName || 'Matched Venue' }}</span>
                  <span>Starts: {{ formatTimestamp(dup.startsAt) }}</span>
                  <code v-if="showTechnicalIds">ID: {{ dup.id }}</code>
                </div>
              </div>

              <div class="action-card__controls comparison-controls">
                <input
                  v-model="rejectFeedbackMap[item.id]"
                  type="text"
                  class="feedback-input"
                  placeholder="Optional review notes or rejection reason…"
                  :aria-label="`Review notes for ${item.title}`"
                />
                <div class="button-row">
                  <button
                    v-if="item.supportedActions.includes('publish')"
                    type="button"
                    class="btn btn--primary"
                    :disabled="resolvingItemId === item.id"
                    :data-testid="`publish-candidate-${item.id}`"
                    @click="handleResolveAction(item, 'publish')"
                  >
                    Approve &amp; Publish
                  </button>
                  <button
                    v-if="item.supportedActions.includes('link')"
                    type="button"
                    class="btn btn--secondary"
                    :disabled="resolvingItemId === item.id"
                    :data-testid="`link-candidate-${item.id}`"
                    @click="handleResolveAction(item, 'link')"
                  >
                    Link to Existing
                  </button>
                  <button
                    v-if="item.supportedActions.includes('merge')"
                    type="button"
                    class="btn btn--primary"
                    :disabled="resolvingItemId === item.id"
                    :data-testid="`merge-candidate-${item.id}`"
                    @click="handleResolveAction(item, 'merge')"
                  >
                    Merge into Existing
                  </button>
                  <button
                    v-if="item.supportedActions.includes('publish_separately')"
                    type="button"
                    class="btn btn--ghost"
                    :disabled="resolvingItemId === item.id"
                    :data-testid="`publish-sep-${item.id}`"
                    @click="handleResolveAction(item, 'publish_separately')"
                  >
                    Publish Separately
                  </button>
                  <button
                    type="button"
                    class="btn btn--danger"
                    :disabled="resolvingItemId === item.id"
                    :data-testid="`reject-candidate-${item.id}`"
                    @click="handleResolveAction(item, 'reject')"
                  >
                    Reject
                  </button>
                </div>
              </div>
            </div>

            <!-- Frankfurt Autonomous Mission PR Confirmation Gate -->
            <div
              v-if="item.missionPr"
              class="pr-decision-box draft-preview-box"
              data-testid="frankfurt-pr-gate"
            >
              <div class="draft-preview-box__meta">
                <span>
                  <strong>Target Issue:</strong>
                  #{{ item.missionPr.issueNumber }} —
                  {{ item.missionPr.issueTitle }}
                </span>
                <span>
                  <strong>Branch:</strong>
                  <code>{{ item.missionPr.branchName }}</code>
                </span>
                <span v-if="item.missionPr.prUrl" class="pr-url-item">
                  <strong>Pull Request:</strong>
                  <a
                    :href="item.missionPr.prUrl"
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {{ item.missionPr.prUrl }}
                  </a>
                  <button
                    type="button"
                    class="btn btn--secondary btn--xs copy-inline-btn"
                    data-testid="copy-pr-link-btn"
                    @click="copyPrLinkToClipboard(item.missionPr.prUrl)"
                  >
                    {{ copiedPrUrl ? '✅ Copied!' : '📋 Copy Link' }}
                  </button>
                </span>
              </div>

              <div class="draft-preview-box__code">
                <div class="pr-summary-text">{{ item.missionPr.summary }}</div>
                <div v-if="item.missionPr.rubric" class="pr-rubric-summary">
                  <div class="rubric-title">
                    Staff Architect Review Gate (GEAR Level 2):
                  </div>
                  <ul class="rubric-list">
                    <li
                      v-for="(opt, idx) in item.missionPr.rubric.optimizations"
                      :key="idx"
                    >
                      🟢 {{ opt }}
                    </li>
                    <li v-if="item.missionPr.rubric.concern">
                      ⚠️ {{ item.missionPr.rubric.concern }}
                    </li>
                  </ul>
                </div>
                <div v-if="item.missionPr.diffStat" class="pr-diff-stat">
                  <code>{{ item.missionPr.diffStat }}</code>
                </div>
              </div>

              <div class="action-card__controls">
                <input
                  v-model="rejectFeedbackMap[item.id]"
                  type="text"
                  class="feedback-input"
                  placeholder="Optional review feedback or change request notes…"
                  :aria-label="`Review feedback for ${item.title}`"
                />
                <div class="button-row">
                  <button
                    type="button"
                    class="btn btn--primary"
                    :disabled="resolvingItemId === item.id"
                    :data-testid="`approve-pr-${item.id}`"
                    @click="handleResolveAction(item, 'approve_pr')"
                  >
                    1-Click Approve PR
                  </button>
                  <button
                    type="button"
                    class="btn btn--danger"
                    :disabled="resolvingItemId === item.id"
                    :data-testid="`reject-pr-${item.id}`"
                    @click="handleResolveAction(item, 'reject_with_feedback')"
                  >
                    Request Changes / Reject
                  </button>
                </div>
              </div>
            </div>
          </article>
        </div>
      </section>

      <!-- TAB 3: ACTIVITY & RUNS -->
      <section
        v-if="activeTab === 'activity'"
        aria-labelledby="activity-heading"
        class="supervisor-section"
      >
        <div class="section-header">
          <div>
            <h2 id="activity-heading">Recent Agent Executions</h2>
            <p class="section-subtitle">
              Sanitized execution history from PostgreSQL
              <code>agent_sessions</code> and <code>ingestion_jobs</code>.
            </p>
          </div>

          <div class="filter-bar">
            <label>
              <span>Agent:</span>
              <select
                v-model="filterAgentKey"
                data-testid="filter-agent-select"
              >
                <option value="all">All agents</option>
                <option
                  v-for="agent in agents"
                  :key="agent.key"
                  :value="agent.key"
                >
                  {{ agent.name }}
                </option>
              </select>
            </label>

            <label>
              <span>Status:</span>
              <select
                v-model="filterRunStatus"
                data-testid="filter-status-select"
              >
                <option value="all">All statuses</option>
                <option value="running">Running</option>
                <option value="waiting_for_approval">
                  Waiting for approval
                </option>
                <option value="succeeded">Succeeded</option>
                <option value="failed">Failed</option>
              </select>
            </label>
          </div>
        </div>

        <div v-if="filteredRuns.length === 0" class="empty-state">
          <h3>No Matching Agent Runs</h3>
          <p>
            Try adjusting the agent or status filter, or load demo fixtures.
          </p>
        </div>

        <div v-else class="runs-table-wrapper">
          <table class="runs-table" data-testid="runs-table">
            <thead>
              <tr>
                <th>Agent</th>
                <th>Workflow &amp; Summary</th>
                <th>Status</th>
                <th>Duration</th>
                <th>Calls / Tokens</th>
                <th>Started</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              <tr
                v-for="run in filteredRuns"
                :key="run.id"
                :data-testid="`run-row-${run.id}`"
              >
                <td>
                  <strong>{{ run.agentName }}</strong>
                  <div class="muted-small">
                    <code>{{ run.model }}</code>
                  </div>
                </td>
                <td>
                  <div class="run-title">{{ run.title }}</div>
                  <div class="muted-small">{{ run.outputSummary }}</div>
                </td>
                <td>
                  <span
                    class="status-badge"
                    :class="statusBadgeClass(run.status)"
                  >
                    {{ run.status.replace(/_/g, ' ') }}
                  </span>
                </td>
                <td>{{ formatDuration(run.durationMs) }}</td>
                <td>
                  <div>
                    {{ run.modelCalls }} model / {{ run.toolCalls }} tools
                  </div>
                  <div v-if="run.estimatedCostUsd !== null" class="muted-small">
                    ${{ run.estimatedCostUsd.toFixed(4) }}
                  </div>
                  <div
                    v-if="formatRunCacheLabel(run)"
                    class="muted-small"
                    :data-testid="`run-cache-${run.id}`"
                  >
                    {{ formatRunCacheLabel(run) }}
                  </div>
                </td>
                <td>{{ formatTimestamp(run.startedAt) }}</td>
                <td>
                  <button
                    type="button"
                    class="btn btn--secondary btn--sm"
                    :data-testid="`open-run-${run.id}`"
                    @click="openRunInspector(run)"
                  >
                    Inspect Timeline
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <!-- TAB 4: FRANKFURT MISSIONS -->
      <section
        v-if="activeTab === 'missions'"
        aria-labelledby="missions-heading"
        class="supervisor-section"
      >
        <div class="section-header">
          <div>
            <h2 id="missions-heading">
              Frankfurt Mission Outcomes &amp; Evidence
            </h2>
            <p class="section-subtitle">
              Tracks multi-slice outcomes across GitHub issues, pull requests,
              and verified runtime evidence.
            </p>
          </div>
        </div>

        <div class="missions-list">
          <article
            v-for="mission in missions"
            :key="mission.missionKey"
            class="mission-card"
            :data-testid="`mission-card-${mission.missionKey}`"
          >
            <header class="mission-card__header">
              <div>
                <span class="city-pill">{{ mission.missionKey }}</span>
                <span class="muted-small">
                  Coordinator: <strong>{{ mission.coordinator }}</strong> ·
                  Contracts:
                  <strong>{{ mission.integrationSpecialist }}</strong>
                </span>
                <h3>{{ mission.title }}</h3>
              </div>
              <span
                class="status-badge"
                :class="
                  mission.status === 'completed'
                    ? 'badge--succeeded'
                    : 'badge--waiting'
                "
              >
                {{ mission.status.replace(/_/g, ' ') }} ({{
                  mission.completedSlices
                }}/{{ mission.totalSlices }} slices)
              </span>
            </header>

            <p>{{ mission.summary }}</p>

            <div v-if="mission.blocker" class="mission-blocker">
              <strong>Active Blocker:</strong> {{ mission.blocker }}
            </div>

            <div class="mission-evidence-grid">
              <div>
                <h4>Acceptance Evidence</h4>
                <ul class="evidence-list">
                  <li v-for="(ev, idx) in mission.evidence" :key="idx">
                    <span aria-hidden="true">{{
                      ev.verified ? '✓' : '○'
                    }}</span>
                    <div>
                      <strong>{{ ev.label }}</strong>
                      <div class="muted-small">{{ ev.detail }}</div>
                    </div>
                  </li>
                </ul>
              </div>

              <div>
                <h4>Linked Issues &amp; PRs</h4>
                <ul class="links-list">
                  <li v-for="iss in mission.linkedIssues" :key="iss.number">
                    <a
                      :href="iss.url"
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      Issue #{{ iss.number }}: {{ iss.title }}
                    </a>
                    <span class="muted-small">({{ iss.state }})</span>
                  </li>
                  <li v-for="pr in mission.linkedPrs" :key="pr.number">
                    <a :href="pr.url" target="_blank" rel="noopener noreferrer">
                      PR #{{ pr.number }}: {{ pr.title }}
                    </a>
                    <span class="muted-small">({{ pr.state }})</span>
                  </li>
                </ul>
              </div>
            </div>

            <footer class="mission-card__footer">
              <strong>Next Step:</strong> {{ mission.nextStep }}
            </footer>
          </article>
        </div>
      </section>

      <!-- GLASS BOX INSPECTOR DRAWER (Run Timeline, Tool Payloads & Bounded Steering) -->
      <aside
        v-if="selectedRun || selectedAgentForDrawer"
        class="inspector-drawer-backdrop"
        data-testid="inspector-drawer"
        @click.self="closeInspector"
      >
        <div
          class="inspector-drawer"
          role="dialog"
          aria-modal="true"
          aria-labelledby="inspector-drawer-title"
        >
          <header class="inspector-drawer__header">
            <div>
              <span class="city-pill">
                {{
                  selectedAgentForDrawer?.name ||
                  selectedRun?.agentName ||
                  'Agent'
                }}
              </span>
              <h2 id="inspector-drawer-title">
                {{
                  selectedRun?.title ||
                  selectedAgentForDrawer?.role ||
                  'Execution Inspector'
                }}
              </h2>
            </div>
            <button
              type="button"
              class="btn btn--ghost btn--sm"
              data-testid="close-inspector-btn"
              @click="closeInspector"
            >
              Close ✕
            </button>
          </header>

          <div class="inspector-drawer__body">
            <!-- Run Summary Metadata -->
            <div v-if="selectedRun" class="inspector-meta-grid">
              <div>
                <span class="muted-small">Status</span>
                <div>
                  <strong>{{ selectedRun.status }}</strong>
                </div>
              </div>
              <div>
                <span class="muted-small">Model</span>
                <div>
                  <code>{{ selectedRun.model }}</code>
                </div>
              </div>
              <div>
                <span class="muted-small">Duration</span>
                <div>
                  <strong>{{ formatDuration(selectedRun.durationMs) }}</strong>
                </div>
              </div>
              <div>
                <span class="muted-small">Measured Cost</span>
                <div>
                  <strong>
                    {{
                      selectedRun.estimatedCostUsd !== null
                        ? `$${selectedRun.estimatedCostUsd.toFixed(4)}`
                        : 'Unavailable'
                    }}
                  </strong>
                </div>
              </div>
              <div>
                <span class="muted-small">Prompt Cache</span>
                <div>
                  <strong data-testid="inspector-cache-telemetry">
                    {{ formatRunCacheLabel(selectedRun) || 'Unavailable' }}
                  </strong>
                </div>
              </div>
            </div>

            <!-- Ordered Event & Tool Call Timeline -->
            <h3>Structured Event &amp; Tool Timeline</h3>
            <p class="muted-small">
              Sanitized execution steps. Secret tokens, private prompts, and raw
              chain-of-thought are automatically redacted.
            </p>

            <ol
              v-if="selectedRun?.events?.length"
              class="trace-timeline"
              data-testid="trace-timeline"
            >
              <li
                v-for="evt in selectedRun.events"
                :key="evt.id"
                class="trace-step"
                :class="`trace-step--${evt.type}`"
              >
                <div class="trace-step__header">
                  <span class="trace-step__seq">#{{ evt.sequence }}</span>
                  <strong>{{ evt.title }}</strong>
                  <span v-if="evt.latencyMs" class="muted-small">
                    {{ evt.latencyMs }}ms
                  </span>
                  <span v-if="evt.httpStatus" class="muted-small">
                    HTTP {{ evt.httpStatus }}
                  </span>
                </div>
                <p class="trace-step__summary">{{ evt.summary }}</p>

                <details
                  v-if="evt.arguments && Object.keys(evt.arguments).length"
                  class="payload-details"
                >
                  <summary>Inspect Validated Tool Arguments</summary>
                  <pre><code>{{ JSON.stringify(evt.arguments, null, 2) }}</code></pre>
                </details>

                <details
                  v-if="evt.response && Object.keys(evt.response).length"
                  class="payload-details"
                >
                  <summary>Inspect Sanitized Tool Response</summary>
                  <pre><code>{{ JSON.stringify(evt.response, null, 2) }}</code></pre>
                </details>
              </li>
            </ol>

            <div v-else class="empty-state">
              <p>
                No active run selected for this agent. Choose a run in the
                Activity tab or load Demo Walkthrough fixtures.
              </p>
            </div>

            <!-- Operator Steering Note Box -->
            <div class="steering-box">
              <h4>Record Operator Steering Directive</h4>
              <p class="muted-small">
                Persists a sanitized steering note to
                <code>agent_memories</code> for this agent’s next reasoning or
                curation cycle.
              </p>
              <div class="steering-box__row">
                <input
                  v-model="steeringInput"
                  type="text"
                  class="feedback-input"
                  placeholder="e.g., Prioritize independent Durham venues in next curation…"
                  data-testid="steering-input"
                />
                <button
                  type="button"
                  class="btn btn--secondary"
                  :disabled="steeringSubmitting || !steeringInput.trim()"
                  data-testid="send-steering-btn"
                  @click="handleSendSteering"
                >
                  {{ steeringSubmitting ? 'Saving…' : 'Save Directive' }}
                </button>
              </div>
            </div>
          </div>
        </div>
      </aside>
    </template>
  </section>
</template>

<style scoped>
.supervisor-page {
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
}

.supervisor-header {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: 1rem;
  padding: 1.5rem;
  background: var(--surface, #ffffff);
  border: 1px solid var(--border, #e5e7eb);
  border-radius: 14px;
  box-shadow: var(--shadow, 0 10px 30px rgba(31, 41, 51, 0.08));
}

.supervisor-eyebrow {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  margin-bottom: 0.5rem;
}

.env-pill,
.freshness-pill,
.fixture-pill,
.city-pill,
.readiness-pill,
.priority-pill,
.age-pill {
  display: inline-flex;
  align-items: center;
  padding: 0.2rem 0.6rem;
  border-radius: 999px;
  font-size: 0.76rem;
  font-weight: 700;
  letter-spacing: 0.02em;
}

.env-pill {
  background: #eef2ff;
  color: #3730a3;
}

.freshness-pill--fresh {
  background: #ecfdf5;
  color: #065f46;
}

.freshness-pill--partial,
.freshness-pill--degraded {
  background: #fffbeb;
  color: #92400e;
}

.fixture-pill {
  background: #fef3c7;
  color: #92400e;
}

.supervisor-title {
  margin: 0 0 0.35rem;
  font-size: 1.65rem;
  font-weight: 800;
}

.supervisor-subtitle {
  margin: 0;
  color: var(--text-muted, #5f6b76);
  max-width: 68ch;
  line-height: 1.45;
}

.supervisor-header__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.6rem;
}

.kpi-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 1rem;
}

.kpi-card {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  padding: 1.15rem 1.25rem;
  background: var(--surface, #ffffff);
  border: 1px solid var(--border, #e5e7eb);
  border-radius: 12px;
}

.kpi-card--highlight {
  border-color: #f59e0b;
  background: #fffbeb;
}

.kpi-card__label {
  font-size: 0.82rem;
  font-weight: 600;
  color: var(--text-muted, #5f6b76);
}

.kpi-card__value {
  font-size: 1.8rem;
  font-weight: 800;
  line-height: 1.1;
}

.kpi-card__meta {
  font-size: 0.8rem;
  color: var(--text-muted, #5f6b76);
}

.supervisor-tabs {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  border-bottom: 1px solid var(--border, #e5e7eb);
  padding-bottom: 0.5rem;
}

.supervisor-tab {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  padding: 0.55rem 1rem;
  border: 1px solid transparent;
  border-radius: 8px;
  background: transparent;
  color: var(--text-muted, #5f6b76);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}

.supervisor-tab--active {
  background: var(--surface, #ffffff);
  border-color: var(--border, #e5e7eb);
  color: var(--text, #1f2933);
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.04);
}

.tab-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 1.35rem;
  height: 1.35rem;
  padding: 0 0.35rem;
  border-radius: 999px;
  background: var(--accent, #f05537);
  color: #ffffff;
  font-size: 0.75rem;
  font-weight: 700;
}

.section-header {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 1rem;
  margin-bottom: 1rem;
}

.section-header h2 {
  margin: 0 0 0.25rem;
  font-size: 1.25rem;
}

.section-subtitle {
  margin: 0;
  color: var(--text-muted, #5f6b76);
  font-size: 0.92rem;
}

.agent-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
  gap: 1rem;
}

.agent-card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 0.85rem;
  padding: 1.25rem;
  background: var(--surface, #ffffff);
  border: 1px solid var(--border, #e5e7eb);
  border-radius: 12px;
}

.agent-card__header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 0.75rem;
}

.agent-card__badges {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
  margin-bottom: 0.35rem;
}

.city-pill {
  background: #f3f4f6;
  color: #111827;
}

.readiness--runtime {
  background: #d1fae5;
  color: #065f46;
}

.readiness--partial {
  background: #e0f2fe;
  color: #075985;
}

.readiness--role {
  background: #f3e8ff;
  color: #6b21a8;
}

.agent-card__title {
  margin: 0;
  font-size: 1.15rem;
}

.agent-card__role {
  margin: 0.15rem 0 0;
  font-size: 0.85rem;
  font-weight: 600;
  color: var(--text-muted, #5f6b76);
}

.agent-card__responsibility {
  margin: 0;
  font-size: 0.9rem;
  line-height: 1.45;
  color: var(--text, #1f2933);
}

.status-badge {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.25rem 0.65rem;
  border-radius: 999px;
  font-size: 0.74rem;
  font-weight: 700;
  white-space: nowrap;
}

.status-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: currentColor;
}

.badge--running {
  background: #d1fae5;
  color: #065f46;
}

.badge--waiting {
  background: #fef3c7;
  color: #92400e;
}

.badge--error {
  background: #fee2e2;
  color: #991b1b;
}

.badge--succeeded {
  background: #dcfce7;
  color: #166534;
}

.badge--idle {
  background: #f3f4f6;
  color: #4b5563;
}

.active-task-box {
  padding: 0.75rem;
  border-radius: 8px;
  background: #fffbeb;
  border: 1px solid #fde68a;
  font-size: 0.85rem;
}

.active-task-box__top {
  display: flex;
  justify-content: space-between;
  gap: 0.5rem;
  margin-bottom: 0.25rem;
}

.delegation-tag {
  font-size: 0.75rem;
  font-weight: 600;
  color: #92400e;
}

.active-task-box__step {
  margin: 0 0 0.4rem;
  color: #78350f;
}

.active-task-box__metrics {
  display: flex;
  flex-wrap: wrap;
  gap: 0.65rem;
  font-size: 0.76rem;
  color: #92400e;
}

.outcome-box {
  padding: 0.65rem 0.75rem;
  border-radius: 8px;
  background: var(--surface-soft, #fbfbfa);
  border: 1px solid var(--border, #e5e7eb);
  font-size: 0.83rem;
}

.outcome-box__label {
  display: block;
  font-size: 0.74rem;
  font-weight: 600;
  color: var(--text-muted, #5f6b76);
  margin-bottom: 0.2rem;
}

.outcome-box__summary {
  margin: 0;
}

.technical-meta {
  padding: 0.6rem;
  border-radius: 8px;
  background: #f8fafc;
  font-size: 0.78rem;
  display: grid;
  gap: 0.2rem;
}

.agent-card__footer {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 0.5rem;
  padding-top: 0.5rem;
  border-top: 1px solid var(--border, #e5e7eb);
}

.action-queue {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.action-card {
  padding: 1.25rem;
  background: var(--surface, #ffffff);
  border: 1px solid var(--border, #e5e7eb);
  border-radius: 12px;
}

.action-card__badges {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
  margin-bottom: 0.4rem;
}

.priority-pill--high {
  background: #fee2e2;
  color: #991b1b;
}

.priority-pill--medium {
  background: #fef3c7;
  color: #92400e;
}

.age-pill {
  background: #f3f4f6;
  color: #374151;
}

.draft-preview-box,
.comparison-grid {
  margin-top: 1rem;
  padding: 1rem;
  border-radius: 10px;
  background: var(--surface-soft, #fbfbfa);
  border: 1px solid var(--border, #e5e7eb);
}

.draft-preview-box__meta {
  display: flex;
  flex-wrap: wrap;
  gap: 1rem;
  font-size: 0.85rem;
  margin-bottom: 0.75rem;
}

.draft-preview-box__code {
  padding: 0.75rem;
  background: #ffffff;
  border: 1px solid var(--border, #e5e7eb);
  border-radius: 8px;
  font-size: 0.82rem;
  overflow-x: auto;
  margin-bottom: 0.85rem;
}

.pr-summary-text {
  font-weight: 500;
  margin-bottom: 0.5rem;
  color: var(--text, #1f2933);
}

.pr-rubric-summary {
  margin: 0.5rem 0;
  padding: 0.5rem 0.75rem;
  background: #f8fafc;
  border-radius: 6px;
  border-left: 3px solid #3b82f6;
}

.rubric-title {
  font-weight: 700;
  font-size: 0.8rem;
  margin-bottom: 0.25rem;
  color: #1e3a8a;
}

.rubric-list {
  margin: 0;
  padding-left: 1.2rem;
  font-size: 0.82rem;
  line-height: 1.4;
}

.pr-diff-stat {
  margin-top: 0.5rem;
  padding: 0.4rem 0.6rem;
  background: #1e293b;
  color: #f1f5f9;
  border-radius: 6px;
  font-size: 0.78rem;
}

.comparison-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: 1rem;
}

.comparison-controls {
  grid-column: 1 / -1;
}

.meta-list {
  display: grid;
  gap: 0.45rem;
  margin: 0;
  font-size: 0.86rem;
}

.meta-list dt {
  font-size: 0.75rem;
  font-weight: 700;
  color: var(--text-muted, #5f6b76);
}

.meta-list dd {
  margin: 0;
}

.duplicate-match-item {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  padding: 0.75rem;
  background: #fffbeb;
  border: 1px solid #fcd34d;
  border-radius: 8px;
  font-size: 0.85rem;
}

.action-card__controls {
  display: flex;
  flex-direction: column;
  gap: 0.65rem;
}

.feedback-input {
  width: 100%;
  padding: 0.55rem 0.75rem;
  border: 1px solid var(--border, #e5e7eb);
  border-radius: 8px;
  font: inherit;
  font-size: 0.9rem;
  box-sizing: border-box;
}

.button-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0.55rem 0.95rem;
  border-radius: 8px;
  border: 1px solid transparent;
  font: inherit;
  font-size: 0.88rem;
  font-weight: 600;
  text-decoration: none;
  cursor: pointer;
}

.btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.btn--sm {
  padding: 0.4rem 0.75rem;
  font-size: 0.82rem;
}

.btn--xs {
  padding: 0.2rem 0.55rem;
  font-size: 0.75rem;
}

.btn--primary {
  background: var(--accent, #f05537);
  color: #ffffff;
}

.btn--secondary {
  background: #1f2933;
  color: #ffffff;
}

.btn--ghost {
  background: #ffffff;
  border-color: var(--border, #e5e7eb);
  color: var(--text, #1f2933);
}

.btn--danger {
  background: #fee2e2;
  color: #991b1b;
}

.runs-table-wrapper {
  overflow-x: auto;
  background: var(--surface, #ffffff);
  border: 1px solid var(--border, #e5e7eb);
  border-radius: 12px;
}

.runs-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.88rem;
}

.runs-table th,
.runs-table td {
  padding: 0.85rem 1rem;
  text-align: left;
  border-bottom: 1px solid var(--border, #e5e7eb);
}

.muted-small {
  font-size: 0.78rem;
  color: var(--text-muted, #5f6b76);
}

.missions-list {
  display: grid;
  gap: 1rem;
}

.mission-card {
  padding: 1.25rem;
  background: var(--surface, #ffffff);
  border: 1px solid var(--border, #e5e7eb);
  border-radius: 12px;
}

.mission-card__header {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: 0.75rem;
}

.mission-evidence-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: 1rem;
  margin: 1rem 0;
}

.evidence-list,
.links-list {
  margin: 0;
  padding-left: 1.1rem;
  display: grid;
  gap: 0.45rem;
  font-size: 0.86rem;
}

.banner {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 1rem;
  padding: 0.85rem 1rem;
  border-radius: 10px;
  font-size: 0.9rem;
}

.banner--info {
  background: #eff6ff;
  border: 1px solid #bfdbfe;
  color: #1e40af;
}

.banner--success {
  background: #ecfdf5;
  border: 1px solid #a7f3d0;
  color: #065f46;
}

.banner--error {
  background: #fef2f2;
  border: 1px solid #fecaca;
  color: #991b1b;
}

.empty-state {
  padding: 2rem;
  text-align: center;
  background: var(--surface, #ffffff);
  border: 1px dashed var(--border, #e5e7eb);
  border-radius: 12px;
}

.inspector-drawer-backdrop {
  position: fixed;
  inset: 0;
  z-index: 80;
  background: rgba(17, 24, 39, 0.48);
  display: flex;
  justify-content: flex-end;
}

.inspector-drawer {
  width: min(620px, 100vw);
  height: 100%;
  background: var(--surface, #ffffff);
  display: flex;
  flex-direction: column;
  box-shadow: -8px 0 30px rgba(0, 0, 0, 0.15);
}

.inspector-drawer__header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 1rem;
  padding: 1.25rem;
  border-bottom: 1px solid var(--border, #e5e7eb);
}

.inspector-drawer__body {
  padding: 1.25rem;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.inspector-meta-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.75rem;
  padding: 0.85rem;
  border-radius: 10px;
  background: var(--surface-soft, #fbfbfa);
  border: 1px solid var(--border, #e5e7eb);
}

.trace-timeline {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.trace-step {
  padding: 0.85rem;
  border-radius: 10px;
  border: 1px solid var(--border, #e5e7eb);
  background: #ffffff;
}

.trace-step__header {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  margin-bottom: 0.3rem;
}

.trace-step__seq {
  font-size: 0.75rem;
  font-weight: 700;
  color: var(--text-muted, #5f6b76);
}

.payload-details pre {
  margin: 0.5rem 0 0;
  padding: 0.65rem;
  background: #111827;
  color: #f9fafb;
  border-radius: 6px;
  font-size: 0.78rem;
  overflow-x: auto;
}

.steering-box {
  padding: 1rem;
  border-radius: 10px;
  background: var(--surface-soft, #fbfbfa);
  border: 1px solid var(--border, #e5e7eb);
}

.steering-box__row {
  display: flex;
  gap: 0.5rem;
  margin-top: 0.5rem;
}

/* Featured RDU Engineering & Build Station */
.rdu-station-banner {
  margin-bottom: 2rem;
  padding: 1.5rem;
  border-radius: 14px;
  background: linear-gradient(180deg, #fff1f2 0%, #ffffff 32%);
  border: 1px solid #fecdd3;
  box-shadow: 0 4px 14px rgba(225, 29, 72, 0.05);
}

.rdu-station__header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 1rem;
  flex-wrap: wrap;
  margin-bottom: 1.25rem;
}

.rdu-station__identity {
  display: flex;
  align-items: center;
  gap: 0.85rem;
}

.rdu-city-pill {
  background: #e11d48;
  color: #ffffff;
  font-weight: 800;
  font-size: 0.85rem;
  padding: 0.25rem 0.65rem;
  border-radius: 6px;
  letter-spacing: 0.05em;
}

.rdu-station__title {
  font-size: 1.25rem;
  font-weight: 700;
  margin: 0;
  color: #111827;
}

.rdu-station__subtitle {
  font-size: 0.85rem;
  color: #4b5563;
  margin: 0.2rem 0 0;
}

.rdu-station__badges {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.rdu-station__active-task {
  padding: 1.2rem;
  border-radius: 10px;
  background: #fdf2f8;
  border: 1px solid #fbcfe8;
}

.rdu-station__staged-pr {
  padding: 1.2rem;
  border-radius: 10px;
  background: #f0fdf4;
  border: 1px solid #bbf7d0;
}

.rdu-station__task-header,
.rdu-station__pr-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 1rem;
  flex-wrap: wrap;
  margin-bottom: 0.75rem;
}

.rdu-station__tag {
  display: inline-block;
  font-size: 0.75rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: #9d174d;
  margin-bottom: 0.35rem;
}

.rdu-station__tag--staged {
  color: #166534;
}

.rdu-station__task-title {
  font-size: 1.05rem;
  font-weight: 600;
  margin: 0;
  color: #111827;
}

.rdu-station__metrics {
  display: flex;
  gap: 0.75rem;
  font-size: 0.82rem;
  color: #4b5563;
  align-items: center;
}

.rdu-station__step-box {
  margin-top: 0.75rem;
  padding: 0.65rem 0.85rem;
  background: #ffffff;
  border-radius: 6px;
  border: 1px solid #fce7f3;
  font-size: 0.85rem;
  color: #1f2937;
}

.rdu-station__pr-summary {
  font-size: 0.9rem;
  color: #374151;
  margin: 0.5rem 0 0.85rem;
  line-height: 1.45;
}

.rdu-station__diff-stat {
  margin-bottom: 1rem;
}

.rdu-station__diff-stat code {
  display: inline-block;
  padding: 0.4rem 0.65rem;
  background: #111827;
  color: #34d399;
  border-radius: 6px;
  font-size: 0.8rem;
  font-family: monospace;
}

.rdu-station__pr-actions {
  display: flex;
  align-items: center;
  gap: 0.65rem;
  flex-wrap: wrap;
}

.rdu-station__idle {
  padding: 1.15rem;
  border-radius: 10px;
  background: #f9fafb;
  border: 1px dashed #d1d5db;
}

.rdu-station__idle-content {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.rdu-idle-text {
  margin: 0;
  font-size: 0.88rem;
  color: #4b5563;
}

.rdu-idle-text code {
  background: #e5e7eb;
  padding: 0.15rem 0.35rem;
  border-radius: 4px;
  font-size: 0.82rem;
}

.rdu-station__cli-hint {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  margin-top: 0.65rem;
  flex-wrap: wrap;
}

.rdu-station__cli-hint code {
  padding: 0.35rem 0.65rem;
  background: #1e293b;
  color: #f8fafc;
  border-radius: 6px;
  font-family: monospace;
  font-size: 0.82rem;
}

.copy-pr-btn {
  font-weight: 600;
  cursor: pointer;
}

.copy-inline-btn {
  margin-left: 0.5rem;
}

.pr-url-item {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.35rem;
}

@media (max-width: 720px) {
  .supervisor-header {
    padding: 1rem;
  }

  .steering-box__row {
    flex-direction: column;
  }
}

.nido-ops-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
  gap: 1.25rem;
}

.nido-ops-panel {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.ops-approval-list,
.ops-run-list {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.ops-card {
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  padding: 0.9rem 1rem;
  background: #ffffff;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
}

.ops-card__header {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.ops-card__header h4 {
  margin: 0.25rem 0 0;
  font-size: 1rem;
}

.ops-card__summary {
  margin: 0;
  font-size: 0.9rem;
  color: #334155;
}

.ops-card__details {
  margin: 0;
  padding-left: 1.15rem;
  font-size: 0.85rem;
  color: #475569;
}

.ops-card__warnings {
  margin: 0;
  font-size: 0.85rem;
  color: #b45309;
}

.ops-card__meta {
  margin: 0;
  font-size: 0.8rem;
  color: #64748b;
}

.ops-card__actions {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin-top: 0.25rem;
}

.ops-note-input {
  width: 100%;
  padding: 0.45rem 0.6rem;
  border: 1px solid #cbd5e1;
  border-radius: 6px;
  font-size: 0.85rem;
}

.ops-card__buttons {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.ops-mission-tag {
  font-size: 0.75rem;
  font-weight: 600;
  color: #0369a1;
  background: #e0f2fe;
  padding: 0.15rem 0.45rem;
  border-radius: 999px;
}

.ops-error-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  margin-bottom: 1rem;
}

.ops-card__preview {
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  padding: 0.5rem 0.75rem;
  background: #f8fafc;
  font-size: 0.85rem;
}

.ops-card__preview summary {
  cursor: pointer;
  font-weight: 600;
  color: #1e293b;
}

.ops-card__preview-body {
  margin-top: 0.5rem;
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}

.ops-card__structure-list {
  margin: 0.25rem 0 0;
  padding-left: 1.25rem;
}

.ops-card__caption {
  margin: 0.25rem 0 0;
  padding: 0.5rem;
  background: #ffffff;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  white-space: pre-wrap;
  font-family: inherit;
  font-size: 0.85rem;
}
</style>
