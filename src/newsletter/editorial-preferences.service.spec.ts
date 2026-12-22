import { Repository } from 'typeorm';
import { AgentMemory } from '../apis/agents/entities/agent-memory.entity';
import {
  EditorialPreferencesService,
  FIRENZE_EDITORIAL_PREFERENCES_KEY,
  FIRENZE_EDITORIAL_PREFERENCES_SCOPE,
  MAX_EDITORIAL_PREFS_PROMPT_CHARS,
  MAX_WEEKLY_NOTES_RETENTION_WEEKS,
} from './editorial-preferences.service';
import { UpdateFirenzeEditorialPreferencesSchema } from '../contracts/editorial-preferences.contract';

describe('EditorialPreferencesService', () => {
  let store: Map<string, AgentMemory>;
  let mockRepo: {
    findOne: jest.Mock;
    create: jest.Mock;
    save: jest.Mock;
  };
  let service: EditorialPreferencesService;

  beforeEach(() => {
    store = new Map();
    mockRepo = {
      findOne: jest.fn(({ where }) => {
        const key = `${where.scope}:${where.key}`;
        return Promise.resolve(store.get(key) ?? null);
      }),
      create: jest.fn((data: Partial<AgentMemory>) => ({
        id: 'mem-1',
        createdAt: new Date(),
        updatedAt: new Date(),
        ...data,
      })),
      save: jest.fn((entity: AgentMemory) => {
        const key = `${entity.scope}:${entity.key}`;
        store.set(key, entity);
        return Promise.resolve(entity);
      }),
    };

    service = new EditorialPreferencesService(
      mockRepo as unknown as Repository<AgentMemory>,
    );
  });

  it('returns seeded defaults when no agent_memories record exists yet', async () => {
    const prefs = await service.getPreferences();
    expect(prefs.priorityArtists.length).toBeGreaterThan(0);
    expect(prefs.partnerVenues.length).toBeGreaterThan(0);
    expect(prefs.preferredRegions.length).toBeGreaterThan(0);
    expect(prefs.preferredGenres.length).toBeGreaterThan(0);
    expect(prefs.weeklyNotes).toEqual({});
  });

  it('persists updated preferences and per-windowKey weekly editor notes in agent_memories', async () => {
    const saved = await service.upsertPreferences(
      {
        priorityArtists: ['Dr. Bacon', 'Big Fur', 'dr. bacon'],
        partnerVenues: ['The Pour House Music Hall', 'Lincoln Theatre'],
        windowKey: '2026-04-21',
        weeklyNotes: {
          weekendRecap: 'Incredible late-night funk set at Pour House.',
          featuredShowHint: 'Big Fur album release show',
          partnerShoutout: 'Shoutout to Bowstring Pizza and Brewyard',
        },
      },
      'evan@ezvibes.us',
    );

    expect(saved.priorityArtists).toEqual(['Dr. Bacon', 'Big Fur']);
    expect(saved.partnerVenues).toEqual([
      'The Pour House Music Hall',
      'Lincoln Theatre',
    ]);
    expect(saved.weeklyNotes['2026-04-21']).toMatchObject({
      weekendRecap: 'Incredible late-night funk set at Pour House.',
      featuredShowHint: 'Big Fur album release show',
      partnerShoutout: 'Shoutout to Bowstring Pizza and Brewyard',
    });
    expect(saved.updatedBy).toBe('evan@ezvibes.us');

    const stored = store.get(
      `${FIRENZE_EDITORIAL_PREFERENCES_SCOPE}:${FIRENZE_EDITORIAL_PREFERENCES_KEY}`,
    );
    expect(stored).toBeDefined();

    const reloaded = await service.getPreferences();
    expect(reloaded.priorityArtists).toEqual(['Dr. Bacon', 'Big Fur']);
    expect(reloaded.weeklyNotes['2026-04-21']?.featuredShowHint).toBe(
      'Big Fur album release show',
    );
  });

  it('emits [EDITOR RECAP PLACEHOLDER] guidance when weekly notes are blank', async () => {
    const prefs = await service.getPreferences();
    const promptBlock = service.formatPromptContext(prefs, '2026-04-21');
    expect(promptBlock).toContain('[EDITOR RECAP PLACEHOLDER]');
    expect(promptBlock).toContain('2026-04-21');
  });

  it('prevents prototype leakage via getWeeklyNotesForWindow and strips legacy extra keys on read', async () => {
    store.set(
      `${FIRENZE_EDITORIAL_PREFERENCES_SCOPE}:${FIRENZE_EDITORIAL_PREFERENCES_KEY}`,
      {
        id: 'mem-legacy',
        scope: FIRENZE_EDITORIAL_PREFERENCES_SCOPE,
        key: FIRENZE_EDITORIAL_PREFERENCES_KEY,
        value: {
          priorityArtists: ['Dr. Bacon'],
          partnerVenues: ['The Pour House'],
          preferredRegions: ['Triangle'],
          preferredGenres: ['Funk'],
          weeklyNotes: {
            '2026-04-21': {
              weekendRecap: 'Legacy recap',
              deprecatedField: 'should-be-stripped',
            },
          },
          legacyExtraTopLevelKey: 'ignored-not-discarded',
        },
      } as unknown as AgentMemory,
    );

    const prefs = await service.getPreferences();
    expect(prefs.priorityArtists).toEqual(['Dr. Bacon']);
    expect(
      service.getWeeklyNotesForWindow(prefs, '2026-04-21')?.weekendRecap,
    ).toBe('Legacy recap');
    expect(service.getWeeklyNotesForWindow(prefs, 'constructor')).toBeNull();
    expect(service.getWeeklyNotesForWindow(prefs, 'toString')).toBeNull();
  });

  it('rejects weeklyNotes without windowKey in UpdateFirenzeEditorialPreferencesSchema', () => {
    const parsed = UpdateFirenzeEditorialPreferencesSchema.safeParse({
      weeklyNotes: { weekendRecap: 'Orphan recap' },
    });
    expect(parsed.success).toBe(false);
  });

  it('sanitizes markdown heading markers & control chars, deletes empty weekly notes, prunes beyond 52 weeks, and enforces prompt char budget', async () => {
    const manyWeeks: Record<string, { weekendRecap: string }> = {};
    for (let i = 0; i < 60; i++) {
      const date = new Date(Date.UTC(2025, 0, 7 + i * 7));
      const ymd = date.toISOString().slice(0, 10);
      manyWeeks[ymd] = { weekendRecap: `Recap #${i}` };
    }
    store.set(
      `${FIRENZE_EDITORIAL_PREFERENCES_SCOPE}:${FIRENZE_EDITORIAL_PREFERENCES_KEY}`,
      {
        id: 'mem-many',
        scope: FIRENZE_EDITORIAL_PREFERENCES_SCOPE,
        key: FIRENZE_EDITORIAL_PREFERENCES_KEY,
        value: {
          priorityArtists: Array.from(
            { length: 200 },
            (_, i) => `Artist Name Number ${i}`,
          ),
          partnerVenues: Array.from(
            { length: 200 },
            (_, i) => `Partner Music Hall ${i}`,
          ),
          preferredRegions: ['Triangle (Raleigh, Durham, Chapel Hill)'],
          preferredGenres: ['Funk'],
          weeklyNotes: manyWeeks,
        },
      } as unknown as AgentMemory,
    );

    const updated = await service.upsertPreferences({
      windowKey: '2026-04-21',
      weeklyNotes: {
        weekendRecap: '### Heading Injection\n\x07Good vibes at Pour House.',
      },
    });
    expect(Object.keys(updated.weeklyNotes).length).toBeLessThanOrEqual(
      MAX_WEEKLY_NOTES_RETENTION_WEEKS,
    );
    expect(updated.weeklyNotes['2026-04-21']?.weekendRecap).toBe(
      'Heading Injection\nGood vibes at Pour House.',
    );

    const formatted = service.formatPromptContext(updated, '2026-04-21');
    expect(formatted.length).toBeLessThanOrEqual(
      MAX_EDITORIAL_PREFS_PROMPT_CHARS,
    );

    // Clearing all fields deletes the weeklyNotes entry
    const cleared = await service.upsertPreferences({
      windowKey: '2026-04-21',
      weeklyNotes: {
        weekendRecap: '   ',
        featuredShowHint: '',
        partnerShoutout: '',
      },
    });
    expect(cleared.weeklyNotes['2026-04-21']).toBeUndefined();
  });
});
