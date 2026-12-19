import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { VenueResponseDto } from '../../venues/dto/venue-response.dto';
import { BandResponseDto } from '../../bands/dto/band-response.dto';
import { PerformanceRole } from '../entities/concert-band-lineup.entity';
import { ConcertCatalogStatus } from '../entities/concert.entity';

export class ConcertBandLineupResponseDto {
  @ApiProperty({
    description: 'Performance role / billing tier.',
    enum: PerformanceRole,
    example: PerformanceRole.HEADLINER,
  })
  performanceRole: PerformanceRole;

  @ApiProperty({
    description:
      'Performance billing order index (0-indexed opener to headliner).',
    example: 0,
  })
  performanceOrder: number;

  @ApiProperty({ type: BandResponseDto })
  band: BandResponseDto;
}

export class ConcertSetResponseDto {
  @ApiProperty({ description: 'Unique UUID of the set.' })
  id: string;

  @ApiProperty({ description: 'The stage name.', example: 'Main Stage' })
  stageName: string;

  @ApiProperty({ example: '2026-06-16T01:00:00.000Z' })
  startsAt: string;

  @ApiProperty({ example: '2026-06-16T02:00:00.000Z' })
  endsAt: string;

  @ApiProperty({ type: BandResponseDto })
  band: BandResponseDto;
}

export class ConcertResponseDto {
  @ApiProperty({
    description: 'Concert id.',
    example: '74c3bcf1-f13e-40d6-bf25-3c27954f5f1e',
  })
  id: string;

  @ApiProperty({ example: 'Doctor S Presents: Neon Tide with DJ Luna' })
  title: string;

  @ApiPropertyOptional({
    nullable: true,
    example: '2026-06-15-doctor-s-presents-neon-tide-with-dj-luna',
  })
  slug?: string | null;

  @ApiProperty({ example: 'Electronic' })
  genre: string;

  @ApiProperty({ example: '2026-06-16T01:00:00.000Z' })
  startsAt: string;

  @ApiPropertyOptional({
    nullable: true,
    example: '2026-06-16T03:30:00.000Z',
  })
  endsAt?: string | null;

  @ApiProperty({ type: VenueResponseDto, nullable: true })
  venue?: VenueResponseDto | null;

  @ApiProperty({ type: [ConcertBandLineupResponseDto] })
  lineup: ConcertBandLineupResponseDto[];

  @ApiProperty({ type: [ConcertSetResponseDto] })
  sets: ConcertSetResponseDto[];

  @ApiPropertyOptional({
    nullable: true,
    example: 'Live electronic and indie-pop concert. Doors 8 PM. Show 9 PM.',
  })
  description?: string | null;

  @ApiProperty({
    description: 'Manual editorial feature state, separate from Top Picks.',
    example: false,
  })
  isFeatured: boolean;

  @ApiProperty({ example: false })
  isTopPick: boolean;

  @ApiPropertyOptional({
    nullable: true,
    example: 'https://etix.com/ticket/p/12345',
  })
  ticketUrl?: string | null;

  @ApiPropertyOptional({ nullable: true, example: 0.8123 })
  topPickScore?: number | null;

  @ApiPropertyOptional({
    nullable: true,
    example: '2026-05-28T23:47:20.531Z',
  })
  topPickRefreshedAt?: string | null;

  @ApiProperty({
    description:
      'Admin approval for public discovery and Top Picks eligibility.',
    example: false,
  })
  isAdminApproved: boolean;

  @ApiPropertyOptional({
    nullable: true,
    example: '2026-05-28T23:47:20.531Z',
  })
  adminApprovedAt?: string | null;

  @ApiProperty({ example: '2026-05-28T23:40:28.817Z' })
  createdAt: string;

  @ApiProperty({ example: '2026-05-28T23:47:20.531Z' })
  updatedAt: string;

  @ApiProperty({ example: 0 })
  upvoteCount: number;

  @ApiProperty({ example: false })
  upvotedByMe: boolean;

  @ApiProperty({ example: 0 })
  trendingWeekUpvotes: number;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'Sanitized provenance and freshness metadata for synced concerts (internal calendar identifiers are omitted on public endpoints).',
    example: {
      source: 'google_calendar',
      lastSyncedAt: '2026-06-09T01:32:55.900Z',
    },
  })
  syncSource?: {
    source: 'google_calendar';
    lastSyncedAt?: string | null;
    calendarId?: string;
    calendarEventId?: string;
    needsGuidance?: boolean;
  } | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'The GCS public URL of the uploaded show poster',
    example:
      'https://storage.googleapis.com/nido-concert-image-ingestion-dev/uploads/abc.jpg',
  })
  posterUrl?: string | null;
}

export class AdminConcertResponseDto extends ConcertResponseDto {
  @ApiPropertyOptional({
    nullable: true,
    description:
      'Internal user ID of the reviewing administrator. Omitted from public discovery responses.',
    example: 7,
  })
  adminApprovedByUserId?: number | null;

  @ApiProperty({
    enum: ConcertCatalogStatus,
    description:
      'Authoritative admin lifecycle state. This field is not exposed by public discovery responses.',
    example: ConcertCatalogStatus.ACTIVE,
  })
  catalogStatus: ConcertCatalogStatus;

  @ApiPropertyOptional({
    nullable: true,
    description:
      'When set, calendar sync preserves admin-edited source-managed content and stale automation backs off.',
    example: '2026-07-31T23:00:00.000Z',
  })
  editorialLockedAt?: string | null;

  @ApiProperty({
    description:
      'Optimistic concurrency version required as expectedVersion on the next admin update.',
    example: 1,
  })
  version: number;
}

export class ConcertListResponseDto {
  @ApiProperty({ type: [ConcertResponseDto] })
  data: ConcertResponseDto[];

  @ApiProperty({ example: 2 })
  total: number;

  @ApiProperty({ example: 1 })
  page: number;

  @ApiProperty({ example: 20 })
  pageSize: number;
}

export class AdminConcertListResponseDto {
  @ApiProperty({ type: [AdminConcertResponseDto] })
  data: AdminConcertResponseDto[];

  @ApiProperty({ example: 2 })
  total: number;

  @ApiProperty({ example: 1 })
  page: number;

  @ApiProperty({ example: 20 })
  pageSize: number;
}

export class ConcertEngagementResponseDto {
  @ApiProperty({ example: 1 })
  upvoteCount: number;

  @ApiProperty({ example: true })
  upvotedByMe: boolean;

  @ApiProperty({ example: 1 })
  trendingWeekUpvotes: number;
}
