import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import * as path from 'node:path';
import * as fs from 'node:fs';
import { CatalogReconciliationService } from './services/catalog-reconciliation.service';
import { CatalogChangeProposal } from '../apis/concerts/entities/catalog-change-proposal.entity';
import {
  Concert,
  ConcertCatalogStatus,
} from '../apis/concerts/entities/concert.entity';
import { Band } from '../apis/bands/entities/band.entity';
import { CatalogSource } from '../apis/concerts/entities/catalog-source.entity';
import { GeminiConcertExtractorService } from './services/gemini-concert-extractor.service';
import { TicketUrlVerificationService } from './services/ticket-url-verification.service';
import { VenueService } from '../apis/venues/venue.service';
import { BandService } from '../apis/bands/band.service';
import { User } from '../apis/users/entities/user.entity';
import type { ReconciliationAdditionInput } from '../contracts';

describe('OPS-3: Offline Feed-to-Proposal Slice (Deterministic Verification & Batch Approval)', () => {
  let reconciliationService: CatalogReconciliationService;

  // In-memory tables to simulate database boundaries
  let proposalsTable: Map<string, CatalogChangeProposal>;
  let concertsTable: Map<string, Concert>;
  let bandsTable: Map<string, Band>;
  let sourcesTable: Map<string, CatalogSource>;

  let geminiExtractorSpy: jest.Mock;
  let isGeminiEnabledSpy: jest.Mock;

  const additionFixturePath = path.resolve(
    __dirname,
    '../../test/fixtures/feed-events/feed-event-addition.fixture.json',
  );
  const updateFixturePath = path.resolve(
    __dirname,
    '../../test/fixtures/feed-events/feed-event-update.fixture.json',
  );
  const cancelFixturePath = path.resolve(
    __dirname,
    '../../test/fixtures/feed-events/feed-event-cancellation.fixture.json',
  );
  const duplicateFixturePath = path.resolve(
    __dirname,
    '../../test/fixtures/feed-events/feed-event-duplicate.fixture.json',
  );
  const brokenUrlFixturePath = path.resolve(
    __dirname,
    '../../test/fixtures/feed-events/feed-event-broken-url.fixture.json',
  );
  const ambiguousFixturePath = path.resolve(
    __dirname,
    '../../test/fixtures/feed-events/feed-event-ambiguous-gemini.fixture.json',
  );

  const mockAdminUser = {
    id: 99,
    email: 'admin@ezvibes.co',
    name: 'Admin User',
  } as User;

  beforeEach(async () => {
    proposalsTable = new Map();
    concertsTable = new Map();
    bandsTable = new Map();
    sourcesTable = new Map();

    // Seed mock sources
    sourcesTable.set('ezvibes-gcal', {
      id: 'ezvibes-gcal',
      name: 'EZ Vibes GCal',
      sourceType: 'gcal',
      url: 'primary',
      region: 'nc',
      isActive: true,
      lastFetchedAt: null,
      lastSnapshotUri: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as CatalogSource);

    sourcesTable.set('jambase-nc-ical', {
      id: 'jambase-nc-ical',
      name: 'JamBase NC iCal',
      sourceType: 'ical',
      url: 'https://www.jambase.com/calendar/8540E6A6-9ED5-43D6-A7C9-A442AF57E0F0/ical.ics',
      region: 'nc',
      isActive: true,
      lastFetchedAt: null,
      lastSnapshotUri: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as CatalogSource);

    sourcesTable.set('triangle-shows-ical', {
      id: 'triangle-shows-ical',
      name: 'Triangle Shows iCal',
      sourceType: 'ical',
      url: 'https://triangleshows.com/feed.ics',
      region: 'nc',
      isActive: false, // Disabled pending ToS/attribution check
      lastFetchedAt: null,
      lastSnapshotUri: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as CatalogSource);

    const mockProposalRepo = {
      findOne: jest.fn().mockImplementation(async ({ where }) => {
        for (const item of proposalsTable.values()) {
          if (where.id && item.id === where.id) return item;
          if (
            where.sourceId === item.sourceId &&
            where.sourceEventId === item.sourceEventId
          ) {
            return item;
          }
        }
        return null;
      }),
      find: jest.fn().mockImplementation(async (options) => {
        if (options?.where && Array.isArray(options.where)) {
          const ids = options.where.map((w: { id: string }) => w.id);
          return Array.from(proposalsTable.values()).filter((p) =>
            ids.includes(p.id),
          );
        }
        return Array.from(proposalsTable.values());
      }),
      create: jest.fn().mockImplementation((dto) => {
        const entity = new CatalogChangeProposal();
        Object.assign(entity, dto);
        entity.id = entity.id || `proposal-${Date.now()}-${Math.random()}`;
        entity.createdAt = new Date();
        entity.updatedAt = new Date();
        return entity;
      }),
      save: jest.fn().mockImplementation(async (entity) => {
        proposalsTable.set(entity.id, entity);
        return entity;
      }),
      update: jest.fn().mockImplementation(async (where, patch) => {
        const proposal = proposalsTable.get(where.id);
        if (
          !proposal ||
          Object.entries(where).some(([key, value]) => proposal[key] !== value)
        )
          return { affected: 0 };
        Object.assign(proposal, patch);
        return { affected: 1 };
      }),
      count: jest.fn().mockImplementation(async () => proposalsTable.size),
    };

    const mockConcertRepo = {
      find: jest.fn().mockImplementation(async (options) => {
        let all = Array.from(concertsTable.values());
        if (options?.where?.id) {
          const idCondition = options.where.id;
          const vals = Array.isArray(idCondition?.value)
            ? idCondition.value
            : Array.isArray(idCondition)
              ? idCondition
              : typeof idCondition === 'string'
                ? [idCondition]
                : undefined;
          if (vals) {
            all = all.filter((c) => vals.includes(c.id));
          }
        }
        return all;
      }),
      createQueryBuilder: jest.fn().mockImplementation(() => {
        let windowStart: Date | undefined;
        let windowEnd: Date | undefined;
        const qb: any = {
          select: jest.fn().mockReturnThis(),
          where: jest
            .fn()
            .mockImplementation(
              (clause: string, params: Record<string, any>) => {
                if (params?.windowStart)
                  windowStart = new Date(params.windowStart);
                if (params?.windowEnd) windowEnd = new Date(params.windowEnd);
                return qb;
              },
            ),
          getMany: jest.fn().mockImplementation(async () => {
            let all = Array.from(concertsTable.values());
            if (windowStart && windowEnd) {
              all = all.filter(
                (c) => c.startsAt >= windowStart! && c.startsAt <= windowEnd!,
              );
            }
            return all;
          }),
        };
        return qb;
      }),
      findOne: jest.fn().mockImplementation(async ({ where }) => {
        for (const c of concertsTable.values()) {
          if (where.id && c.id === where.id) return c;
        }
        return null;
      }),
      count: jest.fn().mockImplementation(async () => concertsTable.size),
      create: jest.fn().mockImplementation((dto) => {
        const entity = new Concert();
        Object.assign(entity, dto);
        entity.id = entity.id || `concert-${Date.now()}-${Math.random()}`;
        entity.createdAt = new Date();
        entity.version = 1;
        return entity;
      }),
      save: jest.fn().mockImplementation(async (c) => {
        concertsTable.set(c.id, c);
        return c;
      }),
      update: jest.fn().mockImplementation(async (where, patch) => {
        const concert = concertsTable.get(where.id);
        if (!concert) return { affected: 0 };
        Object.assign(concert, patch);
        return { affected: 1 };
      }),
      manager: {
        save: jest.fn().mockImplementation(async (_cls, entities) => entities),
        delete: jest.fn().mockResolvedValue(undefined),
      },
    };

    const mockBandRepo = {
      find: jest
        .fn()
        .mockImplementation(async () => Array.from(bandsTable.values())),
      count: jest.fn().mockImplementation(async () => bandsTable.size),
      save: jest.fn().mockImplementation(async (b) => {
        bandsTable.set(b.id, b);
        return b;
      }),
    };

    const mockSourceRepo = {
      find: jest.fn().mockImplementation(async (options) => {
        let all = Array.from(sourcesTable.values());
        if (options?.where?.isActive !== undefined) {
          all = all.filter((s) => s.isActive === options.where.isActive);
        }
        return all;
      }),
    };
    const manager = Object.assign(mockConcertRepo.manager, {
      getRepository: (entity: unknown) =>
        entity === CatalogChangeProposal
          ? mockProposalRepo
          : entity === Concert
            ? mockConcertRepo
            : mockSourceRepo,
    });
    Object.assign(mockProposalRepo, {
      manager: {
        transaction: async (callback: (manager: unknown) => unknown) =>
          callback(manager),
      },
    });

    geminiExtractorSpy = jest.fn();
    isGeminiEnabledSpy = jest.fn().mockReturnValue(false);

    const mockVenueService = {
      findOrCreateByName: jest
        .fn()
        .mockImplementation(async (name, city, state) => ({
          id: `venue-${name.toLowerCase().replace(/\s+/g, '-')}`,
          name,
          city: city || 'Carrboro',
          region: state || 'NC',
          regionSlug: (state || 'nc').toLowerCase(),
        })),
    };

    const mockBandService = {
      findOrCreateManyByName: jest
        .fn()
        .mockImplementation(async (names: string[]) => {
          return names.map((name) => {
            const id = `band-${name.toLowerCase().replace(/\s+/g, '-')}`;
            const band = { id, name } as Band;
            bandsTable.set(id, band);
            return band;
          });
        }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CatalogReconciliationService,
        {
          provide: TicketUrlVerificationService,
          useValue: {
            verifyTicketUrl: jest.fn(async (url: string) => ({
              isValid: !/127\.0\.0\.1|localhost|169\.254/.test(url),
            })),
          },
        },
        {
          provide: getRepositoryToken(CatalogChangeProposal),
          useValue: mockProposalRepo,
        },
        {
          provide: getRepositoryToken(Concert),
          useValue: mockConcertRepo,
        },
        {
          provide: getRepositoryToken(Band),
          useValue: mockBandRepo,
        },
        {
          provide: getRepositoryToken(CatalogSource),
          useValue: mockSourceRepo,
        },
        {
          provide: GeminiConcertExtractorService,
          useValue: {
            extractConcert: geminiExtractorSpy,
            isGeminiEnabled: isGeminiEnabledSpy,
          },
        },
        {
          provide: VenueService,
          useValue: mockVenueService,
        },
        {
          provide: BandService,
          useValue: mockBandService,
        },
      ],
    }).compile();

    reconciliationService = module.get<CatalogReconciliationService>(
      CatalogReconciliationService,
    );
  });

  it('proves checked-in feed event fixture stages exactly one pending proposal without publishing or creating bands', async () => {
    expect(fs.existsSync(additionFixturePath)).toBe(true);
    const fixtureData = JSON.parse(
      fs.readFileSync(additionFixturePath, 'utf8'),
    ) as ReconciliationAdditionInput;

    const result =
      await reconciliationService.stagePendingAdditionFromFixture(
        additionFixturePath,
      );

    // 1. Exactly one proposal is staged
    expect(result.isDuplicate).toBe(false);
    expect(proposalsTable.size).toBe(1);

    const stagedProposal = Array.from(proposalsTable.values())[0];
    expect(stagedProposal.id).toBe(result.proposal.id);

    // 2. Proposal is pending review (human publication gate preserved)
    expect(stagedProposal.status).toBe('pending');
    expect(stagedProposal.changeType).toBe('addition');
    expect(stagedProposal.targetConcertId).toBeUndefined();
    expect(stagedProposal.decidedAt).toBeUndefined();
    expect(stagedProposal.decidedByUserId).toBeUndefined();

    // 3. Source identity and provenance are faithfully recorded
    expect(stagedProposal.sourceId).toBe('cats-cradle-ical');
    expect(stagedProposal.sourceEventId).toBe('event-cc-2026-10-15-wednesday');
    expect(stagedProposal.provenance.sourceId).toBe('cats-cradle-ical');
    expect(stagedProposal.provenance.sourceType).toBe('ical');
    expect(stagedProposal.provenance.sourceUrl).toBe(
      'https://catscradle.com/events/feed.ics',
    );

    // 4. Proposed patch is normalized deterministically
    expect(stagedProposal.proposedPatch.title).toBe(
      'Wednesday with Truth Club',
    );
    expect(stagedProposal.proposedPatch.artistNames).toEqual([
      'Wednesday',
      'Truth Club',
    ]);
    expect(stagedProposal.proposedPatch.venue?.name).toBe("Cat's Cradle");
    expect(stagedProposal.proposedPatch.venue?.city).toBe('Carrboro');
    expect(stagedProposal.proposedPatch.venue?.state).toBe('NC');

    // 5. INVARIANT: ZERO concerts published
    expect(concertsTable.size).toBe(0);

    // 6. INVARIANT: ZERO canonical bands created in DB prior to approval (#228)
    expect(bandsTable.size).toBe(0);

    // 7. INVARIANT: ZERO Gemini LLM calls invoked
    expect(geminiExtractorSpy).not.toHaveBeenCalled();
  });

  it('proves idempotent execution over the checked-in fixture', async () => {
    const firstResult =
      await reconciliationService.stagePendingAdditionFromFixture(
        additionFixturePath,
      );
    expect(firstResult.isDuplicate).toBe(false);
    expect(proposalsTable.size).toBe(1);

    const secondResult =
      await reconciliationService.stagePendingAdditionFromFixture(
        additionFixturePath,
      );
    expect(secondResult.isDuplicate).toBe(true);
    expect(secondResult.proposal.id).toBe(firstResult.proposal.id);
    expect(proposalsTable.size).toBe(1);

    expect(concertsTable.size).toBe(0);
    expect(bandsTable.size).toBe(0);
    expect(geminiExtractorSpy).not.toHaveBeenCalled();
  });

  it('detects update proposals on previously approved concerts with field diffs', async () => {
    // 1. Existing approved concert in database
    const approvedConcert = new Concert();
    approvedConcert.id = 'concert-tmg-haw-river';
    approvedConcert.title = 'The Mountain Goats at Haw River Ballroom';
    approvedConcert.startsAt = new Date('2026-11-20T20:00:00-05:00');
    approvedConcert.catalogStatus = ConcertCatalogStatus.ACTIVE;
    approvedConcert.isAdminApproved = true;
    approvedConcert.ticketUrl = 'https://hawriverballroom.com/old-tickets';
    approvedConcert.venue = {
      id: 'venue-haw-river',
      name: 'Haw River Ballroom',
      city: 'Saxapahaw',
      region: 'NC',
    } as any;
    concertsTable.set(approvedConcert.id, approvedConcert);

    // 2. Reconcile update fixture
    const result =
      await reconciliationService.stagePendingAdditionFromFixture(
        updateFixturePath,
      );

    expect(result.proposal.changeType).toBe('update');
    expect(result.proposal.targetConcertId).toBe(approvedConcert.id);
    expect(result.proposal.fieldDiffs).toBeDefined();

    // Field diffs old -> new recorded
    expect(result.proposal.fieldDiffs.startsAt).toBeDefined();
    expect(result.proposal.fieldDiffs.ticketUrl).toEqual({
      oldValue: 'https://hawriverballroom.com/old-tickets',
      newValue: 'https://hawriverballroom.com/tickets/tmg-2026',
    });

    // Target concert was NOT directly mutated before human approval
    expect(approvedConcert.startsAt.toISOString()).toBe(
      '2026-11-21T01:00:00.000Z',
    );
    expect(approvedConcert.ticketUrl).toBe(
      'https://hawriverballroom.com/old-tickets',
    );

    // Zero unapproved bands created
    expect(bandsTable.size).toBe(0);
  });

  it('detects STATUS:CANCELLED on previously approved concerts with cancellation diff', async () => {
    const approvedConcert = new Concert();
    approvedConcert.id = 'concert-tmg-cancelled-test';
    approvedConcert.title = 'The Mountain Goats at Haw River Ballroom';
    approvedConcert.startsAt = new Date('2026-11-20T20:00:00-05:00');
    approvedConcert.catalogStatus = ConcertCatalogStatus.ACTIVE;
    approvedConcert.isAdminApproved = true;
    approvedConcert.venue = {
      id: 'venue-haw-river',
      name: 'Haw River Ballroom',
      city: 'Saxapahaw',
      region: 'NC',
    } as any;
    concertsTable.set(approvedConcert.id, approvedConcert);

    const result =
      await reconciliationService.stagePendingAdditionFromFixture(
        cancelFixturePath,
      );

    expect(result.proposal.changeType).toBe('cancellation');
    expect(result.proposal.targetConcertId).toBe(approvedConcert.id);
    expect(result.proposal.fieldDiffs.catalogStatus).toEqual({
      oldValue: 'active',
      newValue: 'cancelled',
    });

    // Invariant: Target concert status not updated until admin explicitly approves
    expect(approvedConcert.catalogStatus).toBe('active');
  });

  it('detects duplicate events against existing concerts with zero field diffs', async () => {
    const existingConcert = new Concert();
    existingConcert.id = 'concert-tmg-dup-test';
    existingConcert.title = 'The Mountain Goats at Haw River Ballroom';
    existingConcert.startsAt = new Date('2026-11-20T20:00:00-05:00');
    existingConcert.ticketUrl = 'https://hawriverballroom.com/tickets';
    existingConcert.venue = {
      id: 'venue-haw-river',
      name: 'Haw River Ballroom',
      city: 'Saxapahaw',
      region: 'NC',
    } as any;
    concertsTable.set(existingConcert.id, existingConcert);

    const result =
      await reconciliationService.stagePendingAdditionFromFixture(
        duplicateFixturePath,
      );

    expect(result.proposal.changeType).toBe('duplicate');
    expect(Object.keys(result.proposal.fieldDiffs).length).toBe(0);
  });

  it('safely neutralizes broken or SSRF-violating ticket URLs', async () => {
    const result =
      await reconciliationService.stagePendingAdditionFromFixture(
        brokenUrlFixturePath,
      );

    expect(result.proposal.proposedPatch.ticketUrl).toBeNull();
    expect(result.proposal.status).toBe('pending');
  });

  it('bounds Gemini fallback to ambiguous tail and falls back gracefully on outage/timeout', async () => {
    isGeminiEnabledSpy.mockReturnValue(true);
    geminiExtractorSpy.mockRejectedValue(
      new Error('Simulated Gemini 429 quota exhausted'),
    );

    const result =
      await reconciliationService.stagePendingAdditionFromFixture(
        ambiguousFixturePath,
      );

    expect(geminiExtractorSpy).toHaveBeenCalled();
    expect(result.proposal.verificationMode).toBe('deterministic_fallback');
    expect(result.proposal.status).toBe('pending');
  });

  it('enforces 1-click batch approval of completeness-passing proposals and defers band creation', async () => {
    // Stage addition proposal
    const addResult =
      await reconciliationService.stagePendingAdditionFromFixture(
        additionFixturePath,
      );
    expect(addResult.proposal.status).toBe('pending');
    expect(concertsTable.size).toBe(0);
    expect(bandsTable.size).toBe(0);

    // Stage cancellation proposal on an approved concert
    const approvedConcert = new Concert();
    approvedConcert.id = 'concert-to-cancel';
    approvedConcert.title = 'The Mountain Goats at Haw River Ballroom';
    approvedConcert.startsAt = new Date('2026-11-20T20:00:00-05:00');
    approvedConcert.catalogStatus = ConcertCatalogStatus.ACTIVE;
    approvedConcert.isAdminApproved = true;
    approvedConcert.venue = {
      id: 'venue-haw-river',
      name: 'Haw River Ballroom',
      city: 'Saxapahaw',
      region: 'NC',
    } as any;
    concertsTable.set(approvedConcert.id, approvedConcert);

    const cancelResult =
      await reconciliationService.stagePendingAdditionFromFixture(
        cancelFixturePath,
      );
    expect(cancelResult.proposal.status).toBe('pending');

    // Admin performs 1-click batch approval
    const batchSummary = await reconciliationService.batchApproveProposals(
      [addResult.proposal.id, cancelResult.proposal.id],
      mockAdminUser,
    );

    expect(batchSummary.totalRequested).toBe(2);
    expect(batchSummary.approvedCount).toBe(2);

    // 1. Addition proposal: concert is created with isAdminApproved = true
    const savedAddition = Array.from(concertsTable.values()).find(
      (c) => c.title === 'Wednesday with Truth Club',
    );
    expect(savedAddition).toBeDefined();
    expect(savedAddition!.isAdminApproved).toBe(true);
    expect(savedAddition!.catalogStatus).toBe('active');

    // 2. Canonical bands were created ONLY after admin approved the proposal (#228)
    expect(bandsTable.size).toBeGreaterThan(0);
    expect(bandsTable.get('band-wednesday')).toBeDefined();
    expect(bandsTable.get('band-truth-club')).toBeDefined();

    // 3. Cancellation proposal: target concert status is updated to cancelled
    expect(approvedConcert.catalogStatus).toBe('cancelled');

    // 4. Proposals marked approved in table
    expect(addResult.proposal.status).toBe('approved');
    expect(cancelResult.proposal.status).toBe('approved');
  });

  it('verifies Triangle Shows iCal feed is disabled pending source-policy approval', async () => {
    const activeSources = await reconciliationService.listSources(true);
    const triangleSource = activeSources.find(
      (s) => s.id === 'triangle-shows-ical',
    );
    expect(triangleSource).toBeUndefined(); // Must not be in active sources

    const allSources = await reconciliationService.listSources(false);
    const triangleConfig = allSources.find(
      (s) => s.id === 'triangle-shows-ical',
    );
    expect(triangleConfig).toBeDefined();
    expect(triangleConfig!.isActive).toBe(false);
  });
});
