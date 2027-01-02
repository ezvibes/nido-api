import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  compileNewsletterDraft,
  splitMonthlyDraftIntoWeeklyDrafts,
} from '../src/newsletter/newsletter-draft-compiler.util';

function parseArgs(argv: string[], cwd = process.cwd()) {
  let draftPath = '';
  let outDir = path.resolve(cwd, 'drafts');
  let dryRun = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--draft' && argv[i + 1]) {
      draftPath = path.resolve(cwd, argv[++i]);
    } else if (arg === '--out-dir' && argv[i + 1]) {
      outDir = path.resolve(cwd, argv[++i]);
    } else if (arg === '--dry-run') {
      dryRun = true;
    }
  }

  if (!draftPath) {
    throw new Error(
      'Missing --draft <monthly.md>. Usage: npm run newsletter:plan-month -- --draft drafts/january_top_picks_2027.md [--out-dir drafts] [--dry-run]',
    );
  }

  return { draftPath, outDir, dryRun };
}

function main() {
  const { draftPath, outDir, dryRun } = parseArgs(process.argv.slice(2));
  const monthlyMd = fs.readFileSync(draftPath, 'utf8');
  const plannedWeeks = splitMonthlyDraftIntoWeeklyDrafts(monthlyMd);

  if (!dryRun) {
    fs.mkdirSync(outDir, { recursive: true });
  }

  const summary = plannedWeeks.map((week) => {
    const outputPath = path.join(outDir, week.suggestedFilename);
    const compiled = compileNewsletterDraft(week.markdown);
    if (!dryRun) {
      fs.writeFileSync(outputPath, `${week.markdown}\n`, 'utf8');
    }
    return {
      dateRangeLabel: week.dateRangeLabel,
      file: outputPath,
      showCount: week.showCount,
      featuredCandidate: week.featuredCandidate,
      lintValid: compiled.lint.valid,
      nativeBlockCount: compiled.nativeBlocks.length,
    };
  });

  console.log(
    JSON.stringify(
      {
        mode: dryRun ? 'dry-run' : 'written',
        source: draftPath,
        weeksGenerated: summary.length,
        weeks: summary,
      },
      null,
      2,
    ),
  );
}

if (require.main === module) {
  main();
}
