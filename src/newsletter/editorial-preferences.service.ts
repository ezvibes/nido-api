import { Injectable, Logger, Optional } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { AgentMemory } from '../apis/agents/entities/agent-memory.entity';
import {
  FirenzeEditorialPreferences,
  FirenzeEditorialPreferencesReadSchema,
  FirenzeEditorialPreferencesSchema,
  UpdateFirenzeEditorialPreferencesInput,
  UpdateFirenzeEditorialPreferencesSchema,
  WeeklyEditorNotes,
} from '../contracts/editorial-preferences.contract';
import {
  EZ_VIBES_CORE_ARTISTS,
  EZ_VIBES_CORE_VENUES,
} from './newsletter.constants';

export const FIRENZE_EDITORIAL_PREFERENCES_SCOPE = 'GLOBAL';
export const FIRENZE_EDITORIAL_PREFERENCES_KEY =
  'firenze.editorial_preferences';

export const MAX_EDITORIAL_PREFS_PROMPT_CHARS = 4_000;
export const MAX_WEEKLY_NOTES_RETENTION_WEEKS = 52;

export const DEFAULT_PREFERRED_NC_REGIONS = [
  'Triangle (Raleigh / Durham / Chapel Hill)',
  'Western NC / Mountains (Asheville / Boone / Brevard)',
  'Coastal NC (Wilmington / Outer Banks)',
  'Charlotte & Piedmont (Charlotte / Greensboro / Winston-Salem)',
];

export const DEFAULT_PREFERRED_GENRES = [
  'Bluegrass',
  'Funk',
  'Jam',
  'Soul',
  'Roots',
  'Alt-Country',
  'Reggae',
  'Psychedelic Rock',
];

@Injectable()
export class EditorialPreferencesService {
  private readonly logger = new Logger(EditorialPreferencesService.name);

  constructor(
    @Optional()
    @InjectRepository(AgentMemory)
    private readonly memoryRepo?: Repository<AgentMemory>,
  ) {}

  getDefaultPreferences(): FirenzeEditorialPreferences {
    return FirenzeEditorialPreferencesSchema.parse({
      priorityArtists: [...EZ_VIBES_CORE_ARTISTS],
      partnerVenues: [...EZ_VIBES_CORE_VENUES],
      preferredRegions: [...DEFAULT_PREFERRED_NC_REGIONS],
      preferredGenres: [...DEFAULT_PREFERRED_GENRES],
      weeklyNotes: {},
    });
  }

  async getPreferences(): Promise<FirenzeEditorialPreferences> {
    if (!this.memoryRepo) {
      return this.getDefaultPreferences();
    }

    const row = await this.memoryRepo.findOne({
      where: {
        scope: FIRENZE_EDITORIAL_PREFERENCES_SCOPE,
        key: FIRENZE_EDITORIAL_PREFERENCES_KEY,
      },
    });

    if (!row || !row.value || typeof row.value !== 'object') {
      return this.getDefaultPreferences();
    }

    const parsed = FirenzeEditorialPreferencesReadSchema.safeParse(row.value);
    if (!parsed.success) {
      this.logger.warn(
        `Invalid firenze.editorial_preferences payload in agent_memories; falling back to defaults: ${parsed.error.message}`,
      );
      return this.getDefaultPreferences();
    }

    return parsed.data;
  }

  async upsertPreferences(
    rawInput: UpdateFirenzeEditorialPreferencesInput,
    updatedBy?: string,
  ): Promise<FirenzeEditorialPreferences> {
    const input = UpdateFirenzeEditorialPreferencesSchema.parse(rawInput);
    const current = await this.getPreferences();
    const nowIso = new Date().toISOString();

    const nextWeeklyNotes: Record<string, WeeklyEditorNotes> = {
      ...current.weeklyNotes,
    };

    if (input.windowKey && input.weeklyNotes) {
      const weekendRecap = this.sanitizePromptText(
        input.weeklyNotes.weekendRecap,
      );
      const featuredShowHint = this.sanitizePromptText(
        input.weeklyNotes.featuredShowHint,
      );
      const partnerShoutout = this.sanitizePromptText(
        input.weeklyNotes.partnerShoutout,
      );

      if (!weekendRecap && !featuredShowHint && !partnerShoutout) {
        delete nextWeeklyNotes[input.windowKey];
      } else {
        nextWeeklyNotes[input.windowKey] = {
          ...(weekendRecap ? { weekendRecap } : {}),
          ...(featuredShowHint ? { featuredShowHint } : {}),
          ...(partnerShoutout ? { partnerShoutout } : {}),
          updatedAt: nowIso,
        };
      }
    }

    const prunedWeeklyNotes = this.pruneWeeklyNotes(nextWeeklyNotes);

    const next = FirenzeEditorialPreferencesSchema.parse({
      priorityArtists:
        input.priorityArtists !== undefined
          ? this.dedupeTrimmed(input.priorityArtists)
          : current.priorityArtists,
      partnerVenues:
        input.partnerVenues !== undefined
          ? this.dedupeTrimmed(input.partnerVenues)
          : current.partnerVenues,
      preferredRegions:
        input.preferredRegions !== undefined
          ? this.dedupeTrimmed(input.preferredRegions)
          : current.preferredRegions,
      preferredGenres:
        input.preferredGenres !== undefined
          ? this.dedupeTrimmed(input.preferredGenres)
          : current.preferredGenres,
      weeklyNotes: prunedWeeklyNotes,
      updatedAt: nowIso,
      updatedBy: updatedBy?.trim() || current.updatedBy,
    });

    if (this.memoryRepo) {
      let existing = await this.memoryRepo.findOne({
        where: {
          scope: FIRENZE_EDITORIAL_PREFERENCES_SCOPE,
          key: FIRENZE_EDITORIAL_PREFERENCES_KEY,
        },
      });
      if (!existing) {
        existing = this.memoryRepo.create({
          scope: FIRENZE_EDITORIAL_PREFERENCES_SCOPE,
          key: FIRENZE_EDITORIAL_PREFERENCES_KEY,
          value: next,
        });
      } else {
        existing.value = next;
      }
      await this.memoryRepo.save(existing);
    }

    return next;
  }

  getWeeklyNotesForWindow(
    prefs: FirenzeEditorialPreferences,
    windowKey?: string,
  ): WeeklyEditorNotes | null {
    const key = windowKey?.trim();
    if (!key) {
      return null;
    }
    if (!Object.prototype.hasOwnProperty.call(prefs.weeklyNotes, key)) {
      return null;
    }
    return prefs.weeklyNotes[key] ?? null;
  }

  formatGlobalPreferencesContext(prefs: FirenzeEditorialPreferences): string {
    const lines: string[] = [
      '### PERSISTENT EDITORIAL PREFERENCES (FROM NIDO AGENT_MEMORIES)',
      `- **Priority / Radar Artists:** ${prefs.priorityArtists.length ? prefs.priorityArtists.join(', ') : 'None configured'}`,
      `- **Partner Venues:** ${prefs.partnerVenues.length ? prefs.partnerVenues.join(', ') : 'None configured'}`,
      `- **Preferred NC Regions:** ${prefs.preferredRegions.length ? prefs.preferredRegions.join('; ') : 'None configured'}`,
      `- **Preferred Genres:** ${prefs.preferredGenres.length ? prefs.preferredGenres.join(', ') : 'None configured'}`,
    ];
    return this.enforceCharBudget(lines.join('\n'), 2_400);
  }

  formatWeeklyNotesContext(
    prefs: FirenzeEditorialPreferences,
    windowKey?: string,
  ): string {
    const weeklyNotes = this.getWeeklyNotesForWindow(prefs, windowKey);
    const lines: string[] = ['### WEEKLY EDITOR NOTES'];
    if (windowKey) {
      lines.push(`- **Active Edition Window Key:** ${windowKey}`);
    }

    const recap = this.sanitizePromptText(weeklyNotes?.weekendRecap);
    const featuredHint = this.sanitizePromptText(weeklyNotes?.featuredShowHint);
    const partnerShoutout = this.sanitizePromptText(
      weeklyNotes?.partnerShoutout,
    );

    if (recap) {
      lines.push(`- **Weekly Editor Recap Note:** ${recap}`);
    } else {
      lines.push(
        '- **Weekly Editor Recap Note:** [NONE PROVIDED — emit `[EDITOR RECAP PLACEHOLDER]` in The EZ Vibes Update instead of inventing personal attendance or experiences.]',
      );
    }

    if (featuredHint) {
      lines.push(`- **Weekly Featured Show Hint:** ${featuredHint}`);
    }

    if (partnerShoutout) {
      lines.push(`- **Weekly Partner Shoutout:** ${partnerShoutout}`);
    }

    return this.enforceCharBudget(lines.join('\n'), 1_600);
  }

  formatPromptContext(
    prefs: FirenzeEditorialPreferences,
    windowKey?: string,
  ): string {
    const globalBlock = this.formatGlobalPreferencesContext(prefs);
    const weeklyNotes = this.getWeeklyNotesForWindow(prefs, windowKey);
    const lines: string[] = [globalBlock];

    if (windowKey) {
      lines.push(`- **Active Edition Window Key:** ${windowKey}`);
    }

    const recap = this.sanitizePromptText(weeklyNotes?.weekendRecap);
    const featuredHint = this.sanitizePromptText(weeklyNotes?.featuredShowHint);
    const partnerShoutout = this.sanitizePromptText(
      weeklyNotes?.partnerShoutout,
    );

    if (recap) {
      lines.push(`- **Weekly Editor Recap Note:** ${recap}`);
    } else {
      lines.push(
        '- **Weekly Editor Recap Note:** [NONE PROVIDED — emit `[EDITOR RECAP PLACEHOLDER]` in The EZ Vibes Update instead of inventing personal attendance or experiences.]',
      );
    }

    if (featuredHint) {
      lines.push(`- **Weekly Featured Show Hint:** ${featuredHint}`);
    }

    if (partnerShoutout) {
      lines.push(`- **Weekly Partner Shoutout:** ${partnerShoutout}`);
    }

    return this.enforceCharBudget(
      lines.join('\n'),
      MAX_EDITORIAL_PREFS_PROMPT_CHARS,
    );
  }

  private sanitizePromptText(value?: string): string | undefined {
    if (!value) {
      return undefined;
    }
    // Strip ASCII control characters (except newline/tab) and leading markdown heading markers
    const cleaned = value
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
      .split(/\r?\n/)
      .map((line) => line.replace(/^\s*#+\s*/, '').trimEnd())
      .join('\n')
      .trim();
    return cleaned || undefined;
  }

  private pruneWeeklyNotes(
    notes: Record<string, WeeklyEditorNotes>,
  ): Record<string, WeeklyEditorNotes> {
    const keys = Object.keys(notes).sort();
    if (keys.length <= MAX_WEEKLY_NOTES_RETENTION_WEEKS) {
      return notes;
    }
    const keepKeys = keys.slice(keys.length - MAX_WEEKLY_NOTES_RETENTION_WEEKS);
    const pruned: Record<string, WeeklyEditorNotes> = {};
    for (const key of keepKeys) {
      pruned[key] = notes[key];
    }
    return pruned;
  }

  private enforceCharBudget(text: string, maxChars: number): string {
    if (text.length <= maxChars) {
      return text;
    }
    const suffix = '… [truncated]';
    return `${text.slice(0, Math.max(0, maxChars - suffix.length)).trimEnd()}${suffix}`;
  }

  private dedupeTrimmed(items: string[]): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const raw of items) {
      const trimmed = raw.trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(trimmed);
      }
    }
    return out;
  }
}
