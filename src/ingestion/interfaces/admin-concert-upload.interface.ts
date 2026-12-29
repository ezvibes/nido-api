import type { UploadReviewStatus } from '../entities/concert-upload.entity';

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
  ticketUrl?: string | null;
  source: string;
  uploadedByUid: string;
  uploadedByUserId?: number;
  uploadedByUserEmail?: string;
  uploaderClaimedVenueId?: string | null;
  uploaderClaimedVenueName?: string | null;
  uploaderVenueClaimStatus?: string | null;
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
