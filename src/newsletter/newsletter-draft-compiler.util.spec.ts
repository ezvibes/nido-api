import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  compileNewsletterDraft,
  compileToNativeBeehiivBlocks,
  formatShowtimeSegment,
  lintEditorialBenchmark,
  lintShowtimeSyntax,
  normalizeDraftShowtimes,
  parseInlineMarkdownToBeehiivFormattedText,
  sanitizeNewsletterMarkdown,
  splitMonthlyDraftIntoWeeklyDrafts,
} from './newsletter-draft-compiler.util';
import {
  CAMILLE_EMAIL,
  extractDocIdFromGdocsOutput,
  parseSyncArgs,
  runNewsletterSync,
} from '../../scripts/sync-newsletter';
import { BeehiivService } from './beehiiv.service';

describe('NewsletterDraftCompiler & Dual-Sync CLI', () => {
  it('formats and normalizes parenthetical showtimes onto the venue line', () => {
    expect(formatShowtimeSegment('Doors: 6:00 PM | Show: 7:00 PM')).toBe(
      'Doors 6:00 PM / Show 7:00 PM',
    );

    const input = [
      '[**The Elovaters**, Wax & DJ Hoppa](https://example.com/tix)',
      'The Ritz – Raleigh, NC',
      '*The Vibe:* High-energy coastal reggae grooves. (Doors 6:00 PM / Show 7:00 PM)',
    ].join('\n');

    const normalized = normalizeDraftShowtimes(input);
    expect(normalized).toContain(
      'The Ritz – Raleigh, NC • Doors 6:00 PM / Show 7:00 PM',
    );
    expect(normalized).toContain(
      '*The Vibe:* High-energy coastal reggae grooves.',
    );
    expect(normalized).not.toContain('(Doors 6:00 PM / Show 7:00 PM)');
  });

  it('parses CLI flags and extracts Google Doc IDs from gdocs output', () => {
    const parsed = parseSyncArgs(
      ['--draft', 'drafts/test.md', '--update-doc', 'doc_123', '--dry-run'],
      '/tmp/repo',
    );
    expect(parsed.draftPath).toBe('/tmp/repo/drafts/test.md');
    expect(parsed.updateDocId).toBe('doc_123');
    expect(parsed.dryRun).toBe(true);

    expect(
      extractDocIdFromGdocsOutput(JSON.stringify({ documentId: 'abc_xyz_99' })),
    ).toBe('abc_xyz_99');
    expect(
      extractDocIdFromGdocsOutput(
        'Updated https://docs.google.com/document/d/1A2B3C4D5E/edit',
      ),
    ).toBe('1A2B3C4D5E');
  });

  it('runs dry-run and live dual-sync (draft-only Beehiiv + gdocs writer share)', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nido-sync-test-'));
    const draftFile = path.join(tmpDir, 'weekly_draft.md');
    fs.writeFileSync(
      draftFile,
      [
        '# EZ Vibes Weekly Top Picks',
        '**Evan Bonertz & Camille Tate**',
        '',
        '---',
        '',
        '### Top Picks: Dec 1 - Dec 6',
        '[Yarn, Dune Dogs](https://lincolntheatre.com/yarn)',
        'Lincoln Theatre – Raleigh, NC • Doors 6:30 PM / Show 7:30 PM',
        '*The Vibe:* Heartfelt NC Americana.',
        '',
        '---',
        '',
        '### Weekly Community Poll',
        'Which show are you hitting this week?',
        '- Yarn, Dune Dogs',
      ].join('\n'),
      'utf8',
    );

    try {
      const dryRunResult = await runNewsletterSync({
        draftPath: draftFile,
        dryRun: true,
        skipBeehiiv: false,
        skipGdocs: false,
      });
      expect(dryRunResult.dryRun).toBe(true);
      expect(dryRunResult.compiled.lint.valid).toBe(true);
      expect(dryRunResult.beehiivDraft).toBeUndefined();

      const createDraftFromHtml = jest.fn().mockResolvedValue({
        id: 'post_draft_123',
        title: 'EZ Vibes Weekly Top Picks',
        status: 'draft',
      });
      const execGdocs = jest
        .fn()
        .mockReturnValueOnce(JSON.stringify({ documentId: 'gdoc_456' }))
        .mockReturnValueOnce('Shared');

      const liveResult = await runNewsletterSync(
        {
          draftPath: draftFile,
          updateDocId: 'gdoc_456',
          dryRun: false,
          skipBeehiiv: false,
          skipGdocs: false,
          shareWithCamille: true,
        },
        {
          beehiivService: {
            createDraftFromHtml,
          } as unknown as BeehiivService,
          execGdocs,
        },
      );

      expect(createDraftFromHtml).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'EZ Vibes Weekly Top Picks',
          blocks: expect.any(Array),
          nativeBlocks: expect.any(Array),
          contentTags: ['top picks', 'featured'],
        }),
      );
      expect(liveResult.beehiivDraft?.status).toBe('draft');
      expect(execGdocs).toHaveBeenNthCalledWith(1, [
        'mutate',
        'import-md',
        draftFile,
        '--title',
        'EZ Vibes Weekly Top Picks',
        '--update',
        'gdoc_456',
      ]);
      expect(execGdocs).toHaveBeenNthCalledWith(2, [
        'mutate',
        'share',
        'gdoc_456',
        '--email',
        CAMILLE_EMAIL,
        '--role',
        'writer',
      ]);
      expect(liveResult.sharedWith).toEqual([CAMILLE_EMAIL]);

      // Default behavior: do NOT share with Camille unless shareWithCamille is explicitly true
      const execGdocsNoShare = jest
        .fn()
        .mockReturnValueOnce(JSON.stringify({ documentId: 'gdoc_789' }));
      const defaultResult = await runNewsletterSync(
        {
          draftPath: draftFile,
          dryRun: false,
          skipBeehiiv: true,
          skipGdocs: false,
        },
        { execGdocs: execGdocsNoShare },
      );
      expect(execGdocsNoShare).toHaveBeenCalledTimes(1);
      expect(defaultResult.sharedWith).toEqual([]);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('compiles Top Picks into a single cohesive HTML block without paragraph raw HTML', () => {
    const compiled = compileNewsletterDraft(
      [
        '# EZ Vibes Monthly Top Picks',
        '**Evan Bonertz & Camille Tate**',
        '',
        '### Top Picks: December 2026',
        '### Tuesday, December 1',
        '[Story of the Year, Silverstein](https://ritzraleigh.com)',
        'The Ritz – Raleigh, NC • Doors 6:00 PM / Show 7:00 PM',
        '*The Vibe:* Anthemic post-hardcore energy.',
      ].join('\n'),
    );

    expect(compiled.lint.valid).toBe(true);
    expect(compiled.metadata.hasTopPicksBlock).toBe(true);
    expect(compiled.blocks.filter((b) => b.type === 'paragraph')).toHaveLength(
      0,
    );
  });

  it('normalizes and lints **_The Vibe:_** syntax with trailing italic emphasis markers', () => {
    const input = [
      '[**Dr. Bacon**](https://tickets.example.com/dr-bacon), Big Fur',
      '**The Pour House Music Hall** – Raleigh, NC',
      '**_The Vibe:_** _Brass-heavy Raleigh funk grooves all night. (Doors 7:00 PM / Show 8:00 PM)_',
    ].join('\n');

    expect(lintShowtimeSyntax(input)).toHaveLength(1);

    const normalized = normalizeDraftShowtimes(input);
    expect(normalized).toContain(
      '**The Pour House Music Hall** – Raleigh, NC • Doors 7:00 PM / Show 8:00 PM',
    );
    expect(normalized).toContain(
      '**_The Vibe:_** _Brass-heavy Raleigh funk grooves all night._',
    );
    expect(lintShowtimeSyntax(normalized)).toEqual([]);
  });

  it('lintEditorialBenchmark catches w/, with, bold ALL CAPS dates, multi-sentence/overlong **_The Vibe:_**, and bold generic polls while avoiding URL false positives', () => {
    const draft = [
      '# EZ Vibes Weekly Top Picks',
      '',
      '## Featured Show',
      '**Dr. Bacon - Spring Raleigh Heater**',
      'Friday, April 24 • The Pour House – Raleigh, NC • Doors 7:00 PM / Show 8:00 PM',
      '`[INSERT POSTER/PHOTO PLACEHOLDER HERE]`',
      'Tight brass-fueled grooves from Asheville return to Raleigh for a packed room.',
      '',
      '## Weekly Community Poll',
      '**How was your week?**',
      '- Great',
      '- Needs more funk',
      '',
      '## Top Picks Schedule',
      '**FRIDAY, APRIL 24**',
      '[**The Elovaters**](https://tickets.example.com/elovaters) w/ Wax & DJ Hoppa',
      '**The Ritz** – Raleigh, NC • Doors 6:30 PM / Show 7:30 PM',
      '**_The Vibe:_** _Coastal reggae heater with heavy basslines. Bring your whole crew early to catch every single groove all night long in downtown Raleigh tonight!_',
      '',
      '### Saturday, April 25',
      '[**Big Fur**](#) with Local Opener',
      '**Cat’s Cradle** – Carrboro, NC • Doors 7:00 PM / Show 8:00 PM',
      '**_The Vibe:_** _Dr. Bacon alum brings tight Triangle funk grooves to Carrboro._',
      '',
      '### Sunday, April 26',
      '[**Fruit Bats**](https://example.com/shows/with-sarah-klang), Sarah Klang',
      '**Haw River Ballroom** – Saxapahaw, NC • Doors 7:00 PM / Show 8:00 PM',
      '**_The Vibe:_** _Warm indie folk harmonies along the Haw River._',
    ].join('\n');

    const warnings = lintEditorialBenchmark(draft);

    // Bold ALL CAPS date header caught
    expect(warnings.some((w) => w.includes('FRIDAY, APRIL 24'))).toBe(true);
    // "w/ " caught
    expect(
      warnings.filter((w) => w.includes('uses "w/" or "with"')),
    ).toHaveLength(2);
    // URL containing "with" did NOT trigger a 3rd warning
    expect(warnings.some((w) => w.includes('with-sarah-klang'))).toBe(false);
    // Overlong **_The Vibe:_** (>22 words) AND multi-sentence (>1 sentence) caught
    expect(warnings.some((w) => w.includes('target 12-22 words max'))).toBe(
      true,
    );
    expect(warnings.some((w) => w.includes('has 2 sentences'))).toBe(true);
    // Generic bold poll question caught
    expect(warnings.some((w) => w.includes('How was your week?'))).toBe(true);
    // Featured Show metadata lines excluded -> no Featured Show word count warning
    expect(warnings.some((w) => w.includes('"Featured Show"'))).toBe(false);
  });

  it('recognizes H2 headings and bold poll questions in compileNewsletterDraft', () => {
    const compiled = compileNewsletterDraft(
      [
        '# EZ Vibes Weekly Top Picks',
        '**Evan Bonertz & Camille Tate**',
        '',
        '## Featured Show',
        'Dr. Bacon returns to Raleigh.',
        '',
        '## Weekly Community Poll',
        '**Which NC show are you hitting this week?**',
        '- Dr. Bacon at Pour House',
        '- Yarn at Lincoln Theatre',
        '',
        '## Top Picks Schedule',
        '### Friday, April 24',
        '[**Dr. Bacon**](https://tickets.example.com/dr-bacon)',
        '**The Pour House** – Raleigh, NC • Doors 7:00 PM / Show 8:00 PM',
        '**_The Vibe:_** _Brass-heavy Raleigh funk._',
      ].join('\n'),
    );

    expect(compiled.lint.valid).toBe(true);
    expect(compiled.metadata.hasTopPicksBlock).toBe(true);
    const pollBlock = compiled.blocks.find((b) => b.type === 'poll');
    expect(pollBlock).toEqual({
      type: 'poll',
      question: 'Which NC show are you hitting this week?',
      options: ['Dr. Bacon at Pour House', 'Yarn at Lincoln Theatre'],
    });
  });

  it('strips leading conversational LLM preambles, HTML Snippet labels, and fenced wrappers while preserving canonical newsletter sections (#279)', () => {
    const rawWithPreambleAndWrappers = [
      'Here is the drafted weekly live music newsletter for December 29, 2026 – January 5, 2027.',
      '',
      'HTML Snippet',
      '```markdown',
      '# EZ Vibes Weekly Top Picks: Dec 29 – Jan 5',
      '**Evan Bonertz & Camille Tate**',
      '',
      '## The EZ Vibes Update',
      'Ring in the New Year across Raleigh, Durham, and Asheville with stacked local heaters.',
      '',
      '## Top Picks Schedule',
      '### Tuesday, December 29',
      '[**Dr. Bacon**](https://tickets.example.com/dr-bacon)',
      '**The Pour House** – Raleigh, NC • Doors 7:00 PM / Show 8:00 PM',
      '**_The Vibe:_** _Brass-heavy Raleigh funk to kick off New Year week._',
      '```',
    ].join('\n');

    const sanitized = sanitizeNewsletterMarkdown(rawWithPreambleAndWrappers);
    expect(sanitized.startsWith('# EZ Vibes Weekly Top Picks')).toBe(true);
    expect(sanitized).not.toContain(
      'Here is the drafted weekly live music newsletter',
    );
    expect(sanitized).not.toContain('HTML Snippet');
    expect(sanitized).not.toContain('```');

    const compiled = compileNewsletterDraft(rawWithPreambleAndWrappers);
    expect(compiled.lint.valid).toBe(true);
    expect(compiled.title).toBe('EZ Vibes Weekly Top Picks: Dec 29 – Jan 5');
    expect(compiled.htmlContent).not.toContain('Here is the drafted');
    expect(compiled.htmlContent).not.toContain('HTML Snippet');
    expect(compiled.htmlContent).toContain('The EZ Vibes Update');
    expect(compiled.htmlContent).toContain('Dr. Bacon');
    expect(compiled.metadata.hasTopPicksBlock).toBe(true);
  });

  it('strips "Sure, here is..." and "Below is..." preambles before H2 headings without touching valid draft copy (#279)', () => {
    const rawH2Draft = [
      'Sure, here is your newsletter draft for this week:',
      'Below is the clean markdown version.',
      '**HTML Snippet:**',
      '```html',
      '## The EZ Vibes Update',
      'Big week ahead across the Triangle.',
      '',
      '## Top Picks Schedule',
      '### Friday, January 1',
      '[**Yarn**](https://tickets.example.com/yarn)',
      '**Lincoln Theatre** – Raleigh, NC • Doors 7:00 PM / Show 8:00 PM',
      '**_The Vibe:_** _Warm NC Americana to open the year._',
      '```',
      '',
      'Find a show and bring a friend,',
      'Evan Bonertz and Camille Tate from EZ Vibes',
    ].join('\n');

    const compiled = compileNewsletterDraft(rawH2Draft);
    expect(
      compiled.normalizedMarkdown.startsWith('## The EZ Vibes Update'),
    ).toBe(true);
    expect(compiled.htmlContent).not.toContain('Sure, here is');
    expect(compiled.htmlContent).not.toContain('Below is the clean');
    expect(compiled.htmlContent).not.toContain('HTML Snippet');
    expect(compiled.htmlContent).toContain(
      'Big week ahead across the Triangle.',
    );
    expect(compiled.htmlContent).toContain('Evan Bonertz and Camille Tate');
    expect(compiled.lint.valid).toBe(true);
  });

  it('preserves legitimate editorial opening lines starting with "Here\'s" while stripping meta LLM preambles (#279)', () => {
    const editorialOpeningDraft = [
      "Here's what's lighting up the Triangle this week!",
      '',
      '## Top Picks Schedule',
      '### Friday, January 1',
      '[**Dr. Bacon**](https://tickets.example.com/dr-bacon)',
      '**The Pour House** – Raleigh, NC • Doors 7:00 PM / Show 8:00 PM',
      '**_The Vibe:_** _Brass-heavy Raleigh funk._',
      '',
      'Evan Bonertz and Camille Tate',
    ].join('\n');

    const sanitizedEditorial = sanitizeNewsletterMarkdown(
      editorialOpeningDraft,
    );
    expect(sanitizedEditorial).toContain(
      "Here's what's lighting up the Triangle this week!",
    );

    const metaPreambleDraft = [
      'Here is the drafted weekly live music newsletter for December 29, 2026 – January 5, 2027.',
      '',
      '## Top Picks Schedule',
      '### Friday, January 1',
      '[**Dr. Bacon**](https://tickets.example.com/dr-bacon)',
      '**The Pour House** – Raleigh, NC • Doors 7:00 PM / Show 8:00 PM',
      '**_The Vibe:_** _Brass-heavy Raleigh funk._',
    ].join('\n');

    const sanitizedMeta = sanitizeNewsletterMarkdown(metaPreambleDraft);
    expect(sanitizedMeta.startsWith('## Top Picks Schedule')).toBe(true);
    expect(sanitizedMeta).not.toContain(
      'Here is the drafted weekly live music newsletter',
    );
  });

  it('strips leading conversational preamble even when followed by a bullet list, **Quick Hits**, or ##/### without an # H1 (#279 Stage 2)', () => {
    const bulletLeakDraft = [
      'Here is the drafted weekly newsletter for Tuesday, Jan 19, 2027 - Tuesday, Jan 26, 2027.',
      '',
      '- Toubab Krewe at Cat’s Cradle',
      '- Dead Of Winter at Bowstring Brewyard',
      '## Weekly Top Picks Schedule',
      '### Sunday, January 24',
      '[**Dead Of Winter**](https://tickets.example.com/dow)',
      '**Bowstring Brewyard Wilmington** – Wilmington, NC • Doors 6:00 PM / Show 7:00 PM',
      '**_The Vibe:_** _Winter Dead tribute grooves on the coast._',
      '',
      'Evan Bonertz and Camille Tate',
    ].join('\n');

    const sanitizedBullet = sanitizeNewsletterMarkdown(bulletLeakDraft);
    expect(sanitizedBullet.startsWith('- Toubab Krewe')).toBe(true);
    expect(sanitizedBullet).not.toContain(
      'Here is the drafted weekly newsletter',
    );

    const compiledBullet = compileNewsletterDraft(bulletLeakDraft);
    expect(compiledBullet.htmlContent).not.toContain(
      'Here is the drafted weekly newsletter',
    );
    expect(compiledBullet.metadata.hasTopPicksBlock).toBe(true);
    expect(compiledBullet.lint.valid).toBe(true);

    const quickHitsBoldDraft = [
      'Here is the drafted edition for this week:',
      '',
      '**Quick Hits**',
      '- Dead Of Winter in Wilmington',
      '',
      '### Top Picks Schedule',
      '### Sunday, January 24',
      '[**Dead Of Winter**](https://tickets.example.com/dow)',
      '**Bowstring Brewyard** – Wilmington, NC',
      '**_The Vibe:_** _Coastal jam energy._',
      '',
      'Evan Bonertz and Camille Tate',
    ].join('\n');

    const sanitizedBold = sanitizeNewsletterMarkdown(quickHitsBoldDraft);
    expect(sanitizedBold.startsWith('**Quick Hits**')).toBe(true);
    expect(sanitizedBold).not.toContain('Here is the drafted edition');

    // Legitimate unheaded editorial opener MUST still be preserved
    const legitimateOpener = [
      "Here's what's lighting up the Triangle this week!",
      '',
      '- Dead Of Winter at Bowstring Brewyard',
      '## Weekly Top Picks Schedule',
    ].join('\n');
    expect(sanitizeNewsletterMarkdown(legitimateOpener)).toContain(
      "Here's what's lighting up the Triangle this week!",
    );
  });

  it('passes allowedCatalogShows grounding on genuine formatted co-bills & abbreviated venues, and fails on fabricated sparse-window shows (#279 Stage 2)', () => {
    const genuineDraft = [
      '# EZ Vibes Weekly Top Picks: Jan 19 – Jan 26, 2027',
      '**Evan Bonertz & Camille Tate**',
      '',
      '## Top Picks Schedule',
      '### Friday, January 22',
      '[**Dr. Bacon**](https://tickets.example.com/dr-bacon), Big Fur, Local Opener',
      '**Pour House** – Raleigh, NC • Doors 7:00 PM / Show 8:00 PM',
      '**_The Vibe:_** _Brass-heavy Raleigh funk heater._',
      '',
      '### Sunday, January 24',
      '[**Dead Of Winter**](https://tickets.example.com/dow)',
      '**Bowstring Brewyard** – Wilmington, NC • Doors 6:00 PM / Show 7:00 PM',
      '**_The Vibe:_** _Coastal winter jam session._',
      '',
      'See the full NC lineup on the [EZ Vibes Concert Calendar](https://www.ezvibes.us/show-calendar).',
    ].join('\n');

    const genuineCompiled = compileNewsletterDraft(genuineDraft, {
      allowedCatalogShows: [
        {
          title: 'Dr. Bacon - Spring Raleigh Heater',
          venue: 'The Pour House Music Hall – Raleigh, NC',
          artists: 'Dr. Bacon, Big Fur',
        },
        {
          title: 'Dead Of Winter',
          venue: 'Bowstring Brewyard Wilmington',
          artists: 'Dead Of Winter',
        },
      ],
    });
    expect(genuineCompiled.lint.valid).toBe(true);
    expect(genuineCompiled.lint.errors).toEqual([]);

    // Reproduces the 2027-01-19 live Stage 2 defect: only 1 approved show (Dead Of Winter),
    // yet Firenze fabricated Toubab Krewe & Fireside Collective from EZ_VIBES_CORE_ARTISTS.
    const hallucinatedDraft = [
      '# EZ Vibes Weekly Top Picks: Jan 19 – Jan 26, 2027',
      '**Evan Bonertz & Camille Tate**',
      '',
      '## Weekly Top Picks Schedule',
      '### Friday, January 22',
      '[**Toubab Krewe**](https://example.com/toubab)',
      "**Cat's Cradle** – Carrboro, NC • Doors 7:00 PM / Show 8:00 PM",
      '**_The Vibe:_** _West African desert rock meets Asheville jam._',
      '',
      '### Saturday, January 23',
      '[**Fireside Collective**](https://example.com/fireside)',
      '**The Pour House** – Raleigh, NC • Doors 7:00 PM / Show 8:00 PM',
      '**_The Vibe:_** _Progressive NC bluegrass heater._',
      '',
      '### Sunday, January 24',
      '[**Dead Of Winter**](https://tickets.example.com/dow)',
      '**Bowstring Brewyard Wilmington** – Wilmington, NC • Doors 6:00 PM / Show 7:00 PM',
      '**_The Vibe:_** _Coastal winter jam session._',
    ].join('\n');

    const hallucinatedCompiled = compileNewsletterDraft(hallucinatedDraft, {
      allowedCatalogShows: [
        {
          title: 'Dead Of Winter',
          venue: 'Bowstring Brewyard Wilmington',
          artists: 'Dead Of Winter',
        },
      ],
    });
    expect(hallucinatedCompiled.lint.valid).toBe(false);
    expect(hallucinatedCompiled.lint.errors).toHaveLength(2);
    expect(hallucinatedCompiled.lint.errors[0]).toContain(
      'Ungrounded show in Top Picks Schedule: "Toubab Krewe" does not match any approved catalog concert for this window',
    );
    expect(hallucinatedCompiled.lint.errors[1]).toContain(
      'Ungrounded show in Top Picks Schedule: "Fireside Collective" does not match any approved catalog concert for this window',
    );

    // Backwards-compatible: omitting allowedCatalogShows does not fail grounding
    const withoutGrounding = compileNewsletterDraft(hallucinatedDraft);
    expect(withoutGrounding.lint.valid).toBe(true);
  });

  it('compiles 100% native Beehiiv v2 blocks with **[Text](url)** links, no HTML blocks, no \\n collapse, and no italics in Top Picks', () => {
    const segments = parseInlineMarkdownToBeehiivFormattedText(
      'Check **[Pink Talking Fish](https://etix.com/ptf)** and [**Yarn**](https://lincolntheatre.com/yarn).',
    );
    expect(segments.some((s) => s.text.includes('['))).toBe(false);
    expect(
      segments.find((s) => s.text === 'Pink Talking Fish')?.link?.href,
    ).toBe('https://etix.com/ptf');
    expect(segments.find((s) => s.text === 'Yarn')?.link?.href).toBe(
      'https://lincolntheatre.com/yarn',
    );

    const nativeBlocks = compileToNativeBeehiivBlocks(
      [
        '# EZ Vibes Monthly Top Picks: January 2027',
        '**Evan Bonertz & Camille Tate • EZ Vibes**',
        '',
        '### Quick Hits',
        '👑 **EZ Vibes Update:** Happy 2027!',
        '🎸 **Featured Show:** **String Cheese Incident** at DPAC',
        '',
        '---',
        '',
        '### Featured Show',
        '**The String Cheese Incident**',
        'Wednesday, Jan 20 – DPAC – Durham, NC',
        '[Get Tix](https://www.dpacnc.com/events)',
        '',
        '---',
        '',
        '### Top Picks: January 2027',
        '### Wednesday, January 20',
        '[**The String Cheese Incident**](https://www.dpacnc.com/events) **(FEATURED!)**',
        '**DPAC** – Durham, NC • Show 7:15 PM',
        '**The Vibe:** Genre-bending bluegrass, funk, and psychedelic jams.',
      ].join('\n'),
    );

    expect(nativeBlocks.some((b) => b.type === 'html')).toBe(false);
    expect(
      nativeBlocks.some(
        (b) =>
          b.type === 'button' &&
          (b as any).href === 'https://www.dpacnc.com/events',
      ),
    ).toBe(true);

    const paragraphBlocks = nativeBlocks.filter((b) => b.type === 'paragraph');
    for (const p of paragraphBlocks) {
      const segs = (p as any).formattedText || [];
      expect(segs.some((s: any) => String(s.text).includes('\n'))).toBe(false);
    }

    const sciArtistBlock = paragraphBlocks.find((p) =>
      ((p as any).formattedText || []).some(
        (s: any) => s.text === 'The String Cheese Incident' && s.link,
      ),
    );
    const sciSeg = ((sciArtistBlock as any)?.formattedText || []).find(
      (s: any) => s.text === 'The String Cheese Incident',
    );
    expect(sciSeg?.styling).toEqual(['bold']);

    const vibeBlock = paragraphBlocks.find((p) =>
      ((p as any).formattedText || []).some(
        (s: any) => s.text === 'The Vibe: ',
      ),
    );
    const vibeTextSeg = ((vibeBlock as any)?.formattedText || []).find(
      (s: any) => String(s.text).includes('Genre-bending'),
    );
    expect(vibeTextSeg?.styling).toBeUndefined();
  });

  it('splits a Monthly Top Picks draft into pre-seeded Tuesday-Sunday weekly drafts with non-italic The Vibe copy', () => {
    const monthlySample = [
      '# EZ Vibes Monthly Top Picks: January 2027',
      '**Evan Bonertz & Camille Tate • EZ Vibes**',
      '',
      '### Top Picks: January 2027 (Jan 6 – Jan 31)',
      '',
      '### Friday, January 8',
      '[**Donna the Buffalo**](https://neighborhoodtheatre.com/event/donna-the-buffalo/)',
      '**Neighborhood Theatre** – Charlotte, NC • Doors 7:00 PM / Show 8:00 PM',
      '*The Vibe:* Roots-rock and zydeco grooves.',
      '',
      '### Wednesday, January 20',
      '[**The String Cheese Incident**](https://www.dpacnc.com/events) **(FEATURED!)**',
      '**DPAC** – Durham, NC • Show 7:15 PM',
      '*The Vibe:* Genre-bending bluegrass and psychedelic jams.',
    ].join('\n');

    const weeks = splitMonthlyDraftIntoWeeklyDrafts(monthlySample);
    expect(weeks).toHaveLength(2);
    expect(weeks[0].weekStartIso).toBe('2027-01-05');
    expect(weeks[0].suggestedFilename).toBe('weekly_top_picks_2027-01-05.md');
    expect(weeks[0].showCount).toBe(1);
    expect(weeks[0].markdown).toContain(
      '**The Vibe:** Roots-rock and zydeco grooves.',
    );

    expect(weeks[1].weekStartIso).toBe('2027-01-19');
    expect(weeks[1].featuredCandidate).toBe('The String Cheese Incident');
    expect(compileNewsletterDraft(weeks[1].markdown).lint.valid).toBe(true);
  });
});
