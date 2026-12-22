import { Test, TestingModule } from '@nestjs/testing';
import {
  GeminiExtractionAdapter,
  CANONICAL_GENRES,
  POSTER_EXTRACTION_SYSTEM_INSTRUCTION,
} from './gemini-extraction.adapter';
import { ConfigService } from '@nestjs/config';

describe('GeminiExtractionAdapter', () => {
  let adapter: GeminiExtractionAdapter;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GeminiExtractionAdapter,
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) => {
              if (key === 'NODE_ENV') return 'test';
              return null;
            }),
          },
        },
      ],
    }).compile();

    adapter = module.get<GeminiExtractionAdapter>(GeminiExtractionAdapter);
  });

  it('should extract a single event fixture', async () => {
    const result = await adapter.extract('test-single', 'image/jpeg');
    expect(result).toHaveLength(1);
    expect(result[0].title).toBe('Test Title');
    expect(result[0].primaryGenre).toBeDefined();
  });

  it('should extract a multi-genre festival fixture with doors time and set times', async () => {
    const result = await adapter.extract('festival', 'image/jpeg');
    expect(result).toHaveLength(1);
    expect(result[0].title).toBe('Carolina Music Festival');
    expect(result[0].isFestival).toBe(true);
    expect(result[0].primaryGenre).toBe('Bluegrass');
    expect(result[0].genres).toContain('Folk');
    expect(result[0].dates![0].doorsTime).toBe('18:00:00');
    expect(result[0].dates![0].startTime).toBe('19:00:00');
    expect(result[0].dates![0].timezone).toBe('America/New_York');
    expect(result[0].performers![0].setTime).toBe('21:00');
    expect(result[0].performers![0].stage).toBe('Main Stage');
    expect(result[0].ticketPrice).toBe('$25 ADV / $30 DOS');
    expect(result[0].ageRestriction).toBe('All Ages');
    expect(result[0].promotersAndSponsors).toContain("Cat's Cradle Presents");
  });

  it('should extract multiple events for lineup fixture', async () => {
    const result = await adapter.extract('multi', 'image/jpeg');
    expect(result).toHaveLength(2);
    expect(result[0].title).toBe('Test Festival');
    expect(result[1].title).toBe('Test Festival');
  });

  it('should handle malformed JSON', async () => {
    await expect(adapter.extract('malformed', 'image/jpeg')).rejects.toThrow(
      'Malformed JSON',
    );
  });

  it('should add warnings when hint conflicts with extraction', async () => {
    const result = await adapter.extract('test-single', 'image/jpeg', {
      date: '2027-01-01',
    });
    expect(result).toHaveLength(1);
    expect(result[0].dates![0].warning).toContain('Hint conflict');
  });

  it('defaults to gemini-3.8-flash and automatically upgrades retired gemini-2.5-flash', () => {
    expect(adapter.getModelName()).toBe('gemini-3.8-flash');

    const retiredAdapter = new GeminiExtractionAdapter({
      get: jest.fn((key: string) => {
        if (key === 'GEMINI_MODEL') return 'gemini-2.5-flash';
        return null;
      }),
    } as unknown as ConfigService);
    expect(retiredAdapter.getModelName()).toBe('gemini-3.8-flash');

    const configuredAdapter = new GeminiExtractionAdapter({
      get: jest.fn((key: string) => {
        if (key === 'GEMINI_MODEL') return 'gemini-3.6-flash';
        return null;
      }),
    } as unknown as ConfigService);
    expect(configuredAdapter.getModelName()).toBe('gemini-3.6-flash');
  });

  it('exports canonical genres matching Nido catalog standard', () => {
    expect(CANONICAL_GENRES).toContain('Jazz');
    expect(CANONICAL_GENRES).toContain('Bluegrass');
    expect(CANONICAL_GENRES).toContain('Rock');
    expect(CANONICAL_GENRES).toContain('Electronic');
  });

  it('keeps POSTER_EXTRACTION_SYSTEM_INSTRUCTION static and passes dynamic date and hints in contents', async () => {
    expect(POSTER_EXTRACTION_SYSTEM_INSTRUCTION).toContain(
      'DOORS vs SHOW TIMES',
    );
    expect(POSTER_EXTRACTION_SYSTEM_INSTRUCTION).toContain('CANONICAL GENRES');
    expect(POSTER_EXTRACTION_SYSTEM_INSTRUCTION).not.toMatch(
      /\b20\d{2}-\d{2}-\d{2}\b/,
    );

    const liveAdapter = new GeminiExtractionAdapter({
      get: jest.fn((key: string) => {
        if (key === 'NODE_ENV') return 'development';
        if (key === 'GEMINI_API_KEY') return 'test-live-key';
        if (key === 'GEMINI_EXTRACTION_MODEL') return 'gemini-3.8-flash';
        return null;
      }),
    } as unknown as ConfigService);

    const generateContentMock = jest.fn().mockResolvedValue({
      text: JSON.stringify([
        {
          title: 'Big Something Live',
          venue: { name: 'Lincoln Theatre', city: 'Raleigh', state: 'NC' },
          performers: [{ name: 'Big Something', isHeadliner: true }],
          dates: [
            {
              date: '2026-10-31',
              doorsTime: '19:00:00',
              startTime: '20:00:00',
            },
          ],
          primaryGenre: 'Rock',
          genres: ['Rock', 'Jam'],
          isFestival: false,
        },
      ]),
      usageMetadata: {
        promptTokenCount: 2000,
        cachedContentTokenCount: 1500,
        candidatesTokenCount: 300,
        totalTokenCount: 2300,
      },
    });

    (
      liveAdapter as unknown as {
        ai: { models: { generateContent: jest.Mock } };
      }
    ).ai = {
      models: { generateContent: generateContentMock },
    };

    // Valid JPEG magic bytes (FF D8 FF E0) with sufficient payload length (>= 16 bytes)
    const jpegBuffer = Buffer.concat([
      Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]),
      Buffer.alloc(32, 0x00),
      Buffer.from([0xff, 0xd9]),
    ]);
    const results = await liveAdapter.extract(
      'gs://bucket/flyer.jpg',
      'image/jpeg',
      { city: 'Raleigh', state: 'NC', date: '2026-10-31' },
      jpegBuffer,
    );

    expect(results).toHaveLength(1);
    expect(generateContentMock).toHaveBeenCalledTimes(1);

    const requestArg = generateContentMock.mock.calls[0][0] as {
      model: string;
      contents: Array<{
        text?: string;
        inlineData?: { mimeType: string; data: string };
      }>;
      config: { systemInstruction?: string };
    };

    expect(requestArg.config.systemInstruction).toBe(
      POSTER_EXTRACTION_SYSTEM_INSTRUCTION,
    );
    expect(requestArg.config.systemInstruction).not.toContain('Raleigh');
    expect(requestArg.config.systemInstruction).not.toMatch(
      /\b20\d{2}-\d{2}-\d{2}\b/,
    );

    expect(requestArg.contents[0].text).toMatch(
      /^Reference date: \d{4}-\d{2}-\d{2}/,
    );
    expect(requestArg.contents[0].text).toContain('User Context Hints');
    expect(requestArg.contents[0].text).toContain('"city":"Raleigh"');
    expect(requestArg.contents[1].inlineData?.mimeType).toBe('image/jpeg');

    const usage = liveAdapter.getLastUsageTotals();
    expect(usage?.inputTokens).toBe(2000);
    expect(usage?.cachedInputTokens).toBe(1500);
  });
});
