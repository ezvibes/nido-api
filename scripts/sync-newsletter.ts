import 'reflect-metadata';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as dotenv from 'dotenv';
import { ConfigService } from '@nestjs/config';
import {
  BeehiivDraftResponse,
  BeehiivService,
} from '../src/newsletter/beehiiv.service';
import {
  CompiledNewsletterDraft,
  compileNewsletterDraft,
} from '../src/newsletter/newsletter-draft-compiler.util';

export const CAMILLE_EMAIL = 'cltate1995@gmail.com';

export interface SyncNewsletterCliOptions {
  draftPath: string;
  updateDocId?: string;
  title?: string;
  dryRun: boolean;
  skipBeehiiv: boolean;
  skipGdocs: boolean;
  shareWithCamille?: boolean;
}

export interface SyncNewsletterResult {
  compiled: CompiledNewsletterDraft;
  beehiivDraft?: BeehiivDraftResponse;
  googleDocId?: string;
  sharedWith?: string[];
  dryRun: boolean;
}

export function parseSyncArgs(
  argv: string[],
  cwd: string = process.cwd(),
): SyncNewsletterCliOptions {
  let draftPath = '';
  let updateDocId: string | undefined;
  let title: string | undefined;
  let dryRun = false;
  let skipBeehiiv = false;
  let skipGdocs = false;
  let shareWithCamille = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--draft' && argv[i + 1]) {
      draftPath = path.resolve(cwd, argv[++i]);
    } else if (arg === '--update-doc' && argv[i + 1]) {
      updateDocId = argv[++i];
    } else if (arg === '--title' && argv[i + 1]) {
      title = argv[++i];
    } else if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--skip-beehiiv') {
      skipBeehiiv = true;
    } else if (arg === '--skip-gdocs') {
      skipGdocs = true;
    } else if (arg === '--share-camille') {
      shareWithCamille = true;
    }
  }

  if (!draftPath) {
    throw new Error(
      'Missing required --draft <path> argument. Usage: npm run newsletter:sync -- --draft <path> [--update-doc <id>] [--dry-run] [--share-camille]',
    );
  }

  return {
    draftPath,
    updateDocId,
    title,
    dryRun,
    skipBeehiiv,
    skipGdocs,
    shareWithCamille,
  };
}

export function extractDocIdFromGdocsOutput(
  output: string,
): string | undefined {
  const trimmed = output.trim();
  if (!trimmed) return undefined;

  try {
    const parsed = JSON.parse(trimmed);
    const candidate =
      parsed?.documentId || parsed?.docId || parsed?.id || parsed?.data?.id;
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim();
    }
  } catch {
    // Fallback to regex matching for plain-text CLI output
  }

  const urlMatch = trimmed.match(/\/document\/d\/([a-zA-Z0-9_-]+)/);
  if (urlMatch) return urlMatch[1];

  const idMatch = trimmed.match(/(?:id|documentId)\s*[:=]\s*([a-zA-Z0-9_-]+)/i);
  if (idMatch) return idMatch[1];

  return undefined;
}

export async function runNewsletterSync(
  options: SyncNewsletterCliOptions,
  deps?: {
    beehiivService?: BeehiivService;
    execGdocs?: (args: string[]) => string;
  },
): Promise<SyncNewsletterResult> {
  if (!fs.existsSync(options.draftPath)) {
    throw new Error(`Draft file not found: ${options.draftPath}`);
  }

  const rawMarkdown = fs.readFileSync(options.draftPath, 'utf8');
  const compiled = compileNewsletterDraft(rawMarkdown, {
    title: options.title,
  });

  if (!compiled.lint.valid) {
    throw new Error(
      `Pre-flight newsletter lint failed:\n- ${compiled.lint.errors.join('\n- ')}`,
    );
  }

  if (options.dryRun) {
    return {
      compiled,
      googleDocId: options.updateDocId,
      sharedWith: options.shareWithCamille ? [CAMILLE_EMAIL] : [],
      dryRun: true,
    };
  }

  let beehiivDraft: BeehiivDraftResponse | undefined;
  if (!options.skipBeehiiv) {
    const configService = {
      get: (key: string) => process.env[key],
    } as unknown as ConfigService;
    const beehiivService =
      deps?.beehiivService ?? new BeehiivService(configService);

    beehiivDraft = await beehiivService.createDraftFromHtml({
      title: compiled.title,
      htmlContent: compiled.htmlContent,
      blocks: compiled.blocks,
      nativeBlocks: compiled.nativeBlocks,
      contentTags: ['top picks', 'featured'],
    });
  }

  let googleDocId = options.updateDocId;
  const sharedWith: string[] = [];

  if (!options.skipGdocs) {
    const execGdocs =
      deps?.execGdocs ??
      ((args: string[]) => execFileSync('gdocs', args, { encoding: 'utf8' }));

    const importArgs = [
      'mutate',
      'import-md',
      options.draftPath,
      '--title',
      compiled.title,
    ];
    if (options.updateDocId) {
      importArgs.push('--update', options.updateDocId);
    }

    const importOutput = execGdocs(importArgs);
    googleDocId =
      extractDocIdFromGdocsOutput(importOutput) || options.updateDocId;

    if (googleDocId && options.shareWithCamille) {
      execGdocs([
        'mutate',
        'share',
        googleDocId,
        '--email',
        CAMILLE_EMAIL,
        '--role',
        'writer',
      ]);
      sharedWith.push(CAMILLE_EMAIL);
    }
  }

  return {
    compiled,
    beehiivDraft,
    googleDocId,
    sharedWith,
    dryRun: false,
  };
}

async function main() {
  dotenv.config({ path: path.resolve(__dirname, '../.env') });

  const options = parseSyncArgs(process.argv.slice(2));
  const result = await runNewsletterSync(options);

  const blockCounts = result.compiled.nativeBlocks.reduce<
    Record<string, number>
  >((acc, block) => {
    const type = String(block.type || 'unknown');
    acc[type] = (acc[type] || 0) + 1;
    return acc;
  }, {});

  console.log(
    JSON.stringify(
      {
        mode: result.dryRun ? 'dry-run' : 'live-sync',
        title: result.compiled.title,
        authors: result.compiled.metadata.authors,
        hasTopPicksBlock: result.compiled.metadata.hasTopPicksBlock,
        blockCounts,
        lint: result.compiled.lint,
        beehiivDraft: result.beehiivDraft
          ? {
              id: result.beehiivDraft.id,
              status: result.beehiivDraft.status,
              web_url: result.beehiivDraft.web_url,
            }
          : undefined,
        googleDocId: result.googleDocId,
        sharedWith: result.sharedWith,
      },
      null,
      2,
    ),
  );
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`[newsletter:sync] ${err.message}`);
    process.exit(1);
  });
}
