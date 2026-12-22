import { Context } from '@google/adk';
import { NewsletterCatalogService } from '../newsletter-catalog.service';
import { NewsletterCoBillService } from '../newsletter-co-bill.service';
import { BeehiivService } from '../beehiiv.service';
import { TicketUrlVerificationService } from '../ticket-url-verification.service';
import {
  fetchApprovedConcertsInputSchema,
  fetchApprovedConcertsOutputSchema,
} from './contracts/fetch-approved-concerts.schema';
import { NewsletterAgentToolRegistry } from './newsletter-agent-tool-registry.service';
import {
  FETCH_APPROVED_CONCERTS_TOOL_NAME,
  MAX_TOOL_CONCERT_DESCRIPTION_CHARS,
} from './tools/fetch-approved-concerts.tool';
import { GET_CO_BILL_RECOMMENDATIONS_TOOL_NAME } from './tools/get-co-bill-recommendations.tool';
import { STAGE_BEEHIIV_DRAFT_TOOL_NAME } from './tools/stage-beehiiv-draft.tool';
import { VERIFY_TICKET_URL_TOOL_NAME } from './tools/verify-ticket-url.tool';

// ADK's CommonJS bundle imports lodash-es. Node loads it correctly, while this
// repository's CommonJS Jest runtime needs the equivalent CommonJS entrypoint.
jest.mock('lodash-es', () => {
  const lodash: unknown = jest.requireActual('lodash');
  return lodash;
});

describe('NewsletterAgentToolRegistry', () => {
  const approvedConcert = {
    id: '8da58775-806a-43a4-a526-824c73027106',
    title: 'Dr. Bacon at The Pour House',
    date: 'Friday, Oct 9, 2026',
    venue: 'The Pour House Music Hall (Raleigh, NC)',
    artists: 'Dr. Bacon',
    genre: 'Funk',
    description: 'A hometown funk show.',
    isTopPick: true,
    topPickScore: 0.9,
    isHighlightArtist: true,
    isPartnerArtist: true,
    source: 'Nido Concert Database' as const,
  };

  const findApprovedConcerts = jest.fn();
  const catalogService = {
    findApprovedConcerts,
  } as unknown as NewsletterCatalogService;
  const verificationService = {
    verifyUrls: jest.fn(),
  } as unknown as TicketUrlVerificationService;
  const beehiivService = {
    createDraftFromHtml: jest.fn(),
  } as unknown as BeehiivService;
  const coBillService = {
    findRecommendations: jest.fn(),
  } as unknown as NewsletterCoBillService;

  const createRegistry = () =>
    new NewsletterAgentToolRegistry(
      catalogService,
      coBillService,
      verificationService,
      beehiivService,
    );

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('publishes only operational tools and protects the registry array', () => {
    const registry = createRegistry();

    const firstRead = registry.getTools();
    const declaration = firstRead[0]._getDeclaration();
    const parameters = declaration.parameters as unknown as {
      type: string;
      required: string[];
      properties: Record<string, Record<string, unknown>>;
    };
    firstRead.length = 0;

    expect(registry.getTools().map((tool) => tool.name)).toEqual([
      FETCH_APPROVED_CONCERTS_TOOL_NAME,
      GET_CO_BILL_RECOMMENDATIONS_TOOL_NAME,
      VERIFY_TICKET_URL_TOOL_NAME,
      STAGE_BEEHIIV_DRAFT_TOOL_NAME,
    ]);
    expect(declaration.name).toBe(FETCH_APPROVED_CONCERTS_TOOL_NAME);
    expect(parameters.type).toBe('OBJECT');
    expect(parameters.required).toEqual(['startDate', 'endDate']);
    expect(parameters.properties.startDate).toMatchObject({
      type: 'STRING',
      format: 'date-time',
    });
    expect(parameters.properties.limit).toMatchObject({
      type: 'INTEGER',
      minimum: 1,
      maximum: 100,
      default: 20,
    });
  });

  it('delegates validated, defaulted arguments to the catalog service', async () => {
    findApprovedConcerts.mockResolvedValue([approvedConcert]);
    const [tool] = createRegistry().getTools();

    const result = await tool.runAsync({
      args: {
        startDate: '2026-10-09T00:00:00.000Z',
        endDate: '2026-10-11T23:59:59.999Z',
        cities: ['Raleigh'],
      },
      toolContext: {} as Context,
    });

    expect(findApprovedConcerts).toHaveBeenCalledWith({
      start: new Date('2026-10-09T00:00:00.000Z'),
      end: new Date('2026-10-11T23:59:59.999Z'),
      region: 'NC',
      cities: ['Raleigh'],
      genres: undefined,
      venues: undefined,
      limit: 20,
    });
    expect(result).toEqual({ concerts: [approvedConcert], count: 1 });
  });

  it('rejects unknown or invalid model arguments before service execution', async () => {
    const [tool] = createRegistry().getTools();

    await expect(
      tool.runAsync({
        args: {
          startDate: 'next Friday',
          endDate: '2026-10-11T23:59:59.999Z',
          includePendingConcerts: true,
        },
        toolContext: {} as Context,
      }),
    ).rejects.toThrow(`Error in tool '${FETCH_APPROVED_CONCERTS_TOOL_NAME}'`);
    expect(findApprovedConcerts).not.toHaveBeenCalled();
  });

  it('compacts verbose descriptions while preserving ticket URLs and omitting redundant rawText', async () => {
    const ticketUrl = 'https://lincolntheatre.com/event/dr-bacon-2026';
    const bloatedDescription = `  Doors 7:00 PM / Show 8:00 PM.\n\n${'High-energy Appalachian funk collective bringing horns and heavy grooves to Raleigh. '.repeat(12)}Tickets available now at ${ticketUrl}  `;
    findApprovedConcerts.mockResolvedValue([
      {
        ...approvedConcert,
        description: bloatedDescription,
        rawText: bloatedDescription,
      },
      {
        ...approvedConcert,
        id: '33d96775-806a-43a4-a526-824c73027199',
        description: '   \n\t  ',
        rawText: '   ',
      },
    ]);

    const [tool] = createRegistry().getTools();
    const result = (await tool.runAsync({
      args: {
        startDate: '2026-10-09T00:00:00.000Z',
        endDate: '2026-10-11T23:59:59.999Z',
      },
      toolContext: {} as Context,
    })) as { concerts: Array<Record<string, unknown>>; count: number };

    expect(result.count).toBe(2);
    const first = result.concerts[0];
    expect(typeof first.description).toBe('string');
    expect((first.description as string).length).toBeLessThanOrEqual(
      MAX_TOOL_CONCERT_DESCRIPTION_CHARS,
    );
    expect(first.description).toContain(ticketUrl);
    expect(first.description).not.toContain('\n');
    expect('rawText' in first).toBe(false);

    const second = result.concerts[1];
    expect('description' in second).toBe(false);
    expect('rawText' in second).toBe(false);
  });

  it('prefers etix.com ticket URLs over social links and strips trailing prose punctuation', async () => {
    const etixUrl = 'https://www.etix.com/ticket/p/98765432/dr-bacon-raleigh';
    const bloatedWithSocialAndEtix = `Follow us at https://instagram.com/ezvibesinc and https://x.com/ezvibes before the show! ${'Heavy Appalachian funk and brass section live in Raleigh. '.repeat(8)}Grab tickets now at ${etixUrl}.`;
    findApprovedConcerts.mockResolvedValue([
      {
        ...approvedConcert,
        description: bloatedWithSocialAndEtix,
      },
    ]);

    const [tool] = createRegistry().getTools();
    const result = (await tool.runAsync({
      args: {
        startDate: '2026-10-09T00:00:00.000Z',
        endDate: '2026-10-11T23:59:59.999Z',
      },
      toolContext: {} as Context,
    })) as { concerts: Array<{ description?: string }>; count: number };

    const desc = result.concerts[0].description ?? '';
    expect(desc.length).toBeLessThanOrEqual(MAX_TOOL_CONCERT_DESCRIPTION_CHARS);
    expect(desc).toContain(etixUrl);
    expect(desc).not.toContain(`${etixUrl}.`);
  });
});

describe('fetchApprovedConcerts schemas', () => {
  it('applies bounded defaults and rejects extra properties', () => {
    expect(
      fetchApprovedConcertsInputSchema.parse({
        startDate: '2026-10-09T00:00:00.000Z',
        endDate: '2026-10-11T23:59:59.999Z',
      }),
    ).toMatchObject({ region: 'NC', limit: 20 });

    expect(
      fetchApprovedConcertsInputSchema.safeParse({
        startDate: '2026-10-09T00:00:00.000Z',
        endDate: '2026-10-11T23:59:59.999Z',
        limit: 101,
      }).success,
    ).toBe(false);
    expect(
      fetchApprovedConcertsInputSchema.safeParse({
        startDate: '2026-01-01T00:00:00.000Z',
        endDate: '2027-01-03T00:00:00.000Z',
      }).success,
    ).toBe(false);
    expect(
      fetchApprovedConcertsInputSchema.safeParse({
        startDate: '2026-10-09T00:00:00.000Z',
        endDate: '2026-10-11T23:59:59.999Z',
        unknown: true,
      }).success,
    ).toBe(false);
  });

  it('rejects malformed tool output before it returns to the agent', () => {
    expect(
      fetchApprovedConcertsOutputSchema.safeParse({
        concerts: [{ id: 'not-a-uuid' }],
        count: 1,
      }).success,
    ).toBe(false);
  });
});
