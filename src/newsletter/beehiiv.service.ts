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
}

export interface BeehiivDraftResponse {
  id: string;
  title: string;
  subtitle?: string;
  status: string;
  web_url?: string;
  edit_url?: string;
  created_at?: number;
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
