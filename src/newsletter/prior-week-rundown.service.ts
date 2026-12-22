import {
  BadRequestException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, LessThanOrEqual, Not, Repository } from 'typeorm';
import { Concert } from '../apis/concerts/entities/concert.entity';
import {
  PriorWeekRundown,
  PriorWeekRundownSchema,
  RundownUnavailableSignal,
} from '../contracts/prior-week-rundown.contract';
import { InstagramMediaService } from '../instagram/instagram-media.service';
import {
  BeehiivPostDetails,
  BeehiivPostStats,
  BeehiivService,
  BeehiivStatMetric,
} from './beehiiv.service';
import { NewsletterEdition } from './entities/newsletter-edition.entity';
import {
  EditorialDiffReport,
  EngagementAffinityReport,
  NewsletterFeedbackLoopService,
} from './newsletter-feedback-loop.service';

export interface CompilePriorWeekRundownOptions {
  windowKey?: string;
  excludeWindowKey?: string;
  beehiivPostId?: string;
  draftContent?: string;
  instagramMediaLimit?: number;
  includeInstagram?: boolean;
  reportingCutoff?: Date;
}

const DEFAULT_INSTAGRAM_MEDIA_LIMIT = 5;
const MAX_INSTAGRAM_MEDIA_LIMIT = 25;

@Injectable()
export class PriorWeekRundownService {
  private readonly logger = new Logger(PriorWeekRundownService.name);

  constructor(
    @InjectRepository(NewsletterEdition)
    private readonly editionRepository: Repository<NewsletterEdition>,
    @InjectRepository(Concert)
    private readonly concertRepository: Repository<Concert>,
    private readonly beehiivService: BeehiivService,
    @Optional()
    private readonly feedbackLoopService?: NewsletterFeedbackLoopService,
    @Optional()
    private readonly instagramMediaService?: InstagramMediaService,
  ) {}

  /**
   * Deterministically compiles the Prior-Week EZ Vibes Rundown (0% LLM)
   * combining edition ledger facts, Postgres concerts, Beehiiv stats/feedback,
   * and optional Instagram Business media insights.
   */
  async compileRundown(
    options: CompilePriorWeekRundownOptions = {},
  ): Promise<PriorWeekRundown> {
    const unavailableSignals: RundownUnavailableSignal[] = [];

    const editionResolution = await this.resolvePriorEdition(
      options,
      unavailableSignals,
    );

    const featuredConcerts = await this.loadFeaturedConcerts(
      editionResolution.featuredConcertIds,
    );

    const beehiivSignals = await this.collectBeehiivSignals(
      editionResolution.edition.beehiivPostId,
      options.draftContent,
      unavailableSignals,
    );

    const instagramSignals = await this.collectInstagramSignals(
      options,
      unavailableSignals,
    );

    const verifiedFacts = {
      edition: editionResolution.edition,
      featuredConcerts,
      spotlights: editionResolution.spotlights,
    };

    const measuredSignals = {
      beehiiv: beehiivSignals,
      instagram: instagramSignals,
    };

    const markdownSummary = this.formatMarkdownSummary(
      verifiedFacts,
      measuredSignals,
      unavailableSignals,
    );

    return PriorWeekRundownSchema.parse({
      generatedAt: new Date().toISOString(),
      verifiedFacts,
      measuredSignals,
      unavailableSignals,
      markdownSummary,
    });
  }

  private async resolvePriorEdition(
    options: CompilePriorWeekRundownOptions,
    unavailableSignals: RundownUnavailableSignal[],
  ): Promise<{
    edition: PriorWeekRundown['verifiedFacts']['edition'];
    featuredConcertIds: string[];
    spotlights: Record<string, unknown> | null;
  }> {
    const reportingCutoff = options.reportingCutoff ?? new Date();
    const requestedWindowKey = options.windowKey?.trim() || null;
    const explicitPostId = options.beehiivPostId?.trim() || null;

    let ledgerEdition: NewsletterEdition | null = null;

    if (requestedWindowKey && explicitPostId) {
      const byWindow = await this.editionRepository.findOne({
        where: {
          windowKey: requestedWindowKey,
          publishedAt: LessThanOrEqual(reportingCutoff),
        },
      });
      if (
        byWindow &&
        byWindow.beehiivPostId &&
        byWindow.beehiivPostId !== explicitPostId
      ) {
        throw new BadRequestException(
          `Conflicting identifiers: windowKey "${requestedWindowKey}" belongs to Beehiiv post "${byWindow.beehiivPostId}", not "${explicitPostId}".`,
        );
      }

      if (!byWindow) {
        const byPost = await this.editionRepository.findOne({
          where: {
            beehiivPostId: explicitPostId,
            publishedAt: LessThanOrEqual(reportingCutoff),
          },
        });
        if (byPost && byPost.windowKey !== requestedWindowKey) {
          throw new BadRequestException(
            `Conflicting identifiers: beehiivPostId "${explicitPostId}" belongs to windowKey "${byPost.windowKey}", not "${requestedWindowKey}".`,
          );
        }
        ledgerEdition = this.isEligibleLedgerEdition(byPost, reportingCutoff)
          ? byPost
          : null;
      } else {
        ledgerEdition = this.isEligibleLedgerEdition(byWindow, reportingCutoff)
          ? byWindow
          : null;
      }
    } else if (explicitPostId) {
      const byPost = await this.editionRepository.findOne({
        where: {
          beehiivPostId: explicitPostId,
          publishedAt: LessThanOrEqual(reportingCutoff),
        },
        order: { publishedAt: 'DESC', createdAt: 'DESC' },
      });
      ledgerEdition = this.isEligibleLedgerEdition(byPost, reportingCutoff)
        ? byPost
        : null;
    } else if (requestedWindowKey) {
      const byWindow = await this.editionRepository.findOne({
        where: {
          windowKey: requestedWindowKey,
          publishedAt: LessThanOrEqual(reportingCutoff),
        },
      });
      ledgerEdition = this.isEligibleLedgerEdition(byWindow, reportingCutoff)
        ? byWindow
        : null;
    } else {
      const excludedWindowKey = options.excludeWindowKey?.trim() || null;
      const latestConfirmed = await this.editionRepository.findOne({
        where: {
          status: 'confirmed',
          publishedAt: LessThanOrEqual(reportingCutoff),
          ...(excludedWindowKey ? { windowKey: Not(excludedWindowKey) } : {}),
        },
        order: { publishedAt: 'DESC', createdAt: 'DESC' },
      });
      ledgerEdition =
        this.isEligibleLedgerEdition(latestConfirmed, reportingCutoff) &&
        (!excludedWindowKey || latestConfirmed?.windowKey !== excludedWindowKey)
          ? latestConfirmed
          : null;
    }

    let discoveredPost: BeehiivPostDetails | null = null;
    const ledgerPostId = ledgerEdition?.beehiivPostId?.trim() || null;

    if (!explicitPostId && !ledgerPostId && !requestedWindowKey) {
      try {
        discoveredPost =
          await this.beehiivService.findLatestConfirmedTuesdayEdition(
            undefined,
            reportingCutoff,
          );
      } catch (err: any) {
        unavailableSignals.push({
          source: 'beehiiv',
          signal: 'edition_discovery',
          reason: this.sanitizeReason(err, 'Beehiiv edition discovery failed'),
        });
      }
    }

    const beehiivPostId =
      explicitPostId || ledgerPostId || discoveredPost?.id || null;

    if (!ledgerEdition && !discoveredPost && !explicitPostId) {
      unavailableSignals.push({
        source: 'newsletter_editions',
        signal: 'prior_edition',
        reason:
          'No confirmed edition found in newsletter_editions or Beehiiv Tuesday posts.',
      });
    }

    const source: PriorWeekRundown['verifiedFacts']['edition']['source'] =
      ledgerEdition
        ? 'newsletter_editions'
        : discoveredPost || explicitPostId
          ? 'beehiiv_discovery'
          : 'none';

    const publishedAt = ledgerEdition?.publishedAt
      ? ledgerEdition.publishedAt.toISOString()
      : this.unixOrMsToIso(discoveredPost?.publish_date);

    return {
      edition: {
        source,
        windowKey: ledgerEdition?.windowKey ?? requestedWindowKey ?? null,
        beehiivPostId,
        status:
          ledgerEdition?.status ??
          (discoveredPost?.status === 'confirmed' ||
          discoveredPost?.status === 'draft'
            ? discoveredPost.status
            : null),
        title: discoveredPost?.title ?? null,
        webUrl: discoveredPost?.web_url ?? null,
        draftStagedAt: ledgerEdition?.draftStagedAt
          ? ledgerEdition.draftStagedAt.toISOString()
          : null,
        publishedAt,
      },
      featuredConcertIds: Array.isArray(ledgerEdition?.featuredConcertIds)
        ? ledgerEdition.featuredConcertIds
        : [],
      spotlights:
        ledgerEdition?.spotlightMetadata &&
        Object.keys(ledgerEdition.spotlightMetadata).length > 0
          ? ledgerEdition.spotlightMetadata
          : null,
    };
  }

  private isEligibleLedgerEdition(
    edition: NewsletterEdition | null,
    reportingCutoff: Date,
  ): edition is NewsletterEdition {
    if (!edition || !edition.publishedAt) {
      return false;
    }
    const publishedAt =
      edition.publishedAt instanceof Date
        ? edition.publishedAt
        : new Date(edition.publishedAt);
    return (
      Number.isFinite(publishedAt.getTime()) &&
      publishedAt.getTime() <= reportingCutoff.getTime()
    );
  }

  private async loadFeaturedConcerts(
    concertIds: string[],
  ): Promise<PriorWeekRundown['verifiedFacts']['featuredConcerts']> {
    if (concertIds.length === 0) {
      return [];
    }

    const concerts = await this.concertRepository.find({
      where: { id: In(concertIds) },
      relations: ['venue'],
    });

    const byId = new Map(concerts.map((c) => [c.id, c]));
    const ordered: PriorWeekRundown['verifiedFacts']['featuredConcerts'] = [];

    for (const id of concertIds) {
      const concert = byId.get(id);
      if (!concert) {
        continue;
      }
      ordered.push({
        id: concert.id,
        title: concert.title,
        eventDate: concert.startsAt
          ? new Date(concert.startsAt).toISOString()
          : null,
        venueName: concert.venue?.name ?? null,
        city: concert.venue?.city ?? null,
        ticketUrl: concert.ticketUrl ?? null,
      });
    }

    return ordered;
  }

  private async collectBeehiivSignals(
    postId: string | null,
    draftContent: string | undefined,
    unavailableSignals: RundownUnavailableSignal[],
  ): Promise<PriorWeekRundown['measuredSignals']['beehiiv']> {
    const emptyUnavailable: PriorWeekRundown['measuredSignals']['beehiiv'] = {
      postId,
      recipientsCount: 'unavailable',
      openRate: 'unavailable',
      clickRate: 'unavailable',
      totalClicks: 'unavailable',
      uniqueClicks: 'unavailable',
      unsubscribes: 'unavailable',
      topLinks: [],
      editorialDiff: null,
      engagementAffinity: null,
    };

    if (!postId) {
      unavailableSignals.push({
        source: 'beehiiv',
        signal: 'post_stats',
        reason: 'No Beehiiv post ID available for prior edition.',
      });
      return emptyUnavailable;
    }

    let stats: BeehiivPostStats | null = null;
    try {
      stats = await this.beehiivService.getPostStats(postId);
    } catch (err: any) {
      unavailableSignals.push({
        source: 'beehiiv',
        signal: 'post_stats',
        reason: this.sanitizeReason(err, 'Beehiiv post stats request failed'),
      });
      return emptyUnavailable;
    }

    const recipientsCount = this.extractMetric(
      stats.recipients_count,
      'recipients_count',
      unavailableSignals,
    );
    const openRate = this.extractMetric(
      stats.open_rate,
      'open_rate',
      unavailableSignals,
    );
    const clickRate = this.extractMetric(
      stats.click_rate,
      'click_rate',
      unavailableSignals,
    );
    const totalClicks = this.extractMetric(
      stats.total_clicks,
      'total_clicks',
      unavailableSignals,
    );
    const uniqueClicks = this.extractMetric(
      stats.unique_clicks,
      'unique_clicks',
      unavailableSignals,
    );
    const unsubscribes = this.extractMetric(
      stats.unsubscribes,
      'unsubscribes',
      unavailableSignals,
    );

    const links = Array.isArray(stats.links) ? stats.links : [];
    const topLinks = [...links]
      .sort((a, b) => (b.clicks || 0) - (a.clicks || 0))
      .slice(0, 10)
      .map((link) => ({
        url: link.url,
        clicks: link.clicks,
        uniqueClicks: link.unique_clicks,
      }));

    let editorialDiff: EditorialDiffReport | null = null;
    let engagementAffinity: EngagementAffinityReport | null = null;

    if (this.feedbackLoopService) {
      if (draftContent?.trim()) {
        try {
          const post = await this.beehiivService.getPost(postId);
          const publishedHtml = post.content?.free?.web || '';
          editorialDiff = this.feedbackLoopService.diffDraftVsPublished(
            postId,
            draftContent,
            publishedHtml,
          );
        } catch (err: any) {
          unavailableSignals.push({
            source: 'feedback_loop',
            signal: 'editorial_diff',
            reason: this.sanitizeReason(
              err,
              'Could not fetch published Beehiiv post for editorial diff',
            ),
          });
        }
      }

      if (typeof totalClicks === 'number' || links.length > 0) {
        engagementAffinity =
          this.feedbackLoopService.calculateEngagementAffinities(stats);
      }
    }

    return {
      postId,
      recipientsCount,
      openRate,
      clickRate,
      totalClicks,
      uniqueClicks,
      unsubscribes,
      topLinks,
      editorialDiff,
      engagementAffinity,
    };
  }

  private async collectInstagramSignals(
    options: CompilePriorWeekRundownOptions,
    unavailableSignals: RundownUnavailableSignal[],
  ): Promise<PriorWeekRundown['measuredSignals']['instagram']> {
    if (options.includeInstagram === false) {
      unavailableSignals.push({
        source: 'instagram',
        signal: 'recent_media_insights',
        reason: 'Instagram insights excluded by caller options.',
      });
      return { status: 'unavailable', mediaCount: 0, recentMedia: [] };
    }

    if (!this.instagramMediaService) {
      unavailableSignals.push({
        source: 'instagram',
        signal: 'recent_media_insights',
        reason: 'InstagramMediaService is not configured in this module.',
      });
      return { status: 'unavailable', mediaCount: 0, recentMedia: [] };
    }

    const limit = this.clampLimit(options.instagramMediaLimit);

    try {
      const mediaItems = await this.instagramMediaService.listOwnMedia(limit);
      const recentMedia: PriorWeekRundown['measuredSignals']['instagram']['recentMedia'] =
        [];

      for (const item of mediaItems) {
        let insights: PriorWeekRundown['measuredSignals']['instagram']['recentMedia'][number]['insights'] =
          null;
        try {
          const rawInsights = await this.instagramMediaService.getMediaInsights(
            item.id,
          );
          insights = {
            reach: rawInsights.reach,
            impressions: rawInsights.impressions,
            likes: rawInsights.likes,
            comments: rawInsights.comments,
            shares: rawInsights.shares,
            saved: rawInsights.saved,
            plays: rawInsights.plays,
            totalInteractions: rawInsights.totalInteractions,
          };
          if (rawInsights.unavailableMetrics.length > 0) {
            unavailableSignals.push({
              source: 'instagram',
              signal: `media_insights:${item.id}`,
              reason: `Unavailable metrics: ${rawInsights.unavailableMetrics.join(', ')}`,
            });
          }
        } catch (err: any) {
          unavailableSignals.push({
            source: 'instagram',
            signal: `media_insights:${item.id}`,
            reason: this.sanitizeReason(
              err,
              'Instagram media insights unavailable',
            ),
          });
        }

        recentMedia.push({
          id: item.id,
          mediaType: item.mediaType,
          permalink: item.permalink,
          timestamp: item.timestamp,
          likeCount: item.likeCount,
          commentsCount: item.commentsCount,
          insights,
        });
      }

      return {
        status: 'available',
        mediaCount: recentMedia.length,
        recentMedia,
      };
    } catch (err: any) {
      unavailableSignals.push({
        source: 'instagram',
        signal: 'recent_media_insights',
        reason: this.sanitizeReason(
          err,
          'Instagram OAuth unconfigured or unreachable',
        ),
      });
      return { status: 'unavailable', mediaCount: 0, recentMedia: [] };
    }
  }

  private extractMetric(
    value: BeehiivStatMetric | undefined,
    signal: string,
    unavailableSignals: RundownUnavailableSignal[],
  ): number | 'unavailable' {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value;
    }
    unavailableSignals.push({
      source: 'beehiiv',
      signal,
      reason: 'Beehiiv stats unavailable or tier-restricted',
    });
    return 'unavailable';
  }

  private unixOrMsToIso(value?: number | null): string | null {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return null;
    }
    const ms = value > 1e12 ? value : value * 1000;
    return new Date(ms).toISOString();
  }

  private clampLimit(limit?: number): number {
    if (typeof limit !== 'number' || !Number.isFinite(limit)) {
      return DEFAULT_INSTAGRAM_MEDIA_LIMIT;
    }
    return Math.min(Math.max(Math.trunc(limit), 1), MAX_INSTAGRAM_MEDIA_LIMIT);
  }

  private sanitizeReason(err: unknown, fallback: string): string {
    const raw =
      err instanceof Error && err.message ? err.message.trim() : fallback;
    return raw.slice(0, 240) || fallback;
  }

  private formatMarkdownSummary(
    verifiedFacts: PriorWeekRundown['verifiedFacts'],
    measuredSignals: PriorWeekRundown['measuredSignals'],
    unavailableSignals: RundownUnavailableSignal[],
  ): string {
    const lines: string[] = [];
    lines.push('# Prior-Week EZ Vibes Rundown');
    lines.push('');
    lines.push('## Verified Edition & Catalog Facts');
    lines.push(`- **Edition Source:** ${verifiedFacts.edition.source}`);
    lines.push(
      `- **Window Key:** ${verifiedFacts.edition.windowKey ?? 'none'}`,
    );
    lines.push(
      `- **Beehiiv Post ID:** ${verifiedFacts.edition.beehiivPostId ?? 'none'}`,
    );
    lines.push(`- **Status:** ${verifiedFacts.edition.status ?? 'none'}`);
    lines.push(
      `- **Published At:** ${verifiedFacts.edition.publishedAt ?? 'none'}`,
    );
    lines.push(
      `- **Featured Concerts (${verifiedFacts.featuredConcerts.length}):**`,
    );
    if (verifiedFacts.featuredConcerts.length === 0) {
      lines.push('  - None recorded.');
    } else {
      for (const concert of verifiedFacts.featuredConcerts) {
        const venue = concert.venueName || 'Unknown venue';
        const city = concert.city ? `, ${concert.city}` : '';
        const date = concert.eventDate
          ? ` (${concert.eventDate.slice(0, 10)})`
          : '';
        lines.push(`  - ${concert.title} — ${venue}${city}${date}`);
      }
    }

    lines.push('');
    lines.push('## Measured Engagement Signals');
    const bh = measuredSignals.beehiiv;
    lines.push(
      `- **Beehiiv:** recipients=${bh.recipientsCount}, open_rate=${bh.openRate}, click_rate=${bh.clickRate}, total_clicks=${bh.totalClicks}, unique_clicks=${bh.uniqueClicks}, unsubscribes=${bh.unsubscribes}`,
    );
    if (bh.engagementAffinity?.topPerformers.length) {
      lines.push(
        `- **Top Click Performers:** ${bh.engagementAffinity.topPerformers.join('; ')}`,
      );
    }
    if (bh.editorialDiff) {
      lines.push(`- **Editorial Diff:** ${bh.editorialDiff.summary}`);
    }
    const ig = measuredSignals.instagram;
    lines.push(
      `- **Instagram:** status=${ig.status}, media_count=${ig.mediaCount}`,
    );

    lines.push('');
    lines.push('## Unavailable Signals');
    if (unavailableSignals.length === 0) {
      lines.push('- None — all signals available.');
    } else {
      for (const item of unavailableSignals) {
        lines.push(`- [${item.source}] \`${item.signal}\`: ${item.reason}`);
      }
    }

    return lines.join('\n');
  }
}
