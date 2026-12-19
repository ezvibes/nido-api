import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { ConcertService } from './concert.service';
import { Concert, ConcertCatalogStatus } from './entities/concert.entity';
import {
  ConcertBandLineup,
  PerformanceRole,
} from './entities/concert-band-lineup.entity';
import { ConcertUpvote } from './entities/concert-upvote.entity';
import { User } from '../users/entities/user.entity';
import {
  AdminConcertApprovalFilter,
  AdminConcertCatalogFilter,
  ListAdminConcertsDto,
} from './dto/list-admin-concerts.dto';

const createQueryBuilderMock = () => {
  const qb: Record<string, jest.Mock> = {};
  [
    'where',
    'andWhere',
    'leftJoin',
    'leftJoinAndSelect',
    'addSelect',
    'setParameter',
    'groupBy',
    'orderBy',
    'addOrderBy',
    'skip',
    'take',
    'insert',
    'into',
    'values',
    'orIgnore',
    'delete',
    'from',
    'select',
    'update',
    'set',
  ].forEach((method) => {
    qb[method] = jest.fn().mockReturnValue(qb);
  });
  qb.clone = jest.fn().mockReturnValue(qb);
  qb.getCount = jest.fn();
  qb.getRawAndEntities = jest.fn();
  qb.getRawOne = jest.fn();
  qb.getRawMany = jest.fn();
  qb.getOne = jest.fn();
  qb.getMany = jest.fn();
  qb.execute = jest.fn();
  return qb;
};

describe('ConcertService', () => {
  const concertRepository = {
    createQueryBuilder: jest.fn(),
    create: jest.fn(),
    save: jest.fn(),
    findOne: jest.fn(),
    remove: jest.fn(),
    manager: {
      delete: jest.fn().mockResolvedValue(undefined),
      transaction: jest.fn(),
      createQueryBuilder: jest.fn(),
      save: jest.fn(),
      findOneOrFail: jest.fn(),
    },
  };
  const concertUpvoteRepository = {
    createQueryBuilder: jest.fn(),
  };
  const genreRepository = {
    find: jest.fn(),
  };
  const configService = {
    get: jest.fn(),
  };
  const bandService = {
    findOrCreateManyByName: jest.fn(),
  };

  let service: ConcertService;
  const owner = { id: 3 } as User;

  beforeEach(() => {
    jest.clearAllMocks();
    configService.get.mockReturnValue(undefined);
    bandService.findOrCreateManyByName.mockResolvedValue([]);
    concertRepository.manager.transaction.mockImplementation(
      async (
        callback: (manager: typeof concertRepository.manager) => unknown,
      ) => callback(concertRepository.manager),
    );
    service = new ConcertService(
      concertRepository as any,
      concertUpvoteRepository as any,
      genreRepository as any,
      configService as any,
      bandService as any,
    );
  });

  it('returns concerts with engagement counts and trending ordering', async () => {
    const qb = createQueryBuilderMock();
    const concert = {
      id: 'concert-1',
      title: 'Show',
      genre: 'Rock',
      startsAt: new Date('2026-06-01T00:00:00.000Z'),
      catalogStatus: ConcertCatalogStatus.ACTIVE,
      editorialLockedAt: new Date('2026-05-31T00:00:00.000Z'),
      version: 3,
      isFeatured: true,
      venue: {
        name: 'The Pour House',
        city: 'Raleigh',
        region: 'NC',
      },
      lineup: [
        {
          performanceOrder: 0,
          performanceRole: 'headliner',
          band: { name: 'Example Band', genres: ['Indie Rock'] },
        },
      ],
    } as unknown as Concert;
    concertRepository.createQueryBuilder.mockReturnValue(qb);
    qb.getCount.mockResolvedValue(1);
    qb.getRawAndEntities.mockResolvedValue({
      entities: [concert],
      raw: [
        {
          concert_id: 'concert-1',
          upvote_count: '4',
          upvoted_by_me_count: '1',
          trending_week_upvotes: '2',
        },
      ],
    });

    const result = await service.findAllForOwner(owner, {
      sort: 'trending_week',
      page: 1,
      pageSize: 20,
    });

    expect(qb.leftJoin).not.toHaveBeenCalled();
    expect(qb.addSelect).toHaveBeenCalledTimes(8);
    expect(qb.groupBy).not.toHaveBeenCalled();
    expect(qb.orderBy).toHaveBeenCalledWith('trending_week_upvotes', 'DESC');
    expect(qb.addOrderBy).toHaveBeenCalledWith('concert.id', 'ASC');
    expect(result.total).toBe(1);
    expect(result.data[0]).toEqual(
      expect.objectContaining({
        id: 'concert-1',
        upvoteCount: 4,
        upvotedByMe: true,
        trendingWeekUpvotes: 2,
        isFeatured: true,
        venue: expect.objectContaining({
          name: 'The Pour House',
          city: 'Raleigh',
          region: 'NC',
        }),
        lineup: [
          expect.objectContaining({
            performanceRole: 'headliner',
            band: expect.objectContaining({ name: 'Example Band' }),
          }),
        ],
      }),
    );
    expect(result.data[0]).not.toHaveProperty('venues');
    expect(result.data[0]).not.toHaveProperty('artists');
    expect(result.data[0]).not.toHaveProperty('catalogStatus');
    expect(result.data[0]).not.toHaveProperty('editorialLockedAt');
    expect(result.data[0]).not.toHaveProperty('version');
  });

  it('uses a null user parameter for anonymous shared-feed requests', async () => {
    const qb = createQueryBuilderMock();
    concertRepository.createQueryBuilder.mockReturnValue(qb);
    qb.getCount.mockResolvedValue(0);
    qb.getRawAndEntities.mockResolvedValue({ entities: [], raw: [] });

    await service.findAll({ sort: 'soonest', page: 1, pageSize: 20 });

    expect(qb.where).toHaveBeenCalledWith(
      'concert.catalogStatus = :activeCatalogStatus',
      { activeCatalogStatus: ConcertCatalogStatus.ACTIVE },
    );
    expect(qb.andWhere).toHaveBeenCalledWith(
      'concert.isAdminApproved = :isAdminApproved',
      { isAdminApproved: true },
    );
    expect(qb.setParameter).toHaveBeenCalledWith('currentUserId', null);
    expect(qb.addSelect).toHaveBeenCalledTimes(8);
    expect(qb.groupBy).not.toHaveBeenCalled();
  });

  it('sorts manual Featured separately from algorithmic Top Picks', async () => {
    const featuredQb = createQueryBuilderMock();
    const topPicksQb = createQueryBuilderMock();
    concertRepository.createQueryBuilder
      .mockReturnValueOnce(featuredQb)
      .mockReturnValueOnce(topPicksQb);
    featuredQb.getCount.mockResolvedValue(0);
    featuredQb.getRawAndEntities.mockResolvedValue({ entities: [], raw: [] });
    topPicksQb.getCount.mockResolvedValue(0);
    topPicksQb.getRawAndEntities.mockResolvedValue({ entities: [], raw: [] });

    await service.findAll({ sort: 'featured', page: 1, pageSize: 20 });
    await service.findAll({ sort: 'top_picks', page: 1, pageSize: 20 });

    expect(featuredQb.orderBy).toHaveBeenCalledWith(
      'concert.isFeatured',
      'DESC',
    );
    expect(topPicksQb.orderBy).toHaveBeenCalledWith(
      'concert.isTopPick',
      'DESC',
    );
  });

  it('sorts concerts by latest date or recently added', async () => {
    const latestQb = createQueryBuilderMock();
    const recentQb = createQueryBuilderMock();
    concertRepository.createQueryBuilder
      .mockReturnValueOnce(latestQb)
      .mockReturnValueOnce(recentQb);
    latestQb.getCount.mockResolvedValue(0);
    latestQb.getRawAndEntities.mockResolvedValue({ entities: [], raw: [] });
    recentQb.getCount.mockResolvedValue(0);
    recentQb.getRawAndEntities.mockResolvedValue({ entities: [], raw: [] });

    await service.findAll({ sort: 'latest', page: 1, pageSize: 20 });
    await service.findAll({ sort: 'recently_added', page: 1, pageSize: 20 });

    expect(latestQb.orderBy).toHaveBeenCalledWith('concert.startsAt', 'DESC');
    expect(recentQb.orderBy).toHaveBeenCalledWith('concert.createdAt', 'DESC');
  });

  it('filters the admin catalog by hidden state', async () => {
    const qb = createQueryBuilderMock();
    concertRepository.createQueryBuilder.mockReturnValue(qb);
    qb.getCount.mockResolvedValue(0);
    qb.getRawAndEntities.mockResolvedValue({ entities: [], raw: [] });

    await service.findAllAdmin({
      catalogStatus: AdminConcertCatalogFilter.HIDDEN,
      page: 1,
      pageSize: 20,
    });

    expect(qb.where).toHaveBeenCalledWith(
      'concert.catalogStatus = :catalogStatus',
      { catalogStatus: ConcertCatalogStatus.HIDDEN },
    );
  });

  it('defaults the admin catalog to all states when no filter is supplied', async () => {
    const qb = createQueryBuilderMock();
    concertRepository.createQueryBuilder.mockReturnValue(qb);
    qb.getCount.mockResolvedValue(0);
    qb.getRawAndEntities.mockResolvedValue({ entities: [], raw: [] });

    await service.findAllAdmin({
      page: 1,
      pageSize: 20,
    } as ListAdminConcertsDto);

    expect(qb.where).not.toHaveBeenCalled();
    expect(qb.andWhere).not.toHaveBeenCalledWith(
      'concert.isAdminApproved = :isAdminApproved',
      expect.anything(),
    );
  });

  it('filters admin catalog by pending approval status', async () => {
    const qb = createQueryBuilderMock();
    concertRepository.createQueryBuilder.mockReturnValue(qb);
    qb.getCount.mockResolvedValue(0);
    qb.getRawAndEntities.mockResolvedValue({ entities: [], raw: [] });

    await service.findAllAdmin({
      approvalStatus: AdminConcertApprovalFilter.PENDING,
      page: 1,
      pageSize: 20,
    } as ListAdminConcertsDto);

    expect(qb.andWhere).toHaveBeenCalledWith('concert.isAdminApproved = false');
  });

  it('filters admin catalog by approved status', async () => {
    const qb = createQueryBuilderMock();
    concertRepository.createQueryBuilder.mockReturnValue(qb);
    qb.getCount.mockResolvedValue(0);
    qb.getRawAndEntities.mockResolvedValue({ entities: [], raw: [] });

    await service.findAllAdmin({
      approvalStatus: AdminConcertApprovalFilter.APPROVED,
      page: 1,
      pageSize: 20,
    } as ListAdminConcertsDto);

    expect(qb.andWhere).toHaveBeenCalledWith('concert.isAdminApproved = true');
  });

  it('sets bulk admin approval across concert ids', async () => {
    const qb = createQueryBuilderMock();
    concertRepository.createQueryBuilder.mockReturnValue(qb);
    qb.execute.mockResolvedValue({ affected: 3 });

    const reviewer = { id: 99, email: 'admin@example.com' } as User;
    const result = await service.setBulkAdminApproval(
      ['uuid-1', 'uuid-2', 'uuid-3'],
      reviewer,
      true,
    );

    expect(result).toEqual({
      totalRequested: 3,
      updatedCount: 3,
      approved: true,
    });
    expect(qb.set).toHaveBeenCalledWith(
      expect.objectContaining({
        isAdminApproved: true,
        adminApprovedByUserId: 99,
      }),
    );
    expect(qb.where).toHaveBeenCalledWith('id IN (:...uniqueIds)', {
      uniqueIds: ['uuid-1', 'uuid-2', 'uuid-3'],
    });
  });

  it('returns complete decorated metadata for admin detail responses', async () => {
    const qb = createQueryBuilderMock();
    concertRepository.createQueryBuilder.mockReturnValue(qb);
    qb.getCount.mockResolvedValue(1);
    qb.getRawAndEntities.mockResolvedValue({
      entities: [
        {
          id: 'concert-1',
          catalogStatus: ConcertCatalogStatus.HIDDEN,
          editorialLockedAt: new Date('2026-08-01T00:00:00.000Z'),
          version: 9,
        },
      ],
      raw: [
        {
          concert_id: 'concert-1',
          upvote_count: '5',
          upvoted_by_me_count: '0',
          trending_week_upvotes: '2',
          sync_calendar_id: 'primary',
          sync_calendar_event_id: 'event-1',
          upload_id: 'upload-1',
        },
      ],
    });

    const result = await service.findOneAdmin('concert-1');

    expect(result).toEqual(
      expect.objectContaining({
        id: 'concert-1',
        catalogStatus: ConcertCatalogStatus.HIDDEN,
        version: 9,
        upvoteCount: 5,
        trendingWeekUpvotes: 2,
        syncSource: expect.objectContaining({ calendarEventId: 'event-1' }),
        posterUrl: '/ingestion/uploads/upload-1/image',
      }),
    );
  });

  it('archives a concert, clears Featured, and locks edited sync content', async () => {
    const updateQb = createQueryBuilderMock();
    const responseQb = createQueryBuilderMock();
    const concert = {
      id: 'concert-1',
      title: 'Original title',
      genre: 'Rock',
      version: 4,
      catalogStatus: ConcertCatalogStatus.ACTIVE,
      isFeatured: true,
      editorialLockedAt: null,
    } as Concert;
    concertRepository.findOne.mockResolvedValue(concert);
    concertRepository.manager.createQueryBuilder.mockReturnValueOnce(updateQb);
    concertRepository.createQueryBuilder.mockReturnValueOnce(responseQb);
    updateQb.execute.mockResolvedValue({ affected: 1 });
    responseQb.getCount.mockResolvedValue(1);
    responseQb.getRawAndEntities.mockResolvedValue({
      entities: [
        {
          ...concert,
          title: 'Editorial title',
          catalogStatus: ConcertCatalogStatus.ARCHIVED,
          isFeatured: false,
          editorialLockedAt: new Date(),
          version: 5,
        },
      ],
      raw: [{ concert_id: 'concert-1' }],
    });

    await service.updateAdmin('concert-1', {
      expectedVersion: 4,
      title: 'Editorial title',
      catalogStatus: ConcertCatalogStatus.ARCHIVED,
    });

    expect(updateQb.set).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Editorial title',
        catalogStatus: ConcertCatalogStatus.ARCHIVED,
        isFeatured: false,
        editorialLockedAt: expect.any(Date),
      }),
    );
    expect(updateQb.andWhere).toHaveBeenCalledWith(
      'version = :expectedVersion',
      { expectedVersion: 4 },
    );
    expect(updateQb.setLock).toBeUndefined();
  });

  it('rejects a stale admin edit', async () => {
    concertRepository.findOne.mockResolvedValue({
      id: 'concert-1',
      version: 5,
      catalogStatus: ConcertCatalogStatus.ACTIVE,
    });

    await expect(
      service.updateAdmin('concert-1', {
        expectedVersion: 4,
        title: 'Stale title',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(concertRepository.createQueryBuilder).not.toHaveBeenCalled();
  });

  it('does not feature a hidden concert', async () => {
    concertRepository.findOne.mockResolvedValue({
      id: 'concert-1',
      version: 2,
      catalogStatus: ConcertCatalogStatus.HIDDEN,
      isFeatured: false,
    });

    await expect(
      service.updateAdmin('concert-1', {
        expectedVersion: 2,
        isFeatured: true,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('resolves and replaces ConcertBandLineup when lineupArtistNames is provided to updateAdmin', async () => {
    const updateQb = createQueryBuilderMock();
    const responseQb = createQueryBuilderMock();
    const concert = {
      id: 'concert-1',
      title: 'Yarn',
      genre: 'Americana',
      version: 3,
      catalogStatus: ConcertCatalogStatus.ACTIVE,
      isFeatured: false,
      editorialLockedAt: null,
    } as Concert;
    concertRepository.findOne.mockResolvedValue(concert);
    bandService.findOrCreateManyByName.mockResolvedValue([
      { id: 'band-1', name: 'Yarn', slug: 'yarn' },
      { id: 'band-2', name: 'Dune Dogs', slug: 'dune-dogs' },
    ]);
    concertRepository.manager.createQueryBuilder.mockReturnValueOnce(updateQb);
    concertRepository.createQueryBuilder.mockReturnValueOnce(responseQb);
    updateQb.execute.mockResolvedValue({ affected: 1 });
    responseQb.getCount.mockResolvedValue(1);
    responseQb.getRawAndEntities.mockResolvedValue({
      entities: [
        {
          ...concert,
          version: 4,
          editorialLockedAt: new Date(),
        },
      ],
      raw: [{ concert_id: 'concert-1' }],
    });

    await service.updateAdmin('concert-1', {
      expectedVersion: 3,
      title: 'Yarn, Dune Dogs',
      lineupArtistNames: ['Yarn', 'Dune Dogs', 'yarn'],
    });

    expect(bandService.findOrCreateManyByName).toHaveBeenCalledWith([
      'Yarn',
      'Dune Dogs',
    ]);
    expect(concertRepository.manager.delete).toHaveBeenCalledWith(
      ConcertBandLineup,
      { concertId: 'concert-1' },
    );
    expect(concertRepository.manager.save).toHaveBeenCalledWith(
      ConcertBandLineup,
      [
        expect.objectContaining({
          concertId: 'concert-1',
          bandId: 'band-1',
          performanceOrder: 0,
          performanceRole: PerformanceRole.HEADLINER,
        }),
        expect.objectContaining({
          concertId: 'concert-1',
          bandId: 'band-2',
          performanceOrder: 1,
          performanceRole: PerformanceRole.SUPPORT,
        }),
      ],
    );
  });

  it('creates a concert with empty engagement state', async () => {
    const savedConcert = {
      id: 'concert-1',
      title: 'Show',
      genre: 'Rock',
    } as Concert;
    concertRepository.create.mockImplementation((value) => value);
    concertRepository.save.mockResolvedValue(savedConcert);
    concertRepository.findOne.mockResolvedValue(savedConcert);

    const result = await service.createForOwner(owner, {
      title: ' Show ',
      genre: ' Rock ',
      startsAt: '2026-06-01T00:00:00.000Z',
      venueId: 'venue-uuid',
      bandIds: ['band-uuid'],
    });

    expect(concertRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        owner,
        title: 'Show',
        genre: 'Rock',
      }),
    );
    expect(result).toEqual(
      expect.objectContaining({
        id: 'concert-1',
        upvoteCount: 0,
        upvotedByMe: false,
        trendingWeekUpvotes: 0,
      }),
    );
  });

  it('keeps approved concerts under admin control for owner edits and deletes', async () => {
    concertRepository.findOne.mockResolvedValue({
      id: 'concert-1',
      version: 6,
      catalogStatus: ConcertCatalogStatus.ACTIVE,
      editorialLockedAt: null,
      isAdminApproved: true,
    });

    await expect(
      service.updateForOwner('concert-1', owner, { title: 'Changed title' }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      service.removeForOwner('concert-1', owner),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(concertRepository.manager.transaction).not.toHaveBeenCalled();
    expect(concertRepository.createQueryBuilder).not.toHaveBeenCalled();
  });

  it('rejects an owner edit if approval wins the version race', async () => {
    const updateQb = createQueryBuilderMock();
    concertRepository.findOne.mockResolvedValue({
      id: 'concert-1',
      version: 6,
      catalogStatus: ConcertCatalogStatus.ACTIVE,
      editorialLockedAt: null,
      isAdminApproved: false,
    });
    concertRepository.manager.createQueryBuilder.mockReturnValue(updateQb);
    updateQb.execute.mockResolvedValue({ affected: 0 });

    await expect(
      service.updateForOwner('concert-1', owner, { title: 'Changed title' }),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(updateQb.andWhere).toHaveBeenCalledWith('is_admin_approved = false');
    expect(concertRepository.manager.delete).not.toHaveBeenCalled();
  });

  it('deletes an owner concert only while the observed active record remains current', async () => {
    const deleteQb = createQueryBuilderMock();
    concertRepository.findOne.mockResolvedValue({
      id: 'concert-1',
      version: 6,
      catalogStatus: ConcertCatalogStatus.ACTIVE,
      editorialLockedAt: null,
    });
    concertRepository.createQueryBuilder.mockReturnValue(deleteQb);
    deleteQb.execute.mockResolvedValue({ affected: 1 });

    await service.removeForOwner('concert-1', owner);

    expect(deleteQb.delete).toHaveBeenCalled();
    expect(deleteQb.from).toHaveBeenCalledWith(Concert);
    expect(deleteQb.andWhere).toHaveBeenCalledWith(
      'version = :observedVersion',
      { observedVersion: 6 },
    );
    expect(deleteQb.andWhere).toHaveBeenCalledWith(
      'catalog_status = :activeCatalogStatus',
      { activeCatalogStatus: ConcertCatalogStatus.ACTIVE },
    );
    expect(deleteQb.andWhere).toHaveBeenCalledWith(
      'editorial_locked_at IS NULL',
    );
    expect(deleteQb.andWhere).toHaveBeenCalledWith('is_admin_approved = false');
  });

  it('rejects owner deletion when an admin update wins the race', async () => {
    const deleteQb = createQueryBuilderMock();
    concertRepository.findOne.mockResolvedValue({
      id: 'concert-1',
      version: 6,
      catalogStatus: ConcertCatalogStatus.ACTIVE,
      editorialLockedAt: null,
    });
    concertRepository.createQueryBuilder.mockReturnValue(deleteQb);
    deleteQb.execute.mockResolvedValue({ affected: 0 });

    await expect(
      service.removeForOwner('concert-1', owner),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('inserts one upvote per user and returns current engagement', async () => {
    const insertQb = createQueryBuilderMock();
    const engagementQb = createQueryBuilderMock();
    concertRepository.findOne.mockResolvedValue({ id: 'concert-1' });
    concertUpvoteRepository.createQueryBuilder
      .mockReturnValueOnce(insertQb)
      .mockReturnValueOnce(engagementQb);
    insertQb.execute.mockResolvedValue(undefined);
    engagementQb.getRawOne.mockResolvedValue({
      upvote_count: '1',
      upvoted_by_me_count: '1',
      trending_week_upvotes: '1',
    });

    const result = await service.upvote('concert-1', owner);

    expect(insertQb.insert).toHaveBeenCalled();
    expect(insertQb.into).toHaveBeenCalledWith(ConcertUpvote);
    expect(insertQb.values).toHaveBeenCalledWith({
      concert: { id: 'concert-1' },
      user: { id: owner.id },
    });
    expect(insertQb.orIgnore).toHaveBeenCalled();
    expect(result).toEqual({
      concertId: 'concert-1',
      upvoteCount: 1,
      upvotedByMe: true,
      trendingWeekUpvotes: 1,
    });
    expect(concertRepository.findOne).toHaveBeenCalledTimes(2);
  });

  it('does not return engagement if approval is revoked during an upvote', async () => {
    const insertQb = createQueryBuilderMock();
    const engagementQb = createQueryBuilderMock();
    concertRepository.findOne
      .mockResolvedValueOnce({ id: 'concert-1' })
      .mockResolvedValueOnce(null);
    concertUpvoteRepository.createQueryBuilder
      .mockReturnValueOnce(insertQb)
      .mockReturnValueOnce(engagementQb);
    insertQb.execute.mockResolvedValue(undefined);
    engagementQb.getRawOne.mockResolvedValue({
      upvote_count: '1',
      upvoted_by_me_count: '1',
      trending_week_upvotes: '1',
    });

    await expect(service.upvote('concert-1', owner)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('deletes the current user upvote and returns current engagement', async () => {
    const deleteQb = createQueryBuilderMock();
    const engagementQb = createQueryBuilderMock();
    concertRepository.findOne.mockResolvedValue({ id: 'concert-1' });
    concertUpvoteRepository.createQueryBuilder
      .mockReturnValueOnce(deleteQb)
      .mockReturnValueOnce(engagementQb);
    deleteQb.execute.mockResolvedValue(undefined);
    engagementQb.getRawOne.mockResolvedValue({
      upvote_count: '0',
      upvoted_by_me_count: '0',
      trending_week_upvotes: '0',
    });

    const result = await service.removeUpvote('concert-1', owner);

    expect(deleteQb.delete).toHaveBeenCalled();
    expect(deleteQb.from).toHaveBeenCalledWith(ConcertUpvote);
    expect(deleteQb.where).toHaveBeenCalledWith('concert_id = :concertId', {
      concertId: 'concert-1',
    });
    expect(deleteQb.andWhere).toHaveBeenCalledWith('user_id = :userId', {
      userId: owner.id,
    });
    expect(deleteQb.andWhere).toHaveBeenCalledWith(
      expect.stringContaining('concert.catalog_status = :activeCatalogStatus'),
      { activeCatalogStatus: ConcertCatalogStatus.ACTIVE },
    );
    expect(deleteQb.andWhere).toHaveBeenCalledWith(
      expect.stringContaining('concert.is_admin_approved = true'),
      { activeCatalogStatus: ConcertCatalogStatus.ACTIVE },
    );
    expect(result.upvotedByMe).toBe(false);
    expect(concertRepository.findOne).toHaveBeenNthCalledWith(2, {
      where: {
        id: 'concert-1',
        catalogStatus: ConcertCatalogStatus.ACTIVE,
        isAdminApproved: true,
      },
    });
  });

  it.each(['hidden-concert', 'archived-concert', 'unapproved-concert'])(
    'does not expose %s through upvote deletion',
    async (concertId) => {
      concertRepository.findOne.mockResolvedValue(null);

      await expect(
        service.removeUpvote(concertId, owner),
      ).rejects.toBeInstanceOf(NotFoundException);

      expect(concertUpvoteRepository.createQueryBuilder).not.toHaveBeenCalled();
    },
  );

  it('does not return engagement when a concert becomes hidden during upvote deletion', async () => {
    const deleteQb = createQueryBuilderMock();
    const engagementQb = createQueryBuilderMock();
    concertRepository.findOne
      .mockResolvedValueOnce({ id: 'concert-1' })
      .mockResolvedValueOnce(null);
    concertUpvoteRepository.createQueryBuilder
      .mockReturnValueOnce(deleteQb)
      .mockReturnValueOnce(engagementQb);
    deleteQb.execute.mockResolvedValue({ affected: 0 });
    engagementQb.getRawOne.mockResolvedValue({
      upvote_count: '4',
      upvoted_by_me_count: '1',
      trending_week_upvotes: '2',
    });

    await expect(
      service.removeUpvote('concert-1', owner),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects upvotes for unknown concerts', async () => {
    concertRepository.findOne.mockResolvedValue(null);

    await expect(
      service.upvote('missing-concert', owner),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(concertUpvoteRepository.createQueryBuilder).not.toHaveBeenCalled();
  });

  it('only accepts new upvotes for active, approved concerts', async () => {
    concertRepository.findOne.mockResolvedValue(null);

    await expect(
      service.upvote('hidden-concert', owner),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(concertRepository.findOne).toHaveBeenCalledWith({
      where: {
        id: 'hidden-concert',
        catalogStatus: ConcertCatalogStatus.ACTIVE,
        isAdminApproved: true,
      },
    });
  });

  describe('findAvailableGenres', () => {
    it('returns active controlled genre options in catalog order', async () => {
      genreRepository.find.mockResolvedValue([
        { slug: 'jazz', name: 'Jazz' },
        { slug: 'bluegrass', name: 'Bluegrass' },
        { slug: 'funk', name: 'Funk' },
        { slug: 'jam', name: 'Jam' },
        { slug: 'reggae', name: 'Reggae' },
        { slug: 'hip-hop', name: 'Hip-Hop' },
        { slug: 'rock', name: 'Rock' },
        { slug: 'folk', name: 'Folk' },
        { slug: 'salsa', name: 'Salsa' },
        { slug: 'electronic', name: 'Electronic' },
      ]);

      const result = await service.findAvailableGenres();

      expect(result).toEqual([
        { slug: 'jazz', name: 'Jazz' },
        { slug: 'bluegrass', name: 'Bluegrass' },
        { slug: 'funk', name: 'Funk' },
        { slug: 'jam', name: 'Jam' },
        { slug: 'reggae', name: 'Reggae' },
        { slug: 'hip-hop', name: 'Hip-Hop' },
        { slug: 'rock', name: 'Rock' },
        { slug: 'folk', name: 'Folk' },
        { slug: 'salsa', name: 'Salsa' },
        { slug: 'electronic', name: 'Electronic' },
      ]);
      expect(genreRepository.find).toHaveBeenCalledWith({
        where: { isActive: true },
        order: {
          sortOrder: 'ASC',
          name: 'ASC',
        },
      });
      expect(concertRepository.createQueryBuilder).not.toHaveBeenCalled();
      expect(configService.get).not.toHaveBeenCalledWith(
        'CONCERT_GENRE_OPTIONS',
      );
    });

    it('returns an empty array when no active controlled genres are available', async () => {
      genreRepository.find.mockResolvedValue([]);

      const result = await service.findAvailableGenres();

      expect(result).toEqual([]);
    });
  });

  describe('findOneForViewer', () => {
    it('returns an active approved concert with posterUrl and engagement without admin metadata for anonymous viewers', async () => {
      const qb = createQueryBuilderMock();
      concertRepository.createQueryBuilder.mockReturnValue(qb);
      qb.getCount.mockResolvedValue(1);
      qb.getRawAndEntities.mockResolvedValue({
        entities: [
          {
            id: 'concert-1',
            title: 'Sylvan Esso at Lincoln Theatre',
            genre: 'Electronic',
            startsAt: new Date('2026-08-15T23:00:00.000Z'),
            catalogStatus: ConcertCatalogStatus.ACTIVE,
            isAdminApproved: true,
            version: 2,
            venue: {
              id: 'venue-1',
              name: 'Lincoln Theatre',
              address: '126 E Cabarrus St',
              city: 'Raleigh',
              region: 'NC',
              postalCode: '27601',
              capacity: 750,
            },
            lineup: [],
            sets: [],
          },
        ],
        raw: [
          {
            concert_id: 'concert-1',
            upvote_count: '7',
            upvoted_by_me_count: '0',
            trending_week_upvotes: '3',
            upload_id: 'upload-99',
          },
        ],
      });

      const result = await service.findOneForViewer('concert-1');

      expect(qb.where).toHaveBeenCalledWith('concert.slug = :slug', {
        slug: 'concert-1',
      });
      expect(qb.andWhere).toHaveBeenCalledWith(
        'concert.catalogStatus = :activeCatalogStatus',
        { activeCatalogStatus: ConcertCatalogStatus.ACTIVE },
      );
      expect(qb.andWhere).toHaveBeenCalledWith(
        'concert.isAdminApproved = :isAdminApproved',
        { isAdminApproved: true },
      );
      expect(result).toEqual(
        expect.objectContaining({
          id: 'concert-1',
          title: 'Sylvan Esso at Lincoln Theatre',
          upvoteCount: 7,
          upvotedByMe: false,
          trendingWeekUpvotes: 3,
          posterUrl: '/ingestion/uploads/upload-99/image',
        }),
      );
      expect(result).not.toHaveProperty('catalogStatus');
      expect(result).not.toHaveProperty('version');
    });

    it('matches either UUID or slug when given a UUID in findOneForViewer', async () => {
      const uuid = '74c3bcf1-f13e-40d6-bf25-3c27954f5f1e';
      const qb = createQueryBuilderMock();
      concertRepository.createQueryBuilder.mockReturnValue(qb);
      qb.getCount.mockResolvedValue(1);
      qb.getRawAndEntities.mockResolvedValue({
        entities: [
          {
            id: uuid,
            slug: '2026-08-15-sylvan-esso',
            title: 'Sylvan Esso',
            genre: 'Electronic',
            startsAt: new Date('2026-08-15T23:00:00.000Z'),
            catalogStatus: ConcertCatalogStatus.ACTIVE,
            isAdminApproved: true,
            lineup: [],
            sets: [],
          },
        ],
        raw: [{ concert_id: uuid }],
      });

      const result = await service.findOneForViewer(uuid);

      expect(qb.where).toHaveBeenCalledWith(
        '(concert.id = :id OR concert.slug = :slug)',
        { id: uuid, slug: uuid },
      );
      expect(result.id).toBe(uuid);
    });

    it('allows the owner to view their own unapproved active concert', async () => {
      const qb = createQueryBuilderMock();
      concertRepository.createQueryBuilder.mockReturnValue(qb);
      qb.getCount.mockResolvedValue(1);
      qb.getRawAndEntities.mockResolvedValue({
        entities: [
          {
            id: 'concert-owner-1',
            title: 'Owner Draft Show',
            genre: 'Indie Rock',
            startsAt: new Date('2026-09-01T20:00:00.000Z'),
            catalogStatus: ConcertCatalogStatus.ACTIVE,
            isAdminApproved: false,
          },
        ],
        raw: [
          {
            concert_id: 'concert-owner-1',
            upvote_count: '0',
            upvoted_by_me_count: '0',
            trending_week_upvotes: '0',
          },
        ],
      });

      const result = await service.findOneForViewer('concert-owner-1', owner);

      expect(qb.where).toHaveBeenCalledWith('concert.slug = :slug', {
        slug: 'concert-owner-1',
      });
      expect(qb.andWhere).toHaveBeenCalledWith(
        '((concert.catalogStatus = :activeCatalogStatus AND concert.isAdminApproved = :isAdminApproved) OR (concert.owner_id = :ownerId AND concert.catalogStatus = :activeCatalogStatus))',
        {
          activeCatalogStatus: ConcertCatalogStatus.ACTIVE,
          isAdminApproved: true,
          ownerId: owner.id,
        },
      );
      expect(result).toEqual(
        expect.objectContaining({
          id: 'concert-owner-1',
          title: 'Owner Draft Show',
        }),
      );
    });

    it('throws NotFoundException when the concert is not found or not visible', async () => {
      const qb = createQueryBuilderMock();
      concertRepository.createQueryBuilder.mockReturnValue(qb);
      qb.getCount.mockResolvedValue(0);
      qb.getRawAndEntities.mockResolvedValue({ entities: [], raw: [] });

      await expect(
        service.findOneForViewer('missing-concert'),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('city/region filtering and public sitemap generation', () => {
    it('filters concerts by normalized citySlug/cityName and regionSlug/regionName', async () => {
      const qb = createQueryBuilderMock();
      concertRepository.createQueryBuilder.mockReturnValue(qb);
      qb.getCount.mockResolvedValue(0);
      qb.getRawAndEntities.mockResolvedValue({ entities: [], raw: [] });

      await service.findAll({
        q: 'bluegrass',
        city: ' Chapel Hill ',
        region: ' North Carolina ',
        page: 1,
        pageSize: 20,
      });

      expect(qb.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('concert.genre ILIKE :q_0'),
        { q_0: '%bluegrass%' },
      );
      expect(qb.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('venue.city ILIKE :q_0'),
        { q_0: '%bluegrass%' },
      );
      expect(qb.andWhere).toHaveBeenCalledWith(
        '(venue.citySlug = :citySlug OR venue.city ILIKE :cityName)',
        {
          citySlug: 'chapel-hill',
          cityName: 'Chapel Hill',
        },
      );
      expect(qb.andWhere).toHaveBeenCalledWith(
        '(venue.regionSlug = :regionSlug OR venue.regionSlug = :rawSlug OR venue.region ILIKE :regionName OR venue.region ILIKE :altRegionName)',
        {
          regionSlug: 'nc',
          rawSlug: 'north-carolina',
          regionName: 'North Carolina',
          altRegionName: 'NC',
        },
      );
    });

    it('expands metro city clusters for charlotte, asheville, and greensboro', async () => {
      const qb = createQueryBuilderMock();
      concertRepository.createQueryBuilder.mockReturnValue(qb);
      qb.getCount.mockResolvedValue(0);
      qb.getRawAndEntities.mockResolvedValue({ entities: [], raw: [] });

      await service.findAll({
        city: 'asheville',
        page: 1,
        pageSize: 20,
      });

      expect(qb.andWhere).toHaveBeenCalledWith(
        '(venue.citySlug IN (:...clusterSlugs) OR LOWER(venue.city) IN (:...clusterCityNames))',
        expect.objectContaining({
          clusterSlugs: expect.arrayContaining([
            'asheville',
            'black-mountain',
            'hendersonville',
          ]),
          clusterCityNames: expect.arrayContaining([
            'asheville',
            'black mountain',
            'black-mountain',
            'hendersonville',
          ]),
        }),
      );

      await service.findAll({
        city: 'greensboro',
        page: 1,
        pageSize: 20,
      });

      expect(qb.andWhere).toHaveBeenCalledWith(
        '(venue.citySlug IN (:...clusterSlugs) OR LOWER(venue.city) IN (:...clusterCityNames))',
        expect.objectContaining({
          clusterSlugs: expect.arrayContaining([
            'greensboro',
            'winston-salem',
            'high-point',
          ]),
          clusterCityNames: expect.arrayContaining([
            'greensboro',
            'winston salem',
            'winston-salem',
          ]),
        }),
      );
    });

    it('tokenizes multi-word free-text q queries with AND semantics and resolves 2-letter region codes to full state names', async () => {
      const qb = createQueryBuilderMock();
      concertRepository.createQueryBuilder.mockReturnValue(qb);
      qb.getCount.mockResolvedValue(0);
      qb.getRawAndEntities.mockResolvedValue({ entities: [], raw: [] });

      await service.findAll({
        q: 'bluegrass raleigh',
        region: 'nc',
        page: 1,
        pageSize: 20,
      });

      const firstTokenSql = qb.andWhere.mock.calls.find(
        ([sql, params]) =>
          typeof sql === 'string' &&
          sql.includes(':q_0') &&
          params?.q_0 === '%bluegrass%',
      )?.[0] as string;
      expect(firstTokenSql).toContain('concert.title ILIKE :q_0');
      expect(firstTokenSql).toContain('concert.genre ILIKE :q_0');
      expect(firstTokenSql).toContain('concert.description ILIKE :q_0');
      expect(firstTokenSql).toContain('venue.name ILIKE :q_0');
      expect(firstTokenSql).toContain('venue.city ILIKE :q_0');
      expect(firstTokenSql).toContain('venue.region ILIKE :q_0');
      expect(firstTokenSql).toContain('band.name ILIKE :q_0');

      const secondTokenSql = qb.andWhere.mock.calls.find(
        ([sql, params]) =>
          typeof sql === 'string' &&
          sql.includes(':q_1') &&
          params?.q_1 === '%raleigh%',
      )?.[0] as string;
      expect(secondTokenSql).toContain('concert.title ILIKE :q_1');
      expect(secondTokenSql).toContain('concert.genre ILIKE :q_1');
      expect(secondTokenSql).toContain('concert.description ILIKE :q_1');
      expect(secondTokenSql).toContain('venue.name ILIKE :q_1');
      expect(secondTokenSql).toContain('venue.city ILIKE :q_1');
      expect(secondTokenSql).toContain('venue.region ILIKE :q_1');
      expect(secondTokenSql).toContain('band.name ILIKE :q_1');

      expect(qb.andWhere).toHaveBeenCalledWith(
        '(venue.regionSlug = :regionSlug OR venue.regionSlug = :rawSlug OR venue.region ILIKE :regionName OR venue.region ILIKE :altRegionName)',
        {
          regionSlug: 'nc',
          rawSlug: 'nc',
          regionName: 'nc',
          altRegionName: 'North Carolina',
        },
      );
    });

    it('generates XML sitemap containing only active, admin-approved concerts with canonical ASC ordering', async () => {
      const qb = createQueryBuilderMock();
      concertRepository.createQueryBuilder.mockReturnValue(qb);
      qb.getMany.mockResolvedValue([
        {
          id: 'concert-abc',
          startsAt: new Date('2026-09-18T23:30:00.000Z'),
          updatedAt: new Date('2026-09-01T12:00:00.000Z'),
        },
      ]);

      const xml = await service.generatePublicSitemapXml(
        'https://nido-api-9ed65.web.app/',
      );

      expect(qb.where).toHaveBeenCalledWith(
        'concert.catalogStatus = :activeCatalogStatus',
        { activeCatalogStatus: ConcertCatalogStatus.ACTIVE },
      );
      expect(qb.andWhere).toHaveBeenCalledWith(
        'concert.isAdminApproved = :isAdminApproved',
        { isAdminApproved: true },
      );
      expect(qb.orderBy).toHaveBeenCalledWith('concert.startsAt', 'ASC');
      expect(qb.addOrderBy).toHaveBeenCalledWith('concert.id', 'ASC');
      expect(qb.skip).toHaveBeenCalledWith(0);
      expect(qb.take).toHaveBeenCalledWith(1000);
      expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
      expect(xml).toContain('<loc>https://nido-api-9ed65.web.app/</loc>');
      expect(xml).toContain(
        '<loc>https://nido-api-9ed65.web.app/concerts</loc>',
      );
      expect(xml).toContain(
        '<loc>https://nido-api-9ed65.web.app/concerts/concert-abc</loc>',
      );
      expect(xml).toContain('<lastmod>2026-09-01T12:00:00.000Z</lastmod>');
    });

    it('emits concert.slug in XML sitemap when present and falls back to PUBLIC_WEB_ORIGIN', async () => {
      const qb = createQueryBuilderMock();
      concertRepository.createQueryBuilder.mockReturnValue(qb);
      configService.get.mockImplementation((key: string) =>
        key === 'PUBLIC_WEB_ORIGIN' ? 'https://nido.ezvibes.us' : undefined,
      );
      qb.getMany.mockResolvedValue([
        {
          id: '74c3bcf1-f13e-40d6-bf25-3c27954f5f1e',
          slug: '2026-09-18-sylvan-esso',
          startsAt: new Date('2026-09-18T23:30:00.000Z'),
          updatedAt: new Date('2026-09-01T12:00:00.000Z'),
        },
      ]);

      const xml = await service.generatePublicSitemapXml();

      expect(xml).toContain('<loc>https://nido.ezvibes.us/</loc>');
      expect(xml).toContain(
        '<loc>https://nido.ezvibes.us/concerts/2026-09-18-sylvan-esso</loc>',
      );
    });

    it('paginates sitemap XML beyond page 1 and omits root URLs on subsequent pages', async () => {
      const qb = createQueryBuilderMock();
      concertRepository.createQueryBuilder.mockReturnValue(qb);
      qb.getMany.mockResolvedValue([
        {
          id: 'concert-page-2',
          startsAt: new Date('2027-01-10T20:00:00.000Z'),
          updatedAt: new Date('2026-12-01T00:00:00.000Z'),
        },
      ]);

      const xml = await service.generatePublicSitemapXml(
        'https://nido-api-9ed65.web.app',
        { page: 2, pageSize: 1000 },
      );

      expect(qb.skip).toHaveBeenCalledWith(1000);
      expect(qb.take).toHaveBeenCalledWith(1000);
      expect(xml).not.toContain('<loc>https://nido-api-9ed65.web.app/</loc>');
      expect(xml).not.toContain(
        '<loc>https://nido-api-9ed65.web.app/concerts</loc>',
      );
      expect(xml).toContain(
        '<loc>https://nido-api-9ed65.web.app/concerts/concert-page-2</loc>',
      );
    });

    it('generates a sitemap index partitioning 2,500 approved concerts across 3 pages', async () => {
      const qb = createQueryBuilderMock();
      concertRepository.createQueryBuilder.mockReturnValue(qb);
      qb.getCount.mockResolvedValue(2500);

      const indexXml = await service.generatePublicSitemapIndexXml(
        'https://nido-api-9ed65.web.app/',
        1000,
      );

      expect(qb.where).toHaveBeenCalledWith(
        'concert.catalogStatus = :activeCatalogStatus',
        { activeCatalogStatus: ConcertCatalogStatus.ACTIVE },
      );
      expect(qb.andWhere).toHaveBeenCalledWith(
        'concert.isAdminApproved = :isAdminApproved',
        { isAdminApproved: true },
      );
      expect(indexXml).toContain(
        '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      );
      expect(indexXml).toContain(
        '<loc>https://nido-api-9ed65.web.app/sitemap.xml?page=1</loc>',
      );
      expect(indexXml).toContain(
        '<loc>https://nido-api-9ed65.web.app/sitemap.xml?page=2</loc>',
      );
      expect(indexXml).toContain(
        '<loc>https://nido-api-9ed65.web.app/sitemap.xml?page=3</loc>',
      );
    });
  });

  describe('NIDO-002.4 venue/artist schedules and public metadata boundary', () => {
    it('filters GET /concerts by venueId and bandId using subquery lineup matching', async () => {
      const qb = createQueryBuilderMock();
      concertRepository.createQueryBuilder.mockReturnValue(qb);
      qb.getCount.mockResolvedValue(0);
      qb.getRawAndEntities.mockResolvedValue({ entities: [], raw: [] });

      await service.findAll({
        venueId: '74c3bcf1-f13e-40d6-bf25-3c27954f5f1e',
        bandId: 'a91f4d62-4e82-47d2-b78c-1f542d4f0a21',
        page: 1,
        pageSize: 20,
      });

      expect(qb.andWhere).toHaveBeenCalledWith('concert.venueId = :venueId', {
        venueId: '74c3bcf1-f13e-40d6-bf25-3c27954f5f1e',
      });
      expect(qb.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('concert_band_lineups'),
        {
          bandId: 'a91f4d62-4e82-47d2-b78c-1f542d4f0a21',
        },
      );
      expect(qb.andWhere).toHaveBeenCalledWith(
        expect.stringContaining('concert_sets'),
        {
          bandId: 'a91f4d62-4e82-47d2-b78c-1f542d4f0a21',
        },
      );
    });

    it('strips adminApprovedByUserId and internal syncSource calendar fields from public GET /concerts responses', async () => {
      const qb = createQueryBuilderMock();
      concertRepository.createQueryBuilder.mockReturnValue(qb);
      qb.getCount.mockResolvedValue(1);
      qb.getRawAndEntities.mockResolvedValue({
        entities: [
          {
            id: 'concert-public-1',
            title: 'Public Synced Show',
            genre: 'Bluegrass',
            startsAt: new Date('2026-08-20T23:00:00.000Z'),
            updatedAt: new Date('2026-08-01T12:00:00.000Z'),
            catalogStatus: ConcertCatalogStatus.ACTIVE,
            editorialLockedAt: new Date('2026-08-01T10:00:00.000Z'),
            version: 4,
            isAdminApproved: true,
            adminApprovedAt: new Date('2026-08-01T11:00:00.000Z'),
            adminApprovedByUserId: 42,
            venue: null,
            lineup: [],
            sets: [],
          },
        ],
        raw: [
          {
            concert_id: 'concert-public-1',
            upvote_count: '2',
            upvoted_by_me_count: '0',
            trending_week_upvotes: '1',
            sync_calendar_id: 'ezvibesinc@gmail.com',
            sync_calendar_event_id: 'gcal-evt-secret-123',
            sync_last_synced_at: '2026-08-01T11:30:00.000Z',
            sync_needs_guidance: true,
          },
        ],
      });

      const response = await service.findAll({ page: 1, pageSize: 20 });
      const item = response.data[0] as Record<string, unknown>;

      expect(item).not.toHaveProperty('catalogStatus');
      expect(item).not.toHaveProperty('editorialLockedAt');
      expect(item).not.toHaveProperty('version');
      expect(item).not.toHaveProperty('adminApprovedByUserId');
      expect(item.syncSource).toEqual({
        source: 'google_calendar',
        lastSyncedAt: new Date('2026-08-01T11:30:00.000Z'),
      });
      expect(item.syncSource).not.toHaveProperty('calendarId');
      expect(item.syncSource).not.toHaveProperty('calendarEventId');
      expect(item.syncSource).not.toHaveProperty('needsGuidance');
    });
  });
});
