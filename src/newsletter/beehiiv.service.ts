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

export interface BeehiivPostStats {
  id: string;
  recipients_count?: number;
  open_rate?: number;
  click_rate?: number;
  total_clicks?: number;
  unique_clicks?: number;
  unsubscribes?: number;
  links?: BeehiivLinkClick[];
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
   * Retrieves post performance statistics and link-click engagement data.
   */
  async getPostStats(
    postId: string,
    publicationId?: string,
  ): Promise<BeehiivPostStats> {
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

    const endpoint = `https://api.beehiiv.com/v2/publications/${pubId}/posts/${postId}?expand[]=stats`;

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
          `Beehiiv getPostStats API returned error status ${response.status}: ${errorText}`,
        );
        throw new InternalServerErrorException(
          `Beehiiv getPostStats error (${response.status}): ${errorText}`,
        );
      }

      const responseData = await response.json();
      const postData = responseData.data || responseData;
      const stats = postData.stats || {};

      return {
        id: postData.id,
        recipients_count: stats.recipients_count ?? 0,
        open_rate: stats.open_rate ?? 0,
        click_rate: stats.click_rate ?? 0,
        total_clicks: stats.total_clicks ?? 0,
        unique_clicks: stats.unique_clicks ?? 0,
        unsubscribes: stats.unsubscribes ?? 0,
        links: stats.links || [],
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
