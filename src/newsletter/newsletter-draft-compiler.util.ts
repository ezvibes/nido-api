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

export interface PreflightLintResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export interface CompiledNewsletterDraft {
  title: string;
  normalizedMarkdown: string;
  blocks: BeehiivModularBlock[];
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
const PARENTHETICAL_SHOWTIME_IN_VIBE_REGEX =
  /\(([^)]*(?:\bdoors?\b|\bshow\b)[^)]*\d{1,2}(?::\d{2})?\s*(?:AM|PM)?[^)]*)\)\s*$/i;
const CTA_LINK_LINE_REGEX =
  /^\s*(?:\*\*|__)?\[(?:\*\*|__)?([^\]]+?)(?:\*\*|__)?\]\((https?:\/\/[^)\s]+)\)(?:\*\*|__)?\s*$/i;
const CTA_TEXT_REGEX =
  /get\s*tix|get\s*tickets|get\s*more\s*info|buy\s*tickets|join\s*the\s*(?:ez\s*vibes\s*)?squad/i;
const TOP_PICKS_HEADING_REGEX =
  /^#{2,4}\s+(?:\d+\.\s+)?Top\s+Picks(?::|\s+Schedule|\b)/i;
const POLL_HEADING_REGEX =
  /^#{2,4}\s+(?:\d+\.\s+)?(?:Weekly\s+Community\s+)?Poll\b/i;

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
    if (!/\*{1,3}The Vibe:\*{1,3}/i.test(line)) {
      continue;
    }

    const match = line.match(PARENTHETICAL_SHOWTIME_IN_VIBE_REGEX);
    if (!match) {
      continue;
    }

    const formattedTime = formatShowtimeSegment(match[1]);
    output[i] = line
      .replace(PARENTHETICAL_SHOWTIME_IN_VIBE_REGEX, '')
      .replace(/\s+$/, '');

    // Attach to the nearest preceding non-empty venue line
    for (let j = i - 1; j >= 0 && j >= i - 3; j--) {
      const prev = output[j].trim();
      if (!prev) continue;
      if (
        prev.startsWith('#') ||
        prev.startsWith('[') ||
        /\*{1,3}The Vibe:\*{1,3}/i.test(prev)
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
      /\*{1,3}The Vibe:\*{1,3}/i.test(line) &&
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
 * Runs all pre-flight lint checks on a compiled newsletter draft.
 */
export function runNewsletterPreflightLint(input: {
  markdown: string;
  blocks: Array<Record<string, any>>;
  authors?: string[];
}): PreflightLintResult {
  const errors = [
    ...lintBeehiivBlocks(input.blocks),
    ...lintShowtimeSyntax(input.markdown),
    ...lintEditorialCoAuthors(input.markdown, input.authors),
  ];

  const warnings: string[] = [];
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

    // Major section heading (### or ####), excluding date subheadings inside Top Picks
    const isMajorHeading = /^#{3,4}\s+/.test(trimmed);
    const isDateSubheading =
      /^#{3,4}\s+(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b/i.test(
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
        .find((l) => l.startsWith('#') || l.endsWith('?'))
        ?.replace(/^#+\s+/, '') || 'Which show are you hitting this week?';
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
export function compileNewsletterDraft(
  rawMarkdown: string,
  options?: { title?: string; authors?: string[] },
): CompiledNewsletterDraft {
  const normalizedMarkdown = normalizeDraftShowtimes(rawMarkdown);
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

  const htmlContent = formatNewsletterMarkdownToHtml(normalizedMarkdown);
  const lint = runNewsletterPreflightLint({
    markdown: normalizedMarkdown,
    blocks,
    authors,
  });

  return {
    title,
    normalizedMarkdown,
    blocks,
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
