import { Test } from '@nestjs/testing';
import { WeeklyContentBriefService } from './weekly-content-brief.service';
import { SocialConceptGeneratorService } from './social-concept-generator.service';
import { NewsletterCatalogService } from './newsletter-catalog.service';

describe('Newsletter provider startup wiring', () => {
  it('boots the real brief and social providers and generates a canonical pack', async () => {
    const module = await Test.createTestingModule({
      providers: [
        WeeklyContentBriefService,
        SocialConceptGeneratorService,
        {
          provide: NewsletterCatalogService,
          useValue: {
            findApprovedConcertEntities: jest.fn().mockResolvedValue([]),
          },
        },
      ],
    }).compile();

    try {
      await module.init();
      const brief = module.get(WeeklyContentBriefService);
      const social = module.get(SocialConceptGeneratorService);
      await expect(
        brief.generateBrief({ windowKey: '2026-12-29' }),
      ).resolves.toMatchObject({ windowKey: '2026-12-29', totalCandidates: 0 });
      const concepts = await social.generateWeeklyConcepts({
        windowKey: '2026-12-29',
      });
      expect(concepts.totalConcepts).toBe(3);
      expect(
        concepts.concepts.every((concept) => concept.requiresHumanReview),
      ).toBe(true);
    } finally {
      await module.close();
    }
  });
});
