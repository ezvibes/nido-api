import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import * as path from 'node:path';
import * as fs from 'node:fs';
import { CatalogReconciliationService } from './catalog-reconciliation.service';
import { CatalogChangeProposal } from '../../apis/concerts/entities/catalog-change-proposal.entity';
import type { ReconciliationAdditionInput } from '../../contracts';

describe('CatalogReconciliationService (Deterministic Offline Feed-to-Proposal)', () => {
  let service: CatalogReconciliationService;
  let mockProposalRepository: {
    findOne: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
    update: jest.Mock;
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

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CatalogReconciliationService,
        {
          provide: getRepositoryToken(CatalogChangeProposal),
          useValue: mockProposalRepository,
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
});
