import { formatNewsletterMarkdownToHtml } from './newsletter-html-formatter.util';

export interface BeehiivHeadingBlock {
  type: 'heading';
  level: number;
  text: string;
}

export interface BeehiivButtonBlock {
  type: 'button';
  text: string;
  url: string;
}

export interface BeehiivPollBlock {
  type: 'poll';
  question: string;
  options: string[];
}

export interface BeehiivHtmlBlock {
  type: 'html';
  html: string;
}

export interface BeehiivParagraphBlock {
  type: 'paragraph';
  text: string;
}

export type BeehiivModularBlock =
  | BeehiivHeadingBlock
  | BeehiivButtonBlock
  | BeehiivPollBlock
  | BeehiivHtmlBlock
  | BeehiivParagraphBlock
  | Record<string, any>;

export interface AllowedCatalogShow {
  title: string;
  venue?: string;
  artists?: string | string[];
}

export interface PreflightLintResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export interface CompiledNewsletterDraft {
  title: string;
  normalizedMarkdown: string;
  blocks: BeehiivModularBlock[];
  nativeBlocks: BeehiivModularBlock[];
  htmlContent: string;
  lint: PreflightLintResult;
  metadata: {
    authors: string[];
    coAuthorsPresent: boolean;
    hasTopPicksBlock: boolean;
  };
}

export const CANONICAL_CO_AUTHORS = ['Evan Bonertz', 'Camille Tate'] as const;

const RAW_HTML_TAG_REGEX = /<\/?[a-zA-Z][a-zA-Z0-9]*(?:\s[^>]*)?\/?>/;
const VIBE_LABEL_REGEX = /[*_]{1,3}The Vibe:[*_]{1,3}/i;
const PARENTHETICAL_SHOWTIME_IN_VIBE_REGEX =
  /\s*\(([^)]*(?:\bdoors?\b|\bshow\b)[^)]*\d{1,2}(?::\d{2})?\s*(?:AM|PM)?[^)]*)\)(?=[*_]*\s*$)/i;
const CTA_LINK_LINE_REGEX =
  /^\s*(?:\*\*|__)?\[(?:\*\*|__)?([^\]]+?)(?:\*\*|__)?\]\((https?:\/\/[^)\s]+)\)(?:\*\*|__)?\s*$/i;
const CTA_TEXT_REGEX =
  /get\s*tix|get\s*tickets|get\s*more\s*info|buy\s*tickets|join\s*the\s*(?:ez\s*vibes\s*)?squad/i;
const TOP_PICKS_HEADING_REGEX =
  /^#{2,4}\s+(?:[^\p{L}\p{N}#]+\s*)?(?:\d+\.\s+)?(?:(?:Weekly|Monthly)\s+)?Top\s+Picks(?::|\s+Schedule|\b)/iu;
const POLL_HEADING_REGEX =
  /^#{2,4}\s+(?:[^\p{L}\p{N}#]+\s*)?(?:\d+\.\s+)?(?:Weekly\s+(?:Community|Subscriber)\s+)?Poll\b/iu;
const FEATURED_SHOW_HEADING_REGEX =
  /^#{2,4}\s+(?:[^\p{L}\p{N}#]+\s*)?(?:\d+\.\s+)?Featured\s+Show\b/iu;
const TOP_PICKS_BILL_LINE_REGEX = /^[*_]*\[.+?\]\((?:https?:\/\/|#)[^)]*\)/;
const LINEUP_WITH_SEPARATOR_REGEX = /(?:^|[\s,(])(?:w\/|with)(?=[\s.,)]|$)/i;
const BOLD_ALL_CAPS_DATE_REGEX =
  /^[*_]{2}(?:MONDAY|TUESDAY|WEDNESDAY|THURSDAY|FRIDAY|SATURDAY|SUNDAY)\b[^a-z]*[*_]{2}$/;
const CODE_FENCE_LINE_REGEX = /^`{3,}\s*(?:markdown|md|html|text)?\s*$/i;
const FORMAT_LABEL_LINE_REGEX =
  /^(?:#{1,6}\s+)?[*_]*(?:html|markdown|newsletter)\s+(?:snippet|output|draft|version|markup):?[*_]*:?\s*$/i;
const CONVERSATIONAL_PREAMBLE_REGEX =
  /^(?:(?:here(?:'s| is)|below is|please find)\b.*\b(?:draft|drafted|newsletter|markdown|html|copy|edition|version|snippet|output)\b|(?:sure|certainly|of course|absolutely)[,!.\s].*\b(?:draft|drafted|newsletter|markdown|html|copy|edition|version|snippet|output)\b|i(?:'ve| have)\s+(?:drafted|prepared|compiled|created|written|put together)\b.*\b(?:draft|newsletter|markdown|html|copy|edition|version)\b|drafted\s+(?:below|newsletter|weekly|monthly)\b)/i;

/**
 * Strips leading conversational LLM preamble lines, stray format labels (e.g. "HTML Snippet"),
 * and fenced markdown/html code wrappers before markdown-to-HTML compilation.
 * Preserves all canonical newsletter headings and sections intact.
 */
export function sanitizeNewsletterMarkdown(rawMarkdown: string): string {
  const lines = rawMarkdown.replace(/\r\n/g, '\n').split('\n');

  // Remove stray leading/trailing blank lines and outer code fence wrappers.
  while (lines.length > 0 && lines[0].trim() === '') {
    lines.shift();
  }
  while (lines.length > 0 && lines[lines.length - 1].trim() === '') {
    lines.pop();
  }

  // Strip standalone code fence lines and stray format-label lines (e.g. "HTML Snippet").
  const cleanedLines = lines.filter((line) => {
    const trimmed = line.trim();
    if (CODE_FENCE_LINE_REGEX.test(trimmed)) {
      return false;
    }
    if (FORMAT_LABEL_LINE_REGEX.test(trimmed)) {
      return false;
    }
    return true;
  });

  // Strip any leading conversational LLM preamble lines (and surrounding blank lines / dividers),
  // regardless of whether the first real content line is #, ##, ###, **Quick Hits**, a bullet list,
  // or a legitimate unheaded editorial opener (which is preserved intact).
  let strippedPreamble = false;
  while (cleanedLines.length > 0) {
    const trimmed = cleanedLines[0].trim();
    if (trimmed === '') {
      cleanedLines.shift();
      continue;
    }
    const unwrapped = trimmed.replace(/^[*_]+|[*_]+$/g, '').trim();
    if (CONVERSATIONAL_PREAMBLE_REGEX.test(unwrapped)) {
      cleanedLines.shift();
      strippedPreamble = true;
      continue;
    }
    if (strippedPreamble && trimmed === '---') {
      cleanedLines.shift();
      continue;
    }
    break;
  }

  return cleanedLines.join('\n').trim();
}

/**
 * Formats extracted door/show time text into canonical `Doors X:XX PM / Show X:XX PM` syntax.
 */
export function formatShowtimeSegment(rawTimeText: string): string {
  const cleaned = rawTimeText
    .replace(/[|•]+/g, '/')
    .replace(/\s+/g, ' ')
    .trim();

  const doorsMatch = cleaned.match(
    /\bdoors?\s*:?\s*(\d{1,2}(?::\d{2})?\s*(?:AM|PM)?)/i,
  );
  const showMatch = cleaned.match(
    /\bshow\s*:?\s*(\d{1,2}(?::\d{2})?\s*(?:AM|PM)?)/i,
  );

  if (doorsMatch && showMatch) {
    return `Doors ${doorsMatch[1].trim()} / Show ${showMatch[1].trim()}`;
  }
  if (doorsMatch) {
    return `Doors ${doorsMatch[1].trim()}`;
  }
  if (showMatch) {
    return `Show ${showMatch[1].trim()}`;
  }
  return cleaned;
}

/**
 * Normalizes showtimes out of parentheticals at the end of `*The Vibe:*` lines
 * and places them in clear text on the preceding venue line (`Venue – City • Doors X:XX PM / Show X:XX PM`).
 */
export function normalizeDraftShowtimes(markdown: string): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const output = [...lines];

  for (let i = 0; i < output.length; i++) {
    const line = output[i];
    if (!VIBE_LABEL_REGEX.test(line)) {
      continue;
    }

    const match = line.match(PARENTHETICAL_SHOWTIME_IN_VIBE_REGEX);
    if (!match) {
      continue;
    }

    const formattedTime = formatShowtimeSegment(match[1]);
    output[i] = line
      .replace(PARENTHETICAL_SHOWTIME_IN_VIBE_REGEX, '')
      .replace(/\s+([*_]+)$/, '$1')
      .replace(/\s+$/, '');

    // Attach to the nearest preceding non-empty venue line
    for (let j = i - 1; j >= 0 && j >= i - 3; j--) {
      const prev = output[j].trim();
      if (!prev) continue;
      if (
        prev.startsWith('#') ||
        prev.startsWith('[') ||
        VIBE_LABEL_REGEX.test(prev)
      ) {
        break;
      }
      if (!/\b(?:Doors|Show)\b/i.test(prev)) {
        const trailingSpaces = output[j].match(/\s+$/)?.[0] || '';
        const baseVenue = output[j].replace(/\s+$/, '');
        output[j] = `${baseVenue} • ${formattedTime}${trailingSpaces}`;
      }
      break;
    }
  }

  return output.join('\n');
}

/**
 * Sanitizer Guard: Fails if raw HTML tags (`<a ...>`, `<br>`, `<b>`, etc.)
 * are passed into `type: "paragraph"` blocks.
 */
export function lintBeehiivBlocks(
  blocks: Array<Record<string, any>>,
): string[] {
  const errors: string[] = [];

  blocks.forEach((block, index) => {
    if (block?.type === 'paragraph') {
      const candidateText =
        typeof block.text === 'string'
          ? block.text
          : typeof block.html === 'string'
            ? block.html
            : '';
      if (RAW_HTML_TAG_REGEX.test(candidateText)) {
        errors.push(
          `Sanitizer Guard: Block #${index} has type "paragraph" containing raw HTML tags. Use "html" or modular blocks instead.`,
        );
      }
    }
  });

  return errors;
}

/**
 * Showtime Syntax Guard: Fails if door or show times are enclosed in parentheses
 * at the end of `*The Vibe:*` copy.
 */
export function lintShowtimeSyntax(markdown: string): string[] {
  const errors: string[] = [];
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');

  lines.forEach((line, index) => {
    if (
      VIBE_LABEL_REGEX.test(line) &&
      PARENTHETICAL_SHOWTIME_IN_VIBE_REGEX.test(line)
    ) {
      errors.push(
        `Showtime Syntax Guard (line ${index + 1}): Door/show times must not be in parentheses inside "The Vibe" copy. Place them on the venue line (e.g. "Venue – City • Doors 6:00 PM / Show 7:00 PM").`,
      );
    }
  });

  return errors;
}

/**
 * Editorial Co-Author Check: Asserts that both Evan Bonertz and Camille Tate
 * are accounted for in draft metadata or bylines.
 */
export function lintEditorialCoAuthors(
  markdown: string,
  authors?: string[],
): string[] {
  const errors: string[] = [];
  const combinedSource = [markdown, ...(authors || [])].join('\n');

  const hasEvan = /\bEvan(?:\s+Bonertz)?\b/i.test(combinedSource);
  const hasCamille = /\bCamille(?:\s+Tate)?\b/i.test(combinedSource);

  if (!hasEvan) {
    errors.push(
      'Editorial Co-Author Check: Missing co-author Evan Bonertz in draft metadata or byline.',
    );
  }
  if (!hasCamille) {
    errors.push(
      'Editorial Co-Author Check: Missing co-author Camille Tate in draft metadata or byline.',
    );
  }

  return errors;
}

/**
 * Production Editorial Benchmark Linter (warnings):
 * - Update word count > 140 words
 * - Featured Show word count > 120 words
 * - ALL CAPS date headers inside Top Picks
 * - "w/" or "with" lineup separators inside Top Picks (should be comma-separated)
 * - *The Vibe:* exceeding 22 words or multiple sentences
 * - Generic fluff poll questions
 */
export function lintEditorialBenchmark(markdown: string): string[] {
  const warnings: string[] = [];
  const normalized = markdown.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');

  let currentSection = '';
  let featuredShowHeaderMetaSkipped = 0;
  const sectionWordCounts: Record<string, number> = {};

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (/^#{2,4}\s+/.test(trimmed)) {
      const headingText = trimmed.replace(/^#+\s+/, '').trim();
      if (/EZ Vibes Update/i.test(headingText)) {
        currentSection = 'update';
      } else if (/Featured Show/i.test(headingText)) {
        currentSection = 'featured_show';
        featuredShowHeaderMetaSkipped = 0;
      } else if (/Top Picks/i.test(headingText)) {
        currentSection = 'top_picks';
      } else if (/Poll/i.test(headingText)) {
        currentSection = 'poll';
      } else if (
        currentSection === 'top_picks' &&
        /^(?:MONDAY|TUESDAY|WEDNESDAY|THURSDAY|FRIDAY|SATURDAY|SUNDAY)\b/.test(
          headingText,
        )
      ) {
        warnings.push(
          `Benchmark (line ${i + 1}): Date header "${headingText}" uses ALL CAPS; use Title Case H3 (e.g. "### Friday, April 24").`,
        );
      } else if (
        !(
          currentSection === 'top_picks' &&
          /^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/i.test(
            headingText,
          )
        )
      ) {
        currentSection = 'other';
      }
      continue;
    }

    if (
      (currentSection === 'update' || currentSection === 'featured_show') &&
      trimmed &&
      trimmed !== '---' &&
      !trimmed.startsWith('`[') &&
      !trimmed.startsWith('>') &&
      !trimmed.startsWith('-') &&
      !CTA_LINK_LINE_REGEX.test(trimmed)
    ) {
      // Exclude the 2 Featured Show metadata header lines (bold title line + date/venue bullet line)
      if (
        currentSection === 'featured_show' &&
        featuredShowHeaderMetaSkipped < 2 &&
        (sectionWordCounts.featured_show ?? 0) === 0
      ) {
        const isBoldTitleLine = /^\*\*[^*]+\*\*$/.test(trimmed);
        const isDateVenueMetaLine =
          trimmed.includes('•') ||
          /^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/i.test(
            trimmed,
          );
        if (isBoldTitleLine || isDateVenueMetaLine) {
          featuredShowHeaderMetaSkipped += 1;
          continue;
        }
      }

      const words = trimmed.split(/\s+/).filter(Boolean).length;
      sectionWordCounts[currentSection] =
        (sectionWordCounts[currentSection] ?? 0) + words;
    }

    if (currentSection === 'top_picks') {
      if (BOLD_ALL_CAPS_DATE_REGEX.test(trimmed)) {
        const plainDate = trimmed.replace(/^[*_]+|[*_]+$/g, '').trim();
        warnings.push(
          `Benchmark (line ${i + 1}): Date header "${plainDate}" uses ALL CAPS; use Title Case H3 (e.g. "### Friday, April 24").`,
        );
      }

      if (TOP_PICKS_BILL_LINE_REGEX.test(trimmed)) {
        // Strip markdown link URLs first so URLs containing "with" never false-positive.
        const textWithoutUrls = trimmed.replace(/\]\([^)]*\)/g, ']');
        if (LINEUP_WITH_SEPARATOR_REGEX.test(textWithoutUrls)) {
          warnings.push(
            `Benchmark (line ${i + 1}): Top Picks artist bill uses "w/" or "with"; use comma-separated artist bills instead.`,
          );
        }
      }

      if (VIBE_LABEL_REGEX.test(trimmed)) {
        const vibeBody = trimmed
          .replace(/^.*?[*_]{1,3}The Vibe:[*_]{1,3}\s*/i, '')
          .replace(/^[*_]+|[*_]+$/g, '')
          .trim();
        const vibeWords = vibeBody.split(/\s+/).filter(Boolean).length;
        if (vibeWords > 22) {
          warnings.push(
            `Benchmark (line ${i + 1}): "The Vibe" is ${vibeWords} words (target 12-22 words max, 1 crisp sentence).`,
          );
        }

        const withoutAbbreviations = vibeBody.replace(
          /\b(?:Dr|St|Mr|Mrs|Ms|Jr|Sr|vs|ft|feat|No)\./gi,
          (abbrev) => abbrev.replace('.', ''),
        );
        const sentenceCount = withoutAbbreviations
          .split(/[.!?]+(?:\s+|$)/)
          .map((part) => part.trim())
          .filter(Boolean).length;
        if (sentenceCount > 1) {
          warnings.push(
            `Benchmark (line ${i + 1}): "The Vibe" has ${sentenceCount} sentences (target 1 crisp sentence, 12-22 words max).`,
          );
        }
      }
    }

    if (currentSection === 'poll') {
      const cleanedPollLine = trimmed.replace(/^[*_]+|[*_]+$/g, '').trim();
      if (
        cleanedPollLine.endsWith('?') &&
        /how are you feeling|what's your vibe|how was your week/i.test(
          cleanedPollLine,
        )
      ) {
        warnings.push(
          `Benchmark (line ${i + 1}): Poll question looks generic ("${cleanedPollLine}"); use a high-signal Ticket Intent or Regional Guide poll.`,
        );
      }
    }
  }

  if ((sectionWordCounts.update ?? 0) > 140) {
    warnings.push(
      `Benchmark: "The EZ Vibes Update" is ${sectionWordCounts.update} words (target 90-140 words max).`,
    );
  }
  if ((sectionWordCounts.featured_show ?? 0) > 120) {
    warnings.push(
      `Benchmark: "Featured Show" is ${sectionWordCounts.featured_show} words (target 80-120 words max).`,
    );
  }

  return warnings;
}

const GROUNDING_STOPWORDS = new Set([
  'the',
  'a',
  'an',
  'and',
  'of',
  'at',
  'in',
  'on',
  'for',
  'with',
  'w',
  'to',
  'by',
  'from',
  'live',
  'show',
  'concert',
  'tour',
  'presents',
  'featuring',
  'feat',
  'ft',
  'free',
  'nc',
  'sc',
  'va',
  'music',
  'hall',
  'club',
  'theatre',
  'theater',
  'ballroom',
  'brewyard',
  'brewery',
  'tavern',
  'bar',
  'room',
  'stage',
  'park',
  'amphitheater',
  'amphitheatre',
  'pavilion',
  'center',
  'centre',
  'doors',
  'pm',
  'am',
  'pay',
  'what',
  'you',
  'can',
  'special',
  'guests',
  'guest',
]);

const DATE_SUBHEADING_REGEX =
  /^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/i;

function normalizeGroundingText(value: string): string {
  return value
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function tokenizeGroundingText(value: string): string[] {
  const normalized = normalizeGroundingText(value);
  if (!normalized) return [];
  const rawTokens = normalized.split(/\s+/).filter(Boolean);
  const significant = rawTokens.filter(
    (t) => t.length >= 2 && !GROUNDING_STOPWORDS.has(t),
  );
  return significant.length > 0 ? significant : rawTokens;
}

function stripMarkdownFormattingForGrounding(line: string): string {
  return line
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_`~]/g, '')
    .replace(/\s*\((?:FREE!?|PAY WHAT YOU CAN!?)\)\s*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function doesEntryMatchAllowedShow(
  entryBillText: string,
  allowedShow: AllowedCatalogShow,
): boolean {
  const entryNorm = normalizeGroundingText(entryBillText);
  if (!entryNorm) return true;

  const entryTokens = new Set(tokenizeGroundingText(entryBillText));

  const artistsArray = Array.isArray(allowedShow.artists)
    ? allowedShow.artists
    : typeof allowedShow.artists === 'string'
      ? allowedShow.artists
          .split(/[,;&]+/)
          .map((s) => s.trim())
          .filter(Boolean)
      : [];

  const titleNorm = normalizeGroundingText(allowedShow.title || '');
  const artistsNormList = artistsArray
    .map((a) => normalizeGroundingText(a))
    .filter((a) => a.length >= 3);

  // 1. Direct normalized substring match on title or any individual artist name
  if (
    titleNorm.length >= 3 &&
    (entryNorm.includes(titleNorm) || titleNorm.includes(entryNorm))
  ) {
    return true;
  }
  for (const artistNorm of artistsNormList) {
    if (entryNorm.includes(artistNorm) || artistNorm.includes(entryNorm)) {
      return true;
    }
  }

  // 2. Generous token overlap over title + artist tokens
  const allowedBillTokens = new Set<string>([
    ...tokenizeGroundingText(allowedShow.title || ''),
    ...artistsArray.flatMap((a) => tokenizeGroundingText(a)),
  ]);

  if (allowedBillTokens.size === 0) {
    return false;
  }

  let overlap = 0;
  for (const token of allowedBillTokens) {
    if (entryTokens.has(token)) {
      overlap += 1;
    }
  }

  if (allowedBillTokens.size === 1 && overlap >= 1) {
    return true;
  }
  if (overlap >= 2 || overlap / allowedBillTokens.size >= 0.5) {
    return true;
  }

  // 3. Headliner-only check (text before first comma / "at" / "–")
  const primaryAct = entryBillText.split(/,|\bat\b|\s[–—-]\s/i)[0]?.trim();
  if (primaryAct) {
    const primaryTokens = tokenizeGroundingText(primaryAct);
    if (
      primaryTokens.length > 0 &&
      primaryTokens.every((t) => allowedBillTokens.has(t))
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Deterministic Catalog Grounding Check (hard lint error):
 * When `allowedCatalogShows` is provided and non-empty, inspects show entries inside
 * the Top Picks schedule section and flags any entry that matches zero approved concerts.
 * Backwards-compatible no-op when `allowedCatalogShows` is omitted or empty.
 */
export function lintCatalogShowGrounding(
  markdown: string,
  allowedCatalogShows?: AllowedCatalogShow[],
): string[] {
  if (!allowedCatalogShows || allowedCatalogShows.length === 0) {
    return [];
  }

  const errors: string[] = [];
  const sections = splitIntoSections(markdown);
  const topPicksSections = sections.filter((s) => s.isTopPicks);

  for (const section of topPicksSections) {
    for (let i = 0; i < section.lines.length; i += 1) {
      const trimmed = section.lines[i].trim();
      if (!trimmed || trimmed === '---') continue;
      if (/^#{1,6}\s+/.test(trimmed)) continue;
      if (VIBE_LABEL_REGEX.test(trimmed)) continue;
      if (BOLD_ALL_CAPS_DATE_REGEX.test(trimmed)) continue;

      const plainUnwrapped = trimmed.replace(/^[*_]+|[*_]+$/g, '').trim();
      if (
        DATE_SUBHEADING_REGEX.test(plainUnwrapped) &&
        !trimmed.includes('](')
      ) {
        continue;
      }

      // Skip empty-calendar disclaimer & calendar footer links
      if (
        /raw calendar feed for the target date range was empty/i.test(
          trimmed,
        ) ||
        /ez vibes concert calendar/i.test(trimmed) ||
        /^see the full\b/i.test(plainUnwrapped) ||
        /^view full schedule\b/i.test(plainUnwrapped)
      ) {
        continue;
      }

      const isLinkedBillLine = TOP_PICKS_BILL_LINE_REGEX.test(trimmed);
      const isBulletShowLine = /^[-*]\s+/.test(trimmed);

      if (!isLinkedBillLine && !isBulletShowLine) {
        continue;
      }

      const cleanedEntry = stripMarkdownFormattingForGrounding(
        isBulletShowLine ? trimmed.replace(/^[-*]\s+/, '') : trimmed,
      );
      if (!cleanedEntry) continue;

      const matched = allowedCatalogShows.some((allowed) =>
        doesEntryMatchAllowedShow(cleanedEntry, allowed),
      );
      if (!matched) {
        errors.push(
          `Ungrounded show in Top Picks Schedule: "${cleanedEntry}" does not match any approved catalog concert for this window.`,
        );
      }
    }
  }

  return errors;
}

/**
 * Runs all pre-flight lint checks on a compiled newsletter draft.
 */
export function runNewsletterPreflightLint(input: {
  markdown: string;
  blocks: Array<Record<string, any>>;
  authors?: string[];
  allowedCatalogShows?: AllowedCatalogShow[];
}): PreflightLintResult {
  const errors = [
    ...lintBeehiivBlocks(input.blocks),
    ...lintShowtimeSyntax(input.markdown),
    ...lintEditorialCoAuthors(input.markdown, input.authors),
    ...lintCatalogShowGrounding(input.markdown, input.allowedCatalogShows),
  ];

  const warnings: string[] = [...lintEditorialBenchmark(input.markdown)];
  const htmlBlocks = input.blocks.filter((b) => b.type === 'html');
  if (htmlBlocks.length === 0) {
    warnings.push('No HTML content blocks were generated.');
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

/**
 * Extracts a clean post title from the markdown H1 heading or fallback.
 */
export function extractDraftTitle(
  markdown: string,
  fallback = 'EZ Vibes Top Picks',
): string {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith('# ')) {
      const cleaned = trimmed
        .replace(/^#\s+/, '')
        .replace(/^[^\p{L}\p{N}]+/u, '')
        .trim();
      if (cleaned) return cleaned;
    }
  }
  return fallback;
}

/**
 * Extracts co-author metadata from the draft, defaulting to canonical EZ Vibes co-authors
 * when both Evan and Camille are present in the draft byline/sign-off.
 */
export function extractDraftAuthors(
  markdown: string,
  explicitAuthors?: string[],
): string[] {
  if (explicitAuthors && explicitAuthors.length > 0) {
    return explicitAuthors;
  }
  const authors: string[] = [];
  if (/\bEvan(?:\s+Bonertz)?\b/i.test(markdown)) {
    authors.push('Evan Bonertz');
  }
  if (/\bCamille(?:\s+Tate)?\b/i.test(markdown)) {
    authors.push('Camille Tate');
  }
  return authors;
}

interface ParsedSection {
  heading: string | null;
  isTopPicks: boolean;
  isPoll: boolean;
  lines: string[];
}

function splitIntoSections(markdown: string): ParsedSection[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const sections: ParsedSection[] = [];
  let current: ParsedSection = {
    heading: null,
    isTopPicks: false,
    isPoll: false,
    lines: [],
  };

  const flush = () => {
    const hasContent =
      current.heading !== null ||
      current.lines.some((line) => line.trim().length > 0);
    if (hasContent) {
      sections.push(current);
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    if (trimmed === '---') {
      // Keep Top Picks grouped across internal horizontal rules if any,
      // otherwise flush section boundary.
      if (!current.isTopPicks) {
        flush();
        current = {
          heading: null,
          isTopPicks: false,
          isPoll: false,
          lines: [],
        };
      }
      continue;
    }

    if (TOP_PICKS_HEADING_REGEX.test(trimmed)) {
      flush();
      current = {
        heading: trimmed.replace(/^#+\s+/, '').trim(),
        isTopPicks: true,
        isPoll: false,
        lines: [],
      };
      continue;
    }

    if (POLL_HEADING_REGEX.test(trimmed)) {
      flush();
      current = {
        heading: trimmed.replace(/^#+\s+/, '').trim(),
        isTopPicks: false,
        isPoll: true,
        lines: [],
      };
      continue;
    }

    // Major section heading (##, ###, or ####), excluding date subheadings inside Top Picks
    const isMajorHeading = /^#{2,4}\s+/.test(trimmed);
    const isDateSubheading =
      /^#{2,4}\s+(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/i.test(
        trimmed,
      );

    if (isMajorHeading && (!current.isTopPicks || !isDateSubheading)) {
      // If we are inside Top Picks and hit a non-date major heading (e.g. Partner / Street Team / Sign-off),
      // Top Picks ends here.
      flush();
      current = {
        heading: trimmed.replace(/^#+\s+/, '').trim(),
        isTopPicks: false,
        isPoll: false,
        lines: [],
      };
      continue;
    }

    current.lines.push(rawLine);
  }

  flush();
  return sections;
}

function compileStandardSectionBlocks(
  section: ParsedSection,
): BeehiivModularBlock[] {
  const blocks: BeehiivModularBlock[] = [];

  if (section.heading) {
    blocks.push({
      type: 'heading',
      level: 2,
      text: section.heading,
    });
  }

  if (section.isPoll) {
    const nonEmptyLines = section.lines.map((l) => l.trim()).filter(Boolean);
    const questionLine =
      nonEmptyLines
        .find((l) => {
          const cleaned = l.replace(/^[*_]+|[*_]+$/g, '').trim();
          return l.startsWith('#') || cleaned.endsWith('?');
        })
        ?.replace(/^#+\s+/, '')
        .replace(/^[*_]+|[*_]+$/g, '')
        .trim() || 'Which show are you hitting this week?';
    const options = nonEmptyLines
      .filter((l) => /^[-*]\s+/.test(l))
      .map((l) =>
        l
          .replace(/^[-*]\s+/, '')
          .replace(/\*\*/g, '')
          .trim(),
      );

    blocks.push({
      type: 'poll',
      question: questionLine,
      options:
        options.length > 0
          ? options
          : ['Reply with your top pick for this run!'],
    });
    return blocks;
  }

  // Partition section lines into HTML chunks and standalone CTA button blocks
  let htmlBuffer: string[] = [];
  const flushHtmlBuffer = () => {
    const md = htmlBuffer.join('\n').trim();
    if (md) {
      const html = formatNewsletterMarkdownToHtml(md);
      if (html) {
        blocks.push({ type: 'html', html });
      }
    }
    htmlBuffer = [];
  };

  for (const line of section.lines) {
    const ctaMatch = line.match(CTA_LINK_LINE_REGEX);
    if (ctaMatch && CTA_TEXT_REGEX.test(ctaMatch[1])) {
      flushHtmlBuffer();
      blocks.push({
        type: 'button',
        text: ctaMatch[1].trim(),
        url: ctaMatch[2].trim(),
      });
    } else {
      htmlBuffer.push(line);
    }
  }
  flushHtmlBuffer();

  return blocks;
}

/**
 * Compiles a weekly or monthly newsletter markdown draft into typed Beehiiv modular blocks:
 * - Normalizes parenthetical showtimes from *The Vibe* onto the venue line
 * - Groups all Top Picks into ONE cohesive `html` block
 * - Emits `heading`, `button`, `poll`, and `html` blocks (never raw HTML in `paragraph`)
 * - Runs pre-flight linting guards
 */
export interface BeehiivFormattedTextSegment {
  text: string;
  styling?: Array<'bold' | 'italic' | 'underline' | 'strikethrough'>;
  link?: {
    href: string;
    target?: '_blank';
  };
}

export interface PlannedWeeklyDraft {
  weekStartIso: string;
  weekEndIso: string;
  dateRangeLabel: string;
  suggestedFilename: string;
  showCount: number;
  featuredCandidate: string;
  markdown: string;
}

const MONTH_NAME_TO_INDEX: Record<string, number> = {
  january: 0,
  february: 1,
  march: 2,
  april: 3,
  may: 4,
  june: 5,
  july: 6,
  august: 7,
  september: 8,
  october: 9,
  november: 10,
  december: 11,
};

const SHORT_MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

function formatUtcIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function getTuesdayWeekStartUtc(date: Date): Date {
  const day = date.getUTCDay();
  const offsetToTuesday = (day - 2 + 7) % 7;
  const start = new Date(date.getTime());
  start.setUTCDate(start.getUTCDate() - offsetToTuesday);
  return start;
}

/**
 * Parses inline markdown into native Beehiiv `paragraph.formattedText` segments.
 * Supports `**[Text](url)**`, `[**Text**](url)`, `[Text](url)`, `**bold**`, `*italic*`, and `` `code` ``
 * without hardcoding `text_color` so Beehiiv's publication theme and `#80e0a0` links inherit natively.
 */
export function parseInlineMarkdownToBeehiivFormattedText(
  rawText: string,
  baseStyles: Array<'bold' | 'italic'> = [],
  linkStyles: Array<'bold' | 'italic'> = ['bold'],
): BeehiivFormattedTextSegment[] {
  const cleaned = rawText.replace(/\\\$/g, '$');
  const segments: BeehiivFormattedTextSegment[] = [];
  const tokenRe =
    /(\*\*\[([^\]]+)\]\(([^)]+)\)\*\*|\[\*\*([^\]]+)\*\*\]\(([^)]+)\)|\[([^\]]+)\]\(([^)]+)\)|\*\*([^*]+)\*\*|\*([^*]+)\*|`([^`]+)`)/g;
  let lastIdx = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(cleaned)) !== null) {
    if (match.index > lastIdx) {
      const plain = cleaned.slice(lastIdx, match.index);
      segments.push({
        text: plain,
        ...(baseStyles.length > 0 ? { styling: [...baseStyles] } : {}),
      });
    }

    const linkText = match[2] ?? match[4] ?? match[6];
    const linkHref = match[3] ?? match[5] ?? match[7];

    if (linkText !== undefined && linkHref !== undefined) {
      const styles = [...new Set([...baseStyles, ...linkStyles])];
      segments.push({
        text: linkText,
        ...(styles.length > 0 ? { styling: styles } : {}),
        link: {
          href: linkHref,
          ...(linkHref.startsWith('mailto:') ? {} : { target: '_blank' }),
        },
      });
    } else if (match[8] !== undefined) {
      segments.push({
        text: match[8],
        styling: [...new Set([...baseStyles, 'bold' as const])],
      });
    } else if (match[9] !== undefined) {
      segments.push({
        text: match[9],
        styling: [...new Set([...baseStyles, 'italic' as const])],
      });
    } else if (match[10] !== undefined) {
      segments.push({
        text: match[10],
        styling: [...new Set([...baseStyles, 'bold' as const])],
      });
    }

    lastIdx = tokenRe.lastIndex;
  }

  if (lastIdx < cleaned.length) {
    const tail = cleaned.slice(lastIdx);
    segments.push({
      text: tail,
      ...(baseStyles.length > 0 ? { styling: [...baseStyles] } : {}),
    });
  }

  return segments.length > 0 ? segments : [{ text: cleaned }];
}

/**
 * Compiles normalized newsletter markdown into 100% native click-to-edit Beehiiv v2 blocks
 * (`heading`, `paragraph.formattedText`, `button`, `section`, `content_break`) with:
 * - Zero `type: "html"` blocks
 * - Zero hardcoded `text_color` (native light/dark theme + `#80e0a0` mint links)
 * - Separate blocks instead of `\n` inside `formattedText` (prevents Beehiiv newline collapse)
 * - Zero italics on Top Picks artist names or `The Vibe:` descriptions
 */
export function compileToNativeBeehiivBlocks(
  markdown: string,
): BeehiivModularBlock[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const blocks: BeehiivModularBlock[] = [];
  let section:
    | 'none'
    | 'quick_hits'
    | 'featured'
    | 'poll'
    | 'top_picks'
    | 'other' = 'none';
  let featuredHeaderLinesSeen = 0;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;

    if (
      trimmed.startsWith('# ') ||
      /^\*\*Evan(?:\s+Bonertz)?\s*&\s*Camille(?:\s+Tate)?\b/i.test(trimmed)
    ) {
      continue;
    }

    if (trimmed === '---') {
      section = 'none';
      blocks.push({ type: 'content_break' });
      continue;
    }

    if (trimmed === '{{ referral_program }}') {
      blocks.push({
        type: 'section',
        visual_settings: {
          border_color: '#80e0a0',
          border_style: 'dashed',
          border_width: 1,
          border_radius: 8,
          inner_spacing_top: 10,
          inner_spacing_bottom: 10,
          inner_spacing_left: 14,
          inner_spacing_right: 14,
          outer_spacing_top: 8,
          outer_spacing_bottom: 12,
        },
        blocks: [
          {
            type: 'paragraph',
            textAlignment: 'center',
            formattedText: [
              {
                text: '🎁 Click + here to insert your native Beehiiv Referral Program widget',
                styling: ['italic'],
              },
            ],
          },
        ],
      });
      continue;
    }

    if (/^`?\[INSERT\s+[^\]]+\]`?$/i.test(trimmed)) {
      const label = trimmed.replace(/^`?\[|\]`?$/g, '');
      blocks.push({
        type: 'section',
        visual_settings: {
          border_color: '#9ca3af',
          border_style: 'dashed',
          border_width: 1,
          border_radius: 8,
          inner_spacing_top: 12,
          inner_spacing_bottom: 12,
          inner_spacing_left: 16,
          inner_spacing_right: 16,
          outer_spacing_top: 8,
          outer_spacing_bottom: 12,
        },
        blocks: [
          {
            type: 'paragraph',
            textAlignment: 'center',
            formattedText: [
              {
                text: `📷 ${label} — click + to insert Image or IG Reel`,
                styling: ['italic'],
              },
            ],
          },
        ],
      });
      continue;
    }

    const ctaMatch = trimmed.match(CTA_LINK_LINE_REGEX);
    if (ctaMatch && CTA_TEXT_REGEX.test(ctaMatch[1])) {
      blocks.push({
        type: 'button',
        text: ctaMatch[1].trim(),
        href: ctaMatch[2].trim(),
        alignment: 'center',
        target: '_blank',
      });
      continue;
    }

    if (/^#{2,4}\s+/.test(trimmed)) {
      const headingText = trimmed.replace(/^#{2,4}\s+/, '').trim();
      const isDateHeader =
        /^(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),\s+/i.test(
          headingText,
        );

      if (/^Quick\s+Hits$/i.test(headingText)) {
        section = 'quick_hits';
        blocks.push({
          type: 'heading',
          level: '2',
          text: headingText,
          textAlignment: 'left',
          formattedText: [{ text: headingText, styling: ['bold'] }],
        });
        continue;
      }

      if (FEATURED_SHOW_HEADING_REGEX.test(trimmed)) {
        section = 'featured';
        featuredHeaderLinesSeen = 0;
        blocks.push({
          type: 'heading',
          level: '4',
          text: headingText,
          textAlignment: 'center',
          formattedText: [{ text: headingText, styling: ['bold'] }],
        });
        continue;
      }

      if (TOP_PICKS_HEADING_REGEX.test(trimmed)) {
        section = 'top_picks';
        blocks.push({
          type: 'heading',
          level: '3',
          text: headingText,
          textAlignment: 'center',
          formattedText: [{ text: headingText }],
        });
        continue;
      }

      if (isDateHeader) {
        blocks.push({
          type: 'heading',
          level: '3',
          text: headingText,
          textAlignment: 'left',
          formattedText: [{ text: headingText }],
        });
        continue;
      }

      section = POLL_HEADING_REGEX.test(trimmed) ? 'poll' : 'other';
      blocks.push({
        type: 'heading',
        level: '3',
        text: headingText,
        textAlignment: 'left',
        formattedText: [{ text: headingText }],
      });
      continue;
    }

    if (section === 'featured' && featuredHeaderLinesSeen < 2) {
      featuredHeaderLinesSeen += 1;
      blocks.push({
        type: 'paragraph',
        textAlignment: 'center',
        formattedText: parseInlineMarkdownToBeehiivFormattedText(trimmed),
      });
      continue;
    }

    if (section === 'poll') {
      const pollLines = [trimmed];
      while (
        i + 1 < lines.length &&
        lines[i + 1].trim() &&
        lines[i + 1].trim() !== '---' &&
        !/^#{2,4}\s+/.test(lines[i + 1].trim())
      ) {
        i += 1;
        pollLines.push(lines[i].trim());
      }
      blocks.push({
        type: 'section',
        visual_settings: {
          border_color: '#80e0a0',
          border_style: 'dashed',
          border_width: 1,
          border_radius: 8,
          inner_spacing_top: 10,
          inner_spacing_bottom: 10,
          inner_spacing_left: 14,
          inner_spacing_right: 14,
          outer_spacing_top: 6,
          outer_spacing_bottom: 10,
        },
        blocks: [
          {
            type: 'paragraph',
            formattedText: [
              {
                text: '📊 Replace with native Beehiiv Poll widget — ',
                styling: ['bold', 'italic'],
              },
              { text: pollLines[0], styling: ['bold'] },
            ],
          },
          ...pollLines.slice(1).map((opt) => ({
            type: 'paragraph',
            formattedText: parseInlineMarkdownToBeehiivFormattedText(
              `• ${opt.replace(/^[-*]\s+/, '')}`,
            ),
          })),
        ],
      });
      continue;
    }

    if (/^[-*]\s+/.test(trimmed)) {
      const itemText = trimmed.replace(/^[-*]\s+/, '');
      blocks.push({
        type: 'paragraph',
        textAlignment: 'left',
        formattedText: [
          { text: '• ', styling: ['bold'] },
          ...parseInlineMarkdownToBeehiivFormattedText(itemText, [], ['bold']),
        ],
      });
      continue;
    }

    if (section === 'top_picks') {
      if (/^\*{1,2}The Vibe:\*{1,2}/i.test(trimmed)) {
        const vibeBody = trimmed.replace(/^\*{1,2}The Vibe:\*{1,2}\s*/i, '');
        blocks.push({
          type: 'paragraph',
          textAlignment: 'left',
          formattedText: [
            { text: 'The Vibe: ', styling: ['bold'] },
            ...parseInlineMarkdownToBeehiivFormattedText(vibeBody, [], ['bold']),
          ],
        });
        continue;
      }
      blocks.push({
        type: 'paragraph',
        textAlignment: 'left',
        formattedText: parseInlineMarkdownToBeehiivFormattedText(
          trimmed,
          [],
          ['bold'],
        ),
      });
      continue;
    }

    blocks.push({
      type: 'paragraph',
      textAlignment: 'left',
      formattedText: parseInlineMarkdownToBeehiivFormattedText(trimmed),
    });
  }

  return blocks;
}

/**
 * Splits a Monthly Top Picks markdown draft into pre-seeded Tuesday–Sunday weekly
 * newsletter drafts so the entire upcoming month can be planned upfront and edited week-of.
 */
export function splitMonthlyDraftIntoWeeklyDrafts(
  monthlyMarkdown: string,
  options?: { year?: number },
): PlannedWeeklyDraft[] {
  const normalized = normalizeDraftShowtimes(monthlyMarkdown);
  const yearMatch = normalized.match(/\b(20\d{2})\b/);
  const year = options?.year ?? (yearMatch ? Number(yearMatch[1]) : 2027);

  const lines = normalized.replace(/\r\n/g, '\n').split('\n');
  let inTopPicks = false;

  interface DateBucket {
    iso: string;
    heading: string;
    entries: Array<{ rawLines: string[]; title: string; venueLine: string }>;
  }

  const dateBuckets: DateBucket[] = [];
  let currentDateBucket: DateBucket | null = null;
  let currentEntryLines: string[] = [];

  const flushEntry = () => {
    if (!currentDateBucket || currentEntryLines.length === 0) {
      currentEntryLines = [];
      return;
    }
    const cleanLines = currentEntryLines.map((l) =>
      l.replace(/^\*The Vibe:\*\s*/i, '**The Vibe:** '),
    );
    const firstLine = cleanLines[0] || '';
    const titleMatch = firstLine.match(/\[(?:\*\*)?([^\]]+?)(?:\*\*)?\]\(/);
    const title = (titleMatch ? titleMatch[1] : firstLine)
      .replace(/\*\*/g, '')
      .trim();
    const venueLine = (cleanLines[1] || '').replace(/\*\*/g, '').trim();
    currentDateBucket.entries.push({
      rawLines: cleanLines,
      title,
      venueLine,
    });
    currentEntryLines = [];
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    if (TOP_PICKS_HEADING_REGEX.test(trimmed)) {
      inTopPicks = true;
      continue;
    }
    if (!inTopPicks) continue;

    if (trimmed === '---') {
      flushEntry();
      break;
    }

    const dateHeaderMatch = trimmed.match(
      /^###\s+(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday),\s+([A-Za-z]+)\s+(\d{1,2})\b/i,
    );
    if (dateHeaderMatch) {
      flushEntry();
      const monthIdx = MONTH_NAME_TO_INDEX[dateHeaderMatch[2].toLowerCase()];
      const dayNum = Number(dateHeaderMatch[3]);
      if (monthIdx !== undefined && Number.isFinite(dayNum)) {
        const dt = new Date(Date.UTC(year, monthIdx, dayNum));
        currentDateBucket = {
          iso: formatUtcIsoDate(dt),
          heading: trimmed,
          entries: [],
        };
        dateBuckets.push(currentDateBucket);
      }
      continue;
    }

    if (!currentDateBucket) continue;

    if (!trimmed) {
      flushEntry();
      continue;
    }

    if (/^Want\s+(?:the\s+full|all\s+\d+)/i.test(trimmed)) {
      flushEntry();
      continue;
    }

    currentEntryLines.push(trimmed);
  }
  flushEntry();

  const weeksMap = new Map<
    string,
    { start: Date; end: Date; dates: DateBucket[] }
  >();
  for (const bucket of dateBuckets) {
    if (bucket.entries.length === 0) continue;
    const dt = new Date(`${bucket.iso}T12:00:00Z`);
    const weekStart = getTuesdayWeekStartUtc(dt);
    const weekEnd = new Date(weekStart.getTime());
    weekEnd.setUTCDate(weekEnd.getUTCDate() + 5);
    const key = formatUtcIsoDate(weekStart);
    if (!weeksMap.has(key)) {
      weeksMap.set(key, { start: weekStart, end: weekEnd, dates: [] });
    }
    weeksMap.get(key)!.dates.push(bucket);
  }

  const sortedWeeks = [...weeksMap.values()].sort(
    (a, b) => a.start.getTime() - b.start.getTime(),
  );

  return sortedWeeks.map(({ start, end, dates }) => {
    const startIso = formatUtcIsoDate(start);
    const endIso = formatUtcIsoDate(end);
    const startLabel = `Tuesday, ${SHORT_MONTH_NAMES[start.getUTCMonth()]} ${start.getUTCDate()}`;
    const endLabel = `Sunday, ${SHORT_MONTH_NAMES[end.getUTCMonth()]} ${end.getUTCDate()}, ${end.getUTCFullYear()}`;
    const dateRangeLabel = `${startLabel} – ${endLabel}`;
    const weekShort = `${start.getUTCMonth() + 1}/${start.getUTCDate()}`;

    const allEntries = dates.flatMap((d) => d.entries);
    const featuredEntry =
      allEntries.find((e) => /\(FEATURED!\)/i.test(e.rawLines[0] || '')) ||
      allEntries[
        Math.min(allEntries.length - 1, Math.floor(allEntries.length / 2))
      ] ||
      allEntries[0];
    const featuredCandidate = featuredEntry?.title || 'TBD Featured Show';
    const featuredVenue = featuredEntry?.venueLine || 'Venue – City, NC';
    const featuredUrl =
      featuredEntry?.rawLines[0]?.match(/\((https?:\/\/[^)\s]+)\)/)?.[1] ||
      'https://calendar.google.com/calendar/u/0?cid=ZXp2aWJlc2luY0BnbWFpbC5jb20';

    const pollOptions = allEntries.slice(0, 4).map((e) => {
      const venueShort = e.venueLine.split('•')[0].trim();
      return `- ${e.title} — ${venueShort}`;
    });

    const quickHighlightNames = allEntries
      .slice(0, 4)
      .map((e) => `**${e.title}**`)
      .join(', ');

    const scheduleBody = dates
      .map((d) =>
        [d.heading, '', ...d.entries.map((e) => e.rawLines.join('\n'))].join(
          '\n\n',
        ),
      )
      .join('\n\n');

    const markdown = [
      `# EZ Vibes Weekly Top Picks: ${dateRangeLabel}`,
      '**Evan Bonertz & Camille Tate • EZ Vibes**',
      '',
      '---',
      '',
      '### Quick Hits',
      '👑 **EZ Vibes Update:** [EDITOR: Add 1-line weekend recap / community hook]',
      `🎸 **Featured Show:** **${featuredCandidate}** (${featuredVenue.split('•')[0].trim()})`,
      '🚨 **Just Announced:** [EDITOR: Add 1–2 freshly announced upcoming NC tours or festivals]',
      `✅ **Top Picks:** ${allEntries.length} pre-seeded shows including ${quickHighlightNames}`,
      '🤝 **Partner with EZ Vibes:** Sponsorships, giveaways, and creative promotion across NC',
      '',
      '---',
      '',
      '### 👑 The EZ Vibes Update',
      '[EDITOR: Add 1–2 short, grounded paragraphs (90–140 words max) recapping last weekend and setting up this week across NC.]',
      '',
      '`[INSERT WEEKEND PHOTO OR IG REEL HERE]`',
      '',
      '**Follow EZ Vibes:** **IG:** [@ezvibesinc](https://www.instagram.com/ezvibesinc/) • **X:** [@ezvibes](https://x.com/EZVibes) • **YouTube:** [@ezvibes](https://www.youtube.com/@ezvibes) • **Discord:** [Join the Vibes Squad](https://discord.gg/3K2vGky9Z)',
      '📅 **Full Statewide Slate:** [EZ Vibes Concert Calendar](https://calendar.google.com/calendar/u/0?cid=ZXp2aWJlc2luY0BnbWFpbC5jb20) • 🎧 **Listen:** [EZ Vibes Artist Playlist](https://open.spotify.com/playlist/6AQ7ExHmUJvt8zuRcal1sy)',
      '',
      '---',
      '',
      '### 🤝 Partner with EZ Vibes',
      'EZ Vibes connects venues, festivals, artists, and local brands with North Carolina’s live music community (40%+ open rate). Email [ezvibesinc@gmail.com](mailto:ezvibesinc@gmail.com) for spotlight spots, ticket giveaways, and creative partnerships.',
      '',
      '---',
      '',
      '### Featured Show',
      `**${featuredCandidate}**`,
      featuredVenue,
      '',
      '`[INSERT SHOW POSTER OR ARTIST PHOTO HERE]`',
      '',
      `[EDITOR: Add 1–2 punchy paragraphs (80–120 words max, zero subheadings) on why **${featuredCandidate}** is the must-hit room this week.]`,
      '',
      `[Get Tix](${featuredUrl})`,
      '',
      '---',
      '',
      '### 📊 Weekly Subscriber Poll',
      "Which show on this week's radar are you grabbing tickets for?",
      ...pollOptions,
      '',
      '---',
      '',
      '### 🚨 Just Announced',
      '**[EDITOR: Newly Announced NC Show or Festival]**',
      '[Date] – [Venue] – [City], NC',
      '',
      '`[INSERT ANNOUNCEMENT GRAPHIC OR POSTER HERE]`',
      '',
      '[EDITOR: Add 1–2 crisp sentences on why this newly announced NC run matters.]',
      '',
      '[Get Tix](https://calendar.google.com/calendar/u/0?cid=ZXp2aWJlc2luY0BnbWFpbC5jb20)',
      '',
      '---',
      '',
      `### Top Picks: The Week of ${weekShort}`,
      '',
      scheduleBody,
      '',
      'Want the full statewide rundown? Browse every show on the **[EZ Vibes Concert Calendar](https://calendar.google.com/calendar/u/0?cid=ZXp2aWJlc2luY0BnbWFpbC5jb20)**.',
      '',
      '---',
      '',
      '### 🎁 Share EZ Vibes, Unlock Squad Rewards',
      'Share EZ Vibes with your concert crew to unlock rewards automatically:',
      '- **1 Referral:** Insider Access to **The Triangle Live Music Venue Guide** (30 Gems)',
      '- **5 Referrals:** Official **EZ Vibes Vinyl Sticker**',
      '- **10 Referrals:** Custom **EZ Vibes Rope Hat**',
      '',
      '{{ referral_program }}',
      '',
      '---',
      '',
      'Find a show and bring a friend,',
      '',
      '**Evan Bonertz & Camille Tate from EZ Vibes**',
    ].join('\n');

    return {
      weekStartIso: startIso,
      weekEndIso: endIso,
      dateRangeLabel,
      suggestedFilename: `weekly_top_picks_${startIso}.md`,
      showCount: allEntries.length,
      featuredCandidate,
      markdown,
    };
  });
}

export function compileNewsletterDraft(
  rawMarkdown: string,
  options?: {
    title?: string;
    authors?: string[];
    allowedCatalogShows?: AllowedCatalogShow[];
  },
): CompiledNewsletterDraft {
  const sanitizedMarkdown = sanitizeNewsletterMarkdown(rawMarkdown);
  const normalizedMarkdown = normalizeDraftShowtimes(sanitizedMarkdown);
  const title = options?.title?.trim() || extractDraftTitle(normalizedMarkdown);
  const authors = extractDraftAuthors(normalizedMarkdown, options?.authors);
  const sections = splitIntoSections(normalizedMarkdown);

  const blocks: BeehiivModularBlock[] = [];
  let hasTopPicksBlock = false;

  for (const section of sections) {
    if (section.isTopPicks) {
      hasTopPicksBlock = true;
      const topPicksMarkdown = [
        section.heading ? `### ${section.heading}` : '',
        ...section.lines,
      ]
        .filter((line, idx) => idx > 0 || Boolean(line))
        .join('\n')
        .trim();

      if (topPicksMarkdown) {
        blocks.push({
          type: 'html',
          html: formatNewsletterMarkdownToHtml(topPicksMarkdown),
        });
      }
    } else {
      blocks.push(...compileStandardSectionBlocks(section));
    }
  }

  const nativeBlocks = compileToNativeBeehiivBlocks(normalizedMarkdown);
  const htmlContent = formatNewsletterMarkdownToHtml(normalizedMarkdown);
  const lint = runNewsletterPreflightLint({
    markdown: normalizedMarkdown,
    blocks,
    authors,
    allowedCatalogShows: options?.allowedCatalogShows,
  });

  return {
    title,
    normalizedMarkdown,
    blocks,
    nativeBlocks,
    htmlContent,
    lint,
    metadata: {
      authors,
      coAuthorsPresent:
        authors.some((a) => /evan/i.test(a)) &&
        authors.some((a) => /camille/i.test(a)),
      hasTopPicksBlock,
    },
  };
}
