import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { Repository } from 'typeorm';
import { Concert, ConcertCatalogStatus } from './entities/concert.entity';
import { generateUniqueConcertSlug, isConcertUuid } from './concert-slug.util';
import { ConcertUpvote } from './entities/concert-upvote.entity';
import { Genre } from './entities/genre.entity';
import { User } from '../users/entities/user.entity';
import { CreateConcertDto } from './dto/create-concert.dto';
import { UpdateConcertDto } from './dto/update-concert.dto';
import { ListConcertsDto } from './dto/list-concerts.dto';
import { Venue } from '../venues/entities/venue.entity';
import { Band } from '../bands/entities/band.entity';
import { BandService } from '../bands/band.service';
import {
  ConcertBandLineup,
  PerformanceRole,
} from './entities/concert-band-lineup.entity';
import { ConcertSet } from './entities/concert-set.entity';
import {
  AdminConcertApprovalFilter,
  AdminConcertCatalogFilter,
  ListAdminConcertsDto,
} from './dto/list-admin-concerts.dto';
import { UpdateAdminConcertDto } from './dto/update-admin-concert.dto';
import { US_STATE_NAME_TO_CODE } from '../../ingestion/utils/state-code.util';

const US_STATE_CODE_TO_NAME: Record<string, string> = Object.fromEntries(
  Object.entries(US_STATE_NAME_TO_CODE).map(([name, code]) => [
    code,
    name.replace(/\b\w+/g, (word) => word[0] + word.slice(1).toLowerCase()),
  ]),
);

export interface ConcertEngagement {
  upvoteCount: number;
  upvotedByMe: boolean;
  trendingWeekUpvotes: number;
}

export interface PublicConcertSyncSource {
  source: 'google_calendar';
  lastSyncedAt?: Date | null;
}

export interface ConcertSyncSource extends PublicConcertSyncSource {
  calendarId: string;
  calendarEventId: string;
  needsGuidance?: boolean;
}

export interface GenreOption {
  slug: string;
  name: string;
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

@Injectable()
export class ConcertService {
  constructor(
    @InjectRepository(Concert)
    private readonly concertRepository: Repository<Concert>,
    @InjectRepository(ConcertUpvote)
    private readonly concertUpvoteRepository: Repository<ConcertUpvote>,
    @InjectRepository(Genre)
    private readonly genreRepository: Repository<Genre>,
    private readonly configService: ConfigService,
    private readonly bandService: BandService,
  ) {}

  async findAll(query: ListConcertsDto, currentUser?: User) {
    const qb = this.concertRepository
      .createQueryBuilder('concert')
      .where('concert.catalogStatus = :activeCatalogStatus', {
        activeCatalogStatus: ConcertCatalogStatus.ACTIVE,
      })
      .andWhere('concert.isAdminApproved = :isAdminApproved', {
        isAdminApproved: true,
      });
    return this.findWithQuery(qb, query, currentUser);
  }

  async findAllForOwner(owner: User, query: ListConcertsDto) {
    const qb = this.concertRepository
      .createQueryBuilder('concert')
      .where('concert.owner_id = :ownerId', { ownerId: owner.id });
    return this.findWithQuery(qb, query, owner);
  }

  async findAllAdmin(query: ListAdminConcertsDto) {
    const qb = this.concertRepository.createQueryBuilder('concert');

    if (
      query.catalogStatus &&
      query.catalogStatus !== AdminConcertCatalogFilter.ALL
    ) {
      qb.where('concert.catalogStatus = :catalogStatus', {
        catalogStatus: query.catalogStatus,
      });
    }

    if (query.approvalStatus === AdminConcertApprovalFilter.APPROVED) {
      qb.andWhere('concert.isAdminApproved = true');
    } else if (query.approvalStatus === AdminConcertApprovalFilter.PENDING) {
      qb.andWhere('concert.isAdminApproved = false');
    }

    if (query.isFeatured !== undefined) {
      qb.andWhere('concert.isFeatured = :isFeatured', {
        isFeatured: query.isFeatured,
      });
    }

    return this.findWithQuery(qb, query, undefined, true);
  }

  async findAvailableGenres(): Promise<GenreOption[]> {
    const genres = await this.genreRepository.find({
      where: { isActive: true },
      order: {
        sortOrder: 'ASC',
        name: 'ASC',
      },
    });

    return genres.map((genre) => ({
      slug: genre.slug,
      name: genre.name,
    }));
  }

  async generatePublicSitemapXml(
    baseUrl = this.configService.get<string>('PUBLIC_WEB_ORIGIN') ||
      'https://nido-api-9ed65.web.app',
    options?: { page?: number; pageSize?: number },
  ): Promise<string> {
    const normalizedBase = baseUrl.replace(/\/+$/, '');
    const page = Math.max(1, Math.floor(Number(options?.page) || 1));
    const pageSize = Math.min(
      50000,
      Math.max(1, Math.floor(Number(options?.pageSize) || 1000)),
    );

    const concerts = await this.concertRepository
      .createQueryBuilder('concert')
      .select([
        'concert.id',
        'concert.slug',
        'concert.updatedAt',
        'concert.startsAt',
      ])
      .where('concert.catalogStatus = :activeCatalogStatus', {
        activeCatalogStatus: ConcertCatalogStatus.ACTIVE,
      })
      .andWhere('concert.isAdminApproved = :isAdminApproved', {
        isAdminApproved: true,
      })
      .orderBy('concert.startsAt', 'ASC')
      .addOrderBy('concert.id', 'ASC')
      .skip((page - 1) * pageSize)
      .take(pageSize)
      .getMany();

    const escapeXml = (val: string) =>
      val
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');

    const rootUrls =
      page === 1
        ? [
            `  <url>\n    <loc>${escapeXml(`${normalizedBase}/`)}</loc>\n    <changefreq>daily</changefreq>\n    <priority>1.0</priority>\n  </url>`,
            `  <url>\n    <loc>${escapeXml(`${normalizedBase}/concerts`)}</loc>\n    <changefreq>hourly</changefreq>\n    <priority>0.9</priority>\n  </url>`,
          ]
        : [];

    const urls = [
      ...rootUrls,
      ...concerts.map((concert) => {
        const lastModSource = concert.updatedAt || concert.startsAt;
        const lastMod =
          lastModSource instanceof Date
            ? lastModSource.toISOString()
            : new Date(lastModSource).toISOString();
        const loc = `${normalizedBase}/concerts/${encodeURIComponent(concert.slug || concert.id)}`;
        return `  <url>\n    <loc>${escapeXml(loc)}</loc>\n    <lastmod>${lastMod}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.8</priority>\n  </url>`;
      }),
    ];

    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      ...urls,
      '</urlset>',
    ].join('\n');
  }

  async generatePublicSitemapIndexXml(
    baseUrl = this.configService.get<string>('PUBLIC_WEB_ORIGIN') ||
      'https://nido-api-9ed65.web.app',
    pageSize = 1000,
  ): Promise<string> {
    const normalizedBase = baseUrl.replace(/\/+$/, '');
    const safePageSize = Math.min(
      50000,
      Math.max(1, Math.floor(Number(pageSize) || 1000)),
    );

    const totalApproved = await this.concertRepository
      .createQueryBuilder('concert')
      .where('concert.catalogStatus = :activeCatalogStatus', {
        activeCatalogStatus: ConcertCatalogStatus.ACTIVE,
      })
      .andWhere('concert.isAdminApproved = :isAdminApproved', {
        isAdminApproved: true,
      })
      .getCount();

    const totalPages = Math.max(1, Math.ceil(totalApproved / safePageSize));
    const escapeXml = (val: string) =>
      val
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');

    const sitemaps = Array.from({ length: totalPages }, (_, idx) => {
      const pageNum = idx + 1;
      const loc = `${normalizedBase}/sitemap.xml?page=${pageNum}`;
      return `  <sitemap>\n    <loc>${escapeXml(loc)}</loc>\n  </sitemap>`;
    });

    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      ...sitemaps,
      '</sitemapindex>',
    ].join('\n');
  }

  private async findWithQuery(
    qb: ReturnType<Repository<Concert>['createQueryBuilder']>,
    query: ListConcertsDto,
    currentUser?: User,
    includeAdminMetadata = false,
  ) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;

    qb.leftJoinAndSelect('concert.venue', 'venue')
      .leftJoinAndSelect('concert.lineup', 'lineup')
      .leftJoinAndSelect('lineup.band', 'band')
      .leftJoinAndSelect('concert.sets', 'set')
      .leftJoinAndSelect('set.band', 'setBand');

    if (query.q?.trim()) {
      const searchTokens = query.q
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 6);
      searchTokens.forEach((token, i) => {
        const paramKey = `q_${i}`;
        qb.andWhere(
          `(
            concert.title ILIKE :${paramKey}
            OR concert.genre ILIKE :${paramKey}
            OR concert.description ILIKE :${paramKey}
            OR venue.name ILIKE :${paramKey}
            OR venue.city ILIKE :${paramKey}
            OR venue.region ILIKE :${paramKey}
            OR band.name ILIKE :${paramKey}
          )`,
          {
            [paramKey]: `%${token}%`,
          },
        );
      });
    }

    if (query.genre) {
      qb.andWhere('concert.genre = :genre', { genre: query.genre });
    }

    if (query.city?.trim()) {
      const cityName = query.city.trim();
      const citySlug = cityName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      const clusterSlugs = CITY_METRO_CLUSTERS[citySlug];
      if (clusterSlugs?.length) {
        const clusterCityNames = Array.from(
          new Set(
            clusterSlugs.flatMap((slug) => [slug, slug.replace(/-/g, ' ')]),
          ),
        );
        qb.andWhere(
          '(venue.citySlug IN (:...clusterSlugs) OR LOWER(venue.city) IN (:...clusterCityNames))',
          {
            clusterSlugs,
            clusterCityNames,
          },
        );
      } else {
        qb.andWhere(
          '(venue.citySlug = :citySlug OR venue.city ILIKE :cityName)',
          {
            citySlug,
            cityName,
          },
        );
      }
    }

    if (query.region?.trim()) {
      const regionName = query.region.trim();
      const rawSlug = regionName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      const matchedCode =
        US_STATE_NAME_TO_CODE[rawSlug.replace(/-/g, ' ').toUpperCase()];
      const regionSlug = matchedCode ? matchedCode.toLowerCase() : rawSlug;
      const altRegionName = matchedCode
        ? matchedCode
        : (US_STATE_CODE_TO_NAME[rawSlug.toUpperCase()] ?? regionName);
      qb.andWhere(
        '(venue.regionSlug = :regionSlug OR venue.regionSlug = :rawSlug OR venue.region ILIKE :regionName OR venue.region ILIKE :altRegionName)',
        {
          regionSlug,
          rawSlug,
          regionName,
          altRegionName,
        },
      );
    }

    if (query.venueId) {
      qb.andWhere('concert.venueId = :venueId', { venueId: query.venueId });
    }

    if (query.bandId) {
      qb.andWhere(
        `(
          EXISTS (SELECT 1 FROM concert_band_lineups filterLineup WHERE filterLineup.concert_id = concert.id AND filterLineup.band_id = :bandId)
          OR EXISTS (SELECT 1 FROM concert_sets filterSet WHERE filterSet.concert_id = concert.id AND filterSet.band_id = :bandId)
        )`,
        { bandId: query.bandId },
      );
    }

    if (query.startsAfter) {
      qb.andWhere('concert.startsAt >= :startsAfter', {
        startsAfter: query.startsAfter,
      });
    }

    if (query.startsBefore) {
      qb.andWhere('concert.startsAt <= :startsBefore', {
        startsBefore: query.startsBefore,
      });
    }

    const total = await qb.clone().getCount();
    const trendingSince = this.getTrendingSince();
    const currentUserId = currentUser?.id ?? null;

    // Correlated subqueries decorate each concert without forcing the relation
    // columns selected above into a brittle GROUP BY clause.
    qb.addSelect(
      (subquery) =>
        subquery
          .select('COUNT(*)')
          .from('concert_upvotes', 'upvote')
          .where('upvote.concert_id = concert.id'),
      'upvote_count',
    )
      .addSelect(
        (subquery) =>
          subquery
            .select('COUNT(*)')
            .from('concert_upvotes', 'trendingUpvote')
            .where('trendingUpvote.concert_id = concert.id')
            .andWhere('trendingUpvote.created_at >= :trendingSince'),
        'trending_week_upvotes',
      )
      .addSelect(
        (subquery) =>
          subquery
            .select('COUNT(*)')
            .from('concert_upvotes', 'myUpvote')
            .where('myUpvote.concert_id = concert.id')
            .andWhere('myUpvote.user_id = :currentUserId'),
        'upvoted_by_me_count',
      )
      .addSelect(
        (subquery) =>
          subquery
            .select('MAX(syncEvent.calendar_id)')
            .from('concert_sync_events', 'syncEvent')
            .where('syncEvent.concert_id = concert.id'),
        'sync_calendar_id',
      )
      .addSelect(
        (subquery) =>
          subquery
            .select('MAX(syncEvent.calendar_event_id)')
            .from('concert_sync_events', 'syncEvent')
            .where('syncEvent.concert_id = concert.id'),
        'sync_calendar_event_id',
      )
      .addSelect(
        (subquery) =>
          subquery
            .select('MAX(syncEvent.last_synced_at)')
            .from('concert_sync_events', 'syncEvent')
            .where('syncEvent.concert_id = concert.id'),
        'sync_last_synced_at',
      )
      .addSelect(
        (subquery) =>
          subquery
            .select('COALESCE(BOOL_OR(syncEvent.needs_guidance), false)')
            .from('concert_sync_events', 'syncEvent')
            .where('syncEvent.concert_id = concert.id'),
        'sync_needs_guidance',
      )
      .addSelect(
        (subquery) =>
          subquery
            .select(
              `COALESCE(
                MAX(upload.id::text),
                (
                  SELECT MAX(cand_job.concert_upload_id::text)
                  FROM ingestion_candidates cand
                  INNER JOIN ingestion_jobs cand_job ON cand_job.id = cand.ingestion_job_id
                  WHERE cand.published_concert_id = concert.id::text
                )
              )`,
            )
            .from('concert_uploads', 'upload')
            .where('upload.concert_id = concert.id'),
        'upload_id',
      )
      .setParameter('trendingSince', trendingSince)
      .setParameter('currentUserId', currentUserId);

    if (query.sort === 'trending_week') {
      qb.orderBy('trending_week_upvotes', 'DESC')
        .addOrderBy('upvote_count', 'DESC')
        .addOrderBy('concert.startsAt', 'ASC')
        .addOrderBy('concert.id', 'ASC');
    } else if (query.sort === 'featured') {
      qb.orderBy('concert.isFeatured', 'DESC')
        .addOrderBy('concert.startsAt', 'ASC')
        .addOrderBy('concert.id', 'ASC');
    } else if (query.sort === 'top_picks') {
      qb.orderBy('concert.isTopPick', 'DESC')
        .addOrderBy('concert.topPickScore', 'DESC', 'NULLS LAST')
        .addOrderBy('concert.startsAt', 'ASC')
        .addOrderBy('concert.id', 'ASC');
    } else if (query.sort === 'latest') {
      qb.orderBy('concert.startsAt', 'DESC').addOrderBy('concert.id', 'DESC');
    } else if (query.sort === 'recently_added') {
      qb.orderBy('concert.createdAt', 'DESC').addOrderBy('concert.id', 'DESC');
    } else {
      qb.orderBy('concert.startsAt', 'ASC').addOrderBy('concert.id', 'ASC');
    }

    const { entities, raw } = await qb
      .skip((page - 1) * pageSize)
      .take(pageSize)
      .getRawAndEntities();

    const rawByConcertId = new Map<string, Record<string, unknown>>(
      raw.map((row) => {
        const typedRow = row as Record<string, unknown>;
        return [String(typedRow.concert_id), typedRow];
      }),
    );

    const data = entities.map((concert) =>
      this.withEngagement(
        concert,
        this.mapRawEngagement(rawByConcertId.get(concert.id)),
        this.mapRawSyncSource(rawByConcertId.get(concert.id)),
        this.mapRawPosterUrl(rawByConcertId.get(concert.id)),
        includeAdminMetadata,
      ),
    );

    return { data, total, page, pageSize };
  }

  async createForOwner(owner: User, dto: CreateConcertDto) {
    const venue = dto.venueId ? ({ id: dto.venueId } as Venue) : null;

    let lineup: ConcertBandLineup[] = [];
    if (dto.lineup && dto.lineup.length > 0) {
      lineup = dto.lineup.map((item) => {
        const cbl = new ConcertBandLineup();
        cbl.bandId = item.bandId;
        cbl.band = { id: item.bandId } as Band;
        cbl.performanceRole = item.role ?? PerformanceRole.SUPPORT;
        cbl.performanceOrder = item.order ?? 0;
        return cbl;
      });
    } else if (dto.bandIds && dto.bandIds.length > 0) {
      lineup = dto.bandIds.map((id, index) => {
        const cbl = new ConcertBandLineup();
        cbl.bandId = id;
        cbl.band = { id } as Band;
        cbl.performanceRole = PerformanceRole.HEADLINER;
        cbl.performanceOrder = index;
        return cbl;
      });
    }

    let sets: ConcertSet[] = [];
    if (dto.sets && dto.sets.length > 0) {
      sets = dto.sets.map((setDto) => {
        const cs = new ConcertSet();
        cs.bandId = setDto.bandId;
        cs.band = { id: setDto.bandId } as Band;
        cs.stageName = setDto.stageName;
        cs.startsAt = new Date(setDto.startsAt);
        cs.endsAt = new Date(setDto.endsAt);
        return cs;
      });
    }

    const normalizedTitle = this.normalizeRequiredString(dto.title);
    const parsedStartsAt = new Date(dto.startsAt);
    const slug = await generateUniqueConcertSlug(
      this.concertRepository,
      normalizedTitle,
      parsedStartsAt,
    );

    const concert = this.concertRepository.create({
      owner,
      title: normalizedTitle,
      slug,
      genre: this.normalizeRequiredString(dto.genre),
      startsAt: parsedStartsAt,
      endsAt: dto.endsAt ? new Date(dto.endsAt) : null,
      venue,
      lineup,
      sets,
      description: this.normalizeOptionalString(dto.description),
    });

    const savedConcert = await this.concertRepository.save(concert);
    const reloaded = await this.concertRepository.findOne({
      where: { id: savedConcert.id },
      relations: ['venue', 'lineup', 'sets'],
    });

    return this.withEngagement(reloaded!, {
      upvoteCount: 0,
      upvotedByMe: false,
      trendingWeekUpvotes: 0,
    });
  }

  async findOneForOwner(id: string, owner: User) {
    const concert = await this.concertRepository.findOne({
      where: { id, owner: { id: owner.id } },
      relations: ['owner', 'venue', 'lineup', 'sets'],
    });

    if (!concert) {
      throw new NotFoundException('Concert not found');
    }

    return concert;
  }

  async findOneForViewer(idOrSlug: string, currentUser?: User) {
    const normalizedIdOrSlug = idOrSlug.trim();
    const qb = this.concertRepository.createQueryBuilder('concert');
    if (isConcertUuid(normalizedIdOrSlug)) {
      qb.where('(concert.id = :id OR concert.slug = :slug)', {
        id: normalizedIdOrSlug,
        slug: normalizedIdOrSlug,
      });
    } else {
      qb.where('concert.slug = :slug', { slug: normalizedIdOrSlug });
    }

    if (currentUser?.id) {
      qb.andWhere(
        '((concert.catalogStatus = :activeCatalogStatus AND concert.isAdminApproved = :isAdminApproved) OR (concert.owner_id = :ownerId AND concert.catalogStatus = :activeCatalogStatus))',
        {
          activeCatalogStatus: ConcertCatalogStatus.ACTIVE,
          isAdminApproved: true,
          ownerId: currentUser.id,
        },
      );
    } else {
      qb.andWhere('concert.catalogStatus = :activeCatalogStatus', {
        activeCatalogStatus: ConcertCatalogStatus.ACTIVE,
      }).andWhere('concert.isAdminApproved = :isAdminApproved', {
        isAdminApproved: true,
      });
    }

    const result = await this.findWithQuery(
      qb,
      { page: 1, pageSize: 1 },
      currentUser,
      false,
    );

    if (!result.data[0]) {
      throw new NotFoundException('Concert not found');
    }

    return result.data[0];
  }

  async updateForOwner(id: string, owner: User, dto: UpdateConcertDto) {
    const concert = await this.findOneForOwner(id, owner);
    if (
      concert.catalogStatus !== ConcertCatalogStatus.ACTIVE ||
      concert.editorialLockedAt ||
      concert.isAdminApproved
    ) {
      throw new ConflictException(
        'This concert is under admin control and cannot be edited by its owner.',
      );
    }

    const saved = await this.concertRepository.manager.transaction(
      async (manager) => {
        const update: Partial<Concert> = {};
        if (dto.title !== undefined) {
          update.title = this.normalizeRequiredString(dto.title);
        }
        if (dto.genre !== undefined) {
          update.genre = this.normalizeRequiredString(dto.genre);
        }
        if (dto.startsAt !== undefined) {
          update.startsAt = new Date(dto.startsAt);
        }
        if (dto.endsAt !== undefined) {
          update.endsAt = dto.endsAt ? new Date(dto.endsAt) : null;
        }
        if (dto.venueId !== undefined) {
          update.venueId = dto.venueId;
        }
        if (dto.description !== undefined) {
          update.description = this.normalizeOptionalString(dto.description);
        }
        if (
          dto.title !== undefined ||
          dto.startsAt !== undefined ||
          !concert.slug
        ) {
          update.slug = await generateUniqueConcertSlug(
            this.concertRepository,
            update.title ?? concert.title,
            update.startsAt ?? concert.startsAt,
            concert.id,
          );
        }

        const claim = await manager
          .createQueryBuilder()
          .update(Concert)
          .set(update)
          .where('id = :id', { id: concert.id })
          .andWhere('owner_id = :ownerId', { ownerId: owner.id })
          .andWhere('version = :observedVersion', {
            observedVersion: concert.version,
          })
          .andWhere('catalog_status = :activeCatalogStatus', {
            activeCatalogStatus: ConcertCatalogStatus.ACTIVE,
          })
          .andWhere('is_admin_approved = false')
          .andWhere('editorial_locked_at IS NULL')
          .execute();

        if (claim.affected !== 1) {
          throw new ConflictException(
            'Concert changed while the update was being saved. Refresh and try again.',
          );
        }

        if (dto.lineup !== undefined || dto.bandIds !== undefined) {
          await manager.delete(ConcertBandLineup, { concertId: concert.id });
          const lineup = dto.lineup?.length
            ? dto.lineup.map((item) => {
                const entry = new ConcertBandLineup();
                entry.concertId = concert.id;
                entry.bandId = item.bandId;
                entry.band = { id: item.bandId } as Band;
                entry.performanceRole = item.role ?? PerformanceRole.SUPPORT;
                entry.performanceOrder = item.order ?? 0;
                return entry;
              })
            : (dto.bandIds ?? []).map((bandId, index) => {
                const entry = new ConcertBandLineup();
                entry.concertId = concert.id;
                entry.bandId = bandId;
                entry.band = { id: bandId } as Band;
                entry.performanceRole = PerformanceRole.HEADLINER;
                entry.performanceOrder = index;
                return entry;
              });
          if (lineup.length) {
            await manager.save(ConcertBandLineup, lineup);
          }
        }

        if (dto.sets !== undefined) {
          await manager.delete(ConcertSet, { concertId: concert.id });
          const sets = dto.sets.map((setDto) => {
            const set = new ConcertSet();
            set.concertId = concert.id;
            set.bandId = setDto.bandId;
            set.band = { id: setDto.bandId } as Band;
            set.stageName = setDto.stageName;
            set.startsAt = new Date(setDto.startsAt);
            set.endsAt = new Date(setDto.endsAt);
            return set;
          });
          if (sets.length) {
            await manager.save(ConcertSet, sets);
          }
        }

        return manager.findOneOrFail(Concert, {
          where: { id: concert.id, owner: { id: owner.id } },
          relations: ['owner', 'venue', 'lineup', 'sets'],
        });
      },
    );

    const engagement = await this.getEngagement(saved.id, owner);
    return this.withEngagement(saved, engagement, null, null, false);
  }

  async removeForOwner(id: string, owner: User) {
    const concert = await this.findOneForOwner(id, owner);
    if (
      concert.catalogStatus !== ConcertCatalogStatus.ACTIVE ||
      concert.editorialLockedAt ||
      concert.isAdminApproved
    ) {
      throw new ConflictException(
        'This concert is under admin control and cannot be deleted by its owner.',
      );
    }
    const result = await this.concertRepository
      .createQueryBuilder()
      .delete()
      .from(Concert)
      .where('id = :id', { id: concert.id })
      .andWhere('owner_id = :ownerId', { ownerId: owner.id })
      .andWhere('version = :observedVersion', {
        observedVersion: concert.version,
      })
      .andWhere('catalog_status = :activeCatalogStatus', {
        activeCatalogStatus: ConcertCatalogStatus.ACTIVE,
      })
      .andWhere('is_admin_approved = false')
      .andWhere('editorial_locked_at IS NULL')
      .execute();

    if (result.affected !== 1) {
      throw new ConflictException(
        'This concert changed or is under admin control and cannot be deleted by its owner.',
      );
    }
  }

  async setAdminApproval(id: string, reviewer: User, approved: boolean) {
    const concert = await this.findOne(id);
    const update: Partial<Concert> = {
      isAdminApproved: approved,
      adminApprovedAt: approved ? new Date() : null,
      adminApprovedByUserId: approved ? reviewer.id : null,
    };
    if (!approved) {
      update.isTopPick = false;
      update.topPickScore = null;
      update.topPickRefreshedAt = new Date();
    }

    const result = await this.concertRepository
      .createQueryBuilder()
      .update(Concert)
      .set(update)
      .where('id = :id', { id })
      .andWhere('version = :observedVersion', {
        observedVersion: concert.version,
      })
      .execute();

    if (result.affected !== 1) {
      throw new ConflictException(
        'Concert changed while approval was being saved. Refresh and try again.',
      );
    }

    return this.findOneAdmin(id);
  }

  async setBulkAdminApproval(
    concertIds: string[],
    reviewer: User,
    approved: boolean,
  ) {
    if (!concertIds || concertIds.length === 0) {
      return { totalRequested: 0, updatedCount: 0, approved };
    }

    const uniqueIds = Array.from(new Set(concertIds));
    const update: Partial<Concert> = {
      isAdminApproved: approved,
      adminApprovedAt: approved ? new Date() : null,
      adminApprovedByUserId: approved ? reviewer.id : null,
    };
    if (!approved) {
      update.isTopPick = false;
      update.topPickScore = null;
      update.topPickRefreshedAt = new Date();
    }

    const result = await this.concertRepository
      .createQueryBuilder()
      .update(Concert)
      .set(update)
      .where('id IN (:...uniqueIds)', { uniqueIds })
      .execute();

    return {
      totalRequested: uniqueIds.length,
      updatedCount: result.affected ?? 0,
      approved,
    };
  }

  async findOneAdmin(id: string) {
    const qb = this.concertRepository
      .createQueryBuilder('concert')
      .where('concert.id = :id', { id });
    const result = await this.findWithQuery(
      qb,
      { page: 1, pageSize: 1 },
      undefined,
      true,
    );

    if (!result.data[0]) {
      throw new NotFoundException('Concert not found');
    }

    return result.data[0];
  }

  async updateAdmin(id: string, dto: UpdateAdminConcertDto) {
    const contentChanged =
      dto.title !== undefined ||
      dto.genre !== undefined ||
      dto.startsAt !== undefined ||
      dto.endsAt !== undefined ||
      dto.venueId !== undefined ||
      dto.description !== undefined ||
      dto.ticketUrl !== undefined ||
      dto.lineupArtistNames !== undefined;

    if (contentChanged && dto.resumeSyncUpdates) {
      throw new BadRequestException(
        'Edit concert content or resume calendar updates, not both at once',
      );
    }

    const concert = await this.findOne(id);

    if (concert.version !== dto.expectedVersion) {
      throw new ConflictException(
        'Concert changed after it was loaded. Refresh and try again.',
      );
    }

    const resultingStatus = dto.catalogStatus ?? concert.catalogStatus;
    if (
      dto.isFeatured === true &&
      resultingStatus !== ConcertCatalogStatus.ACTIVE
    ) {
      throw new BadRequestException('Only active concerts can be featured');
    }

    const update: Partial<Concert> = {};
    if (dto.title !== undefined) {
      update.title = this.normalizeRequiredString(dto.title);
    }
    if (dto.genre !== undefined) {
      update.genre = this.normalizeRequiredString(dto.genre);
    }
    if (dto.startsAt !== undefined) {
      update.startsAt = new Date(dto.startsAt);
    }
    if (dto.endsAt !== undefined) {
      update.endsAt = dto.endsAt ? new Date(dto.endsAt) : null;
    }
    if (dto.venueId !== undefined) {
      update.venueId = dto.venueId;
    }
    if (dto.description !== undefined) {
      update.description = this.normalizeOptionalString(dto.description);
    }
    if (dto.ticketUrl !== undefined) {
      update.ticketUrl = this.normalizeOptionalString(dto.ticketUrl);
    }
    if (contentChanged) {
      update.editorialLockedAt = new Date();
    } else if (dto.resumeSyncUpdates) {
      update.editorialLockedAt = null;
    }
    if (dto.catalogStatus !== undefined) {
      update.catalogStatus = dto.catalogStatus;
    }
    if (resultingStatus !== ConcertCatalogStatus.ACTIVE) {
      update.isFeatured = false;
    } else if (dto.isFeatured !== undefined) {
      update.isFeatured = dto.isFeatured;
    }
    if (
      !concert.slug ||
      (!concert.isAdminApproved &&
        (dto.title !== undefined || dto.startsAt !== undefined))
    ) {
      update.slug = await generateUniqueConcertSlug(
        this.concertRepository,
        update.title ?? concert.title,
        update.startsAt ?? concert.startsAt,
        concert.id,
      );
    }

    let resolvedBands: Band[] | undefined;
    if (dto.lineupArtistNames !== undefined) {
      const seenNames = new Set<string>();
      const cleanedNames: string[] = [];
      for (const rawName of dto.lineupArtistNames) {
        const trimmed = rawName.trim();
        if (!trimmed) continue;
        const key = trimmed.toLowerCase();
        if (seenNames.has(key)) continue;
        seenNames.add(key);
        cleanedNames.push(trimmed);
      }
      resolvedBands =
        cleanedNames.length > 0
          ? await this.bandService.findOrCreateManyByName(cleanedNames)
          : [];
    }

    await this.concertRepository.manager.transaction(async (manager) => {
      const result = await manager
        .createQueryBuilder()
        .update(Concert)
        .set(update)
        .where('id = :id', { id })
        .andWhere('version = :expectedVersion', {
          expectedVersion: dto.expectedVersion,
        })
        .execute();

      if (result.affected !== 1) {
        throw new ConflictException(
          'Concert changed while the update was being saved. Refresh and try again.',
        );
      }

      if (resolvedBands !== undefined) {
        await manager.delete(ConcertBandLineup, { concertId: id });
        if (resolvedBands.length > 0) {
          const lineupEntries = resolvedBands.map((band, index) => {
            const entry = new ConcertBandLineup();
            entry.concertId = id;
            entry.bandId = band.id;
            entry.band = band;
            entry.performanceOrder = index;
            entry.performanceRole =
              index === 0 ? PerformanceRole.HEADLINER : PerformanceRole.SUPPORT;
            return entry;
          });
          await manager.save(ConcertBandLineup, lineupEntries);
        }
      }
    });

    return this.findOneAdmin(id);
  }

  async upvote(id: string, user: User) {
    await this.findOnePublic(id);

    await this.concertUpvoteRepository
      .createQueryBuilder()
      .insert()
      .into(ConcertUpvote)
      .values({
        concert: { id },
        user: { id: user.id },
      })
      .orIgnore()
      .execute();

    const engagement = await this.getEngagement(id, user);
    await this.findOnePublic(id);
    return engagement;
  }

  async removeUpvote(id: string, user: User) {
    await this.findOnePublic(id);

    await this.concertUpvoteRepository
      .createQueryBuilder()
      .delete()
      .from(ConcertUpvote)
      .where('concert_id = :concertId', { concertId: id })
      .andWhere('user_id = :userId', { userId: user.id })
      .andWhere(
        `EXISTS (
          SELECT 1 FROM concerts concert
          WHERE concert.id = :concertId
            AND concert.catalog_status = :activeCatalogStatus
            AND concert.is_admin_approved = true
        )`,
        { activeCatalogStatus: ConcertCatalogStatus.ACTIVE },
      )
      .execute();

    const engagement = await this.getEngagement(id, user);
    await this.findOnePublic(id);
    return engagement;
  }

  private async findOne(id: string) {
    const concert = await this.concertRepository.findOne({
      where: { id },
      relations: ['venue', 'lineup', 'sets'],
    });

    if (!concert) {
      throw new NotFoundException('Concert not found');
    }

    return concert;
  }

  private async findOnePublic(id: string) {
    const concert = await this.concertRepository.findOne({
      where: {
        id,
        catalogStatus: ConcertCatalogStatus.ACTIVE,
        isAdminApproved: true,
      },
    });

    if (!concert) {
      throw new NotFoundException('Concert not found');
    }

    return concert;
  }

  private async getEngagement(id: string, user: User) {
    const trendingSince = this.getTrendingSince();
    const raw = await this.concertUpvoteRepository
      .createQueryBuilder('upvote')
      .select('COUNT(DISTINCT upvote.id)', 'upvote_count')
      .addSelect(
        'COUNT(DISTINCT upvote.id) FILTER (WHERE upvote.created_at >= :trendingSince)',
        'trending_week_upvotes',
      )
      .addSelect('COUNT(DISTINCT myUpvote.id)', 'upvoted_by_me_count')
      .leftJoin(
        ConcertUpvote,
        'myUpvote',
        'myUpvote.concert_id = :concertId AND myUpvote.user_id = :userId',
        { concertId: id, userId: user.id },
      )
      .where('upvote.concert_id = :concertId', { concertId: id })
      .setParameter('trendingSince', trendingSince)
      .getRawOne<Record<string, unknown>>();

    return {
      concertId: id,
      ...this.mapRawEngagement(raw),
    };
  }

  private getTrendingSince() {
    const trendingSince = new Date();
    trendingSince.setDate(trendingSince.getDate() - 7);
    return trendingSince;
  }

  private mapRawEngagement(raw?: Record<string, unknown>): ConcertEngagement {
    return {
      upvoteCount: Number(raw?.upvote_count ?? 0),
      upvotedByMe: Number(raw?.upvoted_by_me_count ?? 0) > 0,
      trendingWeekUpvotes: Number(raw?.trending_week_upvotes ?? 0),
    };
  }

  private mapRawSyncSource(
    raw?: Record<string, unknown>,
  ): ConcertSyncSource | null {
    const calendarId = raw?.sync_calendar_id;
    const calendarEventId = raw?.sync_calendar_event_id;
    if (!calendarId || !calendarEventId) {
      return null;
    }

    return {
      source: 'google_calendar',
      calendarId: String(calendarId),
      calendarEventId: String(calendarEventId),
      lastSyncedAt: raw?.sync_last_synced_at
        ? new Date(String(raw.sync_last_synced_at))
        : null,
      needsGuidance: raw?.sync_needs_guidance === true,
    };
  }

  private mapRawPosterUrl(raw?: Record<string, unknown>): string | null {
    const uploadId = raw?.upload_id;
    if (!uploadId) {
      return null;
    }
    return `/ingestion/uploads/${uploadId}/image`;
  }

  private withEngagement<T extends Concert>(
    concert: T,
    engagement: ConcertEngagement,
    syncSource: ConcertSyncSource | null = null,
    posterUrl: string | null = null,
    includeAdminMetadata = true,
  ) {
    const publicSyncSource: PublicConcertSyncSource | null = syncSource
      ? {
          source: syncSource.source,
          lastSyncedAt: syncSource.lastSyncedAt ?? null,
        }
      : null;

    if (includeAdminMetadata) {
      return {
        ...concert,
        ...engagement,
        syncSource,
        posterUrl,
      };
    }

    const {
      catalogStatus: _catalogStatus,
      editorialLockedAt: _editorialLockedAt,
      version: _version,
      adminApprovedByUserId: _adminApprovedByUserId,
      ...publicConcert
    } = concert;

    return {
      ...publicConcert,
      ...engagement,
      syncSource: publicSyncSource,
      posterUrl,
    };
  }

  private normalizeRequiredString(value: string) {
    return value.trim();
  }

  private normalizeOptionalString(value?: string | null) {
    if (value === undefined || value === null) {
      return null;
    }
    const trimmed = value.trim();
    return trimmed.length ? trimmed : null;
  }
}
