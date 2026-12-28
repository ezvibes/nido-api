import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { NewsletterService } from './newsletter.service';
import { NewsletterCatalogService } from './newsletter-catalog.service';
import { BeehiivService } from './beehiiv.service';
import { NewsletterAgentToolRegistry } from './agent/newsletter-agent-tool-registry.service';
import { TypeOrmSessionService } from '../apis/agents/session/typeorm-session.service';
import {
  Concert,
  ConcertCatalogStatus,
} from '../apis/concerts/entities/concert.entity';

const mockRunAsync = jest.fn();
jest.mock('@google/adk', () => {
  const actual = jest.requireActual('@google/adk');
  return {
    ...actual,
    Runner: jest.fn().mockImplementation(() => {
      return {
        runAsync: mockRunAsync,
      };
    }),
  };
});

const mockGenerateContent = jest.fn();
const mockGetGenerativeModel = jest.fn();

jest.mock('@google/generative-ai', () => {
  return {
    GoogleGenerativeAI: jest.fn().mockImplementation(() => {
      return {
        getGenerativeModel: mockGetGenerativeModel,
      };
    }),
  };
});

describe('NewsletterService', () => {
  let service: NewsletterService;

  const mockConcertRepository = {
    find: jest.fn(),
  };

  const mockBeehiivService = {
    createDraftFromHtml: jest.fn(),
  };

  const mockConfigService = {
    get: jest.fn((key: string) => {
      if (key === 'GEMINI_API_KEY') return 'test-key';
      if (key === 'GEMINI_MODEL') return 'gemini-3.6-flash';
      return null;
    }),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockGetGenerativeModel.mockReturnValue({
      generateContent: mockGenerateContent,
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NewsletterService,
        NewsletterCatalogService,
        {
          provide: getRepositoryToken(Concert),
          useValue: mockConcertRepository,
        },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) => {
              if (key === 'GEMINI_API_KEY') return 'test-key';
              if (key === 'GOOGLE_GENAI_API_KEY') return 'test-key';
              if (key === 'GEMINI_MODEL') return 'gemini-3.6-flash';
              return null;
            }),
          },
        },
        {
          provide: BeehiivService,
          useValue: mockBeehiivService,
        },
        {
          provide: NewsletterAgentToolRegistry,
          useValue: {
            getTools: jest.fn().mockReturnValue([]),
          },
        },
        {
          provide: TypeOrmSessionService,
          useValue: {
            createSession: jest
              .fn()
              .mockResolvedValue({ id: 'test-session-id' }),
            getSession: jest.fn().mockResolvedValue({
              id: 'test-session-id',
              appName: 'nido-newsletter-agent',
              userId: 'admin',
              events: [],
              state: {},
            }),
            appendEvent: jest.fn().mockResolvedValue({ id: 'mock-event-id' }),
          },
        },
      ],
    }).compile();

    service = module.get<NewsletterService>(NewsletterService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('buildPrompt', () => {
    it('should substitute placeholders in prompt template for weekly edition', async () => {
      const prompt = await service.buildPrompt({
        dateRange: 'Tuesday, Aug 11 - Sunday, Aug 16, 2026',
        editionType: 'weekly',
        recapNotes: 'Evan played a gig.',
        featuredShow: 'Dr. Bacon at Pour House',
        featuredFestival: 'Grassroots Festival',
        rawCalendarData: '[]',
      });

      expect(prompt).toContain('Tuesday, Aug 11 - Sunday, Aug 16, 2026');
      expect(prompt).toContain('Evan played a gig.');
      expect(prompt).toContain('Dr. Bacon at Pour House');
      expect(prompt).toContain('Grassroots Festival');
    });
  });

  describe('previewNewsletterSources', () => {
    it('should query DB and return preview concerts without invoking Gemini', async () => {
      const mockConcerts = [
        {
          id: 'concert-1',
          title: 'SunSquabi Live',
          startsAt: new Date('2026-09-11T20:00:00Z'),
          genre: 'Electronic Funk',
          catalogStatus: ConcertCatalogStatus.ACTIVE,
          isAdminApproved: true,
          venue: {
            name: 'Lincoln Theatre',
            city: 'Raleigh',
            region: 'NC',
          },
          lineup: [{ band: { name: 'SunSquabi' } }],
        },
      ];

      mockConcertRepository.find.mockResolvedValue(mockConcerts);

      const result = await service.previewNewsletterSources({
        startDate: '2026-09-08T00:00:00.000Z',
        endDate: '2026-09-13T23:59:59.999Z',
      });

      expect(mockConcertRepository.find).toHaveBeenCalledTimes(1);
      expect(mockConcertRepository.find).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            catalogStatus: ConcertCatalogStatus.ACTIVE,
            isAdminApproved: true,
          }),
        }),
      );
      expect(result.concerts).toHaveLength(1);
      expect(result.concerts[0].title).toBe('SunSquabi Live');
      expect(result.concerts[0].venue).toContain('Lincoln Theatre');
      expect(mockGenerateContent).not.toHaveBeenCalled();
    });
  });

  describe('generateNewsletter', () => {
    const mockConcerts = [
      {
        id: 'concert-1',
        title: 'Papadosio Live',
        startsAt: new Date('2026-09-11T20:00:00Z'),
        genre: 'Funk-Rock',
        catalogStatus: ConcertCatalogStatus.ACTIVE,
        isAdminApproved: true,
        isFeatured: true,
        isTopPick: true,
        venue: {
          name: 'Lincoln Theatre',
          city: 'Raleigh',
          region: 'NC',
        },
        lineup: [{ band: { name: 'Papadosio' } }],
      },
    ];

    it('should generate newsletter draft and auto-push to Beehiiv when autoPushToBeehiiv is true', async () => {
      mockConcertRepository.find.mockResolvedValue(mockConcerts);

      mockRunAsync.mockImplementation(async function* () {
        yield {
          content: {
            parts: [
              {
                text: '# EZ Vibes Weekly Top Picks\n\n## Quick Hits\n- Papadosio at Lincoln Theatre',
              },
            ],
          },
        };
      });

      mockBeehiivService.createDraftFromHtml.mockResolvedValue({
        id: 'post_beehiiv_123',
        title: 'EZ Vibes Top Picks: Tuesday, Sep 8 - Sunday, Sep 13, 2026',
        status: 'draft',
        web_url: 'https://beehiiv.com/posts/post_beehiiv_123',
      });

      const result = await service.generateNewsletter({
        startDate: '2026-09-08T00:00:00.000Z',
        endDate: '2026-09-13T23:59:59.999Z',
        editionType: 'weekly',
        autoPushToBeehiiv: true,
      });

      expect(result.newsletterDraft).toContain('# EZ Vibes Weekly Top Picks');
      expect(result.beehiivDraft).toBeDefined();
      expect(result.beehiivDraft?.id).toBe('post_beehiiv_123');
      expect(mockBeehiivService.createDraftFromHtml).toHaveBeenCalled();
    });

    it('should recover newsletter draft from stageBeehiivDraft tool call arguments when text is empty', async () => {
      mockConcertRepository.find.mockResolvedValue(mockConcerts);

      mockRunAsync.mockImplementation(async function* () {
        yield {
          content: {
            parts: [
              {
                functionCall: {
                  name: 'stageBeehiivDraft',
                  args: {
                    title:
                      'EZ Vibes Top Picks: Tuesday, Sep 8 - Sunday, Sep 13, 2026',
                    htmlContent:
                      '<h1>EZ Vibes Weekly Top Picks</h1><p>Recovered HTML</p>',
                  },
                },
              },
            ],
          },
        };
      });

      const result = await service.generateNewsletter({
        startDate: '2026-09-08T00:00:00.000Z',
        endDate: '2026-09-13T23:59:59.999Z',
        editionType: 'weekly',
        autoPushToBeehiiv: false,
      });

      expect(result.newsletterDraft).toBe(
        '<h1>EZ Vibes Weekly Top Picks</h1><p>Recovered HTML</p>',
      );
    });

    it('should recover newsletter draft from adk_request_confirmation wrapped tool call arguments', async () => {
      mockConcertRepository.find.mockResolvedValue(mockConcerts);

      mockRunAsync.mockImplementation(async function* () {
        yield {
          content: {
            parts: [
              {
                functionCall: {
                  name: 'adk_request_confirmation',
                  args: {
                    originalFunctionCall: {
                      name: 'stageBeehiivDraft',
                      args: {
                        title:
                          'EZ Vibes Top Picks: Tuesday, Sep 8 - Sunday, Sep 13, 2026',
                        htmlContent: '<h1>ADK Confirmation Wrapped</h1>',
                      },
                    },
                  },
                },
              },
            ],
          },
        };
      });

      const result = await service.generateNewsletter({
        startDate: '2026-09-08T00:00:00.000Z',
        endDate: '2026-09-13T23:59:59.999Z',
        editionType: 'weekly',
        autoPushToBeehiiv: false,
      });

      expect(result.newsletterDraft).toBe('<h1>ADK Confirmation Wrapped</h1>');
    });
  });

  describe('parseCalendarData', () => {
    it('should preview parsed calendar events and align with generation count', async () => {
      const jsonData = JSON.stringify([
        {
          title: 'Preview Show',
          date: '2026-08-12T20:00:00Z',
          venue: 'The Pour House',
        },
      ]);

      mockRunAsync.mockImplementation(async function* () {
        yield {
          content: {
            parts: [{ text: 'Weekly picks draft' }],
          },
        };
      });

      const preview = await service.previewNewsletterSources({
        startDate: '2026-08-11T00:00:00Z',
        endDate: '2026-08-16T23:59:59Z',
        rawCalendarData: jsonData,
        useDatabase: false,
      });
      const generated = await service.generateNewsletter({
        startDate: '2026-08-11T00:00:00Z',
        endDate: '2026-08-16T23:59:59Z',
        rawCalendarData: jsonData,
        useDatabase: false,
      });

      expect(preview.calendarEvents).toEqual([
        expect.objectContaining({
          title: 'Preview Show',
          source: 'Calendar Feed (JSON)',
        }),
      ]);
      expect(preview.totalCount).toBe(1);
      expect(generated.concertsCount).toBe(preview.totalCount);
    });

    it('parses parameterized iCal DTSTART values and excludes events outside date range or without start dates', async () => {
      const icalFeed = [
        'BEGIN:VCALENDAR',
        'BEGIN:VEVENT',
        'SUMMARY:Big Something\\, Live',
        'LOCATION:Lincoln Theatre\\, Raleigh\\, NC',
        'DESCRIPTION:Doors at 7pm\\nSet 1 starts',
        '  sharp',
        'DTSTART;VALUE=DATE:20261205',
        'END:VEVENT',
        'BEGIN:VEVENT',
        'SUMMARY:Old 2025 Show',
        "LOCATION:Cat's Cradle",
        'DTSTART;VALUE=DATE:20250822',
        'END:VEVENT',
        'BEGIN:VEVENT',
        'SUMMARY:Future 2027 Show',
        'LOCATION:The Pour House',
        'DTSTART;TZID=America/New_York:20270115T200000',
        'END:VEVENT',
        'BEGIN:VEVENT',
        'SUMMARY:Undated Noise Event',
        'LOCATION:Unknown',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n');

      const preview = await service.previewNewsletterSources({
        startDate: '2026-12-01T00:00:00.000Z',
        endDate: '2026-12-31T23:59:59.999Z',
        rawCalendarData: icalFeed,
        useDatabase: false,
      });

      expect(preview.calendarEvents).toHaveLength(1);
      expect(preview.calendarEvents[0]).toEqual(
        expect.objectContaining({
          title: 'Big Something, Live',
          venue: 'Lincoln Theatre, Raleigh, NC',
          description: 'Doors at 7pm\nSet 1 starts sharp',
          date: '2026-12-05T12:00:00.000Z',
        }),
      );
    });
  });

  describe('ADK instruction merge-tag safety', () => {
    it('passes a function InstructionProvider so ADK disables state injection on {{ referral_program }} merge tags', async () => {
      const { Agent, Runner } = jest.requireMock('@google/adk');

      mockConcertRepository.find.mockResolvedValue([]);
      mockRunAsync.mockImplementation(async function* () {
        yield {
          content: {
            parts: [{ text: '# Draft\n\n{{ referral_program }}' }],
          },
        };
      });

      await service.generateNewsletter({
        startDate: '2026-12-01T00:00:00.000Z',
        endDate: '2026-12-31T23:59:59.999Z',
        useDatabase: false,
      });

      const runnerConfig = Runner.mock.calls[0]?.[0] as {
        agent: InstanceType<typeof Agent>;
      };
      expect(runnerConfig?.agent).toBeDefined();
      expect(typeof runnerConfig.agent.instruction).toBe('function');

      const resolved = await runnerConfig.agent.canonicalInstruction({
        state: {},
      } as never);
      expect(resolved.requireStateInjection).toBe(false);
      expect(resolved.instruction).toContain('{{ referral_program }}');
    });
  });

  describe('Venue Scout Co-Bill Cache prompt hydration', () => {
    it('hydrates venue scout co-bill context and clean venue-line showtime rules into buildPrompt', async () => {
      const prompt = await service.buildPrompt({
        dateRange: 'Dec 1 – Dec 7, 2026',
        editionType: 'weekly',
        rawCalendarData: '[]',
        venueScoutContext:
          '**Recommended Co-Bill & Featured Spotlight Candidates:**\n- **Yarn, Dune Dogs** (Saturday, Dec 19, 2026) — Lincoln Theatre (Raleigh, NC) • Doors 6:30 PM / Show 7:30 PM',
      });

      expect(prompt).toContain('VENUE SCOUT & CO-BILL CACHE');
      expect(prompt).toContain('Yarn, Dune Dogs');
      expect(prompt).toContain('Doors 6:30 PM / Show 7:30 PM');
      expect(prompt).toContain(
        'Never put door/show times in parentheses at the end of *The Vibe*',
      );
      // Venue scout cache is injected exactly once (never duplicated)
      expect(prompt.split('Yarn, Dune Dogs')).toHaveLength(2);
    });

    it('keeps static editorial rules and core rosters in an invariant prefix before per-run dynamic context', async () => {
      const promptA = await service.buildPrompt({
        dateRange: 'Tuesday, Aug 11 - Sunday, Aug 16, 2026',
        editionType: 'weekly',
        recapNotes: 'Caught Dr. Bacon at Pour House.',
        featuredShow: 'Big Something at Lincoln Theatre',
        featuredFestival: 'Shakori Hills GrassRoots',
        rawCalendarData: '[{"title":"Show A"}]',
        venueScoutContext: '- Yarn, Dune Dogs | Lincoln Theatre',
      });

      const promptB = await service.buildPrompt({
        dateRange: 'Tuesday, Nov 3 - Sunday, Nov 8, 2026',
        editionType: 'weekly',
        recapNotes: 'Road trip to Asheville for Papadosio.',
        featuredShow: 'Eggy at Cat’s Cradle',
        featuredFestival: 'Rooster Walk',
        rawCalendarData: '[{"title":"Show B"}]',
        venueScoutContext: '- Toubab Krewe | Salvage Station',
      });

      const dynamicMarker = '### PER-RUN DYNAMIC CONTEXT';
      const splitIndexA = promptA.indexOf(dynamicMarker);
      const splitIndexB = promptB.indexOf(dynamicMarker);

      expect(splitIndexA).toBeGreaterThan(2000);
      expect(splitIndexB).toBe(splitIndexA);

      // Static prefix is byte-for-byte identical across different weekly runs
      const prefixA = promptA.slice(0, splitIndexA);
      const prefixB = promptB.slice(0, splitIndexB);
      expect(prefixA).toBe(prefixB);

      // Static editorial rules & core rosters sit strictly inside the invariant prefix
      expect(prefixA).toContain('### CORE INSTRUCTIONS');
      expect(prefixA).toContain('### OUTPUT FORMAT');
      expect(prefixA).toContain(
        '### EDITORIAL TASTE PROFILE & VOICE GUIDELINES',
      );
      expect(prefixA).toContain('Priority Artist Radar:');
      expect(prefixA).toContain('Priority Venue Roster:');
      expect(prefixA).toContain('Priority Festival Roster:');

      // Dynamic per-run variables sit strictly after the static prefix
      expect(prefixA).not.toContain('Tuesday, Aug 11 - Sunday, Aug 16, 2026');
      expect(prefixA).not.toContain('Caught Dr. Bacon at Pour House.');
      expect(prefixA).not.toContain('Yarn, Dune Dogs');

      const dynamicA = promptA.slice(splitIndexA);
      expect(dynamicA).toContain('Tuesday, Aug 11 - Sunday, Aug 16, 2026');
      expect(dynamicA).toContain('Caught Dr. Bacon at Pour House.');
      expect(dynamicA).toContain('Yarn, Dune Dogs');
      expect(dynamicA.split('Yarn, Dune Dogs')).toHaveLength(2);
    });

    it('omits stageBeehiivDraft tool when autoPushToBeehiiv is not true and suppresses nested persistence when requested', async () => {
      const { Agent, Runner } = jest.requireMock('@google/adk');
      const mockSupervisor = {
        recordAgentRunStart: jest.fn(),
        recordAgentRunComplete: jest.fn(),
        recordAgentWaitingForHuman: jest.fn(),
      };
      const mockOpsPersistence = {
        createRun: jest.fn(),
        transitionRunStatus: jest.fn(),
      };
      const mockPriorWeekRundown = {
        compileRundown: jest.fn().mockResolvedValue({
          verifiedFacts: {
            edition: {
              windowKey: '2026-04-14',
              beehiivPostId: 'post_prior',
              status: 'confirmed',
              title: 'Prior',
            },
            featuredConcerts: [],
          },
          measuredSignals: {
            beehiiv: {
              recipientsCount: 'unavailable',
              openRate: 'unavailable',
              clickRate: 'unavailable',
              totalClicks: 'unavailable',
              uniqueClicks: 'unavailable',
              unsubscribes: 'unavailable',
            },
          },
          unavailableSignals: [],
        }),
      };

      const fakeTools = [
        { name: 'fetchApprovedConcerts' },
        { name: 'stageBeehiivDraft' },
      ];
      const isolatedService = new NewsletterService(
        { findApprovedConcerts: jest.fn().mockResolvedValue([]) } as any,
        mockConfigService as any,
        mockBeehiivService as any,
        { getTools: jest.fn().mockReturnValue(fakeTools) } as any,
        {
          createSession: jest.fn().mockResolvedValue({ id: 'sess-nested' }),
        } as any,
        mockSupervisor as any,
        undefined,
        mockOpsPersistence as any,
        undefined,
        mockPriorWeekRundown as any,
      );

      mockRunAsync.mockImplementationOnce(async function* () {
        yield {
          usageMetadata: {
            promptTokenCount: 1000,
            cachedContentTokenCount: 800,
            candidatesTokenCount: 200,
            totalTokenCount: 1200,
          },
          content: {
            parts: [{ text: '# Draft\nEvan Bonertz & Camille Tate' }],
          },
        };
      });

      const res = await isolatedService.generateNewsletter({
        windowKey: '2026-04-21',
        useDatabase: true,
        autoPushToBeehiiv: false,
        suppressNestedRunPersistence: true,
      });

      const runnerConfig = Runner.mock.calls.at(-1)?.[0] as {
        agent: InstanceType<typeof Agent>;
      };
      expect(runnerConfig.agent.tools.map((t: any) => t.name)).toEqual([
        'fetchApprovedConcerts',
      ]);
      expect(mockSupervisor.recordAgentRunStart).not.toHaveBeenCalled();
      expect(mockSupervisor.recordAgentWaitingForHuman).not.toHaveBeenCalled();
      expect(mockOpsPersistence.createRun).not.toHaveBeenCalled();
      expect(mockPriorWeekRundown.compileRundown).toHaveBeenCalledWith({
        includeInstagram: false,
        excludeWindowKey: '2026-04-21',
      });
      expect(res.usageTotals).toMatchObject({
        inputTokens: 1000,
        cachedInputTokens: 800,
        outputTokens: 200,
      });
      expect(res.sessionId).toBe('sess-nested');
    });

    it('clears nested in-memory live session on failure when suppressNestedRunPersistence is true (#279)', async () => {
      const clearNestedLiveSession = jest.fn();
      const mockSupervisor = {
        recordAgentRunStart: jest.fn(),
        recordAgentWaitingForHuman: jest.fn(),
        recordAgentRunComplete: jest.fn(),
        clearNestedLiveSession,
      };
      const isolatedService = new NewsletterService(
        { findApprovedConcerts: jest.fn().mockResolvedValue([]) } as any,
        mockConfigService as any,
        mockBeehiivService as any,
        {
          getTools: jest
            .fn()
            .mockReturnValue([{ name: 'fetchApprovedConcerts' }]),
        } as any,
        {
          createSession: jest
            .fn()
            .mockResolvedValue({ id: 'sess-nested-failed' }),
        } as any,
        mockSupervisor as any,
      );

      mockRunAsync.mockImplementationOnce(async function* () {
        yield {
          content: { parts: [{ text: '' }] },
        };
        throw new Error('Upstream Gemini timeout');
      });

      await expect(
        isolatedService.generateNewsletter({
          windowKey: '2026-04-21',
          useDatabase: true,
          autoPushToBeehiiv: false,
          suppressNestedRunPersistence: true,
        }),
      ).rejects.toThrow('Gemini generation failed: Upstream Gemini timeout');

      expect(clearNestedLiveSession).toHaveBeenCalledWith(
        'sess-nested-failed',
        'firenze',
      );
      expect(mockSupervisor.recordAgentRunComplete).not.toHaveBeenCalled();
    });

    it('keeps static prefix invariant with grounding rules while injecting exact approved concert manifest into PER-RUN DYNAMIC CONTEXT (#279 Stage 2)', async () => {
      const { Runner } = jest.requireMock('@google/adk');
      const sparseConcerts = [
        {
          id: 'concert-dow-1',
          title: 'Dead Of Winter',
          startsAt: new Date('2027-01-24T23:00:00Z'),
          genre: 'Jam',
          catalogStatus: ConcertCatalogStatus.ACTIVE,
          isAdminApproved: true,
          ticketUrl: 'https://bowstring.example.com/dead-of-winter',
          venue: {
            name: 'Bowstring Brewyard Wilmington',
            city: 'Wilmington',
            region: 'NC',
          },
          lineup: [{ band: { name: 'Dead Of Winter' } }],
        },
      ];
      mockConcertRepository.find.mockResolvedValueOnce(sparseConcerts);
      mockRunAsync.mockImplementationOnce(async function* () {
        yield {
          content: {
            parts: [{ text: '# Draft\nEvan Bonertz & Camille Tate' }],
          },
        };
      });

      await service.generateNewsletter({
        startDate: '2027-01-19T00:00:00.000Z',
        endDate: '2027-01-26T23:59:59.999Z',
        editionType: 'weekly',
        autoPushToBeehiiv: false,
      });

      const runnerConfig = Runner.mock.calls.at(-1)?.[0] as {
        agent: { instruction: () => string };
      };
      const builtInstruction = runnerConfig.agent.instruction();
      const dynamicMarker = '### PER-RUN DYNAMIC CONTEXT';
      const splitIdx = builtInstruction.indexOf(dynamicMarker);
      expect(splitIdx).toBeGreaterThan(2000);

      const staticPrefix = builtInstruction.slice(0, splitIdx);
      const dynamicSection = builtInstruction.slice(splitIdx);

      // Static prefix contains anti-hallucination grounding rule and NO per-run concert data
      expect(staticPrefix).toContain(
        'ranking and highlighting preferences ONLY — NEVER a source of shows',
      );
      expect(staticPrefix).not.toContain('Dead Of Winter');
      expect(staticPrefix).not.toContain('Bowstring Brewyard Wilmington');

      // Dynamic section contains exact approved concert count and manifest
      expect(dynamicSection).toContain('### APPROVED CONCERT MANIFEST');
      expect(dynamicSection).toContain('Approved concerts count: 1');
      expect(dynamicSection).toContain('Dead Of Winter');
      expect(dynamicSection).toContain('Bowstring Brewyard Wilmington');
      expect(dynamicSection).toContain(
        'https://bowstring.example.com/dead-of-winter',
      );

      // Prefix remains byte-for-byte identical to a different run's buildPrompt prefix
      const otherPrompt = await service.buildPrompt({
        dateRange: 'Tuesday, Feb 2 - Tuesday, Feb 9, 2027',
        editionType: 'weekly',
        rawCalendarData: '[]',
        approvedConcertsManifest:
          'Approved concerts count: 0. Do NOT invent or list any shows.',
      });
      const otherPrefix = otherPrompt.slice(
        0,
        otherPrompt.indexOf(dynamicMarker),
      );
      expect(staticPrefix).toBe(otherPrefix);
    });
  });
});
