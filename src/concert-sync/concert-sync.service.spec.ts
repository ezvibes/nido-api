import { ConcertSyncService } from './concert-sync.service';
import { Concert } from '../apis/concerts/entities/concert.entity';
import { ConcertCatalogStatus } from '../apis/concerts/entities/concert.entity';
import { ReconciliationAdditionInputSchema } from '../contracts/catalog-proposal.contract';

function createQueryBuilderMock() {
  const qb: Record<string, jest.Mock> = {};
  [
    'where',
    'andWhere',
    'leftJoin',
    'addSelect',
    'groupBy',
    'orderBy',
    'take',
    'update',
    'set',
  ].forEach((method) => {
    qb[method] = jest.fn().mockReturnValue(qb);
  });
  qb.getRawAndEntities = jest.fn();
  qb.execute = jest.fn();
  return qb;
}

describe('ConcertSyncService', () => {
  const jobRepository = {
    save: jest.fn(),
    create: jest.fn(),
    findOne: jest.fn(),
    update: jest.fn(),
    createQueryBuilder: jest.fn(),
  };
  const syncEventRepository = {
    find: jest.fn(),
    save: jest.fn(),
    create: jest.fn(),
  };
  const concertRepository = {
    find: jest.fn(),
    findOne: jest.fn(),
    save: jest.fn(),
    create: jest.fn(),
    createQueryBuilder: jest.fn(),
    manager: {
      delete: jest.fn().mockResolvedValue(undefined),
      findOne: jest.fn(),
      save: jest.fn(),
      createQueryBuilder: jest.fn(),
      transaction: jest.fn(),
    },
  };
  const calendarClient = {
    fetchAllEvents: jest.fn(),
    hasConfiguredServerCredential: jest.fn().mockReturnValue(true),
  };
  const icalCalendarClient = {
    fetchAllEvents: jest.fn(),
  };
  const geminiExtractor = {
    extractConcert: jest.fn(),
    isGeminiEnabled: jest.fn(),
    getExtractionPolicy: jest.fn(),
    getPromptTemplate: jest.fn(),
    buildPromptPreview: jest.fn(),
    getSanitizedEventPreview: jest.fn(),
  };
  const configService = {
    get: jest.fn(),
  };

  const venueService = {
    findOrCreateByName: jest
      .fn()
      .mockResolvedValue({ id: 'venue-uuid', name: 'Mock Venue' }),
  };
  const bandService = {
    findOrCreateManyByName: jest
      .fn()
      .mockResolvedValue([{ id: 'band-uuid', name: 'Mock Band' }]),
  };
  const reconciliationService = {
    reconcileFeedEvent: jest.fn(),
  };
  const sourceRepository = {
    find: jest.fn(),
    findOne: jest.fn(),
    save: jest.fn(),
  };

  let service: ConcertSyncService;

  beforeEach(() => {
    jest.clearAllMocks();
    reconciliationService.reconcileFeedEvent.mockResolvedValue({
      isDuplicate: false,
      proposal: { changeType: 'update' },
    });
    concertRepository.manager.transaction.mockImplementation(
      async (
        callback: (manager: typeof concertRepository.manager) => unknown,
      ) => callback(concertRepository.manager),
    );
    service = new ConcertSyncService(
      jobRepository as any,
      syncEventRepository as any,
      concertRepository as any,
      calendarClient as any,
      icalCalendarClient as any,
      geminiExtractor as any,
      configService as any,
      venueService as any,
      bandService as any,
      reconciliationService as any,
      sourceRepository as any,
    );
    sourceRepository.find.mockResolvedValue([
      {
        id: 'ezvibes-gcal',
        name: 'EZ Vibes GCal',
        sourceType: 'gcal',
        url: 'primary',
        isActive: true,
      },
      {
        id: 'jambase-nc-ical',
        name: 'JamBase NC iCal',
        sourceType: 'ical',
        url: 'https://www.jambase.com/calendar/8540E6A6-9ED5-43D6-A7C9-A442AF57E0F0/ical.ics',
        isActive: true,
      },
      {
        id: 'triangle-shows-ical',
        name: 'Triangle Shows iCal',
        sourceType: 'ical',
        url: 'https://triangleshows.com/feed.ics',
        isActive: false,
      },
    ]);
    sourceRepository.save.mockImplementation(async (s) => s);
    configService.get.mockReturnValue(undefined);
    geminiExtractor.isGeminiEnabled.mockReturnValue(true);
    concertRepository.find.mockResolvedValue([]);
  });

  it.each([
    'https://unregistered.example/feed?jambase',
    'https://jambase.attacker.example/feed',
    'https://triangleshows.com.attacker.example/feed',
  ])('rejects source-name lookalikes: %s', async (url) => {
    await expect(service.validateActiveCatalogSource(url)).rejects.toThrow(
      'not registered',
    );
    expect(icalCalendarClient.fetchAllEvents).not.toHaveBeenCalled();
  });

  it('fetches the registered iCal URL when a source ID is supplied', async () => {
    const job = {
      id: 'id-alias-job',
      owner: { id: 7 },
      calendarId: 'jambase-nc-ical',
      refreshTopPicks: false,
      jobMetadata: {},
      status: 'queued',
    };
    jobRepository.findOne.mockResolvedValue(job);
    jobRepository.save.mockImplementation(async (value) => value);
    icalCalendarClient.fetchAllEvents.mockResolvedValueOnce({ items: [] });
    await (service as any).runJob(job.id, { maxEvents: 10 });
    expect(job.status).toBe('completed');
    expect(icalCalendarClient.fetchAllEvents).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://www.jambase.com/calendar/8540E6A6-9ED5-43D6-A7C9-A442AF57E0F0/ical.ics',
      }),
    );
    expect(calendarClient.fetchAllEvents).not.toHaveBeenCalled();
  });

  it('resolves JAMBASE_ICAL_URL as an optional alias for jambase-nc-ical', async () => {
    const legacyAlias =
      'https://www.jambase.com/concerts/us/north-carolina/feed';
    configService.get.mockImplementation((key: string) =>
      key === 'JAMBASE_ICAL_URL' ? legacyAlias : undefined,
    );
    const resolved = await service.validateActiveCatalogSource(legacyAlias);
    expect(resolved.id).toBe('jambase-nc-ical');
    expect(resolved.url).toBe(
      'https://www.jambase.com/calendar/8540E6A6-9ED5-43D6-A7C9-A442AF57E0F0/ical.ics',
    );
  });

  it.each(['confirmed', 'cancelled'])(
    'stages %s events from approved mappings without canonical writes',
    async (status) => {
      const concert = {
        id: 'approved-concert',
        isAdminApproved: true,
        editorialLockedAt: new Date(),
      };
      const job = {
        id: 'proposal-job',
        owner: { id: 7 },
        calendarId: 'primary',
        refreshTopPicks: false,
        jobMetadata: { autoApproveQualified: true },
        status: 'queued',
      };
      const event = {
        id: 'source-event',
        status,
        summary: 'Changed Show',
        ...(status === 'cancelled'
          ? {}
          : { start: { dateTime: '2027-03-12T23:00:00Z' } }),
      };
      jobRepository.findOne.mockResolvedValue(job);
      jobRepository.save.mockImplementation(async (value) => value);
      syncEventRepository.find.mockResolvedValue([
        { calendarEventId: event.id, concert, eventFingerprint: 'old' },
      ]);
      await (service as any).runJob(job.id, {
        sampleEvents: [event],
        maxEvents: 10,
      });
      expect(job.status).toBe('completed');
      expect(reconciliationService.reconcileFeedEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          event: expect.objectContaining({ status }),
          targetConcertId: concert.id,
        }),
      );
      expect(concertRepository.save).not.toHaveBeenCalled();
      expect(bandService.findOrCreateManyByName).not.toHaveBeenCalled();
      expect(geminiExtractor.extractConcert).not.toHaveBeenCalled();
    },
  );

  it('marks a sync job failed when proposal staging fails, without canonical fallthrough', async () => {
    const job = {
      id: 'failed-proposal-job',
      owner: { id: 7 },
      calendarId: 'primary',
      refreshTopPicks: false,
      jobMetadata: {},
      status: 'queued',
    };
    jobRepository.findOne.mockResolvedValue(job);
    jobRepository.save.mockImplementation(async (value) => value);
    syncEventRepository.find.mockResolvedValue([]);
    reconciliationService.reconcileFeedEvent.mockRejectedValueOnce(
      new Error('Proposal persistence unavailable'),
    );
    await (service as any).runJob(job.id, {
      maxEvents: 10,
      sampleEvents: [{ id: 'failed-event', start: { date: '2027-03-12' } }],
    });
    expect(jobRepository.update).toHaveBeenCalledWith(
      job.id,
      expect.objectContaining({
        status: 'failed',
        errorMessage: 'Proposal persistence unavailable',
      }),
    );
    expect(concertRepository.save).not.toHaveBeenCalled();
    expect(bandService.findOrCreateManyByName).not.toHaveBeenCalled();
  });

  it('ranks all approved candidates before limiting top picks', async () => {
    const selectQb = createQueryBuilderMock();
    const nearConcert = {
      id: 'near-concert',
      version: 2,
      startsAt: new Date('2026-06-02T00:00:00.000Z'),
      isTopPick: false,
      topPickScore: null,
      topPickRefreshedAt: null,
    } as Concert;
    const laterConcert = {
      id: 'later-concert',
      version: 4,
      startsAt: new Date('2026-06-20T00:00:00.000Z'),
      isTopPick: false,
      topPickScore: null,
      topPickRefreshedAt: null,
    } as Concert;

    const nearUpdateQb = createQueryBuilderMock();
    const laterUpdateQb = createQueryBuilderMock();
    const staleClearQb = createQueryBuilderMock();
    concertRepository.createQueryBuilder
      .mockReturnValueOnce(selectQb)
      .mockReturnValueOnce(laterUpdateQb)
      .mockReturnValueOnce(nearUpdateQb)
      .mockReturnValueOnce(staleClearQb);
    nearUpdateQb.execute.mockResolvedValue({ affected: 1 });
    laterUpdateQb.execute.mockResolvedValue({ affected: 1 });
    staleClearQb.execute.mockResolvedValue({ affected: 2 });
    selectQb.getRawAndEntities.mockResolvedValue({
      entities: [nearConcert, laterConcert],
      raw: [
        { concert_id: 'near-concert', upvote_count: '0' },
        { concert_id: 'later-concert', upvote_count: '100' },
      ],
    });
    const result = await (service as any).refreshTopPicks(7, {
      horizonDays: 90,
      limit: 1,
      onlyUpcoming: true,
    });

    expect(selectQb.take).not.toHaveBeenCalled();
    expect(staleClearQb.andWhere).toHaveBeenCalledWith(
      '(is_top_pick = true OR top_pick_score IS NOT NULL)',
    );
    expect(staleClearQb.andWhere).toHaveBeenCalledWith(
      'id NOT IN (:...retainedConcertIds)',
      { retainedConcertIds: ['later-concert', 'near-concert'] },
    );
    expect(selectQb.andWhere).toHaveBeenCalledWith(
      'concert.catalogStatus = :activeCatalogStatus',
      { activeCatalogStatus: ConcertCatalogStatus.ACTIVE },
    );
    expect(laterUpdateQb.set).toHaveBeenCalledWith(
      expect.objectContaining({ isTopPick: true }),
    );
    expect(laterUpdateQb.andWhere).toHaveBeenCalledWith(
      'version = :observedVersion',
      { observedVersion: 4 },
    );
    expect(nearUpdateQb.set).toHaveBeenCalledWith(
      expect.objectContaining({ isTopPick: false }),
    );
    expect(concertRepository.save).not.toHaveBeenCalled();
    expect(result).toEqual({
      evaluated: 2,
      topPicks: 1,
      horizonDays: 90,
    });
  });

  it('clears only previously ranked state when no candidates remain', async () => {
    const selectQb = createQueryBuilderMock();
    const staleClearQb = createQueryBuilderMock();
    concertRepository.createQueryBuilder
      .mockReturnValueOnce(selectQb)
      .mockReturnValueOnce(staleClearQb);
    selectQb.getRawAndEntities.mockResolvedValue({ entities: [], raw: [] });
    staleClearQb.execute.mockResolvedValue({ affected: 1 });

    const result = await (service as any).refreshTopPicks(7);

    expect(staleClearQb.andWhere).toHaveBeenCalledWith(
      '(is_top_pick = true OR top_pick_score IS NOT NULL)',
    );
    expect(staleClearQb.andWhere).not.toHaveBeenCalledWith(
      'id NOT IN (:...retainedConcertIds)',
      expect.anything(),
    );
    expect(result).toEqual({ evaluated: 0, topPicks: 0, horizonDays: 90 });
  });

  it('stores dry-run previews without calling Gemini or writing concerts', async () => {
    const job = {
      id: 'job-1',
      owner: { id: 7 },
      calendarId: 'primary',
      requestedRangeStart: null,
      requestedRangeEnd: null,
      jobMetadata: {},
      totalEventsFetched: 0,
      eventsProcessed: 0,
      eventsSkipped: 0,
      status: 'queued',
    };
    const event = {
      id: 'event-1',
      status: 'confirmed',
      summary: 'Dry Run Show',
      start: { dateTime: '2026-06-01T20:00:00.000Z' },
    };

    jobRepository.findOne.mockResolvedValue(job);
    jobRepository.save.mockImplementation(async (value) => value);
    geminiExtractor.getSanitizedEventPreview.mockReturnValue({
      id: 'event-1',
      summary: 'Dry Run Show',
    });
    geminiExtractor.buildPromptPreview.mockReturnValue('prompt preview');

    await (service as any).runJob('job-1', {
      sampleEvents: [event],
      dryRun: true,
      maxEvents: 1,
    });

    expect(geminiExtractor.extractConcert).not.toHaveBeenCalled();
    expect(concertRepository.save).not.toHaveBeenCalled();
    expect(job.status).toBe('completed');
    expect(job.eventsProcessed).toBe(1);
    expect(job.jobMetadata).toEqual(
      expect.objectContaining({
        dryRun: true,
        processableEvents: 1,
        dryRunEvents: [
          expect.objectContaining({
            id: 'event-1',
            promptPreview: 'prompt preview',
          }),
        ],
      }),
    );
  });

  it('loads public iCal calendar feeds without Google credentials', async () => {
    sourceRepository.find.mockResolvedValue([
      {
        id: 'test-ical',
        name: 'Test iCal',
        sourceType: 'ical',
        url: 'https://example.com/jambase.ics',
        isActive: true,
      },
    ]);
    const job = {
      id: 'job-ical',
      owner: { id: 7 },
      calendarId: 'https://example.com/jambase.ics',
      requestedRangeStart: null,
      requestedRangeEnd: null,
      jobMetadata: {},
      totalEventsFetched: 0,
      eventsProcessed: 0,
      eventsSkipped: 0,
      status: 'queued',
    };
    const event = {
      id: 'ical-event-1',
      status: 'confirmed',
      summary: 'Jambase Show',
      start: { dateTime: '2026-06-20T20:00:00.000Z' },
    };

    jobRepository.findOne.mockResolvedValue(job);
    jobRepository.save.mockImplementation(async (value) => value);
    icalCalendarClient.fetchAllEvents.mockResolvedValue({
      items: [event],
      timeZone: 'America/New_York',
    });
    geminiExtractor.getSanitizedEventPreview.mockReturnValue({
      id: 'ical-event-1',
      summary: 'Jambase Show',
    });
    geminiExtractor.buildPromptPreview.mockReturnValue('prompt preview');

    await (service as any).runJob('job-ical', {
      dryRun: true,
      maxEvents: 1,
    });

    expect(calendarClient.fetchAllEvents).not.toHaveBeenCalled();
    expect(icalCalendarClient.fetchAllEvents).toHaveBeenCalledWith({
      url: 'https://example.com/jambase.ics',
      timeMin: undefined,
      timeMax: undefined,
    });
    expect(job.status).toBe('completed');
    expect(job.totalEventsFetched).toBe(1);
  });

  it('stages proposals without the legacy extraction or canonical write path', async () => {
    const job = {
      id: 'job-2',
      owner: { id: 7 },
      calendarId: 'primary',
      requestedRangeStart: null,
      requestedRangeEnd: null,
      refreshTopPicks: false,
      jobMetadata: {},
      totalEventsFetched: 0,
      eventsProcessed: 0,
      eventsCreated: 0,
      eventsUpdated: 0,
      eventsSkipped: 0,
      status: 'queued',
    };
    const event = {
      id: 'event-2',
      status: 'confirmed',
      summary: 'Fallback Show',
      start: { dateTime: '2026-06-01T20:00:00.000Z' },
    };
    const concert = { id: 'concert-1' };

    jobRepository.findOne.mockResolvedValue(job);
    jobRepository.save.mockImplementation(async (value) => value);
    syncEventRepository.find.mockResolvedValue([]);
    syncEventRepository.create.mockImplementation((value) => value);
    syncEventRepository.save.mockResolvedValue(undefined);
    concertRepository.create.mockReturnValue(concert);
    concertRepository.save.mockResolvedValue(concert);
    geminiExtractor.extractConcert.mockResolvedValue({
      title: 'Fallback Show',
      genre: 'Live',
      startsAt: '2026-06-01T20:00:00.000Z',
      endsAt: null,
      description: null,
      artists: [{ name: 'Fallback Show' }],
      venues: [],
      confidence: 0.63,
      needsGuidance: false,
      guidanceQuestions: [],
      extractionSource: 'heuristic',
      fallbackReason: 'gemini_billing_or_quota_exhausted',
      providerStatus: 429,
    });

    await (service as any).runJob('job-2', {
      sampleEvents: [event],
      maxEvents: 1,
    });

    expect(job.status).toBe('completed');
    expect(job.jobMetadata).toEqual(
      expect.objectContaining({
        geminiExtractions: 0,
        heuristicExtractions: 0,
        fallbackReasons: {},
      }),
    );
    expect(geminiExtractor.extractConcert).not.toHaveBeenCalled();
    expect(concertRepository.save).not.toHaveBeenCalled();
    expect(bandService.findOrCreateManyByName).not.toHaveBeenCalled();
  });

  it('updates a likely duplicate manual concert instead of creating another concert', async () => {
    const existingConcert = {
      id: 'existing-concert',
      version: 3,
      title: 'Beer and Banjos',
      startsAt: new Date('2026-06-09T22:00:00.000Z'),
      venue: { name: 'Bowstring Brewyard' },
    };
    const extraction = {
      title: 'Beer & Banjos',
      genre: 'Live',
      startsAt: '2026-06-09T22:00:00.000Z',
      endsAt: null,
      description: null,
      artists: [],
      venues: [{ name: 'Bowstring Brewyard', city: 'Raleigh', state: 'NC' }],
      confidence: 0.63,
      needsGuidance: false,
      guidanceQuestions: [],
      extractionSource: 'heuristic',
    };

    concertRepository.find.mockResolvedValue([existingConcert]);
    const updateQb = createQueryBuilderMock();
    updateQb.execute.mockResolvedValue({ affected: 1 });
    concertRepository.manager.createQueryBuilder.mockReturnValue(updateQb);
    concertRepository.manager.findOne.mockResolvedValue({
      ...existingConcert,
      title: 'Beer & Banjos',
      version: 4,
    });

    const result = await (service as any).upsertConcertFromEvent(
      { id: 7 },
      extraction,
    );

    expect(result.wasCreated).toBe(false);
    expect(concertRepository.create).not.toHaveBeenCalled();
    expect(updateQb.set).toHaveBeenCalledWith(
      expect.objectContaining({ title: 'Beer & Banjos' }),
    );
    expect(updateQb.andWhere).toHaveBeenCalledWith(
      'version = :observedVersion',
      { observedVersion: 3 },
    );
  });

  it('preserves an editorially locked concert during calendar sync', async () => {
    const lockedConcert = {
      id: 'locked-concert',
      title: 'Editorial title',
      editorialLockedAt: new Date('2026-07-31T20:00:00.000Z'),
    } as Concert;
    concertRepository.findOne.mockResolvedValue(lockedConcert);

    const result = await (service as any).upsertConcertFromEvent(
      { id: 7 },
      {
        title: 'Calendar title',
        genre: 'Rock',
        startsAt: '2026-08-01T20:00:00.000Z',
        endsAt: null,
        description: null,
        artists: [{ name: 'Example Band' }],
        venues: [{ name: 'Example Venue' }],
      },
      'locked-concert',
    );

    expect(result).toEqual({
      concert: lockedConcert,
      wasCreated: false,
      wasSkipped: true,
      wasAutoApproved: false,
    });
    expect(venueService.findOrCreateByName).not.toHaveBeenCalled();
    expect(bandService.findOrCreateManyByName).not.toHaveBeenCalled();
    expect(concertRepository.save).not.toHaveBeenCalled();
  });

  it('preserves an approved concert during calendar sync', async () => {
    const approvedConcert = {
      id: 'approved-concert',
      isAdminApproved: true,
      editorialLockedAt: null,
    } as Concert;
    concertRepository.findOne.mockResolvedValue(approvedConcert);

    const result = await (service as any).upsertConcertFromEvent(
      { id: 7 },
      {
        title: 'Calendar title',
        genre: 'Rock',
        startsAt: '2026-08-01T20:00:00.000Z',
        endsAt: null,
        description: null,
        artists: [{ name: 'Example Band' }],
        venues: [{ name: 'Example Venue' }],
      },
      'approved-concert',
    );

    expect(result.wasSkipped).toBe(true);
    expect(concertRepository.manager.transaction).not.toHaveBeenCalled();
  });

  it('skips a stale sync update when an admin edit wins the version race', async () => {
    const staleConcert = {
      id: 'racing-concert',
      title: 'Calendar title',
      editorialLockedAt: null,
      catalogStatus: ConcertCatalogStatus.ACTIVE,
      version: 5,
    } as Concert;
    concertRepository.findOne.mockResolvedValue(staleConcert);
    const updateQb = createQueryBuilderMock();
    updateQb.execute.mockResolvedValue({ affected: 0 });
    concertRepository.manager.createQueryBuilder.mockReturnValue(updateQb);

    const result = await (service as any).upsertConcertFromEvent(
      { id: 7 },
      {
        title: 'New calendar title',
        genre: 'Rock',
        startsAt: '2026-08-01T20:00:00.000Z',
        endsAt: null,
        description: null,
        artists: [{ name: 'Example Band' }],
        venues: [{ name: 'Example Venue' }],
      },
      'racing-concert',
    );

    expect(updateQb.andWhere).toHaveBeenCalledWith(
      'version = :observedVersion',
      { observedVersion: 5 },
    );
    expect(updateQb.andWhere).toHaveBeenCalledWith('is_admin_approved = false');
    expect(result.wasSkipped).toBe(true);
    expect(concertRepository.manager.delete).not.toHaveBeenCalled();
    expect(concertRepository.manager.save).not.toHaveBeenCalled();
  });

  it('skips a sync update when the concert becomes archived', async () => {
    const staleConcert = {
      id: 'archiving-concert',
      title: 'Calendar title',
      catalogStatus: ConcertCatalogStatus.ACTIVE,
      version: 8,
    } as Concert;
    concertRepository.findOne.mockResolvedValue(staleConcert);
    const updateQb = createQueryBuilderMock();
    updateQb.execute.mockResolvedValue({ affected: 0 });
    concertRepository.manager.createQueryBuilder.mockReturnValue(updateQb);

    const result = await (service as any).upsertConcertFromEvent(
      { id: 7 },
      {
        title: 'New calendar title',
        genre: 'Rock',
        startsAt: '2026-08-01T20:00:00.000Z',
        endsAt: null,
        description: null,
        artists: [{ name: 'Example Band' }],
        venues: [{ name: 'Example Venue' }],
      },
      'archiving-concert',
    );

    expect(result.wasSkipped).toBe(true);
    expect(updateQb.andWhere).toHaveBeenCalledWith(
      'catalog_status <> :archivedCatalogStatus',
      { archivedCatalogStatus: ConcertCatalogStatus.ARCHIVED },
    );
    expect(concertRepository.manager.delete).not.toHaveBeenCalled();
    expect(concertRepository.manager.save).not.toHaveBeenCalled();
  });

  it('skips locked mapped concerts before extraction and preserves the pending fingerprint', async () => {
    const job = {
      id: 'job-locked',
      owner: { id: 7 },
      calendarId: 'primary',
      requestedRangeStart: null,
      requestedRangeEnd: null,
      refreshTopPicks: false,
      jobMetadata: {},
      totalEventsFetched: 0,
      eventsProcessed: 0,
      eventsCreated: 0,
      eventsUpdated: 0,
      eventsSkipped: 0,
      status: 'queued',
    };
    const mapping = {
      calendarEventId: 'event-locked',
      eventFingerprint: 'previous-fingerprint',
      concert: {
        id: 'locked-concert',
        editorialLockedAt: new Date('2026-07-31T20:00:00.000Z'),
      },
    };
    const event = {
      id: 'event-locked',
      status: 'confirmed',
      summary: 'Changed calendar title',
      start: { dateTime: '2026-08-01T20:00:00.000Z' },
    };

    jobRepository.findOne.mockResolvedValue(job);
    jobRepository.save.mockImplementation(async (value) => value);
    syncEventRepository.find.mockResolvedValue([mapping]);
    syncEventRepository.save.mockResolvedValue(mapping);

    await (service as any).runJob('job-locked', {
      sampleEvents: [event],
      maxEvents: 1,
    });

    expect(geminiExtractor.extractConcert).not.toHaveBeenCalled();
    expect(mapping.eventFingerprint).toBe('previous-fingerprint');
    expect(job.eventsSkipped).toBe(0);
    expect(job.eventsUpdated).toBe(1);
    expect(reconciliationService.reconcileFeedEvent).toHaveBeenCalledWith(
      expect.objectContaining({ targetConcertId: mapping.concert.id }),
    );
  });

  it('skips archived mapped concerts before model extraction', async () => {
    const job = {
      id: 'job-archived',
      owner: { id: 7 },
      calendarId: 'primary',
      requestedRangeStart: null,
      requestedRangeEnd: null,
      refreshTopPicks: false,
      jobMetadata: {},
      totalEventsFetched: 0,
      eventsProcessed: 0,
      eventsCreated: 0,
      eventsUpdated: 0,
      eventsSkipped: 0,
      status: 'queued',
    };
    const mapping = {
      calendarEventId: 'event-archived',
      eventFingerprint: 'previous-fingerprint',
      concert: {
        id: 'archived-concert',
        catalogStatus: ConcertCatalogStatus.ARCHIVED,
      },
    };
    const event = {
      id: 'event-archived',
      status: 'confirmed',
      summary: 'Changed archived show',
      start: { dateTime: '2026-08-01T20:00:00.000Z' },
    };

    jobRepository.findOne.mockResolvedValue(job);
    jobRepository.save.mockImplementation(async (value) => value);
    syncEventRepository.find.mockResolvedValue([mapping]);
    syncEventRepository.save.mockResolvedValue(mapping);

    await (service as any).runJob('job-archived', {
      sampleEvents: [event],
      maxEvents: 1,
    });

    expect(geminiExtractor.extractConcert).not.toHaveBeenCalled();
    expect(mapping.eventFingerprint).toBe('previous-fingerprint');
    expect(job.eventsSkipped).toBe(0);
    expect(job.eventsUpdated).toBe(1);
    expect(reconciliationService.reconcileFeedEvent).toHaveBeenCalled();
  });

  it('auto-approves a new concert when minimum data criteria are satisfied and autoApproveQualified is true', async () => {
    venueService.findOrCreateByName.mockResolvedValue({
      id: 'venue-complete',
      name: 'Lincoln Theatre',
      city: 'Raleigh',
      region: 'North Carolina',
      regionSlug: 'nc',
    } as any);
    bandService.findOrCreateManyByName.mockResolvedValue([
      { id: 'band-1', name: 'The Mountain Goats' } as any,
    ]);
    concertRepository.create.mockImplementation((val) => val);
    concertRepository.save.mockImplementation(async (val) => ({
      ...val,
      id: 'saved-approved-concert',
    }));

    const result = await (service as any).upsertConcertFromEvent(
      { id: 42 } as any,
      {
        title: 'The Mountain Goats',
        genre: 'Indie Folk',
        startsAt: '2026-10-15T20:00:00.000Z',
        endsAt: null,
        venues: [{ name: 'Lincoln Theatre', city: 'Raleigh', state: 'NC' }],
        artists: [{ name: 'The Mountain Goats' }],
      },
      undefined,
      true,
    );

    expect(result.wasCreated).toBe(true);
    expect(result.wasAutoApproved).toBe(true);
    expect(concertRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'The Mountain Goats',
        isAdminApproved: true,
        adminApprovedByUserId: 42,
      }),
    );
  });

  it('leaves a new concert unapproved when venue details are incomplete', async () => {
    venueService.findOrCreateByName.mockResolvedValue({
      id: 'venue-incomplete',
      name: 'Unknown Spot',
      city: '',
      region: '',
    } as any);
    bandService.findOrCreateManyByName.mockResolvedValue([
      { id: 'band-1', name: 'Local Act' } as any,
    ]);
    concertRepository.create.mockImplementation((val) => val);
    concertRepository.save.mockImplementation(async (val) => ({
      ...val,
      id: 'saved-unapproved-concert',
    }));

    const result = await (service as any).upsertConcertFromEvent(
      { id: 42 } as any,
      {
        title: 'Local Act',
        genre: 'Rock',
        startsAt: '2026-10-15T20:00:00.000Z',
        endsAt: null,
        venues: [{ name: 'Unknown Spot' }],
        artists: [{ name: 'Local Act' }],
      },
      undefined,
      true,
    );

    expect(result.wasCreated).toBe(true);
    expect(result.wasAutoApproved).toBe(false);
    expect(concertRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Local Act',
        isAdminApproved: false,
      }),
    );
  });

  describe('OPS-3: Catalog source activation in real feed execution', () => {
    const mockOwner = { id: 7, email: 'admin@ezvibes.co' } as any;

    it('enforces active source resolution, updates lastFetchedAt, and stages proposals during real feed sync', async () => {
      calendarClient.fetchAllEvents.mockResolvedValueOnce({
        items: [
          {
            id: 'real-evt-1',
            status: 'confirmed',
            summary: 'Live Show at Cat’s Cradle',
            start: { dateTime: '2026-10-15T20:00:00-04:00' },
          },
        ],
        timeZone: 'America/New_York',
      });
      syncEventRepository.find.mockResolvedValue([]);
      jobRepository.create.mockImplementation((dto) => ({
        ...dto,
        id: 'job-real-active',
      }));
      jobRepository.save.mockImplementation(async (job) => job);
      jobRepository.findOne.mockImplementation(async ({ where }) => ({
        id: where.id,
        owner: mockOwner,
        calendarId: 'primary',
        refreshTopPicks: false,
        status: 'queued',
      }));

      const jobDto = {
        calendarId: 'primary',
        fromDate: '2026-10-01T00:00:00Z',
        toDate: '2026-10-31T23:59:59Z',
        googleAccessToken: 'ya29.valid-token',
      };

      const jobResponse = await service.createJobForOwner(
        mockOwner,
        jobDto as any,
      );
      expect(jobResponse.calendarId).toBe('primary');

      // Wait for background runJob
      await flushPromises();

      expect(calendarClient.fetchAllEvents).toHaveBeenCalled();
      expect(sourceRepository.save).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'ezvibes-gcal',
          lastFetchedAt: expect.any(Date),
        }),
      );
      expect(reconciliationService.reconcileFeedEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          source: expect.objectContaining({
            sourceId: 'ezvibes-gcal',
            sourceType: 'gcal',
          }),
        }),
      );
    });

    it('omits non-URL sourceUrl (e.g., primary) and falls back to valid event htmlLink so ReconciliationAdditionInputSchema passes', async () => {
      calendarClient.fetchAllEvents.mockResolvedValueOnce({
        items: [
          {
            id: 'gcal-evt-no-link',
            status: 'confirmed',
            summary: 'Show Without HTML Link',
            start: { dateTime: '2026-10-15T20:00:00-04:00' },
          },
          {
            id: 'gcal-evt-with-link',
            status: 'confirmed',
            summary: 'Show With HTML Link',
            htmlLink: 'https://www.google.com/calendar/event?eid=evt-2',
            start: { dateTime: '2026-10-16T20:00:00-04:00' },
          },
        ],
        timeZone: 'America/New_York',
      });
      syncEventRepository.find.mockResolvedValue([]);
      jobRepository.create.mockImplementation((dto) => ({
        ...dto,
        id: 'job-gcal-source-url',
      }));
      jobRepository.save.mockImplementation(async (job) => job);
      jobRepository.findOne.mockImplementation(async ({ where }) => ({
        id: where.id,
        owner: mockOwner,
        calendarId: 'primary',
        refreshTopPicks: false,
        status: 'queued',
      }));

      await service.createJobForOwner(mockOwner, {
        calendarId: 'primary',
        fromDate: '2026-10-01T00:00:00Z',
        toDate: '2026-10-31T23:59:59Z',
        googleAccessToken: 'ya29.valid-token',
      } as any);

      await flushPromises();

      expect(reconciliationService.reconcileFeedEvent).toHaveBeenCalledTimes(2);
      const firstPayload =
        reconciliationService.reconcileFeedEvent.mock.calls[0][0];
      const secondPayload =
        reconciliationService.reconcileFeedEvent.mock.calls[1][0];

      expect(firstPayload.source.sourceUrl).toBeUndefined();
      expect(secondPayload.source.sourceUrl).toBe(
        'https://www.google.com/calendar/event?eid=evt-2',
      );
      expect(() =>
        ReconciliationAdditionInputSchema.parse(firstPayload),
      ).not.toThrow();
      expect(() =>
        ReconciliationAdditionInputSchema.parse(secondPayload),
      ).not.toThrow();
    });

    it('fails closed when an inactive source (Triangle Shows) is requested for live sync', async () => {
      const jobDto = {
        calendarId: 'triangle-shows-ical',
        fromDate: '2026-10-01T00:00:00Z',
        toDate: '2026-10-31T23:59:59Z',
      };

      await expect(
        service.createJobForOwner(mockOwner, jobDto as any),
      ).rejects.toThrow(
        /is inactive.*Triangle Shows remains disabled pending policy approval/,
      );

      // Verify runJob directly also fails closed before any external fetch or AI call
      const queuedJob = {
        id: 'job-inactive',
        owner: mockOwner,
        calendarId: 'https://triangleshows.com/feed.ics',
        refreshTopPicks: false,
        status: 'queued',
      };
      jobRepository.findOne.mockResolvedValueOnce(queuedJob);

      await (service as any).runJob(queuedJob.id, { maxEvents: 10 });

      expect(queuedJob.status).toBe('failed');
      expect((queuedJob as any).errorMessage).toContain('is inactive');
      expect(icalCalendarClient.fetchAllEvents).not.toHaveBeenCalled();
      expect(geminiExtractor.extractConcert).not.toHaveBeenCalled();
      expect(reconciliationService.reconcileFeedEvent).not.toHaveBeenCalled();
    });

    it('fails closed with actionable feedback listing known sources when an unknown source is requested', async () => {
      const jobDto = {
        calendarId: 'https://untrusted-feed.invalid/calendar.ics',
        fromDate: '2026-10-01T00:00:00Z',
        toDate: '2026-10-31T23:59:59Z',
      };

      await expect(
        service.createJobForOwner(mockOwner, jobDto as any),
      ).rejects.toThrow(
        /not registered in catalog_sources\. Known sources: ezvibes-gcal, jambase-nc-ical, triangle-shows-ical/,
      );

      // Verify runJob fails closed
      const unknownJob = {
        id: 'job-unknown',
        owner: mockOwner,
        calendarId: 'https://untrusted-feed.invalid/calendar.ics',
        refreshTopPicks: false,
        status: 'queued',
      };
      jobRepository.findOne.mockResolvedValueOnce(unknownJob);

      await (service as any).runJob(unknownJob.id, { maxEvents: 10 });

      expect(unknownJob.status).toBe('failed');
      expect((unknownJob as any).errorMessage).toContain(
        'not registered in catalog_sources',
      );
      expect(icalCalendarClient.fetchAllEvents).not.toHaveBeenCalled();
      expect(geminiExtractor.extractConcert).not.toHaveBeenCalled();
      expect(reconciliationService.reconcileFeedEvent).not.toHaveBeenCalled();
    });
  });
});

async function flushPromises() {
  return new Promise((resolve) => setImmediate(resolve));
}
