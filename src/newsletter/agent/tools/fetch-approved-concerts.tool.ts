import { Logger } from '@nestjs/common';
import { FunctionTool } from '@google/adk';
import {
  NewsletterCatalogConcert,
  NewsletterCatalogService,
} from '../../newsletter-catalog.service';
import {
  fetchApprovedConcertsInputSchema,
  fetchApprovedConcertsOutputSchema,
} from '../contracts/fetch-approved-concerts.schema';

export const FETCH_APPROVED_CONCERTS_TOOL_NAME = 'fetchApprovedConcerts';
export const MAX_TOOL_CONCERT_DESCRIPTION_CHARS = 280;

const logger = new Logger('FetchApprovedConcertsTool');
const URL_REGEX = /https?:\/\/[^\s<>)"']+/gi;
const TRAILING_URL_PUNCTUATION_REGEX = /[.,;!?)\]]+$/;
const SOCIAL_DOMAINS = [
  'instagram.com',
  'facebook.com',
  'x.com',
  'twitter.com',
  'youtube.com',
  'spotify.com',
  'discord.gg',
] as const;

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function isSocialDomainUrl(candidate: string): boolean {
  try {
    const hostname = new URL(candidate).hostname.toLowerCase();
    return SOCIAL_DOMAINS.some(
      (domain) => hostname === domain || hostname.endsWith(`.${domain}`),
    );
  } catch {
    return false;
  }
}

function selectPreservedUrl(text: string): string | undefined {
  const rawMatches: string[] = text.match(URL_REGEX) ?? [];
  const matches = rawMatches
    .map((url) => url.replace(TRAILING_URL_PUNCTUATION_REGEX, ''))
    .filter(Boolean);
  if (matches.length === 0) {
    return undefined;
  }
  const preferred = matches.find((url: string) => !isSocialDomainUrl(url));
  return preferred ?? matches[0];
}

function compactBoundedText(raw: string, maxChars: number): string {
  const normalized = normalizeWhitespace(raw);
  if (normalized.length <= maxChars) {
    return normalized;
  }

  const preservedUrl = selectPreservedUrl(normalized);
  if (preservedUrl) {
    const urlIndex = normalized.indexOf(preservedUrl);
    const urlEnd = urlIndex + preservedUrl.length;
    if (urlEnd > maxChars - 1) {
      const suffix = `… ${preservedUrl}`;
      const prefixBudget = Math.max(0, maxChars - suffix.length);
      if (prefixBudget > 0) {
        const prefix = normalized.slice(0, prefixBudget).trimEnd();
        return `${prefix}${suffix}`;
      }
      return preservedUrl;
    }
  }

  return `${normalized.slice(0, maxChars - 1).trimEnd()}…`;
}

/**
 * Compacts verbose catalog concert fields before returning tool outputs to
 * `@google/adk` turns so multi-kilobyte descriptions do not bloat context.
 */
export function compactApprovedConcertForTool(
  concert: NewsletterCatalogConcert,
): NewsletterCatalogConcert {
  const compacted: NewsletterCatalogConcert = { ...concert };

  let normalizedDescription: string | undefined;
  if (typeof concert.description === 'string') {
    const trimmed = normalizeWhitespace(concert.description);
    if (trimmed.length > 0) {
      normalizedDescription = trimmed;
      compacted.description = compactBoundedText(
        trimmed,
        MAX_TOOL_CONCERT_DESCRIPTION_CHARS,
      );
    } else {
      delete compacted.description;
    }
  }

  if (typeof concert.rawText === 'string') {
    const trimmedRaw = normalizeWhitespace(concert.rawText);
    if (
      trimmedRaw.length === 0 ||
      (normalizedDescription !== undefined &&
        trimmedRaw === normalizedDescription)
    ) {
      delete compacted.rawText;
    } else {
      compacted.rawText = compactBoundedText(
        trimmedRaw,
        MAX_TOOL_CONCERT_DESCRIPTION_CHARS,
      );
    }
  }

  return compacted;
}

export function createFetchApprovedConcertsTool(
  catalogService: NewsletterCatalogService,
): FunctionTool<typeof fetchApprovedConcertsInputSchema> {
  return new FunctionTool({
    name: FETCH_APPROVED_CONCERTS_TOOL_NAME,
    description:
      'Returns active, admin-approved Nido concerts for a bounded date range and optional location, genre, or venue filters.',
    parameters: fetchApprovedConcertsInputSchema,
    execute: async (input) => {
      logger.log(
        `[ADK Tool Executed] fetchApprovedConcerts({ startDate: "${input.startDate}", endDate: "${input.endDate}", limit: ${input.limit} })`,
      );
      const concerts = await catalogService.findApprovedConcerts({
        start: new Date(input.startDate),
        end: new Date(input.endDate),
        region: input.region,
        cities: input.cities,
        genres: input.genres,
        venues: input.venues,
        limit: input.limit,
      });

      const compactedConcerts = concerts.map((concert) =>
        compactApprovedConcertForTool(concert),
      );

      return fetchApprovedConcertsOutputSchema.parse({
        concerts: compactedConcerts,
        count: compactedConcerts.length,
      });
    },
  });
}
