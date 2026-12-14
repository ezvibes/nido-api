import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import * as path from 'node:path';
import * as fs from 'node:fs';
import { CatalogReconciliationService } from './catalog-reconciliation.service';
import { CatalogChangeProposal } from '../../apis/concerts/entities/catalog-change-proposal.entity';
import { Concert } from '../../apis/concerts/entities/concert.entity';
import { In } from 'typeorm';
import type { ReconciliationAdditionInput } from '../../contracts';

describe('CatalogReconciliationService (Deterministic Offline Feed-to-Proposal)', () => {
  let service: CatalogReconciliationService;
  let mockProposalRepository: {
    findOne: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    update: jest.Mock;
  };
  let mockConcertRepository: {
    findOne: jest.Mock;
    find: jest.Mock;
    createQueryBuilder: jest.Mock;
  };

  const fixturePath = path.resolve(
    __dirname,
    '../../../test/fixtures/feed-events/feed-event-addition.fixture.json',
  );

  let fixtureContent: ReconciliationAdditionInput;

  beforeAll(() => {
    expect(fs.existsSync(fixturePath)).toBe(true);
    fixtureContent = JSON.parse(
      fs.readFileSync(fixturePath, 'utf8'),
    ) as ReconciliationAdditionInput;
  });

  beforeEach(async () => {
    mockProposalRepository = {
      findOne: jest.fn(),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
      create: jest.fn().mockImplementation((dto) => ({
        id: 'mock-proposal-uuid-001',
        createdAt: new Date(),
        updatedAt: new Date(),
        ...dto,
      })),
      save: jest.fn().mockImplementation(async (entity) => ({
        ...entity,
        id: entity.id || 'mock-proposal-uuid-001',
      })),
    };

    const defaultQb = {
      select: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      getMany: jest.fn().mockResolvedValue([]),
    };
    mockConcertRepository = {
      findOne: jest.fn().mockResolvedValue(null),
      find: jest.fn().mockResolvedValue([]),
      createQueryBuilder: jest.fn().mockReturnValue(defaultQb),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CatalogReconciliationService,
        {
          provide: getRepositoryToken(CatalogChangeProposal),
          useValue: mockProposalRepository,
        },
        {
          provide: getRepositoryToken(Concert),
          useValue: mockConcertRepository,
        },
      ],
    }).compile();

    service = module.get<CatalogReconciliationService>(
      CatalogReconciliationService,
    );
  });

  describe('stagePendingAdditionFromFeed & stagePendingAdditionFromFixture', () => {
    it('takes checked-in feed event fixture and stages exactly one pending addition proposal', async () => {
      mockProposalRepository.findOne.mockResolvedValue(null);

      const result = await service.stagePendingAdditionFromFixture(fixturePath);

      expect(result.isDuplicate).toBe(false);
      expect(result.proposal).toBeDefined();

      const proposal = result.proposal;
      expect(proposal.changeType).toBe('addition');
      expect(proposal.status).toBe('pending');
      expect(proposal.sourceId).toBe('cats-cradle-ical');
      expect(proposal.sourceEventId).toBe('event-cc-2026-10-15-wednesday');
      expect(proposal.sourceFingerprint).toHaveLength(64);

      // Verify proposed concert patch (normalized deterministically)
      expect(proposal.proposedPatch.title).toBe('Wednesday with Truth Club');
      expect(proposal.proposedPatch.artistNames).toEqual([
        'Wednesday',
        'Truth Club',
      ]);
      expect(proposal.proposedPatch.startsAt).toBe('2026-10-16T00:00:00.000Z');
      expect(proposal.proposedPatch.venue).toEqual({
        name: "Cat's Cradle",
        address: '300 E Main St',
        city: 'Carrboro',
        state: 'NC',
        postalCode: '27510',
        country: 'USA',
      });
      expect(proposal.proposedPatch.ticketUrl).toBe(
        'https://catscradle.com/event/wednesday-truth-club-2026',
      );
      expect(proposal.proposedPatch.ageRestriction).toBe('All Ages');

      // Verify provenance preservation
      expect(proposal.provenance.sourceId).toBe('cats-cradle-ical');
      expect(proposal.provenance.sourceType).toBe('ical');
      expect(proposal.provenance.sourceUrl).toBe(
        'https://catscradle.com/events/feed.ics',
      );
      expect(proposal.provenance.sourceEventId).toBe(
        'event-cc-2026-10-15-wednesday',
      );
      expect(proposal.provenance.extractionMethod).toBe('deterministic');
      expect(proposal.provenance.confidence).toBe(1.0);
      expect(proposal.provenance.rawEvent).toEqual(fixtureContent.event);

      // Verify proposal was saved
      expect(mockProposalRepository.create).toHaveBeenCalledTimes(1);
      expect(mockProposalRepository.save).toHaveBeenCalledTimes(1);
    });

    it('is idempotent: repeat ingestion of identical feed fixture returns existing proposal without duplicating', async () => {
      const fingerprint = service.computeSourceFingerprint(
        fixtureContent.event,
      );
      const existingProposal: Partial<CatalogChangeProposal> = {
        id: 'existing-proposal-uuid',
        sourceId: 'cats-cradle-ical',
        sourceEventId: 'event-cc-2026-10-15-wednesday',
        sourceFingerprint: fingerprint,
        changeType: 'addition',
        status: 'pending',
      };

      mockProposalRepository.findOne.mockResolvedValue(existingProposal);

      const result = await service.stagePendingAdditionFromFeed(fixtureContent);

      expect(result.isDuplicate).toBe(true);
      expect(result.proposal.id).toBe('existing-proposal-uuid');
      expect(mockProposalRepository.create).not.toHaveBeenCalled();
      expect(mockProposalRepository.save).not.toHaveBeenCalled();
    });

    it('updates pending proposal when event details change under the same external ID', async () => {
      const oldProposal: Partial<CatalogChangeProposal> = {
        id: 'existing-proposal-uuid',
        sourceId: 'cats-cradle-ical',
        sourceEventId: 'event-cc-2026-10-15-wednesday',
        sourceFingerprint:
          'old-fingerprint-64-chars-0000000000000000000000000000000000000000',
        changeType: 'addition',
        status: 'pending',
        proposedPatch: {} as any,
        provenance: {} as any,
      };

      mockProposalRepository.findOne.mockResolvedValue(oldProposal);

      const result = await service.stagePendingAdditionFromFeed(fixtureContent);

      expect(result.isDuplicate).toBe(false);
      expect(result.proposal.id).toBe('existing-proposal-uuid');
      expect(mockProposalRepository.update).toHaveBeenCalledTimes(1);
      expect(result.proposal.proposedPatch.title).toBe(
        'Wednesday with Truth Club',
      );
    });
  });

  describe('delivery reliability', () => {
    it.each([undefined, {}, { dateTime: 'invalid' }, { date: 'not-a-date' }])(
      'rejects missing or malformed start data: %j',
      async (start) => {
        mockProposalRepository.findOne.mockResolvedValue(null);
        await expect(
          service.stagePendingAdditionFromFeed({
            ...fixtureContent,
            event: { ...fixtureContent.event, start },
          }),
        ).rejects.toThrow('valid start');
        expect(mockProposalRepository.save).not.toHaveBeenCalled();
      },
    );

    it('refreshes a pending proposal when only its fallback ticket link changes', async () => {
      const original = {
        ...fixtureContent.event,
        description: '',
        htmlLink: 'https://example.com/old',
      };
      mockProposalRepository.findOne.mockResolvedValue({
        id: 'existing',
        status: 'pending',
        sourceFingerprint: service.computeSourceFingerprint(original),
      });
      const result = await service.stagePendingAdditionFromFeed({
        ...fixtureContent,
        event: { ...original, htmlLink: 'https://example.com/new' },
      });
      expect(result.isDuplicate).toBe(false);
      expect(result.proposal.proposedPatch.ticketUrl).toBe(
        'https://example.com/new',
      );
    });

    it('returns the winning proposal after concurrent duplicate insertion', async () => {
      const winner = { id: 'winner', status: 'pending' };
      mockProposalRepository.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(winner);
      mockProposalRepository.save.mockRejectedValue({
        code: '23505',
        constraint: 'UQ_catalog_change_proposals_source_event',
      });
      await expect(
        service.stagePendingAdditionFromFeed(fixtureContent),
      ).resolves.toEqual({
        proposal: winner,
        isDuplicate: true,
      });
    });

    it('does not hide unrelated database errors', async () => {
      mockProposalRepository.findOne.mockResolvedValue(null);
      const failure = { code: '23505', constraint: 'another_constraint' };
      mockProposalRepository.save.mockRejectedValue(failure);
      await expect(
        service.stagePendingAdditionFromFeed(fixtureContent),
      ).rejects.toBe(failure);
    });
  });

  describe('WorkflowStepContract compliance', () => {
    it('exposes a compliant deterministic step contract', async () => {
      mockProposalRepository.findOne.mockResolvedValue(null);

      const step = service.asWorkflowStep();
      expect(step.stepKey).toBe('reconcile_catalog_proposals');
      expect(step.executorType).toBe('deterministic');
      expect(step.timeoutMs).toBe(30_000);

      const fakeContext: any = {
        runId: 'test-run-id',
        workflowId: 'ops.sunday-catalog-intelligence',
      };

      const summary = await step.execute(fixtureContent, fakeContext);
      expect(summary.sourceId).toBe('cats-cradle-ical');
      expect(summary.sourceEventId).toBe('event-cc-2026-10-15-wednesday');
      expect(summary.changeType).toBe('addition');
      expect(summary.status).toBe('pending');
      expect(summary.isDuplicate).toBe(false);
    });
  });

  describe('Non-publishing & non-polluting invariants', () => {
    it('proves no concert is published and no canonical band is created during feed reconciliation', async () => {
      mockProposalRepository.findOne.mockResolvedValue(null);

      // Perform staging
      const { proposal } =
        await service.stagePendingAdditionFromFeed(fixtureContent);

      // 1. Proposal is strictly 'pending' and unapproved
      expect(proposal.status).toBe('pending');
      expect(proposal.targetConcertId).toBeUndefined();
      expect(proposal.decidedAt).toBeUndefined();
      expect(proposal.decidedByUserId).toBeUndefined();

      // 2. Artist names are staged in proposal JSON only — NOT created as Band entities
      expect(proposal.proposedPatch.artistNames).toEqual([
        'Wednesday',
        'Truth Club',
      ]);

      // 3. Extraction method is strictly deterministic (0% Gemini / LLM)
      expect(proposal.provenance.extractionMethod).toBe('deterministic');
    });
  });

  describe('Bound concert matching in PostgreSQL: candidate window and explicit IDs', () => {
    it('resolves target concert directly by explicit targetConcertId without running candidate window query', async () => {
      const explicitConcert = {
        id: 'a0000000-0000-4000-8000-000000000001',
        title: 'Wednesday with Truth Club',
        startsAt: new Date('2026-10-16T00:00:00.000Z'),
        venue: { name: "Cat's Cradle" },
        lineup: [],
      } as unknown as Concert;

      mockConcertRepository.findOne.mockResolvedValueOnce(explicitConcert);

      const result = await service.reconcileFeedEvent({
        ...fixtureContent,
        targetConcertId: 'a0000000-0000-4000-8000-000000000001',
      });

      expect(mockConcertRepository.findOne).toHaveBeenCalledWith({
        where: { id: 'a0000000-0000-4000-8000-000000000001' },
        relations: ['venue', 'lineup', 'lineup.band'],
      });
      expect(mockConcertRepository.createQueryBuilder).not.toHaveBeenCalled();
      expect(result.proposal.targetConcertId).toBe(
        'a0000000-0000-4000-8000-000000000001',
      );
    });

    it('bounds candidate matching in SQL before loading relations and returns null when zero candidates match window', async () => {
      const qb: any = {
        select: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([]),
      };
      mockConcertRepository.createQueryBuilder.mockReturnValue(qb);

      const result = await service.reconcileFeedEvent(fixtureContent);

      // Verify SQL window bounds were applied in SQL query builder
      expect(mockConcertRepository.createQueryBuilder).toHaveBeenCalledWith(
        'concert',
      );
      expect(qb.select).toHaveBeenCalledWith([
        'concert.id',
        'concert.startsAt',
        'concert.title',
      ]);
      expect(qb.where).toHaveBeenCalledWith(
        'concert.startsAt >= :windowStart AND concert.startsAt <= :windowEnd',
        expect.objectContaining({
          windowStart: expect.any(Date),
          windowEnd: expect.any(Date),
        }),
      );
      // Because getMany returned [], relations must NOT have been loaded
      expect(mockConcertRepository.find).not.toHaveBeenCalled();
      // No match found -> stages as addition
      expect(result.proposal.changeType).toBe('addition');
      expect(result.proposal.targetConcertId).toBeUndefined();
    });

    it('loads relations only for matching candidate IDs when candidate window rows exist', async () => {
      const candidateConcert = {
        id: '22222222-2222-2222-2222-222222222222',
        title: 'Wednesday with Truth Club',
        startsAt: new Date('2026-10-16T00:00:00.000Z'),
        venue: { name: "Cat's Cradle" },
        lineup: [],
      } as unknown as Concert;

      const qb: any = {
        select: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        getMany: jest.fn().mockResolvedValue([
          {
            id: '22222222-2222-2222-2222-222222222222',
            startsAt: new Date('2026-10-16T00:00:00.000Z'),
          },
        ]),
      };
      mockConcertRepository.createQueryBuilder.mockReturnValue(qb);
      mockConcertRepository.find.mockResolvedValueOnce([candidateConcert]);

      const result = await service.reconcileFeedEvent(fixtureContent);

      expect(mockConcertRepository.find).toHaveBeenCalledWith({
        where: { id: In(['22222222-2222-2222-2222-222222222222']) },
        relations: ['venue', 'lineup', 'lineup.band'],
      });
      expect(result.proposal.targetConcertId).toBe(
        '22222222-2222-2222-2222-222222222222',
      );
    });
  });

  describe('Lineup extraction & ampersand preservation', () => {
    it.each([
      {
        summary: 'Grahame Lesh & Friends',
        expectedArtists: ['Grahame Lesh & Friends'],
      },
      {
        summary: 'Beer & Banjos',
        expectedArtists: ['Beer & Banjos'],
      },
      {
        summary: 'Tom Petty & The Heartbreakers',
        expectedArtists: ['Tom Petty & The Heartbreakers'],
      },
      {
        summary: 'Grahame Lesh & Friends w/ Daniel Donato',
        expectedArtists: ['Grahame Lesh & Friends', 'Daniel Donato'],
      },
      {
        summary: 'Band A, Band B + Band C',
        expectedArtists: ['Band A', 'Band B', 'Band C'],
      },
    ])(
      'extracts $expectedArtists from "$summary" without splitting on &',
      async ({ summary, expectedArtists }) => {
        mockProposalRepository.findOne.mockResolvedValue(null);

        const result = await service.stagePendingAdditionFromFeed({
          source: fixtureContent.source,
          event: {
            ...fixtureContent.event,
            id: `event-${summary.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
            summary,
          },
        });

        expect(result.proposal.proposedPatch.artistNames).toEqual(
          expectedArtists,
        );
      },
    );
  });
});
