import { createHash } from 'node:crypto';
import {
  Injectable,
  Logger,
  InternalServerErrorException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface BeehiivDraftParams {
  signal?: AbortSignal;
  title: string;
  htmlContent: string;
  blocks?: Array<Record<string, any>>;
  /**
   * 100% native click-to-edit Beehiiv v2 blocks (`heading`, `paragraph.formattedText`, `button`, `section`, `content_break`).
   * When supplied, `body_content` and `post_template_id` are omitted so Beehiiv renders pure editable blocks.
   */
  nativeBlocks?: Array<Record<string, any>>;
  contentTags?: string[];
  slug?: string;
  postTemplateId?: string;
  publicationId?: string;
  subjectLine?: string;
  previewText?: string;
  subtitle?: string;
  authors?: string[];
}

export interface BeehiivDraftResponse {
  id: string;
  title: string;
  subtitle?: string | null;
  subject_line?: string | null;
  preview_text?: string | null;
  status: string;
  web_url?: string;
  edit_url?: string;
  created?: number | string;
  created_at?: number | string;
  updated_at?: number | string;
  content?: {
    free?: {
      web?: string;
      email?: string;
      rss?: string;
    };
  };
}

export interface UpsertSundayDraftParams extends BeehiivDraftParams {
  createAttemptedAt?: Date | null;
  beforeCreate?: () => Promise<void>;
  beforeWrite?: () => Promise<void>;
  windowKey: string;
  existingPostId?: string | null;
  draftStagedAt?: Date | string | null;
  lastStagedContentHash?: string | null;
  lastStagedRemoteContentHash?: string | null;
  forceOverwrite?: boolean;
}

export interface UpsertSundayDraftResult {
  action:
    | 'created'
    | 'updated'
    | 'conflict_external_edit'
    | 'refused_confirmed';
  conflict: boolean;
  refusedConfirmed: boolean;
  postId: string | null;
  post?: BeehiivDraftResponse;
  contentHash: string;
  remoteContentHash?: string | null;
  stagedAt?: string | null;
  externalUpdatedAt?: string | null;
  message: string;
}

/**
 * @deprecated Retained only for historical reference (Issue #279).
 * `Top Picks Master Template` contains stale April 2026 show blocks that Beehiiv prepends
 * ahead of `body_content`. `createDraftFromHtml` no longer defaults to this template ID;
 * pass `params.postTemplateId` or configure `BEEHIIV_POST_TEMPLATE_ID` explicitly when using
 * a verified blank delivery shell.
 */
export const DEFAULT_BEEHIIV_POST_TEMPLATE_ID =
  'post_template_8ab6a846-90c0-4a8a-8445-713dc8174a18';

export interface BeehiivLinkClick {
  url: string;
  clicks: number;
  unique_clicks: number;
}

export type BeehiivStatMetric = number | 'unavailable';

export interface BeehiivPostStats {
  id: string;
  recipients_count?: BeehiivStatMetric;
  open_rate?: BeehiivStatMetric;
  click_rate?: BeehiivStatMetric;
  total_clicks?: BeehiivStatMetric;
  unique_clicks?: BeehiivStatMetric;
  unsubscribes?: BeehiivStatMetric;
  links?: BeehiivLinkClick[];
}

export interface BeehiivListPostsParams {
  signal?: AbortSignal;
  status?: 'draft' | 'confirmed' | 'archived' | 'all';
  limit?: number;
  orderBy?: 'created' | 'publish_date' | 'displayed_date';
  direction?: 'asc' | 'desc';
  publicationId?: string;
}

export interface BeehiivPostDetails {
  id: string;
  title: string;
  subtitle?: string | null;
  subject_line?: string | null;
  preview_text?: string | null;
  status: string;
  web_url?: string;
  created?: number | string;
  publish_date?: number;
  updated_at?: number | string;
  content?: {
    free?: {
      web?: string;
      email?: string;
      rss?: string;
    };
  };
  stats?: BeehiivPostStats;
}

export interface BeehiivSubscriptionResponse {
  subscribed: boolean;
  status: string;
  subscriptionId: string;
}

@Injectable()
export class BeehiivService {
  private readonly logger = new Logger(BeehiivService.name);
  private readbackRetryDelaysMs: number[] = [250, 500];

  constructor(private readonly configService: ConfigService) {}

  /**
   * Test hook to override readback retry delays without wall-clock sleeps.
   */
  setReadbackRetryDelaysMsForTesting(delaysMs: number[]): void {
    this.readbackRetryDelaysMs = delaysMs;
  }

  /**
   * Pushes generated HTML newsletter content to Beehiiv API v2 as a draft.
   * Only attaches `post_template_id` when explicitly passed or configured via `BEEHIIV_POST_TEMPLATE_ID`.
   */
  async createDraftFromHtml(
    params: BeehiivDraftParams,
  ): Promise<BeehiivDraftResponse> {
    const apiKey = this.configService.get<string>('BEEHIIV_API_KEY')?.trim();
    if (!apiKey) {
      throw new InternalServerErrorException(
        'BEEHIIV_API_KEY is not configured in the application environment.',
      );
    }

    const publicationId =
      params.publicationId ||
      this.configService.get<string>('BEEHIIV_PUBLICATION_ID')?.trim();
    if (!publicationId) {
      throw new InternalServerErrorException(
        'BEEHIIV_PUBLICATION_ID is not configured in environment or params.',
      );
    }

    const postTemplateId =
      params.postTemplateId?.trim() ||
      this.configService.get<string>('BEEHIIV_POST_TEMPLATE_ID')?.trim() ||
      undefined;

    const endpoint = `https://api.beehiiv.com/v2/publications/${encodeURIComponent(publicationId)}/posts`;

    const payload: Record<string, any> = {
      title: params.title,
      status: 'draft',
    };

    const usePureNativeBlocks =
      Array.isArray(params.nativeBlocks) && params.nativeBlocks.length > 0;

    // Beehiiv API v2 forbids sending both `body_content` and `blocks` in the same request.
    if (usePureNativeBlocks) {
      payload.blocks = params.nativeBlocks;
      payload.content_tags =
        params.contentTags && params.contentTags.length > 0
          ? params.contentTags
          : ['top picks', 'featured'];
      if (params.slug) {
        payload.web_settings = { slug: params.slug };
      }
    } else if (params.htmlContent && params.htmlContent.trim().length > 0) {
      payload.body_content = params.htmlContent;
    } else if (params.blocks && params.blocks.length > 0) {
      payload.blocks = params.blocks;
    } else {
      payload.body_content = params.htmlContent ?? '';
    }

    if (!usePureNativeBlocks && postTemplateId) {
      payload.post_template_id = postTemplateId;
    }
    if (params.subtitle) {
      payload.subtitle = params.subtitle;
    }
    if (params.authors && params.authors.length > 0) {
      payload.authors = params.authors;
    }
    if (params.subjectLine || params.previewText) {
      payload.email_settings = {
        ...(params.subjectLine
          ? { email_subject_line: params.subjectLine }
          : {}),
        ...(params.previewText
          ? { email_preview_text: params.previewText }
          : {}),
      };
    }

    this.logger.log(
      `Pushing newsletter draft "${params.title}" to Beehiiv publication ${publicationId}...`,
    );

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        signal: params.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const errorText = await response.text();
        this.logger.error(
          `Beehiiv API returned error status ${response.status}: ${errorText}`,
        );
        throw new InternalServerErrorException(
          `Beehiiv API error (${response.status}): ${errorText}`,
        );
      }

      const responseData = await response.json();
      const draftData = responseData.data || responseData;

      this.logger.log(
        `Successfully created Beehiiv draft post ID: ${draftData.id}`,
      );

      const rawPostUuid = String(draftData.id || '').replace(/^post_/, '');

      return {
        id: draftData.id,
        title: draftData.title,
        subtitle: draftData.subtitle,
        ...(draftData.subject_line !== undefined
          ? { subject_line: draftData.subject_line }
          : {}),
        ...(draftData.preview_text !== undefined
          ? { preview_text: draftData.preview_text }
          : {}),
        status: draftData.status,
        web_url: draftData.web_url,
        edit_url: `https://app.beehiiv.com/posts/${encodeURIComponent(rawPostUuid)}/edit`,
        ...(draftData.created !== undefined
          ? { created: draftData.created }
          : {}),
        created_at: draftData.created_at ?? draftData.created,
        ...(draftData.updated_at !== undefined
          ? { updated_at: draftData.updated_at }
          : {}),
        ...(draftData.content !== undefined
          ? { content: draftData.content }
          : {}),
      };
    } catch (err) {
      if (err instanceof InternalServerErrorException) {
        throw err;
      }
      this.logger.error(
        `Failed to push draft to Beehiiv: ${err.message}`,
        err.stack,
      );
      throw new InternalServerErrorException(
        `Beehiiv draft creation failed: ${err.message}`,
      );
    }
  }

  /**
   * Updates an existing Beehiiv draft post via PATCH.
   * Intentionally omits `status` because Beehiiv API v2 rejects `status: 'draft'` on PATCH
   * ("Invalid status transition: only 'confirmed' is supported") for posts that are already drafts.
   * Overrides template-inherited subject_line and preview_text when provided.
   */
  async updateDraft(
    postId: string,
    params: BeehiivDraftParams,
  ): Promise<BeehiivDraftResponse> {
    const { apiKey, pubId } = this.requireCredentials(params.publicationId);
    const endpoint = `https://api.beehiiv.com/v2/publications/${encodeURIComponent(pubId)}/posts/${encodeURIComponent(postId)}`;

    const payload: Record<string, any> = {
      title: params.title,
    };

    // Beehiiv API v2 forbids sending both `body_content` and `blocks` in the same request.
    if (params.htmlContent && params.htmlContent.trim().length > 0) {
      payload.body_content = params.htmlContent;
    } else if (params.blocks && params.blocks.length > 0) {
      payload.blocks = params.blocks;
    } else {
      payload.body_content = params.htmlContent ?? '';
    }

    if (params.subtitle) {
      payload.subtitle = params.subtitle;
    }
    if (params.authors && params.authors.length > 0) {
      payload.authors = params.authors;
    }
    if (params.subjectLine || params.previewText) {
      payload.email_settings = {
        ...(params.subjectLine
          ? { email_subject_line: params.subjectLine }
          : {}),
        ...(params.previewText
          ? { email_preview_text: params.previewText }
          : {}),
      };
    }

    this.logger.log(
      `Updating Beehiiv draft post ${postId} ("${params.title}") in publication ${pubId}...`,
    );

    try {
      const response = await fetch(endpoint, {
        method: 'PATCH',
        signal: params.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        const errorText = await response.text();
        this.logger.error(
          `Beehiiv updateDraft API returned error status ${response.status}: ${errorText}`,
        );
        throw new InternalServerErrorException(
          `Beehiiv updateDraft error (${response.status}): ${errorText}`,
        );
      }

      const responseData = await response.json();
      const draftData = responseData.data || responseData;
      const resolvedId = draftData.id || postId;
      const rawPostUuid = String(resolvedId).replace(/^post_/, '');

      return {
        id: resolvedId,
        title: draftData.title || params.title,
        subtitle: draftData.subtitle,
        ...(draftData.subject_line !== undefined
          ? { subject_line: draftData.subject_line }
          : {}),
        ...(draftData.preview_text !== undefined
          ? { preview_text: draftData.preview_text }
          : {}),
        status: draftData.status || 'draft',
        web_url: draftData.web_url,
        edit_url: `https://app.beehiiv.com/posts/${encodeURIComponent(rawPostUuid)}/edit`,
        ...(draftData.created !== undefined
          ? { created: draftData.created }
          : {}),
        created_at: draftData.created_at ?? draftData.created,
        ...(draftData.updated_at !== undefined
          ? { updated_at: draftData.updated_at }
          : {}),
        ...(draftData.content !== undefined
          ? { content: draftData.content }
          : {}),
      };
    } catch (err) {
      if (err instanceof InternalServerErrorException) {
        throw err;
      }
      this.logger.error(
        `Failed to update draft ${postId} on Beehiiv: ${err.message}`,
        err.stack,
      );
      throw new InternalServerErrorException(
        `Beehiiv draft update failed: ${err.message}`,
      );
    }
  }

  /**
   * Idempotent Sunday/Monday draft upsert keyed by windowKey + existingPostId:
   * - POST once when existingPostId is absent (status: 'draft')
   * - Inspect existing post before PATCH:
   *   1. Refuses to mutate confirmed/published posts (never auto-publishes or overwrites sent issues)
   *   2. External Edit Guard: if edited externally in Beehiiv since draftStagedAt (or content hash diverges),
   *      refuses silent overwrite unless forceOverwrite === true.
   */
  async upsertSundayDraft(
    params: UpsertSundayDraftParams,
  ): Promise<UpsertSundayDraftResult> {
    params.signal?.throwIfAborted();
    const contentHash = this.computeContentHash(params.htmlContent);
    let existingPostId = params.existingPostId?.trim() || null;

    // Duplicate draft recovery: if no local beehiivPostId is recorded yet, check Beehiiv
    // for an existing [SUNDAY DRAFT] with the exact same title before issuing POST.
    if (!existingPostId && params.title.startsWith('[SUNDAY DRAFT]')) {
      try {
        const drafts = await this.listPosts({
          status: 'draft',
          limit: 25,
          publicationId: params.publicationId,
          signal: params.signal,
        });
        const matched = drafts.find(
          (post) => post.status === 'draft' && post.title === params.title,
        );
        if (matched?.id) {
          this.logger.warn(
            `Recovered existing Beehiiv [SUNDAY DRAFT] ${matched.id} matching title "${params.title}" for window ${params.windowKey}; routing to edit-guarded PATCH.`,
          );
          existingPostId = matched.id;
        }
      } catch (err) {
        // An unavailable recovery read is not evidence that no remote draft exists.
        throw new ServiceUnavailableException(
          `Cannot safely recover Beehiiv draft for ${params.windowKey}; retry after the recovery lookup succeeds.`,
        );
      }
    }

    params.signal?.throwIfAborted();
    if (!existingPostId) {
      if (params.createAttemptedAt) {
        throw new ServiceUnavailableException(
          `A previous Beehiiv creation attempt for ${params.windowKey} has an unknown outcome. Recover/link the existing post before retrying; no second POST was sent.`,
        );
      }
      await params.beforeCreate?.();
      await params.beforeWrite?.();
      params.signal?.throwIfAborted();
      const created = await this.createDraftFromHtml(params);
      const baseline = await this.captureRemoteBaseline(
        created,
        params.publicationId,
        params.signal,
      );
      return {
        action: 'created',
        conflict: false,
        refusedConfirmed: false,
        postId: created.id,
        post: created,
        contentHash,
        remoteContentHash: baseline.remoteContentHash,
        stagedAt: baseline.stagedAt,
        message: `Created Beehiiv [SUNDAY DRAFT] ${created.id} for window ${params.windowKey}.`,
      };
    }

    const existing = await this.getPost(
      existingPostId,
      params.publicationId,
      params.signal,
    );
    params.signal?.throwIfAborted();
    if (existing.status !== 'draft') {
      return {
        action: 'refused_confirmed',
        conflict: true,
        refusedConfirmed: true,
        postId: existingPostId,
        contentHash,
        message: `Refused to mutate Beehiiv post ${existingPostId} for window ${params.windowKey} because its status is "${existing.status}" (not "draft").`,
      };
    }

    const externalCheck = this.detectExternalBeehiivEdit(
      existing,
      params.draftStagedAt,
      params.lastStagedRemoteContentHash,
    );

    if (externalCheck.editedExternally && !params.forceOverwrite) {
      return {
        action: 'conflict_external_edit',
        conflict: true,
        refusedConfirmed: false,
        postId: existingPostId,
        contentHash,
        externalUpdatedAt: externalCheck.externalUpdatedAt,
        message: `Beehiiv draft ${existingPostId} appears to have been edited externally (${externalCheck.reason}). Refreshed Nido Editorial Pack only; pass forceOverwrite: true to overwrite the Beehiiv draft.`,
      };
    }

    params.signal?.throwIfAborted();
    await params.beforeWrite?.();
    params.signal?.throwIfAborted();
    const updated = await this.updateDraft(existingPostId, params);
    const baseline = await this.captureRemoteBaseline(
      updated,
      params.publicationId,
      params.signal,
    );
    return {
      action: 'updated',
      conflict: false,
      refusedConfirmed: false,
      postId: updated.id,
      post: updated,
      contentHash,
      remoteContentHash: baseline.remoteContentHash,
      stagedAt: baseline.stagedAt,
      message: `Updated Beehiiv [SUNDAY DRAFT] ${updated.id} for window ${params.windowKey}.`,
    };
  }

  computeContentHash(htmlContent: string): string {
    return createHash('sha256')
      .update(htmlContent.trim(), 'utf8')
      .digest('hex');
  }

  /**
   * Computes a canonical SHA-256 snapshot hash over Beehiiv's rendered remote body HTML
   * and editable metadata fields (`title`, `subtitle`, `subject_line`, `preview_text`).
   * Returns `null` when rendered remote body HTML is absent (never substitutes local HTML).
   */
  computeRemoteDraftSnapshotHash(
    post: Pick<
      BeehiivPostDetails,
      'title' | 'subtitle' | 'subject_line' | 'preview_text' | 'content'
    >,
  ): string | null {
    const remoteBody =
      post.content?.free?.web?.trim() ||
      post.content?.free?.email?.trim() ||
      '';
    if (!remoteBody) {
      return null;
    }
    const snapshot = {
      bodySha256: this.computeContentHash(remoteBody),
      title: (post.title || '').trim(),
      subtitle: (post.subtitle || '').trim(),
      subjectLine: (post.subject_line || '').trim(),
      previewText: (post.preview_text || '').trim(),
    };
    return createHash('sha256')
      .update(JSON.stringify(snapshot), 'utf8')
      .digest('hex');
  }

  private delayWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
    if (ms <= 0) {
      signal?.throwIfAborted();
      return Promise.resolve();
    }
    return new Promise<void>((resolve, reject) => {
      if (signal?.aborted) {
        reject(signal.reason ?? new Error('Aborted'));
        return;
      }
      const onAbort = () => {
        clearTimeout(timer);
        reject(signal?.reason ?? new Error('Aborted'));
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  private parseBeehiivTimestampMs(raw: unknown): number | null {
    if (typeof raw === 'number' && Number.isFinite(raw)) {
      return raw > 1e12 ? raw : raw * 1000;
    }
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      if (!trimmed) return null;
      if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
        const numeric = Number(trimmed);
        if (Number.isFinite(numeric)) {
          return numeric > 1e12 ? numeric : numeric * 1000;
        }
      }
      const parsed = Date.parse(trimmed);
      return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
  }

  private async captureRemoteBaseline(
    post: BeehiivDraftResponse,
    publicationId?: string,
    signal?: AbortSignal,
    options?: { retryDelaysMs?: number[] },
  ): Promise<{
    remoteContentHash: string | null;
    stagedAt: string | null;
  }> {
    let effectivePost: Pick<
      BeehiivPostDetails,
      'title' | 'subtitle' | 'subject_line' | 'preview_text' | 'content'
    > = post;
    let remoteContentHash = this.computeRemoteDraftSnapshotHash(effectivePost);
    let explicitUpdatedMs = this.parseBeehiivTimestampMs(post.updated_at);
    let fallbackCreatedMs =
      this.parseBeehiivTimestampMs(post.created_at) ??
      this.parseBeehiivTimestampMs(post.created);

    if (post.id && (!remoteContentHash || explicitUpdatedMs === null)) {
      const retryDelays = options?.retryDelaysMs ?? this.readbackRetryDelaysMs;
      // Retry only while waiting for rendered remote body HTML; when body HTML is already present
      // and we only lack explicit updated_at, perform a single readback check without retrying.
      const maxAttempts = !remoteContentHash ? 1 + retryDelays.length : 1;

      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        if (attempt > 0) {
          const delayMs = retryDelays[attempt - 1] ?? 0;
          await this.delayWithAbort(delayMs, signal);
        }
        signal?.throwIfAborted();

        try {
          const readback = await this.getPost(post.id, publicationId, signal);
          effectivePost = readback;
          const readbackUpdatedMs = this.parseBeehiivTimestampMs(
            readback.updated_at,
          );
          if (readbackUpdatedMs !== null) {
            explicitUpdatedMs = readbackUpdatedMs;
          }
          if (fallbackCreatedMs === null) {
            fallbackCreatedMs = this.parseBeehiivTimestampMs(readback.created);
          }
          remoteContentHash =
            this.computeRemoteDraftSnapshotHash(effectivePost);
          if (remoteContentHash) {
            break;
          }
        } catch (err) {
          if (signal?.aborted) {
            throw err;
          }
          this.logger.debug(
            `Best-effort Beehiiv readback attempt ${attempt + 1} for ${post.id} skipped: ${err instanceof Error ? err.message : String(err)}`,
          );
          break;
        }
      }
    }

    const stagedMs = explicitUpdatedMs ?? fallbackCreatedMs;
    return {
      remoteContentHash,
      stagedAt: stagedMs !== null ? new Date(stagedMs).toISOString() : null,
    };
  }

  private detectExternalBeehiivEdit(
    existing: BeehiivPostDetails,
    draftStagedAt?: Date | string | null,
    lastStagedRemoteContentHash?: string | null,
  ): {
    editedExternally: boolean;
    externalUpdatedAt: string | null;
    reason: string;
  } {
    const CLOCK_SKEW_BUFFER_MS = 5_000;
    const updatedAtMs = this.parseBeehiivTimestampMs(existing.updated_at);
    const externalUpdatedAt =
      updatedAtMs !== null ? new Date(updatedAtMs).toISOString() : null;

    const stagedMs = draftStagedAt
      ? draftStagedAt instanceof Date
        ? draftStagedAt.getTime()
        : Date.parse(draftStagedAt)
      : NaN;
    const hasTimestampBaseline =
      updatedAtMs !== null && Number.isFinite(stagedMs);

    if (hasTimestampBaseline && updatedAtMs > stagedMs + CLOCK_SKEW_BUFFER_MS) {
      return {
        editedExternally: true,
        externalUpdatedAt,
        reason: `Beehiiv updated_at (${externalUpdatedAt}) is newer than draft_staged_at (${new Date(stagedMs).toISOString()})`,
      };
    }

    const currentSnapshotHash = this.computeRemoteDraftSnapshotHash(existing);
    const baselineRemoteHash = lastStagedRemoteContentHash?.trim() || null;
    const hasRemoteHashBaseline = Boolean(
      currentSnapshotHash && baselineRemoteHash,
    );

    if (hasRemoteHashBaseline && currentSnapshotHash && baselineRemoteHash) {
      if (currentSnapshotHash !== baselineRemoteHash) {
        return {
          editedExternally: true,
          externalUpdatedAt,
          reason:
            'Beehiiv draft snapshot (body HTML or metadata) differs from last staged remote baseline hash',
        };
      }
    }

    // Fail closed when neither a valid server timestamp comparison nor a remote snapshot hash
    // baseline is available, so human edits in Beehiiv are never silently clobbered.
    if (!hasTimestampBaseline && !hasRemoteHashBaseline) {
      return {
        editedExternally: true,
        externalUpdatedAt,
        reason:
          'missing remote updated_at/draftStagedAt or stagedRemoteContentHash snapshot baseline — refusing silent overwrite without forceOverwrite',
      };
    }

    return {
      editedExternally: false,
      externalUpdatedAt,
      reason: 'no external edits detected',
    };
  }

  /**
   * Retrieves post details including published content for diffing and calibration.
   */
  async getPost(
    postId: string,
    publicationId?: string,
    signal?: AbortSignal,
  ): Promise<BeehiivPostDetails> {
    const apiKey = this.configService.get<string>('BEEHIIV_API_KEY')?.trim();
    if (!apiKey) {
      throw new InternalServerErrorException(
        'BEEHIIV_API_KEY is not configured in the application environment.',
      );
    }

    const pubId =
      publicationId ||
      this.configService.get<string>('BEEHIIV_PUBLICATION_ID')?.trim();
    if (!pubId) {
      throw new InternalServerErrorException(
        'BEEHIIV_PUBLICATION_ID is not configured in environment or params.',
      );
    }

    const endpoint = `https://api.beehiiv.com/v2/publications/${encodeURIComponent(pubId)}/posts/${encodeURIComponent(postId)}?expand[]=free_web_content`;

    try {
      const response = await fetch(endpoint, {
        method: 'GET',
        signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
      });

      if (!response.ok) {
        const errorText = await response.text();
        this.logger.error(
          `Beehiiv getPost API returned error status ${response.status}: ${errorText}`,
        );
        throw new InternalServerErrorException(
          `Beehiiv getPost error (${response.status}): ${errorText}`,
        );
      }

      const responseData = await response.json();
      const postData = responseData.data || responseData;

      return {
        id: postData.id,
        title: postData.title,
        subtitle: postData.subtitle,
        ...(postData.subject_line !== undefined
          ? { subject_line: postData.subject_line }
          : {}),
        ...(postData.preview_text !== undefined
          ? { preview_text: postData.preview_text }
          : {}),
        status: postData.status,
        web_url: postData.web_url,
        ...(postData.created !== undefined
          ? { created: postData.created }
          : {}),
        publish_date: postData.publish_date,
        ...(postData.updated_at !== undefined
          ? { updated_at: postData.updated_at }
          : {}),
        content: postData.content,
        stats: postData.stats,
      };
    } catch (err) {
      if (err instanceof InternalServerErrorException) {
        throw err;
      }
      this.logger.error(
        `Failed to retrieve post from Beehiiv: ${err.message}`,
        err.stack,
      );
      throw new InternalServerErrorException(
        `Beehiiv getPost failed: ${err.message}`,
      );
    }
  }

  /**
   * Lists Beehiiv posts for a publication with optional status, limit, and ordering filters.
   */
  async listPosts(
    params: BeehiivListPostsParams = {},
  ): Promise<BeehiivPostDetails[]> {
    const { apiKey, pubId } = this.requireCredentials(params.publicationId);

    const query = new URLSearchParams();
    if (params.status) {
      query.set('status', params.status);
    }
    if (typeof params.limit === 'number' && Number.isFinite(params.limit)) {
      const boundedLimit = Math.min(Math.max(Math.trunc(params.limit), 1), 100);
      query.set('limit', String(boundedLimit));
    }
    if (params.orderBy) {
      query.set('order_by', params.orderBy);
    }
    if (params.direction) {
      query.set('direction', params.direction);
    }

    const qs = query.toString();
    const endpoint = `https://api.beehiiv.com/v2/publications/${encodeURIComponent(pubId)}/posts${qs ? `?${qs}` : ''}`;

    try {
      const response = await fetch(endpoint, {
        method: 'GET',
        signal: params.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
      });

      if (!response.ok) {
        const errorText = await response.text();
        this.logger.error(
          `Beehiiv listPosts API returned error status ${response.status}: ${errorText}`,
        );
        throw new InternalServerErrorException(
          `Beehiiv listPosts error (${response.status}): ${errorText}`,
        );
      }

      const responseData = await response.json();
      const items = Array.isArray(responseData?.data) ? responseData.data : [];

      return items.map((postData: any) => ({
        id: postData.id,
        title: postData.title,
        subtitle: postData.subtitle,
        status: postData.status,
        web_url: postData.web_url,
        publish_date: postData.publish_date,
        content: postData.content,
        stats: postData.stats,
      }));
    } catch (err) {
      if (err instanceof InternalServerErrorException) {
        throw err;
      }
      this.logger.error(
        `Failed to list posts from Beehiiv: ${err.message}`,
        err.stack,
      );
      throw new InternalServerErrorException(
        `Beehiiv listPosts failed: ${err.message}`,
      );
    }
  }

  /**
   * Discovers the most recent confirmed Tuesday Beehiiv edition in America/New_York time
   * whose publish_date is valid and on or before reportingCutoff (excluding future scheduled posts).
   */
  async findLatestConfirmedTuesdayEdition(
    publicationId?: string,
    reportingCutoff: Date = new Date(),
  ): Promise<BeehiivPostDetails | null> {
    const posts = await this.listPosts({
      status: 'confirmed',
      limit: 10,
      orderBy: 'publish_date',
      direction: 'desc',
      publicationId,
    });

    for (const post of posts) {
      if (
        this.isPublishedOnOrBefore(post.publish_date, reportingCutoff) &&
        this.isTuesdayInNewYork(post.publish_date)
      ) {
        return post;
      }
    }

    return null;
  }

  private isPublishedOnOrBefore(
    publishDate: number | null | undefined,
    cutoff: Date,
  ): boolean {
    if (typeof publishDate !== 'number' || !Number.isFinite(publishDate)) {
      return false;
    }
    const ms = publishDate > 1e12 ? publishDate : publishDate * 1000;
    return ms <= cutoff.getTime();
  }

  private isTuesdayInNewYork(publishDate?: number | null): boolean {
    if (typeof publishDate !== 'number' || !Number.isFinite(publishDate)) {
      return false;
    }
    const ms = publishDate > 1e12 ? publishDate : publishDate * 1000;
    const weekday = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      weekday: 'short',
    }).format(new Date(ms));
    return weekday === 'Tue';
  }

  private normalizeStatMetric(value: unknown): BeehiivStatMetric {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value;
    }
    return 'unavailable';
  }

  private requireCredentials(publicationId?: string): {
    apiKey: string;
    pubId: string;
  } {
    const apiKey = this.configService.get<string>('BEEHIIV_API_KEY')?.trim();
    if (!apiKey) {
      throw new InternalServerErrorException(
        'BEEHIIV_API_KEY is not configured in the application environment.',
      );
    }

    const pubId =
      publicationId ||
      this.configService.get<string>('BEEHIIV_PUBLICATION_ID')?.trim();
    if (!pubId) {
      throw new InternalServerErrorException(
        'BEEHIIV_PUBLICATION_ID is not configured in environment or params.',
      );
    }

    return { apiKey, pubId };
  }

  /**
   * Retrieves post performance statistics and link-click engagement data.
   * Missing, null, or tier-restricted (403/empty) stats normalize to 'unavailable'
   * while preserving genuine numeric 0 values.
   */
  async getPostStats(
    postId: string,
    publicationId?: string,
  ): Promise<BeehiivPostStats> {
    const { apiKey, pubId } = this.requireCredentials(publicationId);

    const endpoint = `https://api.beehiiv.com/v2/publications/${encodeURIComponent(pubId)}/posts/${encodeURIComponent(postId)}?expand[]=stats`;

    try {
      const response = await fetch(endpoint, {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
      });

      if (response.status === 403) {
        this.logger.warn(
          `Beehiiv getPostStats returned 403 for post ${postId}; normalizing stats to 'unavailable'.`,
        );
        return {
          id: postId,
          recipients_count: 'unavailable',
          open_rate: 'unavailable',
          click_rate: 'unavailable',
          total_clicks: 'unavailable',
          unique_clicks: 'unavailable',
          unsubscribes: 'unavailable',
          links: [],
        };
      }

      if (!response.ok) {
        const errorText = await response.text();
        this.logger.error(
          `Beehiiv getPostStats API returned error status ${response.status}: ${errorText}`,
        );
        throw new InternalServerErrorException(
          `Beehiiv getPostStats error (${response.status}): ${errorText}`,
        );
      }

      const responseData = await response.json();
      const postData = responseData.data || responseData;
      const stats =
        postData?.stats && typeof postData.stats === 'object'
          ? postData.stats
          : {};

      return {
        id: postData.id || postId,
        recipients_count: this.normalizeStatMetric(stats.recipients_count),
        open_rate: this.normalizeStatMetric(stats.open_rate),
        click_rate: this.normalizeStatMetric(stats.click_rate),
        total_clicks: this.normalizeStatMetric(stats.total_clicks),
        unique_clicks: this.normalizeStatMetric(stats.unique_clicks),
        unsubscribes: this.normalizeStatMetric(stats.unsubscribes),
        links: Array.isArray(stats.links) ? stats.links : [],
      };
    } catch (err) {
      if (err instanceof InternalServerErrorException) {
        throw err;
      }
      this.logger.error(
        `Failed to retrieve post stats from Beehiiv: ${err.message}`,
        err.stack,
      );
      throw new InternalServerErrorException(
        `Beehiiv getPostStats failed: ${err.message}`,
      );
    }
  }

  /**
   * Subscribes a public listener email to the Beehiiv publication, failing closed with ServiceUnavailableException when credentials are not configured.
   */
  async subscribeEmail(payload: {
    email: string;
    utmSource?: string;
    utmMedium?: string;
    utmCampaign?: string;
  }): Promise<BeehiivSubscriptionResponse> {
    const normalizedEmail = payload.email.trim().toLowerCase();
    const apiKey = this.configService.get<string>('BEEHIIV_API_KEY')?.trim();
    const publicationId = this.configService
      .get<string>('BEEHIIV_PUBLICATION_ID')
      ?.trim();

    if (!apiKey || !publicationId) {
      this.logger.warn(
        'Beehiiv subscription rejected because BEEHIIV_API_KEY or BEEHIIV_PUBLICATION_ID is not configured.',
      );
      throw new ServiceUnavailableException(
        'Newsletter subscription service is not configured.',
      );
    }

    const endpoint = `https://api.beehiiv.com/v2/publications/${encodeURIComponent(publicationId)}/subscriptions`;
    const body = {
      email: normalizedEmail,
      reactivate_existing: true,
      send_welcome_email: true,
      utm_source: payload.utmSource?.trim() || 'nido_web',
      utm_medium: payload.utmMedium?.trim() || 'organic',
      utm_campaign: payload.utmCampaign?.trim() || 'weekly_top_picks',
    };

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        const errorText = await response.text();
        this.logger.error(
          `Beehiiv subscription API returned error status ${response.status}: ${errorText}`,
        );
        throw new InternalServerErrorException(
          `Unable to complete newsletter subscription (${response.status}).`,
        );
      }

      const payloadData = (await response.json()) as {
        data?: { id?: string; status?: string };
      };
      const subscriptionId = payloadData?.data?.id?.trim();
      if (!subscriptionId) {
        this.logger.error(
          'Beehiiv subscription response did not include a confirmed data.id.',
        );
        throw new InternalServerErrorException(
          'Beehiiv did not return a confirmed subscription ID.',
        );
      }

      return {
        subscribed: true,
        status: payloadData.data?.status || 'active',
        subscriptionId,
      };
    } catch (err) {
      if (err instanceof InternalServerErrorException) {
        throw err;
      }
      this.logger.error(
        `Failed to subscribe email on Beehiiv: ${err.message}`,
        err.stack,
      );
      throw new InternalServerErrorException(
        'Unable to complete newsletter subscription right now.',
      );
    }
  }
}
