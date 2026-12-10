import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import * as path from 'node:path';
import * as fs from 'node:fs';
import { CatalogReconciliationService } from './services/catalog-reconciliation.service';
import { CatalogChangeProposal } from '../apis/concerts/entities/catalog-change-proposal.entity';
import { Concert } from '../apis/concerts/entities/concert.entity';
import { Band } from '../apis/bands/entities/band.entity';
import { GeminiConcertExtractorService } from './services/gemini-concert-extractor.service';
import type { ReconciliationAdditionInput } from '../contracts';

describe('OPS-3: Offline Feed-to-Proposal Slice (Deterministic Verification)', () => {
  let reconciliationService: CatalogReconciliationService;

  // In-memory tables to simulate database boundaries
  let proposalsTable: Map<string, CatalogChangeProposal>;
  let concertsTable: Map<string, Concert>;
  let bandsTable: Map<string, Band>;

  let geminiExtractorSpy: jest.Mock;

  const fixturePath = path.resolve(
    __dirname,
    '../../test/fixtures/feed-events/feed-event-addition.fixture.json',
  );

  beforeEach(async () => {
    proposalsTable = new Map();
    concertsTable = new Map();
    bandsTable = new Map();

    const mockProposalRepo = {
      findOne: jest.fn().mockImplementation(async ({ where }) => {
        for (const item of proposalsTable.values()) {
          if (
            where.sourceId === item.sourceId &&
            where.sourceEventId === item.sourceEventId
          ) {
            return item;
          }
        }
        return null;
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
      count: jest.fn().mockImplementation(async () => proposalsTable.size),
    };

    const mockConcertRepo = {
      find: jest
        .fn()
        .mockImplementation(async () => Array.from(concertsTable.values())),
      count: jest.fn().mockImplementation(async () => concertsTable.size),
      save: jest.fn().mockImplementation(async (c) => {
        concertsTable.set(c.id, c);
        return c;
      }),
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

    geminiExtractorSpy = jest.fn();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CatalogReconciliationService,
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
          provide: GeminiConcertExtractorService,
          useValue: {
            extractConcert: geminiExtractorSpy,
            isGeminiEnabled: jest.fn().mockReturnValue(false),
          },
        },
      ],
    }).compile();

    reconciliationService = module.get<CatalogReconciliationService>(
      CatalogReconciliationService,
    );
  });

  it('proves checked-in feed event fixture stages exactly one pending proposal without publishing or creating bands', async () => {
    // Verify fixture file exists and is readable offline
    expect(fs.existsSync(fixturePath)).toBe(true);
    const fixtureData = JSON.parse(
      fs.readFileSync(fixturePath, 'utf8'),
    ) as ReconciliationAdditionInput;
    expect(fixtureData.source.sourceId).toBe('cats-cradle-ical');
    expect(fixtureData.event.id).toBe('event-cc-2026-10-15-wednesday');

    // Execute the deterministic offline ingestion slice
    const result =
      await reconciliationService.stagePendingAdditionFromFixture(fixturePath);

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
    expect(stagedProposal.sourceFingerprint).toBe(
      reconciliationService.computeSourceFingerprint(fixtureData.event),
    );
    expect(stagedProposal.provenance.sourceId).toBe('cats-cradle-ical');
    expect(stagedProposal.provenance.sourceType).toBe('ical');
    expect(stagedProposal.provenance.sourceUrl).toBe(
      'https://catscradle.com/events/feed.ics',
    );
    expect(stagedProposal.provenance.rawEvent).toEqual(fixtureData.event);
    expect(stagedProposal.provenance.extractionMethod).toBe('deterministic');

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
    expect(stagedProposal.proposedPatch.ticketUrl).toBe(
      'https://catscradle.com/event/wednesday-truth-club-2026',
    );

    // 5. INVARIANT: ZERO concerts published
    expect(concertsTable.size).toBe(0);

    // 6. INVARIANT: ZERO canonical bands created in DB
    expect(bandsTable.size).toBe(0);

    // 7. INVARIANT: ZERO Gemini LLM calls invoked
    expect(geminiExtractorSpy).not.toHaveBeenCalled();
  });

  it('proves idempotent execution over the checked-in fixture', async () => {
    // First run stages the proposal
    const firstResult =
      await reconciliationService.stagePendingAdditionFromFixture(fixturePath);
    expect(firstResult.isDuplicate).toBe(false);
    expect(proposalsTable.size).toBe(1);

    // Second run with the same fixture returns existing proposal without duplication
    const secondResult =
      await reconciliationService.stagePendingAdditionFromFixture(fixturePath);
    expect(secondResult.isDuplicate).toBe(true);
    expect(secondResult.proposal.id).toBe(firstResult.proposal.id);
    expect(proposalsTable.size).toBe(1);

    // Database remains free of unapproved concerts and canonical bands
    expect(concertsTable.size).toBe(0);
    expect(bandsTable.size).toBe(0);
    expect(geminiExtractorSpy).not.toHaveBeenCalled();
  });
});
