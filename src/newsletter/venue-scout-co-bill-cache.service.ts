import { Injectable } from '@nestjs/common';
import {
  EZ_VIBES_CORE_ARTISTS,
  EZ_VIBES_CORE_VENUES,
} from './newsletter.constants';
import { NewsletterSourceConcert } from './newsletter-catalog.service';

export interface CachedVenueScoutEntry {
  key: string;
  title: string;
  cleanLineup: string;
  lineupActs: string[];
  venue: string;
  date: string;
  doorsTime?: string;
  showTime?: string;
  ticketUrl?: string;
  isCoBill: boolean;
  coBillAffinityScore: number;
  spotlightReason?: string;
}

const LINEUP_SPLIT_REGEX = /\s+(?:w\/|with|\+|feat\.?|featuring)\s+/i;
const DOORS_TIME_REGEX =
  /\bdoors?\s*(?::|@)?\s*(\d{1,2}(?::\d{2})?\s*(?:AM|PM))\b/i;
const SHOW_TIME_REGEX =
  /\b(?:show|music|starts?)\s*(?::|@)?\s*(\d{1,2}(?::\d{2})?\s*(?:AM|PM))\b/i;
const URL_REGEX = /https?:\/\/[^\s<>)"']+/gi;
const NON_TICKET_DOMAINS = [
  'instagram.com',
  'facebook.com',
  'x.com',
  'twitter.com',
  'youtube.com',
  'spotify.com',
  'discord.gg',
];

@Injectable()
export class VenueScoutCoBillCacheService {
  private readonly cache = new Map<string, CachedVenueScoutEntry>();

  /**
   * Normalizes a concert title or lineup string into comma-separated artist names
   * without `w/`, `with`, `+`, or `feat.` artifacts.
   */
  extractCleanLineup(title: string, existingArtists?: string): string[] {
    if (existingArtists && existingArtists.trim()) {
      const fromArtists = existingArtists
        .split(/,|\s+(?:w\/|with|\+|feat\.?|featuring)\s+/i)
        .map((a) => this.normalizeArtistToken(a))
        .filter(Boolean);
      if (fromArtists.length > 0) {
        return Array.from(new Set(fromArtists));
      }
    }

    const cleanedTitle = (title || '')
      .replace(/\s*\((?:[^)]*(?:doors?|show|all ages|free)[^)]*)\)/gi, '')
      .trim();
    if (!cleanedTitle) return [];

    const segments = cleanedTitle.split(LINEUP_SPLIT_REGEX);
    if (segments.length <= 1) {
      const single = this.normalizeArtistToken(cleanedTitle);
      return single ? [single] : [];
    }

    const headliner = this.normalizeArtistToken(segments[0]);
    const support = segments
      .slice(1)
      .join(', ')
      .split(/,\s*|\s+(?:and|&)\s+/i)
      .map((s) => this.normalizeArtistToken(s))
      .filter((s) => s.length > 1 && !/^(?:tba|special guests?)$/i.test(s));

    return Array.from(new Set([headliner, ...support].filter(Boolean)));
  }

  /**
   * Extracts verified door and show times from concert description or raw text.
   */
  extractShowtimes(
    concert: Pick<
      NewsletterSourceConcert,
      'description' | 'rawText' | 'doorsTime' | 'showTime'
    >,
  ): {
    doorsTime?: string;
    showTime?: string;
  } {
    if (concert.doorsTime || concert.showTime) {
      return {
        doorsTime: concert.doorsTime,
        showTime: concert.showTime,
      };
    }

    const text = [concert.description, concert.rawText]
      .filter(Boolean)
      .join(' ');
    if (!text) return {};

    const doorsMatch = text.match(DOORS_TIME_REGEX);
    const showMatch = text.match(SHOW_TIME_REGEX);

    return {
      doorsTime: doorsMatch ? doorsMatch[1].toUpperCase().trim() : undefined,
      showTime: showMatch ? showMatch[1].toUpperCase().trim() : undefined,
    };
  }

  /**
   * Extracts primary ticket URL from explicit concert metadata or event description.
   */
  extractPrimaryTicketUrl(
    concert: Pick<
      NewsletterSourceConcert,
      'ticketUrl' | 'description' | 'rawText'
    >,
  ): string | undefined {
    if (concert.ticketUrl && /^https?:\/\//i.test(concert.ticketUrl.trim())) {
      return concert.ticketUrl.trim();
    }

    const text = [concert.description, concert.rawText]
      .filter(Boolean)
      .join(' ');
    if (!text) return undefined;

    const urls: string[] = text.match(URL_REGEX) ?? [];
    const ticketCandidate = urls.find((url: string) => {
      const lower = url.toLowerCase();
      return !NON_TICKET_DOMAINS.some((domain) => lower.includes(domain));
    });

    return ticketCandidate || urls[0];
  }

  /**
   * Hydrates and caches venue scout + co-bill metadata for a batch of concerts.
   */
  hydrateAndCache(
    concerts: NewsletterSourceConcert[],
  ): CachedVenueScoutEntry[] {
    return concerts.map((concert) => {
      const key = `${(concert.title || '').toLowerCase().trim()}|${(concert.date || '').trim()}|${(concert.venue || '').toLowerCase().trim()}`;
      const lineupActs = this.extractCleanLineup(
        concert.title,
        concert.artists,
      );
      const { doorsTime, showTime } = this.extractShowtimes(concert);
      const ticketUrl = this.extractPrimaryTicketUrl(concert);
      const isCoBill = lineupActs.length >= 2;

      const lowerVenue = (concert.venue || '').toLowerCase();
      const lowerActs = lineupActs.map((a) => a.toLowerCase());

      const matchesCoreArtist = lowerActs.some((act) =>
        EZ_VIBES_CORE_ARTISTS.some((core) => act.includes(core.toLowerCase())),
      );
      const matchesCoreVenue = EZ_VIBES_CORE_VENUES.some((core) =>
        lowerVenue.includes(core.toLowerCase()),
      );

      let coBillAffinityScore = 0;
      if (isCoBill) coBillAffinityScore += 3;
      if (concert.isHighlightArtist || matchesCoreArtist)
        coBillAffinityScore += 3;
      if (matchesCoreVenue) coBillAffinityScore += 2;
      if (concert.isTopPick) coBillAffinityScore += 2;
      if (ticketUrl) coBillAffinityScore += 1;

      const reasons: string[] = [];
      if (isCoBill)
        reasons.push(`multi-act co-bill (${lineupActs.join(', ')})`);
      if (matchesCoreArtist || concert.isHighlightArtist) {
        reasons.push('priority EZ Vibes artist');
      }
      if (matchesCoreVenue) reasons.push('partner/core NC venue');

      const entry: CachedVenueScoutEntry = {
        key,
        title: concert.title,
        cleanLineup: lineupActs.join(', ') || concert.title,
        lineupActs,
        venue: concert.venue,
        date: concert.date,
        doorsTime,
        showTime,
        ticketUrl,
        isCoBill,
        coBillAffinityScore,
        spotlightReason: reasons.length > 0 ? reasons.join(' + ') : undefined,
      };

      this.cache.set(key, entry);
      return entry;
    });
  }

  getCachedEntry(key: string): CachedVenueScoutEntry | undefined {
    return this.cache.get(key);
  }

  clearCache(): void {
    this.cache.clear();
  }

  /**
   * Builds a structured prompt hydration section for Firenze containing verified
   * door/show times, comma-separated opener lineups, ticket URLs, and co-bill spotlights.
   */
  formatPromptHydrationContext(concerts: NewsletterSourceConcert[]): string {
    if (!concerts || concerts.length === 0) {
      return 'No cached venue scout or co-bill metadata available for this date range.';
    }

    const entries = this.hydrateAndCache(concerts);
    const coBills = entries
      .filter((e) => e.isCoBill)
      .sort((a, b) => b.coBillAffinityScore - a.coBillAffinityScore)
      .slice(0, 5);

    const lines: string[] = [];

    if (coBills.length > 0) {
      lines.push('**Recommended Co-Bill & Featured Spotlight Candidates:**');
      for (const candidate of coBills) {
        const timeParts = [
          candidate.doorsTime ? `Doors ${candidate.doorsTime}` : null,
          candidate.showTime ? `Show ${candidate.showTime}` : null,
        ]
          .filter(Boolean)
          .join(' / ');
        const venueLine = timeParts
          ? `${candidate.venue} • ${timeParts}`
          : candidate.venue;
        lines.push(
          `- **${candidate.cleanLineup}** (${candidate.date}) — ${venueLine}${candidate.ticketUrl ? ` | Tickets: ${candidate.ticketUrl}` : ''}${candidate.spotlightReason ? ` [${candidate.spotlightReason}]` : ''}`,
        );
      }
    }

    const enrichedLines = entries.slice(0, 25).map((entry) => {
      const timeParts = [
        entry.doorsTime ? `Doors ${entry.doorsTime}` : null,
        entry.showTime ? `Show ${entry.showTime}` : null,
      ]
        .filter(Boolean)
        .join(' / ');
      return `- ${entry.cleanLineup} | ${entry.date} | ${entry.venue}${timeParts ? ` • ${timeParts}` : ''}${entry.ticketUrl ? ` | ${entry.ticketUrl}` : ''}`;
    });

    if (enrichedLines.length > 0) {
      lines.push('', '**Cached Venue Scout Showtimes & Clean Lineups:**');
      lines.push(...enrichedLines);
    }

    return lines.join('\n');
  }

  private normalizeArtistToken(raw: string): string {
    return raw
      .replace(/^the\s+/i, 'The ')
      .replace(/\s+/g, ' ')
      .trim();
  }
}
