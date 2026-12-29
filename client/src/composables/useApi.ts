// src/composables/useApi.ts
import axios from 'axios';
import type { ConcertApiItem, ConcertApiResponse } from '../types/concerts';

const apiClient = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL,
});

export type VenueClaimStatus = 'none' | 'pending' | 'verified';

export interface BackendUserProfile {
  id: number;
  email: string;
  uid: string;
  name?: string | null;
  picture?: string | null;
  claimedVenueId?: string | null;
  claimedVenue?: VenueListItem | null;
  venueClaimStatus: VenueClaimStatus;
  onboardingCompletedAt?: string | null;
}

/**
 * Sends the user's Firebase ID token to the backend API to sync the user.
 * @param {string} token The Firebase ID token.
 */
export async function syncUserToBackend(
  token: string,
): Promise<BackendUserProfile> {
  try {
    const response = await apiClient.post<BackendUserProfile>(
      '/users/sync',
      null,
      {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    );
    return response.data;
  } catch (error) {
    console.error('Error syncing user to backend:', error);
    // Handle specific errors if needed
    throw error;
  }
}

export async function fetchCurrentUser(
  token: string,
): Promise<BackendUserProfile> {
  const response = await apiClient.get<BackendUserProfile>('/users/me', {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });
  return response.data;
}

export async function updateUserOnboarding(
  token: string,
  payload: {
    inviteCode?: string | null;
    claimedVenueId?: string | null;
    skipAsFan?: boolean;
  },
): Promise<BackendUserProfile> {
  const response = await apiClient.patch<BackendUserProfile>(
    '/users/me/onboarding',
    payload,
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  );
  return response.data;
}

export async function updateUserProfile(
  token: string,
  payload: { name?: string; picture?: string },
) {
  try {
    const response = await apiClient.patch('/users/profile', payload, {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    return response.data;
  } catch (error) {
    console.error('Error updating user profile:', error);
    throw error;
  }
}

export async function fetchConcerts(
  token?: string,
  params?: {
    sort?: 'soonest' | 'featured' | 'trending_week';
    startsAfter?: string;
    startsBefore?: string;
    pageSize?: number;
    city?: string;
    region?: string;
    q?: string;
    genre?: string;
  },
): Promise<ConcertApiResponse> {
  try {
    const response = await apiClient.get<ConcertApiResponse>('/concerts', {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      params,
    });
    return response.data;
  } catch (error) {
    console.error('Error fetching user concerts:', error);
    throw error;
  }
}

export async function fetchConcertById(
  id: string,
  token?: string,
): Promise<ConcertApiItem> {
  const response = await apiClient.get<ConcertApiItem>(
    `/concerts/${encodeURIComponent(id)}`,
    {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    },
  );
  return response.data;
}

export interface ConcertGenresResponse {
  genres: string[];
  options?: Array<{
    slug: string;
    name: string;
  }>;
}

export async function fetchConcertGenres(): Promise<ConcertGenresResponse> {
  const response = await apiClient.get<ConcertGenresResponse>(
    '/concerts/meta/genres',
  );
  return response.data;
}

export type AdminConcertCatalogStatus = 'active' | 'hidden' | 'archived';

export interface UpdateAdminConcertPayload {
  expectedVersion: number;
  title?: string;
  genre?: string;
  startsAt?: string;
  endsAt?: string | null;
  venueId?: string | null;
  description?: string | null;
  ticketUrl?: string | null;
  catalogStatus?: AdminConcertCatalogStatus;
  isFeatured?: boolean;
  resumeSyncUpdates?: boolean;
  lineupArtistNames?: string[];
}

export async function fetchAdminConcerts(
  token: string,
  params?: {
    q?: string;
    catalogStatus?: AdminConcertCatalogStatus | 'all';
    approvalStatus?: 'all' | 'approved' | 'pending';
    isFeatured?: boolean;
    startsAfter?: string;
    startsBefore?: string;
    sort?:
      | 'soonest'
      | 'latest'
      | 'recently_added'
      | 'featured'
      | 'top_picks'
      | 'trending_week';
    page?: number;
    pageSize?: number;
  },
): Promise<ConcertApiResponse> {
  const response = await apiClient.get<ConcertApiResponse>('/admin/concerts', {
    headers: { Authorization: `Bearer ${token}` },
    params,
  });
  return response.data;
}

export async function updateAdminConcert(
  token: string,
  concertId: string,
  payload: UpdateAdminConcertPayload,
) {
  const response = await apiClient.patch<ConcertApiItem>(
    `/admin/concerts/${concertId}`,
    payload,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  return response.data;
}

export async function setConcertApproval(
  token: string,
  concertId: string,
  approved: boolean,
) {
  const response = await apiClient.put<ConcertApiItem>(
    `/admin/concerts/${concertId}/approval`,
    { approved },
    { headers: { Authorization: `Bearer ${token}` } },
  );
  return response.data;
}

export async function setBulkConcertApproval(
  token: string,
  concertIds: string[],
  approved: boolean,
): Promise<{
  totalRequested: number;
  updatedCount: number;
  approved: boolean;
}> {
  const response = await apiClient.post<{
    totalRequested: number;
    updatedCount: number;
    approved: boolean;
  }>(
    '/admin/concerts/bulk-approval',
    { concertIds, approved },
    { headers: { Authorization: `Bearer ${token}` } },
  );
  return response.data;
}

export interface CatalogProposalItem {
  id: string;
  sourceId: string;
  sourceEventId: string;
  sourceFingerprint: string;
  changeType: 'addition' | 'update' | 'cancellation' | 'duplicate';
  status: 'pending' | 'approved' | 'rejected';
  proposedPatch: Record<string, any>;
  fieldDiffs: Record<string, { oldValue: unknown; newValue: unknown }>;
  completenessPassed: boolean;
  verificationMode: string;
  sourceUrl?: string | null;
  retrievedAt?: string | null;
  targetConcertId?: string | null;
  targetConcert?: any;
  decisionNote?: string | null;
  decidedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CatalogProposalsResponse {
  items: CatalogProposalItem[];
  total: number;
  page: number;
  pageSize: number;
  pendingCount: number;
  cancellationCount: number;
  updateCount: number;
  additionCount: number;
}

export interface CatalogSourceItem {
  id: string;
  name: string;
  sourceType: 'gcal' | 'ical';
  url: string;
  region: string;
  isActive: boolean;
  lastFetchedAt?: string | null;
  lastSnapshotUri?: string | null;
}

export async function fetchAdminProposals(
  token: string,
  params?: {
    status?: string;
    changeType?: string;
    completenessPassed?: boolean;
    page?: number;
    pageSize?: number;
  },
): Promise<CatalogProposalsResponse> {
  const response = await apiClient.get<CatalogProposalsResponse>(
    '/admin/proposals',
    {
      headers: { Authorization: `Bearer ${token}` },
      params,
    },
  );
  return response.data;
}

export async function batchApproveProposals(
  token: string,
  proposalIds: string[],
): Promise<{
  totalRequested: number;
  approvedCount: number;
  rejectedCount: number;
  approvedIds: string[];
}> {
  const response = await apiClient.post(
    '/admin/proposals/batch-approve',
    { proposalIds },
    { headers: { Authorization: `Bearer ${token}` } },
  );
  return response.data;
}

export async function approveAdminProposal(token: string, id: string) {
  const response = await apiClient.post(
    `/admin/proposals/${id}/approve`,
    {},
    { headers: { Authorization: `Bearer ${token}` } },
  );
  return response.data;
}

export async function rejectAdminProposal(
  token: string,
  id: string,
  decisionNote?: string,
) {
  const response = await apiClient.post(
    `/admin/proposals/${id}/reject`,
    { decisionNote },
    { headers: { Authorization: `Bearer ${token}` } },
  );
  return response.data;
}

export async function fetchCatalogSources(
  token: string,
): Promise<CatalogSourceItem[]> {
  const response = await apiClient.get<CatalogSourceItem[]>(
    '/admin/proposals/sources',
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  return response.data;
}

export interface CreateConcertPayload {
  title: string;
  genre: string;
  startsAt: string;
  endsAt?: string | null;
  venueId: string;
  bandIds?: string[];
  lineup?: Array<{ bandId: string; role?: string; order?: number }>;
  description?: string | null;
}

export async function createConcert(
  token: string,
  payload: CreateConcertPayload,
) {
  const response = await apiClient.post<ConcertApiItem>('/concerts', payload, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.data;
}

export async function uploadConcertPoster(
  token: string,
  concertId: string,
  file: File,
) {
  const formData = new FormData();
  formData.append('file', file);
  const response = await apiClient.post<{
    uploadId: string;
    posterUrl: string;
  }>(`/admin/concerts/${concertId}/poster`, formData, {
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'multipart/form-data',
    },
  });
  return response.data;
}

export interface BandListItem {
  id: string;
  name: string;
  slug: string;
  genres: string[];
}

export async function fetchBands(q?: string): Promise<BandListItem[]> {
  const response = await apiClient.get<BandListItem[]>('/bands', {
    params: q ? { q } : undefined,
  });
  return response.data;
}

export async function createBand(
  token: string,
  name: string,
): Promise<BandListItem> {
  const response = await apiClient.post<BandListItem>(
    '/bands',
    { name },
    { headers: { Authorization: `Bearer ${token}` } },
  );
  return response.data;
}

export async function fetchUserConcerts(
  token: string,
  params?: {
    sort?: 'soonest' | 'recently_added' | 'featured' | 'trending_week';
    startsAfter?: string;
    page?: number;
    pageSize?: number;
  },
): Promise<ConcertApiResponse> {
  try {
    const response = await apiClient.get<ConcertApiResponse>('/concerts/mine', {
      headers: {
        Authorization: `Bearer ${token}`,
      },
      params,
    });
    return response.data;
  } catch (error) {
    console.error('Error fetching user concerts:', error);
    throw error;
  }
}

export interface ConcertEngagementResponse {
  concertId: string;
  upvoteCount: number;
  upvotedByMe: boolean;
  trendingWeekUpvotes: number;
}

export async function upvoteConcert(token: string, concertId: string) {
  try {
    const response = await apiClient.post<ConcertEngagementResponse>(
      `/concerts/${concertId}/upvote`,
      null,
      {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    );
    return response.data;
  } catch (error) {
    console.error('Error upvoting concert:', error);
    throw error;
  }
}

export async function removeConcertUpvote(token: string, concertId: string) {
  try {
    const response = await apiClient.delete<ConcertEngagementResponse>(
      `/concerts/${concertId}/upvote`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    );
    return response.data;
  } catch (error) {
    console.error('Error removing concert upvote:', error);
    throw error;
  }
}

export interface IngestionUploadResult {
  concertUploadId: string;
  bucket: string;
  objectName: string;
  storageUri: string;
  contentType: string;
  size: number;
  originalFilename: string;
  city?: string;
  state?: string;
  genre?: string;
  concertDate?: string;
  venueId?: string;
  bandId?: string;
  source: string;
  uploadedByUserId?: number;
  uploadedAt: string;
}

export interface IngestionCandidateSummary {
  id: string;
  candidateIndex: number;
  status: 'pending' | 'published' | 'rejected' | string;
  publishedConcertId?: string | null;
  title?: string;
  date?: string;
  time?: string;
  venueName?: string;
  bandNames?: string[];
  warnings?: string[];
}

export interface IngestionJobResponse {
  id: string;
  status: string;
  stage?: string;
  ocrProvider?: string;
  ocrConfidence?: number | null;
  parserVersion?: string;
  parseConfidence?: number | null;
  errorMessage?: string;
  createdAt: string;
  updatedAt: string;
  concertUpload: {
    id: string;
    storageUri: string;
    objectName: string;
    bucket: string;
    mimeType: string;
    originalFilename: string;
    city?: string;
    state?: string;
    genre?: string;
    source: string;
    size: number;
    uploadedByUid: string;
    uploadedByUserId?: number;
    reviewStatus?: string;
    concertId?: string | null;
    createdAt: string;
  };
  candidates?: IngestionCandidateSummary[];
}

export async function createIngestionJob(
  token: string,
  concertUploadId: string,
) {
  try {
    const response = await apiClient.post<IngestionJobResponse>(
      '/ingestion/jobs',
      { concertUploadId },
      {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    );
    return response.data;
  } catch (error) {
    console.error('Error creating ingestion job:', error);
    throw error;
  }
}

export async function uploadIngestionImage(
  token: string,
  payload: {
    file: File;
    city?: string;
    state?: string;
    genre?: string;
    source?: string;
    concertDate?: string;
    venueId?: string;
    bandId?: string;
    ticketUrl?: string;
  },
) {
  try {
    const formData = new FormData();
    formData.append('file', payload.file);
    if (payload.city) {
      formData.append('city', payload.city);
    }
    if (payload.state) {
      formData.append('state', payload.state);
    }
    const genre = payload.genre?.trim();
    if (genre) {
      formData.append('genre', genre);
    }
    if (payload.source) {
      formData.append('source', payload.source);
    }
    if (payload.concertDate) {
      formData.append('concertDate', payload.concertDate);
    }
    if (payload.venueId) {
      formData.append('venueId', payload.venueId);
    }
    if (payload.bandId) {
      formData.append('bandId', payload.bandId);
    }
    const ticketUrl = payload.ticketUrl?.trim();
    if (ticketUrl) {
      formData.append('ticketUrl', ticketUrl);
    }

    const response = await apiClient.post<IngestionUploadResult>(
      '/ingestion/uploads',
      formData,
      {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    );
    return response.data;
  } catch (error) {
    console.error('Error uploading ingestion image:', error);
    throw error;
  }
}

export async function fetchIngestionJob(token: string, jobId: string) {
  try {
    const response = await apiClient.get<IngestionJobResponse>(
      `/ingestion/jobs/${jobId}`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    );
    return response.data;
  } catch (error) {
    console.error('Error fetching ingestion job:', error);
    throw error;
  }
}

export async function fetchMyIngestionSubmissions(token: string) {
  try {
    const response = await apiClient.get<IngestionJobResponse[]>(
      '/ingestion/submissions',
      {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    );
    return response.data;
  } catch (error) {
    console.error('Error fetching ingestion submissions:', error);
    throw error;
  }
}

export type ConcertSyncJobStatus =
  | 'queued'
  | 'processing'
  | 'completed'
  | 'failed';

export interface CreateConcertSyncJobPayload {
  calendarId?: string;
  fromDate?: string;
  toDate?: string;
  refreshTopPicks?: boolean;
  autoApproveQualified?: boolean;
  dryRun?: boolean;
  maxEvents?: number;
  geminiPrompt?: string;
  geminiContext?: string;
  sampleEvents?: Array<Record<string, unknown>>;
}

export interface ConcertSyncRecentEvent {
  calendarEventId: string;
  concertId?: string | null;
  concertTitle?: string | null;
  isAdminApproved?: boolean;
  extractionConfidence?: number | null;
  needsGuidance: boolean;
  extractionWarnings: string[];
  updatedAt: string;
}

export interface ConcertSyncJobResponse {
  id: string;
  status: ConcertSyncJobStatus;
  performedByUserId?: number | null;
  performedByUserEmail?: string | null;
  calendarId: string;
  calendarTimezone?: string | null;
  requestedRangeStart?: string | null;
  requestedRangeEnd?: string | null;
  refreshTopPicks: boolean;
  totalEventsFetched: number;
  eventsProcessed: number;
  eventsCreated: number;
  eventsUpdated: number;
  eventsSkipped: number;
  errorMessage?: string | null;
  metadata: Record<string, unknown>;
  startedAt?: string | null;
  completedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ConcertSyncJobDetailResponse extends ConcertSyncJobResponse {
  recentEvents: ConcertSyncRecentEvent[];
}

export interface ConcertSyncJobListResponse {
  total: number;
  items: ConcertSyncJobResponse[];
}

export async function createConcertSyncJob(
  token: string,
  payload: CreateConcertSyncJobPayload,
) {
  const response = await apiClient.post<ConcertSyncJobResponse>(
    '/concert-sync/jobs',
    payload,
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  );
  return response.data;
}

export async function fetchConcertSyncJobs(
  token: string,
  params?: {
    status?: ConcertSyncJobStatus;
    limit?: number;
    offset?: number;
  },
) {
  const response = await apiClient.get<ConcertSyncJobListResponse>(
    '/concert-sync/jobs',
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
      params,
    },
  );
  return response.data;
}

export async function fetchConcertSyncJob(token: string, jobId: string) {
  const response = await apiClient.get<ConcertSyncJobDetailResponse>(
    `/concert-sync/jobs/${jobId}`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  );
  return response.data;
}

export type UploadReviewStatus = 'submitted' | 'approved' | 'rejected' | 'past';

export interface AdminConcertUploadListItem {
  id: string;
  storageUri: string;
  bucket: string;
  objectName: string;
  mimeType: string;
  originalFilename: string;
  size: number;
  city?: string;
  state?: string;
  genre?: string;
  concertDate?: string;
  venueId?: string;
  venueName?: string;
  bandId?: string;
  bandName?: string;
  source: string;
  ticketUrl?: string | null;
  uploadedByUid: string;
  uploadedByUserId?: number;
  uploadedByUserEmail?: string;
  createdAt: string;
  reviewStatus: UploadReviewStatus;
  reviewNotes?: string;
  reviewedAt?: string;
  reviewedByUserId?: number;
  reviewedByUserEmail?: string;
  concertId?: string;
  concertTitle?: string;
  concertGenre?: string;
  concertStartsAt?: string;
  concertVenueName?: string;
  concertBandName?: string;
  concertDescription?: string | null;
  concertTicketUrl?: string | null;
}

export interface AdminConcertUploadListResponse {
  total: number;
  items: AdminConcertUploadListItem[];
}

export async function fetchAdminIngestionUploads(
  token: string,
  params?: {
    limit?: number;
    offset?: number;
    reviewStatus?: UploadReviewStatus;
  },
) {
  const response = await apiClient.get<AdminConcertUploadListResponse>(
    '/admin/ingestion/uploads',
    {
      headers: { Authorization: `Bearer ${token}` },
      params,
    },
  );
  return response.data;
}

export async function reviewAdminIngestionUpload(
  token: string,
  uploadId: string,
  payload: {
    status: UploadReviewStatus;
    notes?: string;
    concertTitle?: string;
    concertGenre?: string;
    concertStartsAt?: string;
    concertVenueName?: string;
    concertBandName?: string;
    concertDescription?: string | null;
    concertTicketUrl?: string | null;
  },
) {
  const response = await apiClient.put<AdminConcertUploadListItem>(
    `/admin/ingestion/uploads/${uploadId}/review`,
    payload,
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  return response.data;
}

export async function fetchAdminIngestionUploadImageBlob(
  token: string,
  uploadId: string,
) {
  const response = await apiClient.get<Blob>(
    `/admin/ingestion/uploads/${uploadId}/image`,
    {
      headers: { Authorization: `Bearer ${token}` },
      responseType: 'blob',
    },
  );
  return response.data;
}

export interface AdminIngestionCandidateListItem {
  id: string;
  status: 'pending' | 'published' | 'rejected';
  candidateIndex: number;
  ingestionJobId: string;
  publishedConcertId?: string | null;
  provenance?: {
    title?: { rawValue: string; confidence?: number; warnings?: string[] };
    date?: { rawValue: string; confidence?: number; warnings?: string[] };
    time?: { rawValue: string; confidence?: number; warnings?: string[] };
    doorsTime?: { rawValue: string; confidence?: number; warnings?: string[] };
    venue?: { rawValue: string; confidence?: number; warnings?: string[] };
    venueExtracted?: {
      rawValue: string;
      confidence?: number;
      warnings?: string[];
    };
    performerLineup?: {
      rawValue: string;
      normalizedValue?: any[];
      confidence?: number;
      warnings?: string[];
    };
    bands?: { rawValue: string; confidence?: number }[];
    primaryGenre?: { rawValue: string; confidence?: number };
    genreList?: string[];
    genres?:
      | { rawValue: string; confidence?: number }[]
      | { rawValue: string; confidence?: number };
    ticketUrl?: { rawValue: string; confidence?: number };
    ticketUrlOrInfo?: string | { rawValue?: string; confidence?: number };
    ticketPrice?: string;
    ageRestriction?: string;
    price?: { rawValue: string; confidence?: number };
    rawOcrText?: string;
    modelName?: string;
    reviewAudit?: any;
    [key: string]: any;
  };
  suggestedVenueId?: string | null;
  suggestedBandIds?: string[] | null;
  suggestedGenreIds?: string[] | null;
  createdAt: string;
  upload?: {
    id: string;
    originalFilename: string;
    city?: string;
    state?: string;
    genre?: string;
    ticketUrl?: string | null;
    concertDate?: string;
    uploadedByUid?: string;
    uploadedByUserEmail?: string;
    uploaderClaimedVenueId?: string | null;
    uploaderClaimedVenueName?: string | null;
    uploaderVenueClaimStatus?: VenueClaimStatus | null;
    createdAt: string;
    reviewStatus?: UploadReviewStatus;
    concertId?: string | null;
    posterUrl: string;
  } | null;
}

export interface AdminPublishedConcertSummary {
  id: string;
  slug?: string | null;
  title: string;
  genre?: string | null;
  startsAt?: string | null;
  venueId?: string | null;
  venueName?: string | null;
  ticketUrl?: string | null;
  description?: string | null;
  lineupNames?: string[];
  lineup?: Array<{
    bandId: string;
    bandName: string;
    performanceOrder: number;
    performanceRole: string;
  }>;
  isAdminApproved: boolean;
}

export interface AdminIngestionCandidateListResponse {
  total: number;
  items: AdminIngestionCandidateListItem[];
}

export interface AdminIngestionCandidateDetailResponse {
  candidate: AdminIngestionCandidateListItem;
  probableDuplicates: Array<{
    id: string;
    title: string;
    startsAt: string;
    genre?: string;
    description?: string | null;
    ticketUrl?: string | null;
    venue?: { id: string; name: string; city: string; state: string };
    lineup?: Array<{ band?: { id: string; name: string } }>;
  }>;
  publishedConcert?: AdminPublishedConcertSummary | null;
  upload?: AdminIngestionCandidateListItem['upload'];
}

export interface PublishCandidatePayload {
  title: string;
  date?: string;
  time?: string;
  venueId?: string;
  venueName?: string;
  bandIds: string[];
  bandNames?: string[];
  genreIds: string[];
  genre?: string;
  notes?: string;
  description?: string | null;
  ticketUrl?: string | null;
  confirmTicketUrlOverwrite?: boolean;
  reviewDurationMs: number;
}

export interface DuplicateDecisionPayload {
  decision: 'link' | 'merge' | 'publish_separately' | 'reject';
  targetConcertId?: string;
  publishData?: PublishCandidatePayload;
  reviewDurationMs: number;
  rejectReason?: string;
}

export async function fetchAdminIngestionCandidates(
  token: string,
  params?: {
    status?: string;
    limit?: number;
    offset?: number;
  },
): Promise<AdminIngestionCandidateListResponse> {
  const response = await apiClient.get<AdminIngestionCandidateListResponse>(
    '/admin/ingestion/candidates',
    {
      headers: { Authorization: `Bearer ${token}` },
      params,
    },
  );
  return response.data;
}

export async function fetchAdminIngestionCandidate(
  token: string,
  candidateId: string,
): Promise<AdminIngestionCandidateDetailResponse> {
  const response = await apiClient.get<AdminIngestionCandidateDetailResponse>(
    `/admin/ingestion/candidates/${candidateId}`,
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  return response.data;
}

export async function publishAdminCandidate(
  token: string,
  candidateId: string,
  payload: PublishCandidatePayload,
): Promise<{ publishedConcertId: string }> {
  const response = await apiClient.post<{ publishedConcertId: string }>(
    `/admin/ingestion/candidates/${candidateId}/publish`,
    payload,
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  return response.data;
}

export async function submitAdminDuplicateDecision(
  token: string,
  candidateId: string,
  payload: DuplicateDecisionPayload,
): Promise<{ publishedConcertId?: string; status: string }> {
  const response = await apiClient.post<{
    publishedConcertId?: string;
    status: string;
  }>(`/admin/ingestion/candidates/${candidateId}/duplicate-decision`, payload, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.data;
}

export async function rejectAdminCandidate(
  token: string,
  candidateId: string,
  reason: string,
): Promise<{ status: string }> {
  const response = await apiClient.post<{ status: string }>(
    `/admin/ingestion/candidates/${candidateId}/reject`,
    { reason },
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  return response.data;
}

export type VenueVerificationState =
  | 'unverified'
  | 'verified'
  | 'flagged'
  | 'canonical';

export interface VenueListItem {
  id: string;
  name: string;
  address?: string;
  city: string;
  citySlug: string;
  region: string;
  regionSlug: string;
  postalCode?: string | null;
  capacity?: number | null;
  verificationState?: VenueVerificationState | null;
  createdAt: string;
  updatedAt: string;
}

export async function fetchVenues(
  token?: string,
  params?: {
    citySlug?: string;
    regionSlug?: string;
    verificationState?: VenueVerificationState | string;
  },
) {
  const response = await apiClient.get<VenueListItem[]>('/venues', {
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    params,
  });
  return response.data;
}

export async function fetchVenue(token: string, id: string) {
  const response = await apiClient.get<VenueListItem>(`/venues/${id}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.data;
}

export async function createVenue(
  token: string,
  payload: Partial<VenueListItem>,
) {
  const response = await apiClient.post<VenueListItem>('/venues', payload, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.data;
}

export async function updateVenue(
  token: string,
  id: string,
  payload: Partial<VenueListItem>,
) {
  const response = await apiClient.put<VenueListItem>(
    `/venues/${id}`,
    payload,
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  return response.data;
}

export async function deleteVenue(token: string, id: string) {
  const response = await apiClient.delete<void>(`/venues/${id}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.data;
}

export interface VenuePartnerInviteItem {
  id: string;
  code: string;
  venueId: string;
  venue?: VenueListItem | null;
  invitedEmail?: string | null;
  status: 'active' | 'redeemed' | 'revoked';
  redeemedByUserId?: number | null;
  redeemedByUser?: {
    id: number;
    email: string;
    name?: string | null;
  } | null;
  redeemedAt?: string | null;
  expiresAt?: string | null;
  createdByUserId?: number | null;
  createdAt: string;
}

export async function fetchAdminVenueInvites(
  token: string,
): Promise<VenuePartnerInviteItem[]> {
  const response = await apiClient.get<VenuePartnerInviteItem[]>(
    '/admin/venue-invites',
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  return response.data;
}

export async function createAdminVenueInvite(
  token: string,
  payload: {
    venueId: string;
    invitedEmail?: string;
    expiresInDays?: number;
  },
): Promise<VenuePartnerInviteItem> {
  const response = await apiClient.post<VenuePartnerInviteItem>(
    '/admin/venue-invites',
    payload,
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  return response.data;
}

export async function revokeAdminVenueInvite(
  token: string,
  id: string,
): Promise<VenuePartnerInviteItem> {
  const response = await apiClient.delete<VenuePartnerInviteItem>(
    `/admin/venue-invites/${id}`,
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  return response.data;
}

export interface GenerateNewsletterPayload {
  startDate: string;
  endDate: string;
  windowKey?: string;
  editionType?: 'weekly' | 'monthly' | 'custom';
  dateRangeLabel?: string;
  weekendRecap?: string;
  featuredShow?: string;
  featuredFestival?: string;
  rawCalendarData?: string;
  useDatabase?: boolean;
  includeJambaseCalendar?: boolean;
  includeGoogleCalendar?: boolean;
  featuredOnly?: boolean;
  topPicksOnly?: boolean;
  excludeConcertIds?: string[];
}

export interface GenerateNewsletterResponse {
  newsletterDraft: string;
  concertsCount: number;
}

export interface NewsletterSourceConcert {
  id?: string;
  title: string;
  date: string;
  venue: string;
  artists?: string;
  genre?: string;
  description?: string;
  isTopPick: boolean;
  topPickScore: number;
  isHighlightArtist: boolean;
  isPartnerArtist: boolean;
  source: string;
}

export interface NewsletterSourcePreviewResponse {
  dateRangeLabel: string;
  concerts: NewsletterSourceConcert[];
  calendarEvents: NewsletterSourceConcert[];
  concertsCount: number;
  calendarEventsCount: number;
  totalCount: number;
}

export async function generateNewsletter(
  token: string,
  payload: GenerateNewsletterPayload,
): Promise<GenerateNewsletterResponse> {
  const response = await apiClient.post<GenerateNewsletterResponse>(
    '/api/newsletter/generate-weekly',
    payload,
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  );
  return response.data;
}

export async function previewNewsletterSources(
  token: string,
  payload: GenerateNewsletterPayload,
): Promise<NewsletterSourcePreviewResponse> {
  const response = await apiClient.post<NewsletterSourcePreviewResponse>(
    '/api/newsletter/preview-sources',
    payload,
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  );
  return response.data;
}

export interface PushBeehiivDraftPayload {
  title: string;
  htmlContent: string;
  postTemplateId?: string;
  publicationId?: string;
}

export interface BeehiivDraftResponse {
  id: string;
  title: string;
  subtitle?: string;
  status: string;
  web_url?: string;
  edit_url?: string;
  created_at?: number;
}

export async function pushBeehiivDraft(
  token: string,
  payload: PushBeehiivDraftPayload,
): Promise<BeehiivDraftResponse> {
  const response = await apiClient.post<BeehiivDraftResponse>(
    '/api/newsletter/push-beehiiv-draft',
    payload,
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  );
  return response.data;
}

export interface WeeklyEditorNotes {
  weekendRecap?: string;
  featuredShowHint?: string;
  partnerShoutout?: string;
  updatedAt?: string;
}

export interface FirenzeEditorialPreferences {
  priorityArtists: string[];
  partnerVenues: string[];
  preferredRegions: string[];
  preferredGenres: string[];
  weeklyNotes: Record<string, WeeklyEditorNotes>;
  activeWeeklyNotes?: WeeklyEditorNotes | null;
  updatedAt?: string;
  updatedBy?: string;
}

export interface UpdateEditorialPreferencesPayload {
  priorityArtists?: string[];
  partnerVenues?: string[];
  preferredRegions?: string[];
  preferredGenres?: string[];
  windowKey?: string;
  weeklyNotes?: WeeklyEditorNotes;
}

export interface EditionDeltaRefreshResponse {
  windowKey: string;
  dateRangeLabel: string;
  runId: string | null;
  approvalRequestId: string | null;
  starterDraftStatus:
    | 'pending'
    | 'staged'
    | 'fallback_pack_only'
    | 'external_edit_conflict'
    | 'refused_confirmed'
    | 'dry_run_skipped';
  conflict: boolean;
  refusedConfirmed: boolean;
  canForceOverwrite: boolean;
  message: string;
  edition: {
    id: string;
    windowKey: string;
    status: string;
    beehiivPostId: string | null;
    draftStagedAt: string | null;
    featuredConcertIds: string[];
  };
  editorialPackSummary: {
    totalCandidates: number;
    horizonCandidates: number;
    coBillNotesCount: number;
    socialConceptsCount: number;
  };
  beehiiv?: {
    action: string;
    postId: string | null;
    editUrl?: string;
    externalUpdatedAt?: string | null;
  };
}

export async function getEditorialPreferences(
  token: string,
  windowKey?: string,
): Promise<FirenzeEditorialPreferences> {
  const response = await apiClient.get<FirenzeEditorialPreferences>(
    '/api/newsletter/editorial-preferences',
    {
      params: windowKey ? { windowKey } : undefined,
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  );
  return response.data;
}

export async function updateEditorialPreferences(
  token: string,
  payload: UpdateEditorialPreferencesPayload,
): Promise<FirenzeEditorialPreferences> {
  const response = await apiClient.put<FirenzeEditorialPreferences>(
    '/api/newsletter/editorial-preferences',
    payload,
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  );
  return response.data;
}

export async function triggerEditionDeltaRefresh(
  token: string,
  windowKey: string,
  options?: {
    forceOverwrite?: boolean;
    skipSourceSync?: boolean;
    dryRun?: boolean;
  },
): Promise<EditionDeltaRefreshResponse> {
  const response = await apiClient.post<EditionDeltaRefreshResponse>(
    `/api/newsletter/editions/${encodeURIComponent(windowKey)}/delta-refresh`,
    options ?? {},
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  );
  return response.data;
}

export async function subscribeToNewsletter(payload: {
  email: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  website?: string;
}): Promise<{ subscribed: boolean; status: string; subscriptionId?: string }> {
  const response = await apiClient.post<{
    subscribed: boolean;
    status: string;
    subscriptionId?: string;
  }>('/api/newsletter/subscribe', payload);
  return response.data;
}

export type AgentExecutionStatus =
  | 'IDLE'
  | 'RUNNING'
  | 'WAITING_FOR_HUMAN'
  | 'ERROR';

export type AgentReadinessState =
  | 'available_runtime'
  | 'operating_role'
  | 'partially_implemented'
  | 'experimental'
  | 'proposed';

export type AgentRunStatus =
  | 'queued'
  | 'running'
  | 'waiting_for_approval'
  | 'succeeded'
  | 'failed'
  | 'cancelled';

export interface AgentActiveTaskSummary {
  runId: string;
  workflow: string;
  missionSummary: string;
  activeStep: string;
  startedAt: string;
  elapsedMs: number;
  modelCalls: number;
  toolCalls: number;
  estimatedTokens: number | null;
  delegatedFrom?: string | null;
  delegatedTo?: string | null;
}

export interface AgentDirectoryEntry {
  key: string;
  name: string;
  cityCode: string;
  role: string;
  responsibility: string;
  readiness: AgentReadinessState;
  readinessLabel: string;
  status: AgentExecutionStatus;
  model: string;
  documentationPath: string;
  expectedMaxRuntimeSeconds: number | null;
  supportedWorkflows: string[];
  tools: string[];
  currentTask: AgentActiveTaskSummary | null;
  lastVerifiedOutcome: {
    runId?: string;
    summary: string;
    status: AgentRunStatus | 'verified';
    timestamp: string;
    evidenceLink?: string;
  } | null;
  nextAction: {
    label: string;
    route?: string;
    actionItemCount?: number;
  };
}

export interface AgentTraceEvent {
  id: string;
  sequence: number;
  timestamp: string;
  agentKey: string;
  runId: string;
  type:
    | 'lifecycle'
    | 'reasoning_summary'
    | 'tool_call'
    | 'tool_response'
    | 'approval_gate'
    | 'steering'
    | 'error';
  title: string;
  summary: string;
  toolName?: string;
  arguments?: Record<string, unknown> | null;
  response?: Record<string, unknown> | null;
  latencyMs?: number | null;
  httpStatus?: number | null;
  status?: 'ok' | 'pending' | 'warning' | 'error';
}

export interface AgentRunRecord {
  id: string;
  agentKey: string;
  agentName: string;
  workflow: string;
  missionKey?: string | null;
  title: string;
  status: AgentRunStatus;
  isStale: boolean;
  initiator: string;
  model: string;
  startedAt: string;
  updatedAt: string;
  completedAt?: string | null;
  durationMs: number;
  modelCalls: number;
  toolCalls: number;
  inputTokens: number | null;
  cachedInputTokens?: number | null;
  cacheHitPercent?: number | null;
  outputTokens: number | null;
  estimatedCostUsd: number | null;
  inputSummary: string;
  outputSummary: string;
  errorCategory?: string | null;
  evidenceLinks: Array<{ label: string; url: string }>;
  events: AgentTraceEvent[];
}

export interface AgentActionItem {
  id: string;
  type:
    | 'venezia_candidate_review'
    | 'venezia_duplicate_conflict'
    | 'firenze_newsletter_draft'
    | 'frankfurt_mission_pr'
    | 'agent_error_attention';
  agentKey: string;
  agentName: string;
  status: 'pending' | 'resolved' | 'rejected';
  priority: 'high' | 'medium' | 'low';
  title: string;
  summary: string;
  createdAt: string;
  ageMinutes: number;
  runId?: string;
  candidateId?: string;
  uploadId?: string;
  posterUrl?: string;
  extractedData?: {
    title: string;
    date: string;
    time: string;
    venueName: string;
    venueId?: string | null;
    city?: string;
    state?: string;
    genre: string;
    bandNames: string[];
    confidence?: number | null;
    warnings: string[];
    modelName?: string;
  };
  probableDuplicates?: Array<{
    id: string;
    title: string;
    startsAt: string;
    venueName?: string;
  }>;
  newsletterDraft?: {
    title: string;
    dateRangeLabel: string;
    concertsCount: number;
    htmlPreview: string;
    targetSystem: 'beehiiv';
  };
  missionPr?: {
    issueNumber: number;
    issueTitle: string;
    prUrl?: string;
    branchName: string;
    diffStat: string;
    summary: string;
    rubric?: {
      optimizations: string[];
      concern: string;
    };
  };
  supportedActions: Array<
    | 'publish'
    | 'link'
    | 'merge'
    | 'publish_separately'
    | 'reject'
    | 'approve_beehiiv_draft'
    | 'reject_with_feedback'
    | 'acknowledge'
    | 'approve_pr'
  >;
}

export interface AgentMissionSummary {
  missionKey: string;
  title: string;
  coordinator: string;
  integrationSpecialist: string;
  status: 'in_progress' | 'waiting_for_verification' | 'completed';
  summary: string;
  completedSlices: number;
  totalSlices: number;
  blocker: string | null;
  nextStep: string;
  linkedIssues: Array<{
    number: number;
    title: string;
    state: 'open' | 'closed';
    url: string;
  }>;
  linkedPrs: Array<{
    number: number;
    title: string;
    state: 'merged' | 'open';
    url: string;
  }>;
  evidence: Array<{ label: string; verified: boolean; detail: string }>;
}

export interface AgentSupervisorSummaryMetrics {
  environment: string;
  generatedAt: string;
  fixtureMode: boolean;
  freshness: {
    status: 'fresh' | 'partial' | 'degraded';
    checkedAt: string;
    sources: {
      agentSessions: 'ok' | 'unavailable';
      ingestionPipeline: 'ok' | 'unavailable';
      memoryStore: 'ok' | 'unavailable';
    };
    warnings: string[];
  };
  kpis: {
    activeRuns: number;
    waitingForApproval: number;
    attentionCount: number;
    staleRuns: number;
    completionRate24h: number;
    completionRate7d: number;
    totalRuns24h: number;
    totalRuns7d: number;
    medianDurationMs7d: number;
    p95DurationMs7d: number;
    oldestApprovalAgeMinutes: number | null;
  };
  usage24h: {
    modelCalls: number;
    toolCalls: number;
    measuredTokens: number | null;
    measuredCachedInputTokens?: number | null;
    cacheHitPercent?: number | null;
    measuredCostUsd: number | null;
    availabilityNote: string;
  };
}

export interface AgentSupervisorStatusResponse {
  summary: AgentSupervisorSummaryMetrics;
  agents: AgentDirectoryEntry[];
  actionItems: AgentActionItem[];
  recentRuns: AgentRunRecord[];
  missions: AgentMissionSummary[];
}

export interface ResolveAgentActionItemPayload {
  action:
    | 'publish'
    | 'link'
    | 'merge'
    | 'publish_separately'
    | 'reject'
    | 'approve_beehiiv_draft'
    | 'reject_with_feedback'
    | 'acknowledge'
    | 'approve_pr';
  targetConcertId?: string;
  feedback?: string;
  reviewDurationMs?: number;
  publishData?: {
    title?: string;
    date?: string;
    time?: string;
    venueId?: string;
    venueName?: string;
    bandIds?: string[];
    bandNames?: string[];
    genreIds?: string[];
    genre?: string;
    notes?: string;
  };
}

export async function fetchAgentSupervisorStatus(
  token: string,
  params?: { fixture?: boolean },
): Promise<AgentSupervisorStatusResponse> {
  const response = await apiClient.get<AgentSupervisorStatusResponse>(
    '/api/agents/status',
    {
      headers: { Authorization: `Bearer ${token}` },
      params:
        params?.fixture !== undefined
          ? { fixture: String(params.fixture) }
          : undefined,
    },
  );
  return response.data;
}

export async function fetchAgentRunDetail(
  token: string,
  runId: string,
  params?: { fixture?: boolean },
): Promise<AgentRunRecord> {
  const response = await apiClient.get<AgentRunRecord>(
    `/api/agents/runs/${runId}`,
    {
      headers: { Authorization: `Bearer ${token}` },
      params:
        params?.fixture !== undefined
          ? { fixture: String(params.fixture) }
          : undefined,
    },
  );
  return response.data;
}

export async function resolveAgentActionItem(
  token: string,
  actionItemId: string,
  payload: ResolveAgentActionItemPayload,
): Promise<{
  id: string;
  status: 'resolved' | 'rejected';
  action: string;
  result: Record<string, unknown>;
}> {
  const response = await apiClient.post(
    `/api/agents/action-items/${actionItemId}/resolve`,
    payload,
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  return response.data;
}

export async function steerAgentSession(
  token: string,
  agentKey: string,
  payload: { instruction: string; runId?: string },
): Promise<{
  agentKey: string;
  recordedAt: string;
  sanitizedInstruction: string;
  runId?: string;
}> {
  const response = await apiClient.post(
    `/api/agents/${agentKey}/steer`,
    payload,
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  );
  return response.data;
}

export interface AgentOpsRunEvent {
  id: string;
  runId: string;
  sequence: number;
  eventType: string;
  message: string | null;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface AgentOpsApprovalRequest {
  id: string;
  runId: string;
  status:
    | 'pending'
    | 'approved'
    | 'revision_requested'
    | 'rejected'
    | 'cancelled';
  outputType: string;
  title: string;
  summary: string | null;
  payload: Record<string, unknown>;
  decidedByUserId: number | null;
  decisionNote: string | null;
  decidedAt: string | null;
  createdAt: string;
  updatedAt: string;
  run?: AgentOpsRun;
}

export type AgentMeasuredNumberOrUnavailable = number | 'unavailable';

export interface AgentOpsUsageTotals {
  inputTokens: AgentMeasuredNumberOrUnavailable;
  outputTokens: AgentMeasuredNumberOrUnavailable;
  totalTokens: AgentMeasuredNumberOrUnavailable;
  estimatedCostUsd: AgentMeasuredNumberOrUnavailable;
  cachedInputTokens?: AgentMeasuredNumberOrUnavailable;
  modelName?: string;
  provider?: string;
}

export interface AgentOpsRun {
  id: string;
  agentKey: string;
  workflowId: string | null;
  missionKey: string | null;
  status:
    | 'queued'
    | 'running'
    | 'waiting_for_approval'
    | 'succeeded'
    | 'failed'
    | 'cancelled';
  inputSummary: Record<string, unknown>;
  outputSummary: Record<string, unknown> | null;
  usageTotals?: AgentOpsUsageTotals | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
  events?: AgentOpsRunEvent[];
  approvalRequests?: AgentOpsApprovalRequest[];
}

export interface ResolveAgentOpsApprovalPayload {
  status: 'approved' | 'revision_requested' | 'rejected';
  decisionNote?: string;
}

export async function fetchAgentOpsRuns(
  token: string,
  params?: { limit?: number; status?: string; missionKey?: string },
): Promise<AgentOpsRun[]> {
  const response = await apiClient.get<AgentOpsRun[]>('/api/agents/ops/runs', {
    headers: { Authorization: `Bearer ${token}` },
    params,
  });
  return response.data;
}

export async function fetchAgentOpsApprovals(
  token: string,
  params?: { status?: string; limit?: number; offset?: number },
): Promise<AgentOpsApprovalRequest[]> {
  const response = await apiClient.get<AgentOpsApprovalRequest[]>(
    '/api/agents/ops/approvals',
    {
      headers: { Authorization: `Bearer ${token}` },
      params,
    },
  );
  return response.data;
}

export async function resolveAgentOpsApproval(
  token: string,
  approvalId: string,
  payload: ResolveAgentOpsApprovalPayload,
): Promise<{ approval: AgentOpsApprovalRequest; run: AgentOpsRun }> {
  const response = await apiClient.post<{
    approval: AgentOpsApprovalRequest;
    run: AgentOpsRun;
  }>(`/api/agents/ops/approvals/${approvalId}/resolve`, payload, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return response.data;
}
