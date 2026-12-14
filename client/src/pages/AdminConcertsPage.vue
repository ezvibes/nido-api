<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref } from 'vue';
import {
  CONCERT_TIME_ZONE,
  formatEasternDateTime,
  parseEasternDateTime,
} from '../../../src/common/concert-time';
import GenreCombobox from '../components/GenreCombobox.vue';
import { useAuth } from '../composables/useAuth';
import {
  approveAdminProposal,
  batchApproveProposals,
  createConcert,
  fetchAdminConcerts,
  fetchAdminProposals,
  fetchConcertGenres,
  fetchVenues,
  rejectAdminProposal,
  setBulkConcertApproval,
  setConcertApproval,
  updateAdminConcert,
  uploadConcertPoster,
  type AdminConcertCatalogStatus,
  type CatalogProposalItem,
  type CreateConcertPayload,
  type UpdateAdminConcertPayload,
  type VenueListItem,
} from '../composables/useApi';
import { evaluateConcertCompleteness } from '../utils/concert-completeness';
import { extractOrderedArtistNames } from '../utils/concert-presentation';
import { resolvePosterUrl, type ConcertApiItem } from '../types/concerts';

const { user } = useAuth();
const concerts = ref<ConcertApiItem[]>([]);
const venues = ref<VenueListItem[]>([]);
const genres = ref<string[]>([]);
const loading = ref(false);
const savingId = ref<string | null>(null);
const error = ref('');
const notice = ref('');
const search = ref('');
const catalogStatus = ref<AdminConcertCatalogStatus | 'all'>('active');
const featuredOnly = ref(false);
type DateRangeOption = 'all' | 'week' | 'month' | 'past_month';
type SortOption =
  | 'soonest'
  | 'latest'
  | 'recently_added'
  | 'featured'
  | 'top_picks';

const dateRange = ref<DateRangeOption>('all');
const sortOption = ref<SortOption>('soonest');
const page = ref(1);
const pageSize = 25;
const total = ref(0);
const editing = ref<ConcertApiItem | null>(null);
const archiveCandidate = ref<ConcertApiItem | null>(null);
const closeEditorButton = ref<HTMLButtonElement | null>(null);
const archiveCancelButton = ref<HTMLButtonElement | null>(null);
const editPosterFile = ref<File | null>(null);
const editPosterInput = ref<HTMLInputElement | null>(null);

// Create Concert Modal State
const isCreating = ref(false);
const closeCreateButton = ref<HTMLButtonElement | null>(null);
const isSavingNew = ref(false);
const createPosterFile = ref<File | null>(null);
const createPosterInput = ref<HTMLInputElement | null>(null);
const createForm = reactive({
  title: '',
  genre: '',
  startsAt: '',
  endsAt: '',
  venueId: '',
  description: '',
});

let editorTrigger: HTMLElement | null = null;
let createTrigger: HTMLElement | null = null;
let archiveTrigger: HTMLElement | null = null;
let latestLoadRequest = 0;
let initialEditLineup = '';

const form = reactive({
  title: '',
  lineup: '',
  genre: '',
  startsAt: '',
  endsAt: '',
  venueId: '',
  description: '',
  ticketUrl: '',
});

const statusOptions: Array<{
  value: AdminConcertCatalogStatus | 'all';
  label: string;
}> = [
  { value: 'active', label: 'Active' },
  { value: 'hidden', label: 'Hidden' },
  { value: 'archived', label: 'Archived' },
  { value: 'all', label: 'All' },
];

const approvalStatus = ref<'all' | 'approved' | 'pending'>('all');
const approvalOptions: Array<{
  value: 'all' | 'approved' | 'pending';
  label: string;
}> = [
  { value: 'all', label: 'All Approvals' },
  { value: 'approved', label: 'Approved' },
  { value: 'pending', label: 'Pending Review' },
];

const selectedConcertIds = ref<string[]>([]);
const isBulkSaving = ref(false);

const isAllSelected = computed(() => {
  return (
    concerts.value.length > 0 &&
    concerts.value.every((c) => selectedConcertIds.value.includes(c.id))
  );
});

const readyToApproveIds = computed(() => {
  return concerts.value
    .filter(
      (c) => !c.isAdminApproved && evaluateConcertCompleteness(c).isComplete,
    )
    .map((c) => c.id);
});

function toggleConcertSelection(id: string) {
  if (selectedConcertIds.value.includes(id)) {
    selectedConcertIds.value = selectedConcertIds.value.filter(
      (item) => item !== id,
    );
  } else {
    selectedConcertIds.value = [...selectedConcertIds.value, id];
  }
}

function toggleSelectAll() {
  if (isAllSelected.value) {
    selectedConcertIds.value = [];
  } else {
    selectedConcertIds.value = concerts.value.map((c) => c.id);
  }
}

function selectReadyOnly() {
  selectedConcertIds.value = [...readyToApproveIds.value];
}

async function selectApproval(value: 'all' | 'approved' | 'pending') {
  approvalStatus.value = value;
  selectedConcertIds.value = [];
  await applyFilters();
}

async function applyBulkApproval(approved = true) {
  if (selectedConcertIds.value.length === 0) return;
  isBulkSaving.value = true;
  error.value = '';
  notice.value = '';
  try {
    const authToken = await token();
    const result = await setBulkConcertApproval(
      authToken,
      selectedConcertIds.value,
      approved,
    );
    notice.value = `Successfully ${approved ? 'approved' : 'unapproved'} ${result.updatedCount} concert(s).`;
    selectedConcertIds.value = [];
    await load();
  } catch (reason) {
    error.value = getMessage(reason, 'Unable to complete bulk approval.');
  } finally {
    isBulkSaving.value = false;
  }
}

// Proposal Queue State (OPS-3)
const activeView = ref<'catalog' | 'proposals'>('catalog');
const proposals = ref<CatalogProposalItem[]>([]);
const proposalsLoading = ref(false);
const proposalStatus = ref<'pending' | 'approved' | 'rejected' | 'all'>(
  'pending',
);
const proposalChangeType = ref<
  'all' | 'addition' | 'update' | 'cancellation' | 'duplicate'
>('all');
const selectedProposalIds = ref<string[]>([]);
const isBatchApproving = ref(false);
const proposalCounts = reactive({
  pending: 0,
  cancellation: 0,
  update: 0,
  addition: 0,
  total: 0,
});

const proposalPage = ref(1);
const proposalPageSize = 25;
const proposalTotal = ref(0);
const proposalError = ref('');
const proposalNotice = ref('');

const rejectCandidate = ref<CatalogProposalItem | null>(null);
const rejectReason = ref('');
const isRejecting = ref(false);
const rejectError = ref('');
const rejectCancelButton = ref<HTMLButtonElement | null>(null);
let rejectTrigger: HTMLElement | null = null;

const proposalTotalPages = computed(() =>
  Math.max(1, Math.ceil(proposalTotal.value / proposalPageSize)),
);

const proposalResultSummary = computed(() => {
  if (!proposalTotal.value) return '0 proposals';
  const first = (proposalPage.value - 1) * proposalPageSize + 1;
  const last = Math.min(
    first + proposals.value.length - 1,
    proposalTotal.value,
  );
  return `${first}-${last} of ${proposalTotal.value} proposals`;
});

const isAllProposalsSelected = computed(() => {
  return (
    proposals.value.length > 0 &&
    proposals.value.every((p) => selectedProposalIds.value.includes(p.id))
  );
});

const completenessPassingProposalIds = computed(() => {
  return proposals.value
    .filter((p) => p.completenessPassed && p.status === 'pending')
    .map((p) => p.id);
});

async function loadProposals() {
  proposalsLoading.value = true;
  proposalError.value = '';
  try {
    const authToken = await token();
    const res = await fetchAdminProposals(authToken, {
      status: proposalStatus.value,
      changeType:
        proposalChangeType.value !== 'all'
          ? proposalChangeType.value
          : undefined,
      page: proposalPage.value,
      pageSize: proposalPageSize,
    });
    proposals.value = res?.items || [];
    proposalTotal.value = res?.total || 0;
    const lastPage = Math.max(
      1,
      Math.ceil(proposalTotal.value / proposalPageSize),
    );
    if (proposalPage.value > lastPage) {
      proposalPage.value = lastPage;
      selectedProposalIds.value = [];
      await loadProposals();
      return;
    }
    proposalCounts.pending = res?.pendingCount || 0;
    proposalCounts.cancellation = res?.cancellationCount || 0;
    proposalCounts.update = res?.updateCount || 0;
    proposalCounts.addition = res?.additionCount || 0;
    proposalCounts.total = res?.total || 0;
  } catch (reason) {
    const msg = getMessage(reason, 'Unable to load catalog proposals.');
    proposalError.value = msg;
    error.value = msg;
  } finally {
    proposalsLoading.value = false;
  }
}

function openProposalsView() {
  activeView.value = 'proposals';
  void loadProposals();
}

function onProposalFilterChange() {
  proposalPage.value = 1;
  selectedProposalIds.value = [];
  void loadProposals();
}

function changeProposalPage(nextPage: number) {
  if (nextPage < 1 || nextPage > proposalTotalPages.value) return;
  proposalPage.value = nextPage;
  selectedProposalIds.value = [];
  void loadProposals();
}

function toggleProposalSelection(id: string) {
  if (selectedProposalIds.value.includes(id)) {
    selectedProposalIds.value = selectedProposalIds.value.filter(
      (i) => i !== id,
    );
  } else {
    selectedProposalIds.value = [...selectedProposalIds.value, id];
  }
}

function toggleSelectAllProposals() {
  if (isAllProposalsSelected.value) {
    selectedProposalIds.value = [];
  } else {
    selectedProposalIds.value = proposals.value.map((p) => p.id);
  }
}

function selectCompletenessPassingProposals() {
  selectedProposalIds.value = [...completenessPassingProposalIds.value];
}

async function runBatchApprove() {
  if (selectedProposalIds.value.length === 0) return;
  isBatchApproving.value = true;
  error.value = '';
  notice.value = '';
  proposalError.value = '';
  proposalNotice.value = '';
  try {
    const authToken = await token();
    const result = await batchApproveProposals(
      authToken,
      selectedProposalIds.value,
    );
    const successMsg = `Batch approved ${result.approvedCount} proposal(s).`;
    notice.value = successMsg;
    proposalNotice.value = successMsg;
    selectedProposalIds.value = [];
    await loadProposals();
    await load();
  } catch (reason) {
    const errorMsg = getMessage(reason, 'Unable to batch approve proposals.');
    error.value = errorMsg;
    proposalError.value = errorMsg;
  } finally {
    isBatchApproving.value = false;
  }
}

async function approveSingleProposal(id: string) {
  savingId.value = id;
  error.value = '';
  notice.value = '';
  proposalError.value = '';
  proposalNotice.value = '';
  try {
    const authToken = await token();
    await approveAdminProposal(authToken, id);
    const successMsg = 'Proposal approved successfully.';
    notice.value = successMsg;
    proposalNotice.value = successMsg;
    selectedProposalIds.value = selectedProposalIds.value.filter(
      (item) => item !== id,
    );
    await loadProposals();
    await load();
  } catch (reason) {
    const errorMsg = getMessage(reason, 'Unable to approve proposal.');
    error.value = errorMsg;
    proposalError.value = errorMsg;
  } finally {
    savingId.value = null;
  }
}

function openRejectModal(proposal: CatalogProposalItem, event?: MouseEvent) {
  rejectTrigger = (event?.currentTarget as HTMLElement) || null;
  rejectCandidate.value = proposal;
  rejectReason.value = '';
  rejectError.value = '';
  void nextTick(() => {
    rejectCancelButton.value?.focus();
  });
}

function closeRejectModal() {
  if (isRejecting.value) return;
  rejectCandidate.value = null;
  rejectReason.value = '';
  rejectError.value = '';
  void nextTick(() => {
    rejectTrigger?.focus();
    rejectTrigger = null;
  });
}

function handleRejectDialogKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault();
    closeRejectModal();
  }
}

async function submitRejectProposal() {
  if (!rejectCandidate.value) return;
  const proposalId = rejectCandidate.value.id;
  isRejecting.value = true;
  rejectError.value = '';
  proposalError.value = '';
  proposalNotice.value = '';
  try {
    const authToken = await token();
    await rejectAdminProposal(
      authToken,
      proposalId,
      rejectReason.value.trim() || undefined,
    );
    proposalNotice.value = 'Proposal rejected.';
    isRejecting.value = false;
    closeRejectModal();
    selectedProposalIds.value = selectedProposalIds.value.filter(
      (id) => id !== proposalId,
    );
    await loadProposals();
  } catch (reason) {
    const msg = getMessage(reason, 'Unable to reject proposal.');
    rejectError.value = msg;
    proposalError.value = msg;
  } finally {
    isRejecting.value = false;
  }
}

function isConcertComplete(concert: ConcertApiItem): boolean {
  return evaluateConcertCompleteness(concert).isComplete;
}

function completenessTitle(concert: ConcertApiItem): string {
  const result = evaluateConcertCompleteness(concert);
  if (result.isComplete) {
    return '100% complete - ready for public discovery';
  }
  return `Missing required fields: ${result.missingFields.join(', ')}`;
}

const resultSummary = computed(() => {
  if (!total.value) return '0 concerts';
  const first = (page.value - 1) * pageSize + 1;
  const last = Math.min(first + concerts.value.length - 1, total.value);
  return `${first}-${last} of ${total.value} concerts`;
});
const totalPages = computed(() =>
  Math.max(1, Math.ceil(total.value / pageSize)),
);

function toEasternInput(value?: string | null) {
  return value ? formatEasternDateTime(new Date(value)).slice(0, 16) : '';
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat(undefined, {
    timeZone: CONCERT_TIME_ZONE,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(value));
}

function getMessage(reason: unknown, fallback: string) {
  const response = reason as {
    response?: { status?: number; data?: { message?: string | string[] } };
  };
  const message = response.response?.data?.message;
  if (Array.isArray(message)) return message.join(' ');
  return message || fallback;
}

async function token() {
  if (!user.value) throw new Error('Sign in is required.');
  return user.value.getIdToken();
}

async function load() {
  const requestId = ++latestLoadRequest;
  loading.value = true;
  error.value = '';
  try {
    const authToken = await token();

    let startsAfter: string | undefined = undefined;
    let startsBefore: string | undefined = undefined;

    const now = new Date();
    if (dateRange.value === 'week') {
      startsAfter = now.toISOString();
      startsBefore = new Date(
        now.getTime() + 7 * 24 * 60 * 60 * 1000,
      ).toISOString();
    } else if (dateRange.value === 'month') {
      startsAfter = now.toISOString();
      startsBefore = new Date(
        now.getTime() + 30 * 24 * 60 * 60 * 1000,
      ).toISOString();
    } else if (dateRange.value === 'past_month') {
      startsAfter = new Date(
        now.getTime() - 30 * 24 * 60 * 60 * 1000,
      ).toISOString();
      startsBefore = now.toISOString();
    }

    const response = await fetchAdminConcerts(authToken, {
      q: search.value.trim() || undefined,
      catalogStatus: catalogStatus.value,
      approvalStatus:
        approvalStatus.value !== 'all' ? approvalStatus.value : undefined,
      isFeatured: featuredOnly.value || undefined,
      startsAfter,
      startsBefore,
      sort: sortOption.value,
      page: page.value,
      pageSize,
    });
    if (requestId !== latestLoadRequest) return;

    if (!response.data.length && page.value > 1 && response.total > 0) {
      page.value = Math.max(1, Math.ceil(response.total / pageSize));
      await load();
      return;
    }

    concerts.value = response.data;
    total.value = response.total;
  } catch (reason) {
    if (requestId !== latestLoadRequest) return;
    error.value = getMessage(reason, 'Unable to load the concert catalog.');
  } finally {
    if (requestId === latestLoadRequest) loading.value = false;
  }
}

async function applyFilters() {
  page.value = 1;
  await load();
}

async function changePage(nextPage: number) {
  if (nextPage < 1 || nextPage > totalPages.value || nextPage === page.value) {
    return;
  }
  page.value = nextPage;
  await load();
}

async function loadReferences() {
  try {
    const authToken = await token();
    const [genreResponse, venueResponse] = await Promise.all([
      fetchConcertGenres(),
      fetchVenues(authToken),
    ]);
    genres.value = genreResponse.genres;
    venues.value = venueResponse;
  } catch (reason) {
    error.value = getMessage(reason, 'Unable to load editing options.');
  }
}

function resetCreatePosterInput() {
  createPosterFile.value = null;
  if (createPosterInput.value) {
    createPosterInput.value.value = '';
  }
}

function resetEditPosterInput() {
  editPosterFile.value = null;
  if (editPosterInput.value) {
    editPosterInput.value.value = '';
  }
}

function openCreateModal() {
  createTrigger = document.activeElement as HTMLElement | null;
  createForm.title = '';
  createForm.genre = genres.value[0] || 'Rock';
  createForm.startsAt = `${formatEasternDateTime(new Date()).slice(0, 13)}:00`;
  createForm.endsAt = '';
  createForm.venueId = venues.value[0]?.id || '';
  createForm.description = '';
  resetCreatePosterInput();
  isCreating.value = true;
  void nextTick(() => closeCreateButton.value?.focus());
}

function closeCreateModal() {
  isCreating.value = false;
  resetCreatePosterInput();
  void nextTick(() => createTrigger?.focus());
}

function handleCreatePosterSelect(event: Event) {
  const target = event.target as HTMLInputElement;
  createPosterFile.value = target.files?.[0] || null;
}

function handleEditPosterSelect(event: Event) {
  const target = event.target as HTMLInputElement;
  editPosterFile.value = target.files?.[0] || null;
}

const createPosterPreviewUrl = computed(() => {
  if (createPosterFile.value) {
    return URL.createObjectURL(createPosterFile.value);
  }
  return '';
});

const editPosterPreviewUrl = computed(() => {
  if (editPosterFile.value) {
    return URL.createObjectURL(editPosterFile.value);
  }
  return resolvePosterUrl(editing.value?.posterUrl);
});

async function saveCreateConcert() {
  if (!createForm.title.trim() || !createForm.startsAt || !createForm.venueId) {
    error.value = 'Title, start time, and venue are required.';
    return;
  }
  const start = parseEasternDateTime(createForm.startsAt);
  const end = parseEasternDateTime(createForm.endsAt);
  if (!start || (createForm.endsAt && !end)) {
    error.value = 'Enter valid Eastern time values for the concert.';
    return;
  }

  isSavingNew.value = true;
  error.value = '';
  notice.value = '';

  try {
    const authToken = await token();
    const payload: CreateConcertPayload = {
      title: createForm.title.trim(),
      genre: createForm.genre.trim(),
      startsAt: start.toISOString(),
      endsAt: end?.toISOString() ?? null,
      venueId: createForm.venueId,
      description: createForm.description.trim() || null,
    };

    const created = await createConcert(authToken, payload);

    if (createPosterFile.value && created?.id) {
      try {
        await uploadConcertPoster(
          authToken,
          created.id,
          createPosterFile.value,
        );
      } catch (uploadErr) {
        console.warn('Concert created but poster upload failed:', uploadErr);
      }
    }

    notice.value = `Successfully created ${createForm.title.trim()}!`;
    closeCreateModal();
    await load();
  } catch (reason) {
    error.value = getMessage(reason, 'Unable to create concert.');
  } finally {
    isSavingNew.value = false;
  }
}

function openEditor(concert: ConcertApiItem) {
  editorTrigger = document.activeElement as HTMLElement | null;
  editing.value = concert;
  resetEditPosterInput();
  form.title = concert.title;
  initialEditLineup = extractOrderedArtistNames(concert.lineup).join(', ');
  form.lineup = initialEditLineup;
  form.genre = concert.genre;
  form.startsAt = toEasternInput(concert.startsAt);
  form.endsAt = toEasternInput(concert.endsAt);
  form.venueId = concert.venue?.id || '';
  form.description = concert.description || '';
  form.ticketUrl = concert.ticketUrl || '';
  void nextTick(() => closeEditorButton.value?.focus());
}

function closeEditor() {
  editing.value = null;
  resetEditPosterInput();
  void nextTick(() => editorTrigger?.focus());
}

function handleDialogKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault();
    closeEditor();
    return;
  }

  trapDialogFocus(event);
}

function handleCreateDialogKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault();
    closeCreateModal();
    return;
  }

  trapDialogFocus(event);
}

function trapDialogFocus(event: KeyboardEvent) {
  if (event.key !== 'Tab') return;
  const dialog = event.currentTarget as HTMLElement;
  const focusable = Array.from(
    dialog.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  );
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (!first || !last) return;
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

function openArchiveDialog(concert: ConcertApiItem) {
  archiveTrigger = document.activeElement as HTMLElement | null;
  archiveCandidate.value = concert;
  void nextTick(() => archiveCancelButton.value?.focus());
}

function closeArchiveDialog() {
  archiveCandidate.value = null;
  void nextTick(() => archiveTrigger?.focus());
}

function handleArchiveDialogKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    event.preventDefault();
    closeArchiveDialog();
    return;
  }

  trapDialogFocus(event);
}

async function confirmArchive() {
  const concert = archiveCandidate.value;
  if (!concert) return;

  const updated = await update(
    concert,
    { catalogStatus: 'archived' },
    `${concert.title} is now archived.`,
  );
  if (updated) closeArchiveDialog();
}

async function update(
  concert: ConcertApiItem,
  payload: Omit<UpdateAdminConcertPayload, 'expectedVersion'>,
  successMessage: string,
) {
  savingId.value = concert.id;
  error.value = '';
  notice.value = '';
  try {
    const updated = await updateAdminConcert(await token(), concert.id, {
      expectedVersion: concert.version ?? 1,
      ...payload,
    });
    notice.value = successMessage;
    await load();
    return updated;
  } catch (reason) {
    const status = (reason as { response?: { status?: number } }).response
      ?.status;
    if (status === 409) {
      await load();
      closeEditor();
      error.value =
        'This concert changed in another session. The editor was closed and the latest version was loaded.';
    } else {
      error.value = getMessage(reason, 'Unable to update this concert.');
    }
    return null;
  } finally {
    savingId.value = null;
  }
}

async function saveEditor() {
  if (!editing.value) return;
  const currentConcertId = editing.value.id;
  const start = parseEasternDateTime(form.startsAt);
  const end = parseEasternDateTime(form.endsAt);
  if (!start || (form.endsAt && !end)) {
    error.value = 'Enter valid Eastern time values for the concert.';
    return;
  }

  const parsedLineup = form.lineup
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
  const lineupChanged = form.lineup.trim() !== initialEditLineup;
  const pendingPosterFile = editPosterFile.value;

  const updated = await update(
    editing.value,
    {
      title: form.title.trim(),
      genre: form.genre.trim(),
      startsAt:
        form.startsAt === toEasternInput(editing.value.startsAt)
          ? editing.value.startsAt
          : start.toISOString(),
      endsAt:
        form.endsAt === toEasternInput(editing.value.endsAt)
          ? (editing.value.endsAt ?? null)
          : (end?.toISOString() ?? null),
      venueId: form.venueId || null,
      description: form.description.trim() || null,
      ticketUrl: form.ticketUrl.trim() || null,
      ...(lineupChanged ? { lineupArtistNames: parsedLineup } : {}),
    },
    `Saved changes to ${form.title.trim()}.`,
  );

  if (updated) {
    if (pendingPosterFile) {
      try {
        const authToken = await token();
        await uploadConcertPoster(
          authToken,
          currentConcertId,
          pendingPosterFile,
        );
        notice.value = `Saved changes and uploaded new poster for ${form.title.trim()}.`;
        await load();
      } catch (posterErr) {
        error.value = getMessage(
          posterErr,
          'Concert updated, but poster upload failed.',
        );
      }
    }
    resetEditPosterInput();
    closeEditor();
  }
}

async function toggleApproval(concert: ConcertApiItem) {
  savingId.value = concert.id;
  error.value = '';
  notice.value = '';
  const nextApproved = !concert.isAdminApproved;
  try {
    const authToken = await token();
    const updated = await setConcertApproval(
      authToken,
      concert.id,
      nextApproved,
    );
    Object.assign(concert, updated);
    notice.value = `${concert.title} is now ${nextApproved ? 'approved for public discovery when active' : 'removed from public discovery'}.`;
  } catch (reason) {
    error.value = getMessage(reason, 'Unable to update approval status.');
  } finally {
    savingId.value = null;
  }
}

async function setStatus(
  concert: ConcertApiItem,
  nextStatus: AdminConcertCatalogStatus,
) {
  await update(
    concert,
    { catalogStatus: nextStatus },
    `${concert.title} is now ${nextStatus}.`,
  );
}

async function toggleFeatured(concert: ConcertApiItem) {
  await update(
    concert,
    { isFeatured: !concert.isFeatured },
    `${concert.title} ${concert.isFeatured ? 'removed from' : 'added to'} Featured.`,
  );
}

async function selectStatus(value: AdminConcertCatalogStatus | 'all') {
  catalogStatus.value = value;
  await applyFilters();
}

onMounted(async () => {
  await Promise.all([load(), loadReferences()]);
});
</script>

<template>
  <section class="catalog-admin">
    <header class="catalog-admin__header">
      <div>
        <p class="catalog-admin__eyebrow">Catalog operations</p>
        <h2>Concert catalog</h2>
        <p>
          Review listings, control public visibility, and protect editorial
          changes.
        </p>
      </div>
      <div class="catalog-admin__header-actions">
        <button
          type="button"
          class="button button--secondary"
          :disabled="loading"
          @click="load"
        >
          Refresh
        </button>
        <button
          type="button"
          class="button button--primary"
          @click="openCreateModal"
        >
          + Add Concert
        </button>
      </div>
    </header>

    <div class="catalog-admin__tabs">
      <button
        type="button"
        class="tab-btn"
        :class="{ 'tab-btn--active': activeView === 'catalog' }"
        @click="activeView = 'catalog'"
      >
        Approved Catalog
      </button>
      <button
        type="button"
        class="tab-btn"
        :class="{ 'tab-btn--active': activeView === 'proposals' }"
        @click="openProposalsView"
      >
        Proposal Queue (OPS-3)
        <span v-if="proposalCounts.pending > 0" class="tab-badge">
          {{ proposalCounts.pending }}
        </span>
      </button>
    </div>

    <div v-show="activeView === 'catalog'">
      <form
        class="catalog-admin__toolbar"
        role="search"
        @submit.prevent="applyFilters"
      >
        <label class="search-field">
          <span>Search catalog</span>
          <input
            v-model="search"
            type="search"
            placeholder="Title, artist, venue, or description"
          />
        </label>
        <label class="select-filter">
          <span>Date Window</span>
          <select v-model="dateRange" @change="applyFilters">
            <option value="all">All Time</option>
            <option value="week">Next 7 Days</option>
            <option value="month">Next 30 Days</option>
            <option value="past_month">Past 30 Days</option>
          </select>
        </label>
        <label class="select-filter">
          <span>Sort By</span>
          <select v-model="sortOption" @change="applyFilters">
            <option value="soonest">Date (Soonest)</option>
            <option value="latest">Date (Latest)</option>
            <option value="recently_added">Recently Added</option>
            <option value="featured">Featured</option>
            <option value="top_picks">Top Picks</option>
          </select>
        </label>
        <label class="featured-filter">
          <input
            v-model="featuredOnly"
            type="checkbox"
            @change="applyFilters"
          />
          Featured only
        </label>
        <button type="submit" class="button">Search</button>
      </form>

      <div class="filter-bars">
        <div class="status-tabs" aria-label="Catalog status filter">
          <button
            v-for="option in statusOptions"
            :key="option.value"
            type="button"
            :class="{ active: catalogStatus === option.value }"
            :aria-pressed="catalogStatus === option.value"
            @click="selectStatus(option.value)"
          >
            {{ option.label }}
          </button>
        </div>

        <div
          class="status-tabs approval-tabs"
          aria-label="Approval status filter"
        >
          <button
            v-for="option in approvalOptions"
            :key="option.value"
            type="button"
            :class="{ active: approvalStatus === option.value }"
            :aria-pressed="approvalStatus === option.value"
            @click="selectApproval(option.value)"
          >
            {{ option.label }}
          </button>
        </div>
      </div>

      <p v-if="error" class="message message--error" role="alert">
        {{ error }}
      </p>
      <p v-if="notice" class="message message--success" role="status">
        {{ notice }}
      </p>

      <div class="catalog-admin__result-heading">
        <strong>{{ resultSummary }}</strong>
        <span v-if="loading">Loading latest catalog...</span>
      </div>

      <div v-if="concerts.length" class="bulk-toolbar">
        <label class="bulk-toolbar__checkbox">
          <input
            type="checkbox"
            :checked="isAllSelected"
            @change="toggleSelectAll"
          />
          <span>Select page ({{ selectedConcertIds.length }} selected)</span>
        </label>
        <div class="bulk-toolbar__actions">
          <button
            type="button"
            class="button button--secondary"
            :disabled="isBulkSaving || readyToApproveIds.length === 0"
            @click="selectReadyOnly"
          >
            Select Ready ({{ readyToApproveIds.length }})
          </button>
          <button
            type="button"
            class="button button--primary"
            :disabled="isBulkSaving || selectedConcertIds.length === 0"
            @click="applyBulkApproval(true)"
          >
            {{
              isBulkSaving
                ? 'Approving...'
                : `Approve Selected (${selectedConcertIds.length})`
            }}
          </button>
        </div>
      </div>

      <div v-if="!loading && !concerts.length" class="empty-state">
        No concerts match these filters.
      </div>

      <div v-else class="concert-table">
        <article
          v-for="concert in concerts"
          :key="concert.id"
          class="concert-row"
        >
          <label
            class="concert-row__select"
            :aria-label="`Select ${concert.title}`"
          >
            <input
              type="checkbox"
              :checked="selectedConcertIds.includes(concert.id)"
              @change="toggleConcertSelection(concert.id)"
            />
          </label>
          <div class="concert-row__date">
            <strong>{{
              new Date(concert.startsAt).toLocaleDateString(undefined, {
                timeZone: CONCERT_TIME_ZONE,
                month: 'short',
                day: 'numeric',
              })
            }}</strong>
            <span>{{
              new Date(concert.startsAt).toLocaleDateString(undefined, {
                timeZone: CONCERT_TIME_ZONE,
                year: 'numeric',
              })
            }}</span>
          </div>
          <div class="concert-row__main">
            <div class="concert-row__title-line">
              <h3>{{ concert.title }}</h3>
              <span
                class="status"
                :class="`status--${concert.catalogStatus || 'active'}`"
              >
                {{ concert.catalogStatus || 'active' }}
              </span>
              <span v-if="concert.isFeatured" class="status status--featured"
                >Featured</span
              >
              <span
                v-if="concert.isAdminApproved"
                class="status status--approved"
                title="Approved for public discovery and Top Picks eligibility"
              >
                Approved
              </span>
              <span
                v-else
                :class="[
                  'status',
                  isConcertComplete(concert)
                    ? 'status--ready'
                    : 'status--incomplete',
                ]"
                :title="completenessTitle(concert)"
              >
                {{ isConcertComplete(concert) ? 'Ready' : 'Incomplete' }}
              </span>
              <span
                v-if="concert.syncSource"
                class="status status--synced"
                title="Ingested via Sync Doctor / Calendar feed"
              >
                Synced
              </span>
            </div>
            <p>
              {{ formatDate(concert.startsAt) }} |
              {{ concert.venue?.name || 'Venue not set' }} | {{ concert.genre }}
            </p>
          </div>
          <div class="concert-row__actions">
            <button
              type="button"
              class="button button--secondary"
              :disabled="savingId === concert.id"
              @click="toggleApproval(concert)"
            >
              {{
                concert.isAdminApproved ? 'Revoke approval' : 'Approve listing'
              }}
            </button>
            <button
              type="button"
              class="button button--secondary"
              @click="openEditor(concert)"
            >
              Edit
            </button>
            <button
              type="button"
              class="button button--secondary"
              :disabled="savingId === concert.id"
              @click="
                setStatus(
                  concert,
                  concert.catalogStatus === 'hidden' ? 'active' : 'hidden',
                )
              "
            >
              {{ concert.catalogStatus === 'hidden' ? 'Restore' : 'Hide' }}
            </button>
            <button
              type="button"
              class="button button--secondary"
              :disabled="savingId === concert.id"
              @click="toggleFeatured(concert)"
            >
              {{ concert.isFeatured ? 'Unfeature' : 'Feature' }}
            </button>
            <button
              type="button"
              class="button button--danger"
              :disabled="savingId === concert.id"
              @click="openArchiveDialog(concert)"
            >
              Archive
            </button>
          </div>
        </article>
      </div>

      <nav
        v-if="totalPages > 1"
        class="catalog-pagination"
        aria-label="Concert catalog pages"
      >
        <button
          type="button"
          class="button button--secondary"
          :disabled="loading || page === 1"
          @click="changePage(page - 1)"
        >
          Previous
        </button>
        <span aria-live="polite">Page {{ page }} of {{ totalPages }}</span>
        <button
          type="button"
          class="button button--secondary"
          :disabled="loading || page === totalPages"
          @click="changePage(page + 1)"
        >
          Next
        </button>
      </nav>
    </div>

    <!-- Proposals View (OPS-3) -->
    <div v-show="activeView === 'proposals'" class="proposals-container">
      <p v-if="proposalError" class="message message--error" role="alert">
        {{ proposalError }}
      </p>
      <p v-if="proposalNotice" class="message message--success" role="status">
        {{ proposalNotice }}
      </p>

      <div class="proposals-toolbar">
        <div class="proposals-filters">
          <label class="select-filter">
            <span>Status</span>
            <select v-model="proposalStatus" @change="onProposalFilterChange">
              <option value="pending">
                Pending Review ({{ proposalCounts.pending }})
              </option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
              <option value="all">All</option>
            </select>
          </label>
          <label class="select-filter">
            <span>Change Type</span>
            <select
              v-model="proposalChangeType"
              @change="onProposalFilterChange"
            >
              <option value="all">All Types</option>
              <option value="addition">
                Additions ({{ proposalCounts.addition }})
              </option>
              <option value="update">
                Updates ({{ proposalCounts.update }})
              </option>
              <option value="cancellation">
                Cancellations ({{ proposalCounts.cancellation }})
              </option>
              <option value="duplicate">Duplicates</option>
            </select>
          </label>
        </div>

        <div class="proposals-actions">
          <button
            type="button"
            class="button button--secondary"
            :disabled="proposals.length === 0"
            @click="toggleSelectAllProposals"
          >
            {{ isAllProposalsSelected ? 'Deselect All' : 'Select All' }}
          </button>
          <button
            type="button"
            class="button button--secondary"
            :disabled="completenessPassingProposalIds.length === 0"
            @click="selectCompletenessPassingProposals"
          >
            Select Completeness Passing ({{
              completenessPassingProposalIds.length
            }})
          </button>
          <button
            type="button"
            class="button button--primary"
            :disabled="selectedProposalIds.length === 0 || isBatchApproving"
            @click="runBatchApprove"
          >
            {{
              isBatchApproving
                ? 'Approving…'
                : `1-Click Batch Approve (${selectedProposalIds.length})`
            }}
          </button>
        </div>
      </div>

      <div class="proposals-result-heading">
        <strong>{{ proposalResultSummary }}</strong>
        <span v-if="proposalsLoading">Loading latest proposals...</span>
      </div>

      <div v-if="proposalsLoading" class="proposals-loading">
        <p>Loading proposals…</p>
      </div>
      <div v-else-if="proposals.length === 0" class="proposals-empty">
        <p>No proposals found matching criteria.</p>
      </div>
      <div v-else class="proposals-list">
        <div
          v-for="proposal in proposals"
          :key="proposal.id"
          class="proposal-card"
          :class="{
            'proposal-card--selected': selectedProposalIds.includes(
              proposal.id,
            ),
            'proposal-card--cancellation':
              proposal.changeType === 'cancellation',
            'proposal-card--update': proposal.changeType === 'update',
          }"
        >
          <div class="proposal-card__header">
            <label class="proposal-card__checkbox">
              <input
                type="checkbox"
                :checked="selectedProposalIds.includes(proposal.id)"
                @change="toggleProposalSelection(proposal.id)"
              />
              <span
                class="change-badge"
                :class="`change-badge--${proposal.changeType}`"
              >
                {{ proposal.changeType.toUpperCase() }}
              </span>
            </label>
            <div class="proposal-card__badges">
              <span
                class="completeness-badge"
                :class="
                  proposal.completenessPassed
                    ? 'completeness-badge--pass'
                    : 'completeness-badge--incomplete'
                "
              >
                {{
                  proposal.completenessPassed
                    ? 'Completeness: Pass'
                    : 'Completeness: Incomplete'
                }}
              </span>
              <span class="verification-badge">
                {{ proposal.verificationMode }}
              </span>
            </div>
          </div>

          <div class="proposal-card__body">
            <h4>{{ proposal.proposedPatch.title || 'Untitled Show' }}</h4>
            <p class="proposal-card__meta">
              <span>{{
                proposal.proposedPatch.venue?.name || 'Unknown Venue'
              }}</span>
              <span v-if="proposal.proposedPatch.startsAt">
                • {{ formatDate(proposal.proposedPatch.startsAt) }}
              </span>
            </p>

            <div
              v-if="
                proposal.fieldDiffs &&
                Object.keys(proposal.fieldDiffs).length > 0
              "
              class="proposal-diffs"
            >
              <p class="diffs-heading">Field Differences:</p>
              <div
                v-for="(diff, field) in proposal.fieldDiffs"
                :key="field"
                class="diff-item"
              >
                <span class="diff-field">{{ field }}:</span>
                <span class="diff-old">{{
                  String(diff.oldValue ?? '(none)')
                }}</span>
                <span class="diff-arrow">&rarr;</span>
                <span class="diff-new">{{
                  String(diff.newValue ?? '(none)')
                }}</span>
              </div>
            </div>

            <div class="proposal-provenance">
              <small
                >Source: {{ proposal.sourceId }} | Retrieved:
                {{
                  formatDate(proposal.retrievedAt || proposal.createdAt)
                }}</small
              >
            </div>
          </div>

          <div
            v-if="proposal.status === 'pending'"
            class="proposal-card__actions"
          >
            <button
              type="button"
              class="button button--secondary button--sm"
              :disabled="savingId === proposal.id"
              @click="openRejectModal(proposal, $event)"
            >
              Reject
            </button>
            <button
              type="button"
              class="button button--primary button--sm"
              :disabled="savingId === proposal.id"
              @click="approveSingleProposal(proposal.id)"
            >
              Approve
            </button>
          </div>
          <div v-else class="proposal-card__decided">
            <span class="status-tag" :class="`status-tag--${proposal.status}`">
              {{ proposal.status }}
            </span>
          </div>
        </div>
      </div>

      <nav
        v-if="proposalTotalPages > 1"
        class="catalog-pagination"
        aria-label="Proposal queue pages"
      >
        <button
          type="button"
          class="button button--secondary"
          :disabled="proposalsLoading || proposalPage === 1"
          @click="changeProposalPage(proposalPage - 1)"
        >
          Previous
        </button>
        <span aria-live="polite"
          >Page {{ proposalPage }} of {{ proposalTotalPages }}</span
        >
        <button
          type="button"
          class="button button--secondary"
          :disabled="proposalsLoading || proposalPage === proposalTotalPages"
          @click="changeProposalPage(proposalPage + 1)"
        >
          Next
        </button>
      </nav>
    </div>

    <!-- Add Concert Modal -->
    <div
      v-if="isCreating"
      class="dialog-backdrop"
      @click.self="closeCreateModal"
    >
      <form
        class="editor"
        role="dialog"
        aria-modal="true"
        aria-labelledby="create-dialog-title"
        @submit.prevent="saveCreateConcert"
        @keydown="handleCreateDialogKeydown"
      >
        <header>
          <div>
            <p class="catalog-admin__eyebrow">Manual curation</p>
            <h3 id="create-dialog-title">Add new concert</h3>
          </div>
          <button
            ref="closeCreateButton"
            type="button"
            class="close-button"
            aria-label="Close create dialog"
            @click="closeCreateModal"
          >
            &times;
          </button>
        </header>
        <div class="editor__grid">
          <label class="field field--wide">
            <span>Concert Title *</span>
            <input
              v-model="createForm.title"
              placeholder="e.g. Dr. Bacon & Friends"
              required
            />
          </label>
          <GenreCombobox
            v-model="createForm.genre"
            :options="genres"
            allow-custom
            label="Genre"
          />
          <label class="field">
            <span>Venue *</span>
            <select v-model="createForm.venueId" required>
              <option value="" disabled>Select venue</option>
              <option v-for="venue in venues" :key="venue.id" :value="venue.id">
                {{ venue.name }} - {{ venue.city }}, {{ venue.region }}
              </option>
            </select>
          </label>
          <label class="field">
            <span>Starts (ET) *</span>
            <input
              v-model="createForm.startsAt"
              type="datetime-local"
              required
            />
          </label>
          <label class="field">
            <span>Ends (ET, optional)</span>
            <input v-model="createForm.endsAt" type="datetime-local" />
          </label>
          <div class="field field--wide poster-field">
            <span>Poster / Flyer Image (Optional)</span>
            <div v-if="createPosterPreviewUrl" class="poster-preview">
              <img
                :src="createPosterPreviewUrl"
                alt="Concert poster preview"
                class="poster-thumbnail"
              />
              <p class="poster-hint">Selected artwork for this new concert.</p>
            </div>
            <input
              ref="createPosterInput"
              type="file"
              accept="image/*"
              @change="handleCreatePosterSelect"
            />
            <p v-if="createPosterFile" class="file-selected-name">
              Selected: {{ createPosterFile.name }}
            </p>
          </div>
          <label class="field field--wide">
            <span>Description / Lineup Notes</span>
            <textarea
              v-model="createForm.description"
              rows="4"
              placeholder="Doors 7 PM, ticket link, bio, etc."
            ></textarea>
          </label>
        </div>
        <footer>
          <button
            type="button"
            class="button button--secondary"
            @click="closeCreateModal"
          >
            Cancel
          </button>
          <button
            type="submit"
            class="button button--primary"
            :disabled="isSavingNew"
          >
            {{ isSavingNew ? 'Creating...' : 'Create Concert' }}
          </button>
        </footer>
      </form>
    </div>

    <!-- Edit Concert Modal -->
    <div v-if="editing" class="dialog-backdrop" @click.self="closeEditor">
      <form
        class="editor"
        role="dialog"
        aria-modal="true"
        aria-labelledby="concert-editor-title"
        @submit.prevent="saveEditor"
        @keydown="handleDialogKeydown"
      >
        <header>
          <div>
            <p class="catalog-admin__eyebrow">Editorial override</p>
            <h3 id="concert-editor-title">Edit concert</h3>
          </div>
          <button
            ref="closeEditorButton"
            type="button"
            class="close-button"
            aria-label="Close editor"
            @click="closeEditor"
          >
            &times;
          </button>
        </header>
        <div class="editor__grid">
          <label class="field field--wide"
            ><span>Title</span><input v-model="form.title" required
          /></label>
          <label class="field field--wide"
            ><span>Lineup / Artists</span
            ><input
              v-model="form.lineup"
              data-testid="edit-lineup-input"
              placeholder="e.g. Yarn, Dune Dogs (comma-separated)"
          /></label>
          <GenreCombobox
            v-model="form.genre"
            :options="genres"
            allow-custom
            label="Genre"
          />
          <label class="field"
            ><span>Venue</span
            ><select v-model="form.venueId">
              <option value="">No venue</option>
              <option v-for="venue in venues" :key="venue.id" :value="venue.id">
                {{ venue.name }} - {{ venue.city }}
              </option>
            </select></label
          >
          <label class="field"
            ><span>Starts (ET)</span
            ><input v-model="form.startsAt" type="datetime-local" required
          /></label>
          <label class="field"
            ><span>Ends (ET)</span
            ><input v-model="form.endsAt" type="datetime-local"
          /></label>
          <div class="field field--wide poster-field">
            <span>Poster / Flyer Image</span>
            <div v-if="editPosterPreviewUrl" class="poster-preview">
              <img
                :src="editPosterPreviewUrl"
                alt="Concert poster preview"
                class="poster-thumbnail"
              />
              <p class="poster-hint">
                {{
                  editPosterFile
                    ? 'New image selected for upload.'
                    : 'Current artwork. Choose a file below to replace.'
                }}
              </p>
            </div>
            <input
              ref="editPosterInput"
              type="file"
              accept="image/*"
              data-testid="edit-poster-input"
              @change="handleEditPosterSelect"
            />
            <p v-if="editPosterFile" class="file-selected-name">
              Selected: {{ editPosterFile.name }}
            </p>
          </div>
          <label class="field field--wide"
            ><span>Ticket Link</span
            ><input
              v-model="form.ticketUrl"
              type="url"
              placeholder="https://etix.com/... or https://dice.fm/..."
            />
          </label>
          <label class="field field--wide"
            ><span>Description</span
            ><textarea v-model="form.description" rows="5"></textarea>
          </label>
        </div>
        <footer>
          <button
            type="button"
            class="button button--secondary"
            @click="closeEditor"
          >
            Cancel
          </button>
          <button
            type="submit"
            class="button"
            :disabled="savingId === editing.id"
          >
            {{ savingId === editing.id ? 'Saving...' : 'Save changes' }}
          </button>
        </footer>
      </form>
    </div>

    <!-- Archive Confirmation Dialog -->
    <div
      v-if="archiveCandidate"
      class="dialog-backdrop"
      @click.self="closeArchiveDialog"
    >
      <section
        class="archive-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="archive-dialog-title"
        aria-describedby="archive-dialog-description"
        @keydown="handleArchiveDialogKeydown"
      >
        <h3 id="archive-dialog-title">Archive concert?</h3>
        <p id="archive-dialog-description">
          <strong>{{ archiveCandidate.title }}</strong> will leave the public
          catalog but can be restored later.
        </p>
        <footer>
          <button
            ref="archiveCancelButton"
            type="button"
            class="button button--secondary"
            @click="closeArchiveDialog"
          >
            Cancel
          </button>
          <button
            type="button"
            class="button button--danger button--danger-filled"
            :disabled="savingId === archiveCandidate.id"
            @click="confirmArchive"
          >
            {{ savingId === archiveCandidate.id ? 'Archiving...' : 'Archive' }}
          </button>
        </footer>
      </section>
    </div>

    <!-- Proposal Rejection Modal -->
    <div
      v-if="rejectCandidate"
      class="dialog-backdrop"
      @click.self="closeRejectModal"
    >
      <section
        class="archive-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="reject-dialog-title"
        aria-describedby="reject-dialog-description"
        @keydown="handleRejectDialogKeydown"
      >
        <h3 id="reject-dialog-title">Reject proposal?</h3>
        <p id="reject-dialog-description">
          Reject proposed {{ rejectCandidate.changeType }} for
          <strong>{{
            rejectCandidate.proposedPatch?.title || 'Untitled Show'
          }}</strong
          >.
        </p>
        <label class="reject-dialog-field">
          <span>Reason (optional)</span>
          <textarea
            v-model="rejectReason"
            rows="3"
            placeholder="Reason for rejecting proposal"
            :disabled="isRejecting"
          ></textarea>
        </label>
        <p v-if="rejectError" class="message message--error" role="alert">
          {{ rejectError }}
        </p>
        <footer>
          <button
            ref="rejectCancelButton"
            type="button"
            class="button button--secondary"
            :disabled="isRejecting"
            @click="closeRejectModal"
          >
            Cancel
          </button>
          <button
            type="button"
            class="button button--danger button--danger-filled"
            :disabled="isRejecting"
            @click="submitRejectProposal"
          >
            {{ isRejecting ? 'Rejecting...' : 'Reject' }}
          </button>
        </footer>
      </section>
    </div>
  </section>
</template>

<style scoped>
.catalog-admin {
  padding: 2rem 0 4rem;
}
.catalog-admin__header,
.catalog-admin__toolbar,
.catalog-admin__result-heading,
.concert-row,
.editor header,
.editor footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
}
.catalog-admin__header {
  align-items: flex-start;
  margin-bottom: 1.5rem;
}
.catalog-admin h2 {
  margin: 0.15rem 0 0.35rem;
  font-size: 1.75rem;
}
.catalog-admin__header p,
.concert-row p {
  margin: 0;
  color: var(--text-muted);
}
.catalog-admin__eyebrow {
  margin: 0;
  color: var(--accent);
  font-size: 0.75rem;
  font-weight: 800;
  text-transform: uppercase;
}
.catalog-admin__toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 0.75rem;
  padding: 1rem 0;
  border-top: 1px solid var(--border);
}
.search-field {
  flex: 1;
  min-width: 14rem;
  max-width: 24rem;
}
.select-filter {
  display: block;
  min-width: 9rem;
}
.search-field span,
.select-filter span,
.field span,
.genre-combobox :deep(.genre-combobox__label) {
  display: block;
  margin-bottom: 0.35rem;
  font-size: 0.8rem;
  font-weight: 700;
}
input,
select,
textarea {
  box-sizing: border-box;
  width: 100%;
  border: 1px solid #cbd1d7;
  border-radius: 4px;
  background: white;
  color: var(--text);
  font: inherit;
  padding: 0.65rem 0.75rem;
}
.featured-filter {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  white-space: nowrap;
  padding-bottom: 0.5rem;
}
.featured-filter input {
  width: 1rem;
  height: 1rem;
}
.status-tabs {
  display: flex;
  gap: 0.25rem;
  overflow-x: auto;
  border-bottom: 1px solid var(--border);
}
.status-tabs button {
  border: 0;
  border-bottom: 3px solid transparent;
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  font-weight: 700;
  padding: 0.75rem 1rem;
  cursor: pointer;
}
.status-tabs button.active {
  border-bottom-color: var(--accent);
  color: var(--text);
}
.message {
  padding: 0.75rem 1rem;
  border-left: 4px solid;
}
.message--error {
  background: #fff1f0;
  border-color: #c9362b;
  color: #7a211b;
}
.message--success {
  background: #effaf5;
  border-color: #1f9367;
  color: #146247;
}
.catalog-admin__result-heading {
  min-height: 3rem;
  font-size: 0.9rem;
}
.catalog-admin__result-heading span {
  color: var(--text-muted);
}
.concert-table {
  border-top: 1px solid var(--border);
}
.catalog-pagination {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 0.75rem;
  min-height: 4rem;
  border-bottom: 1px solid var(--border);
  color: var(--text-muted);
  font-size: 0.85rem;
}
.concert-row {
  align-items: center;
  padding: 1rem 0;
  border-bottom: 1px solid var(--border);
}
.concert-row__date {
  width: 3.5rem;
  flex: 0 0 3.5rem;
  text-align: center;
}
.concert-row__date strong,
.concert-row__date span {
  display: block;
}
.concert-row__date span {
  color: var(--text-muted);
  font-size: 0.75rem;
}
.concert-row__main {
  flex: 1;
  min-width: 12rem;
}
.concert-row__title-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
}
.concert-row h3 {
  margin: 0;
  font-size: 1rem;
}
.concert-row__main > p {
  margin-top: 0.4rem;
  font-size: 0.85rem;
}
.status {
  border: 1px solid #bfc6cc;
  border-radius: 999px;
  padding: 0.15rem 0.45rem;
  color: #47515b;
  font-size: 0.7rem;
  font-weight: 800;
  text-transform: uppercase;
}
.status--hidden {
  border-color: #d39b25;
  color: #76520a;
}
.status--archived {
  border-color: #8b949e;
  color: #59616a;
}
.status--featured {
  border-color: #1f9367;
  color: #146247;
}
.status--approved {
  border-color: #0284c7;
  color: #0369a1;
  background: rgba(2, 132, 199, 0.08);
}
.status--ready {
  border-color: #10b981;
  color: #047857;
  background: rgba(16, 185, 129, 0.08);
}
.status--incomplete {
  border-color: #f59e0b;
  color: #b45309;
  background: rgba(245, 158, 11, 0.08);
}
.status--synced {
  border-color: #6366f1;
  color: #4f46e5;
  background: rgba(99, 102, 241, 0.08);
}
.filter-bars {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  margin-bottom: 0.5rem;
}
.bulk-toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 0.75rem;
  padding: 0.75rem 1rem;
  background: var(--surface, #f9fafb);
  border: 1px solid var(--border);
  border-radius: 6px;
  margin-bottom: 1rem;
}
.bulk-toolbar__checkbox {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  font-weight: 600;
  cursor: pointer;
}
.bulk-toolbar__actions {
  display: flex;
  gap: 0.5rem;
}
.concert-row__select {
  display: flex;
  align-items: center;
  justify-content: center;
  padding-right: 0.5rem;
  cursor: pointer;
}
.concert-row__select input {
  width: 1.15rem;
  height: 1.15rem;
  cursor: pointer;
}
.catalog-admin__header-actions {
  display: flex;
  gap: 0.5rem;
}
.poster-field {
  margin-top: 0.25rem;
}
.poster-preview {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  margin-bottom: 0.5rem;
}
.poster-thumbnail {
  width: 54px;
  height: 72px;
  object-fit: cover;
  border-radius: 4px;
  border: 1px solid var(--border);
}
.poster-hint,
.file-selected-name {
  margin: 0;
  font-size: 0.8rem;
  color: var(--text-muted);
}
.file-selected-name {
  color: var(--accent);
  font-weight: 600;
  margin-top: 0.25rem;
}
.concert-row__actions {
  display: flex;
  flex: 0 0 auto;
  flex-wrap: nowrap;
  align-items: center;
  justify-content: flex-end;
  gap: 0.35rem;
  flex-shrink: 0;
}
.concert-row__actions .button {
  white-space: nowrap;
  padding: 0.35rem 0.65rem;
  min-height: 2.15rem;
  font-size: 0.8rem;
}
.button {
  min-height: 2.35rem;
  border: 1px solid var(--accent);
  border-radius: 4px;
  background: var(--accent);
  color: white;
  font: inherit;
  font-size: 0.82rem;
  font-weight: 750;
  padding: 0.45rem 0.8rem;
  cursor: pointer;
}
.button--primary {
  background: var(--accent);
  color: white;
}
.button--secondary {
  border-color: #cbd1d7;
  background: white;
  color: var(--text);
}
.button--danger {
  border-color: #c9362b;
  background: white;
  color: #a32c23;
}
.button--danger-filled {
  background: #a32c23;
  color: white;
}
.button:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}
.empty-state {
  border-block: 1px solid var(--border);
  padding: 3rem 1rem;
  color: var(--text-muted);
  text-align: center;
}
.dialog-backdrop {
  position: fixed;
  z-index: 100;
  inset: 0;
  display: grid;
  place-items: center;
  overflow-y: auto;
  padding: 1.5rem 1rem;
  background: rgba(20, 25, 30, 0.55);
}
.editor {
  width: min(42rem, 100%);
  max-height: calc(100dvh - 3rem);
  overflow-y: auto;
  border-radius: 6px;
  background: white;
  box-shadow: 0 24px 70px rgba(0, 0, 0, 0.25);
}
.archive-dialog {
  width: min(28rem, 100%);
  border-radius: 6px;
  background: white;
  padding: 1.25rem;
  box-shadow: 0 24px 70px rgba(0, 0, 0, 0.25);
}
.archive-dialog h3 {
  margin: 0 0 0.5rem;
  font-size: 1.25rem;
}
.archive-dialog p {
  margin: 0;
  color: var(--text-muted);
}
.archive-dialog footer {
  display: flex;
  justify-content: flex-end;
  gap: 0.75rem;
  margin-top: 1.25rem;
}
.editor header,
.editor footer {
  padding: 1rem 1.25rem;
}
.editor header {
  border-bottom: 1px solid var(--border);
}
.editor h3 {
  margin: 0.15rem 0 0;
}
.close-button {
  width: 2.25rem;
  height: 2.25rem;
  border: 0;
  background: transparent;
  color: var(--text-muted);
  font-size: 1.6rem;
  cursor: pointer;
}
.editor__grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 1rem;
  padding: 1.25rem;
}
.field--wide {
  grid-column: 1 / -1;
}
.editor footer {
  justify-content: flex-end;
  border-top: 1px solid var(--border);
}
@media (max-width: 760px) {
  .catalog-admin__header,
  .catalog-admin__toolbar,
  .concert-row {
    align-items: stretch;
    flex-direction: column;
  }
  .catalog-admin__toolbar .button {
    width: 100%;
  }
  .proposals-filters {
    width: 100%;
  }
  .search-field,
  .select-filter {
    min-width: 100%;
    max-width: 100%;
  }
  .featured-filter {
    padding-bottom: 0;
  }
  .concert-row__date {
    width: auto;
    text-align: left;
    margin-bottom: 0.25rem;
  }
  .concert-row__date strong,
  .concert-row__date span {
    display: inline;
    margin-right: 0.25rem;
  }
  .concert-row__actions {
    flex-wrap: wrap;
    justify-content: flex-start;
    margin-top: 0.75rem;
    gap: 0.5rem;
  }
  .concert-row__actions .button {
    flex: 1 1 calc(50% - 0.5rem);
    min-width: 7.5rem;
    text-align: center;
  }
  .catalog-pagination {
    justify-content: space-between;
  }
  .editor__grid {
    grid-template-columns: 1fr;
  }
  .field--wide {
    grid-column: auto;
  }
}

.catalog-admin__tabs {
  display: flex;
  gap: 0.5rem;
  margin-bottom: 1.25rem;
  border-bottom: 2px solid var(--border);
  padding-bottom: 0.25rem;
}
.tab-btn {
  background: none;
  border: none;
  padding: 0.5rem 1rem;
  font-size: 0.95rem;
  font-weight: 600;
  cursor: pointer;
  color: var(--text-muted);
  border-radius: 4px;
}
.tab-btn--active {
  color: var(--primary, #3b82f6);
  background: #eff6ff;
}
.tab-badge {
  background: #ef4444;
  color: white;
  border-radius: 9999px;
  padding: 0.1rem 0.45rem;
  font-size: 0.75rem;
  margin-left: 0.35rem;
}
.proposals-container {
  padding: 1rem 0;
}
.proposals-toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 1rem;
  margin-bottom: 1.5rem;
}
.proposals-filters {
  display: flex;
  flex-wrap: wrap;
  gap: 1rem;
  max-width: 100%;
}
.proposals-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem;
}
.proposals-list {
  display: flex;
  flex-direction: column;
  gap: 1rem;
}
.proposal-card {
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 1.25rem;
  background: white;
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}
.proposal-card--selected {
  border-color: #3b82f6;
  background: #f8fafc;
}
.proposal-card--cancellation {
  border-left: 4px solid #ef4444;
}
.proposal-card--update {
  border-left: 4px solid #3b82f6;
}
.proposal-card__header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.proposal-card__checkbox {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  cursor: pointer;
}
.change-badge {
  font-size: 0.75rem;
  font-weight: 700;
  padding: 0.2rem 0.5rem;
  border-radius: 4px;
}
.change-badge--addition {
  background: #dcfce7;
  color: #166534;
}
.change-badge--update {
  background: #dbeafe;
  color: #1e40af;
}
.change-badge--cancellation {
  background: #fee2e2;
  color: #991b1b;
}
.change-badge--duplicate {
  background: #f3f4f6;
  color: #4b5563;
}
.completeness-badge {
  font-size: 0.75rem;
  padding: 0.2rem 0.5rem;
  border-radius: 4px;
  font-weight: 600;
}
.completeness-badge--pass {
  background: #e0f2fe;
  color: #0369a1;
}
.completeness-badge--incomplete {
  background: #fef3c7;
  color: #92400e;
}
.verification-badge {
  font-size: 0.75rem;
  padding: 0.2rem 0.4rem;
  color: var(--text-muted);
}
.proposal-diffs {
  margin: 0.5rem 0;
  padding: 0.5rem 0.75rem;
  background: #f1f5f9;
  border-radius: 4px;
  font-size: 0.85rem;
}
.diffs-heading {
  font-weight: 700;
  margin: 0 0 0.25rem;
}
.diff-item {
  display: flex;
  gap: 0.5rem;
  align-items: center;
}
.diff-field {
  font-weight: 600;
}
.diff-old {
  text-decoration: line-through;
  color: #dc2626;
}
.diff-new {
  color: #16a34a;
  font-weight: 600;
}
.proposal-card__actions {
  display: flex;
  gap: 0.5rem;
  justify-content: flex-end;
}
.button--sm {
  padding: 0.35rem 0.75rem;
  font-size: 0.85rem;
}
.reject-dialog-field {
  margin-top: 1rem;
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
}
.reject-dialog-field span {
  font-size: 0.82rem;
  font-weight: 600;
}
.reject-dialog-field textarea {
  width: 100%;
  padding: 0.5rem;
  border: 1px solid var(--border);
  border-radius: 4px;
  font: inherit;
  font-size: 0.85rem;
  box-sizing: border-box;
}
.proposals-result-heading {
  margin-bottom: 1rem;
  font-size: 0.9rem;
  display: flex;
  justify-content: space-between;
}
.proposals-result-heading span {
  color: var(--text-muted);
}
</style>
