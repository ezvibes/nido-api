import { Repository } from 'typeorm';
import { AgentMemory } from '../apis/agents/entities/agent-memory.entity';
import {
  EditorialPreferencesService,
  FIRENZE_EDITORIAL_PREFERENCES_KEY,
  FIRENZE_EDITORIAL_PREFERENCES_SCOPE,
} from './editorial-preferences.service';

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
});
