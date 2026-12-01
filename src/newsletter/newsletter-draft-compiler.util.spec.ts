import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  compileNewsletterDraft,
  formatShowtimeSegment,
  normalizeDraftShowtimes,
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
});
