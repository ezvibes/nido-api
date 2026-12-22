import { createHash } from 'node:crypto';
import {
  Injectable,
  Logger,
  InternalServerErrorException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface BeehiivDraftParams {
  title: string;
  htmlContent: string;
  blocks?: Array<Record<string, any>>;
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
  subtitle?: string;
  status: string;
  web_url?: string;
  edit_url?: string;
  created_at?: number;
  updated_at?: number;
}

export interface UpsertSundayDraftParams extends BeehiivDraftParams {
  windowKey: string;
  existingPostId?: string | null;
  draftStagedAt?: Date | string | null;
  lastStagedContentHash?: string | null;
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
  externalUpdatedAt?: string | null;
  message: string;
}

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
  status?: 'draft' | 'confirmed' | 'archived' | 'all';
  limit?: number;
  orderBy?: 'created' | 'publish_date' | 'displayed_date';
  direction?: 'asc' | 'desc';
  publicationId?: string;
}

export interface BeehiivPostDetails {
  id: string;
  title: string;
  subtitle?: string;
  status: string;
  web_url?: string;
  publish_date?: number;
  updated_at?: number;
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

  constructor(private readonly configService: ConfigService) {}

  /**
   * Pushes generated HTML newsletter content to Beehiiv API v2 as a template-based draft.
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
      params.postTemplateId ||
      this.configService.get<string>('BEEHIIV_POST_TEMPLATE_ID')?.trim() ||
      DEFAULT_BEEHIIV_POST_TEMPLATE_ID;

    const endpoint = `https://api.beehiiv.com/v2/publications/${publicationId}/posts`;

    const payload: Record<string, any> = {
      title: params.title,
      status: 'draft',
      body_content: params.htmlContent,
      blocks:
        params.blocks && params.blocks.length > 0
          ? params.blocks
          : [
              {
                type: 'html',
                html: params.htmlContent,
              },
            ],
    };

    if (postTemplateId) {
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
        ...(params.subjectLine ? { subject_line: params.subjectLine } : {}),
        ...(params.previewText ? { preview_text: params.previewText } : {}),
      };
    }

    this.logger.log(
      `Pushing newsletter draft "${params.title}" to Beehiiv publication ${publicationId}...`,
    );

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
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
        status: draftData.status,
        web_url: draftData.web_url,
        edit_url: `https://app.beehiiv.com/posts/${rawPostUuid}/edit`,
        created_at: draftData.created_at,
        ...(draftData.updated_at !== undefined
          ? { updated_at: draftData.updated_at }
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
   * Updates an existing Beehiiv draft post via PATCH (strictly status: 'draft').
   * Overrides template-inherited subject_line and preview_text when provided.
   */
  async updateDraft(
    postId: string,
    params: BeehiivDraftParams,
  ): Promise<BeehiivDraftResponse> {
    const { apiKey, pubId } = this.requireCredentials(params.publicationId);
    const endpoint = `https://api.beehiiv.com/v2/publications/${pubId}/posts/${postId}`;

    const payload: Record<string, any> = {
      title: params.title,
      status: 'draft',
      body_content: params.htmlContent,
      blocks:
        params.blocks && params.blocks.length > 0
          ? params.blocks
          : [
              {
                type: 'html',
                html: params.htmlContent,
              },
            ],
    };

    if (params.subtitle) {
      payload.subtitle = params.subtitle;
    }
    if (params.authors && params.authors.length > 0) {
      payload.authors = params.authors;
    }
    if (params.subjectLine || params.previewText) {
      payload.email_settings = {
        ...(params.subjectLine ? { subject_line: params.subjectLine } : {}),
        ...(params.previewText ? { preview_text: params.previewText } : {}),
      };
    }

    this.logger.log(
      `Updating Beehiiv draft post ${postId} ("${params.title}") in publication ${pubId}...`,
    );

    try {
      const response = await fetch(endpoint, {
        method: 'PATCH',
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
        status: draftData.status || 'draft',
        web_url: draftData.web_url,
        edit_url: `https://app.beehiiv.com/posts/${rawPostUuid}/edit`,
        created_at: draftData.created_at,
        ...(draftData.updated_at !== undefined
          ? { updated_at: draftData.updated_at }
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
    const contentHash = this.computeContentHash(params.htmlContent);
    const existingPostId = params.existingPostId?.trim() || null;

    if (!existingPostId) {
      const created = await this.createDraftFromHtml(params);
      return {
        action: 'created',
        conflict: false,
        refusedConfirmed: false,
        postId: created.id,
        post: created,
        contentHash,
        message: `Created Beehiiv [SUNDAY DRAFT] ${created.id} for window ${params.windowKey}.`,
      };
    }

    const existing = await this.getPost(existingPostId, params.publicationId);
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
      params.lastStagedContentHash,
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

    const updated = await this.updateDraft(existingPostId, params);
    return {
      action: 'updated',
      conflict: false,
      refusedConfirmed: false,
      postId: updated.id,
      post: updated,
      contentHash,
      message: `Updated Beehiiv [SUNDAY DRAFT] ${updated.id} for window ${params.windowKey}.`,
    };
  }

  computeContentHash(htmlContent: string): string {
    return createHash('sha256')
      .update(htmlContent.trim(), 'utf8')
      .digest('hex');
  }

  private detectExternalBeehiivEdit(
    existing: BeehiivPostDetails,
    draftStagedAt?: Date | string | null,
    lastStagedContentHash?: string | null,
  ): {
    editedExternally: boolean;
    externalUpdatedAt: string | null;
    reason: string;
  } {
    const CLOCK_SKEW_BUFFER_MS = 5_000;
    const updatedAtMs =
      typeof existing.updated_at === 'number' &&
      Number.isFinite(existing.updated_at)
        ? existing.updated_at > 1e12
          ? existing.updated_at
          : existing.updated_at * 1000
        : null;
    const externalUpdatedAt = updatedAtMs
      ? new Date(updatedAtMs).toISOString()
      : null;

    if (updatedAtMs && draftStagedAt) {
      const stagedMs =
        draftStagedAt instanceof Date
          ? draftStagedAt.getTime()
          : new Date(draftStagedAt).getTime();
      if (
        Number.isFinite(stagedMs) &&
        updatedAtMs > stagedMs + CLOCK_SKEW_BUFFER_MS
      ) {
        return {
          editedExternally: true,
          externalUpdatedAt,
          reason: `Beehiiv updated_at (${externalUpdatedAt}) is newer than draft_staged_at (${new Date(stagedMs).toISOString()})`,
        };
      }
    }

    const remoteWebHtml = existing.content?.free?.web?.trim();
    if (remoteWebHtml && lastStagedContentHash?.trim()) {
      const remoteHash = this.computeContentHash(remoteWebHtml);
      if (remoteHash !== lastStagedContentHash.trim()) {
        return {
          editedExternally: true,
          externalUpdatedAt,
          reason: 'Beehiiv draft body content differs from last staged hash',
        };
      }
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

    const endpoint = `https://api.beehiiv.com/v2/publications/${pubId}/posts/${postId}?expand[]=free_web_content`;

    try {
      const response = await fetch(endpoint, {
        method: 'GET',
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
        status: postData.status,
        web_url: postData.web_url,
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
    const endpoint = `https://api.beehiiv.com/v2/publications/${pubId}/posts${qs ? `?${qs}` : ''}`;

    try {
      const response = await fetch(endpoint, {
        method: 'GET',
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

    const endpoint = `https://api.beehiiv.com/v2/publications/${pubId}/posts/${postId}?expand[]=stats`;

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

    const endpoint = `https://api.beehiiv.com/v2/publications/${publicationId}/subscriptions`;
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
