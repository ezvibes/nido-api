import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Optional,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  extractClientIp,
  SlidingWindowIpRateLimiter,
} from '../common/rate-limit/ip-rate-limiter';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { NewsletterService } from './newsletter.service';
import { BeehiivService, BeehiivDraftResponse } from './beehiiv.service';
import { NewsletterDistributionAuditorService } from './newsletter-distribution-auditor.service';
import { NewsletterLineupHarvesterService } from './newsletter-lineup-harvester.service';
import { NewsletterFeedbackLoopService } from './newsletter-feedback-loop.service';
import { WeeklyContentBriefService } from './weekly-content-brief.service';
import { SocialConceptGeneratorService } from './social-concept-generator.service';
import { PriorWeekRundownService } from './prior-week-rundown.service';
import { EditorialPreferencesService } from './editorial-preferences.service';
import {
  SUNDAY_CATALOG_INTELLIGENCE_WORKFLOW_ID,
  SundayCatalogIntelligenceWorkflowService,
} from './sunday-catalog-intelligence.workflow';
import {
  EDITION_WINDOW_KEY_REGEX,
  getUpcomingTuesdayWindowKey,
  resolveCanonicalEditionWindow,
} from './newsletter-window.util';
import { WorkflowRunnerService } from '../apis/agents/workflow-runner.service';
import { WorkflowTasksDispatcherService } from '../apis/agents/workflow-tasks-dispatcher.service';
import type { AuthenticatedRequest } from '../auth/interfaces/caller-principal.interface';
import { UpdateFirenzeEditorialPreferencesSchema } from '../contracts/editorial-preferences.contract';
import { GenerateNewsletterDto } from './dto/generate-newsletter.dto';
import { GenerateNewsletterResponseDto } from './dto/generate-newsletter-response.dto';
import { NewsletterSourcePreviewResponseDto } from './dto/newsletter-source-preview-response.dto';
import { PushBeehiivDraftDto } from './dto/push-beehiiv-draft.dto';
import { AuditDistributionDto } from './dto/audit-distribution.dto';
import { HarvestLineupDto } from './dto/harvest-lineup.dto';
import { NewsletterFeedbackDiffDto } from './dto/newsletter-feedback-diff.dto';
import { SubscribeNewsletterDto } from './dto/subscribe-newsletter.dto';
import { SchedulerOrAdminGuard } from '../auth/guards/scheduler-or-admin.guard';
import { FirebaseAuthGuard } from '../auth/firebase-auth/firebase-auth.guard';
import { AdminEmailGuard } from '../auth/guards/admin-email.guard';
import { z } from 'zod';
import {
  WeeklyContentBriefSchema,
  type WeeklyContentBrief,
} from '../contracts/content-brief.contract';
import {
  SocialConceptFormatSchema,
  SocialConceptPillarSchema,
  type SocialConceptFormat,
  type SocialConceptPillar,
  type WeeklySocialConceptsBatch,
} from '../contracts/social-concept.contract';

const SocialConceptFromBriefRequestSchema = z.object({
  brief: WeeklyContentBriefSchema,
  count: z.number().int().optional(),
  pillars: z.array(SocialConceptPillarSchema).optional(),
  formats: z.array(SocialConceptFormatSchema).optional(),
  editorialFocus: z.string().optional(),
});

const StageWeeklyBriefRequestSchema = z
  .object({
    windowKey: z.string().optional(),
    daysAhead: z.number().int().optional(),
    limit: z.number().int().optional(),
    campaignTheme: z.string().optional(),
    format: z.enum(['json', 'markdown']).optional(),
  })
  .strict();

const DeltaRefreshRequestSchema = z
  .object({
    forceOverwrite: z.boolean().optional(),
    skipSourceSync: z.boolean().optional(),
    dryRun: z.boolean().optional(),
  })
  .strict();

const SundayPackTriggerRequestSchema = z
  .object({
    dryRun: z.boolean().optional(),
    windowKey: z.string().regex(EDITION_WINDOW_KEY_REGEX).optional(),
  })
  .strict();

const StageSocialConceptsRequestSchema = z
  .object({
    daysAhead: z.number().int().optional(),
    limit: z.number().int().optional(),
    campaignTheme: z.string().optional(),
    count: z.number().int().optional(),
    pillars: z.array(SocialConceptPillarSchema).optional(),
    formats: z.array(SocialConceptFormatSchema).optional(),
    editorialFocus: z.string().optional(),
    format: z.enum(['json', 'markdown']).optional(),
  })
  .strict();

const SUBSCRIBE_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const SUBSCRIBE_RATE_LIMIT_MAX_ATTEMPTS = 5;

@Controller(['api/newsletter', 'newsletter'])
@ApiTags('Newsletter')
export class NewsletterController {
  private readonly subscribeRateLimiter = new SlidingWindowIpRateLimiter({
    windowMs: SUBSCRIBE_RATE_LIMIT_WINDOW_MS,
    maxAttempts: SUBSCRIBE_RATE_LIMIT_MAX_ATTEMPTS,
    message: 'Too many subscription attempts. Please try again later.',
  });

  constructor(
    private readonly newsletterService: NewsletterService,
    private readonly beehiivService: BeehiivService,
    private readonly auditorService: NewsletterDistributionAuditorService,
    private readonly harvesterService: NewsletterLineupHarvesterService,
    private readonly feedbackService: NewsletterFeedbackLoopService,
    private readonly weeklyContentBriefService: WeeklyContentBriefService,
    private readonly socialConceptGeneratorService: SocialConceptGeneratorService,
    @Optional()
    private readonly priorWeekRundownService?: PriorWeekRundownService,
    @Optional()
    private readonly editorialPreferencesService?: EditorialPreferencesService,
    @Optional()
    private readonly sundayWorkflowService?: SundayCatalogIntelligenceWorkflowService,
    @Optional()
    private readonly workflowRunner?: WorkflowRunnerService,
    @Optional()
    private readonly workflowTasksDispatcher?: WorkflowTasksDispatcherService,
  ) {}

  @Get('weekly-brief')
  @UseGuards(FirebaseAuthGuard, AdminEmailGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Generate a structured weekly content brief from active, admin-approved upcoming concerts (Admin only)',
  })
  @ApiQuery({ name: 'daysAhead', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'campaignTheme', required: false, type: String })
  @ApiQuery({
    name: 'format',
    required: false,
    enum: ['json', 'markdown'],
  })
  @ApiOkResponse({
    description:
      'Weekly content brief in JSON or Markdown format for Muse and editorial review.',
  })
  async getWeeklyBrief(
    @Query('daysAhead') daysAheadRaw?: string,
    @Query('limit') limitRaw?: string,
    @Query('campaignTheme') campaignTheme?: string,
    @Query('format') format?: string,
    @Res({ passthrough: true }) res?: Response,
    @Query('windowKey') windowKey?: string,
  ): Promise<WeeklyContentBrief | string> {
    const daysAhead = this.parseOptionalInt(daysAheadRaw, 'daysAhead');
    const limit = this.parseOptionalInt(limitRaw, 'limit');
    const normalizedFormat = (format ?? 'json').trim().toLowerCase();

    if (normalizedFormat !== 'json' && normalizedFormat !== 'markdown') {
      throw new BadRequestException(
        'format must be either "json" or "markdown".',
      );
    }

    const brief = await this.weeklyContentBriefService.generateBrief({
      ...(windowKey?.trim() ? { windowKey: windowKey.trim() } : {}),
      daysAhead,
      limit,
      campaignTheme,
      persistRun: false,
    });

    if (normalizedFormat === 'markdown') {
      res?.type('text/markdown; charset=utf-8');
      return this.weeklyContentBriefService.formatAsMarkdown(brief);
    }

    return brief;
  }

  @Post('weekly-brief')
  @UseGuards(SchedulerOrAdminGuard)
  @ApiBearerAuth()
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Generate and durably stage a weekly content brief run & approval request (Admin & Scheduler)',
  })
  @ApiQuery({ name: 'daysAhead', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'campaignTheme', required: false, type: String })
  @ApiQuery({
    name: 'format',
    required: false,
    enum: ['json', 'markdown'],
  })
  @ApiOkResponse({
    description:
      'Weekly content brief generated and staged in agent_runs + agent_approval_requests.',
  })
  async stageWeeklyBrief(
    @Body() body?: unknown,
    @Query('daysAhead') daysAheadRaw?: string,
    @Query('limit') limitRaw?: string,
    @Query('campaignTheme') campaignThemeQuery?: string,
    @Query('format') formatQuery?: string,
    @Res({ passthrough: true }) res?: Response,
  ): Promise<WeeklyContentBrief | string> {
    const parsedBody = this.parseOptionalObjectBody(
      body,
      StageWeeklyBriefRequestSchema,
      'weekly-brief',
    );
    const daysAhead =
      parsedBody.daysAhead ?? this.parseOptionalInt(daysAheadRaw, 'daysAhead');
    const limit = parsedBody.limit ?? this.parseOptionalInt(limitRaw, 'limit');
    const campaignTheme = parsedBody.campaignTheme ?? campaignThemeQuery;
    const normalizedFormat = (parsedBody.format ?? formatQuery ?? 'json')
      .trim()
      .toLowerCase();

    if (normalizedFormat !== 'json' && normalizedFormat !== 'markdown') {
      throw new BadRequestException(
        'format must be either "json" or "markdown".',
      );
    }

    const brief = await this.weeklyContentBriefService.generateBrief({
      ...(parsedBody.windowKey?.trim()
        ? { windowKey: parsedBody.windowKey.trim() }
        : {}),
      daysAhead,
      limit,
      campaignTheme,
      persistRun: true,
    });

    if (normalizedFormat === 'markdown') {
      res?.type('text/markdown; charset=utf-8');
      return this.weeklyContentBriefService.formatAsMarkdown(brief);
    }

    return brief;
  }

  @Get('social-concepts')
  @UseGuards(FirebaseAuthGuard, AdminEmailGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Generate 1-7 weekly social concepts grounded in the weekly content brief (Admin only)',
  })
  @ApiQuery({ name: 'daysAhead', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'campaignTheme', required: false, type: String })
  @ApiQuery({ name: 'count', required: false, type: Number })
  @ApiQuery({
    name: 'pillars',
    required: false,
    type: String,
    description: 'Comma-separated SocialConceptPillar values',
  })
  @ApiQuery({
    name: 'formats',
    required: false,
    type: String,
    description: 'Comma-separated SocialConceptFormat values',
  })
  @ApiQuery({ name: 'editorialFocus', required: false, type: String })
  @ApiQuery({
    name: 'format',
    required: false,
    enum: ['json', 'markdown'],
  })
  @ApiOkResponse({
    description:
      'Weekly social concepts batch in JSON or Markdown format for Muse handoff.',
  })
  async getSocialConcepts(
    @Query('daysAhead') daysAheadRaw?: string,
    @Query('limit') limitRaw?: string,
    @Query('campaignTheme') campaignTheme?: string,
    @Query('count') countRaw?: string,
    @Query('pillars') pillarsRaw?: string,
    @Query('formats') formatsRaw?: string,
    @Query('editorialFocus') editorialFocus?: string,
    @Query('format') format?: string,
    @Res({ passthrough: true }) res?: Response,
  ): Promise<WeeklySocialConceptsBatch | string> {
    const daysAhead = this.parseOptionalInt(daysAheadRaw, 'daysAhead');
    const limit = this.parseOptionalInt(limitRaw, 'limit');
    const count = this.parseOptionalInt(countRaw, 'count');
    const pillars = this.parseOptionalEnumList<SocialConceptPillar>(
      pillarsRaw,
      SocialConceptPillarSchema,
      'pillars',
    );
    const formats = this.parseOptionalEnumList<SocialConceptFormat>(
      formatsRaw,
      SocialConceptFormatSchema,
      'formats',
    );
    const normalizedFormat = (format ?? 'json').trim().toLowerCase();

    if (normalizedFormat !== 'json' && normalizedFormat !== 'markdown') {
      throw new BadRequestException(
        'format must be either "json" or "markdown".',
      );
    }

    const batch =
      await this.socialConceptGeneratorService.generateWeeklyConcepts({
        daysAhead,
        limit,
        campaignTheme,
        count,
        pillars,
        formats,
        editorialFocus,
        persistRun: false,
      });

    if (normalizedFormat === 'markdown') {
      res?.type('text/markdown; charset=utf-8');
      return this.socialConceptGeneratorService.formatAsMarkdown(batch);
    }

    return batch;
  }

  @Post('social-concepts')
  @UseGuards(SchedulerOrAdminGuard)
  @ApiBearerAuth()
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Generate and durably stage 1-7 weekly social concepts in agent_runs & agent_approval_requests (Admin & Scheduler)',
  })
  @ApiQuery({ name: 'daysAhead', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiQuery({ name: 'campaignTheme', required: false, type: String })
  @ApiQuery({ name: 'count', required: false, type: Number })
  @ApiQuery({ name: 'pillars', required: false, type: String })
  @ApiQuery({ name: 'formats', required: false, type: String })
  @ApiQuery({ name: 'editorialFocus', required: false, type: String })
  @ApiQuery({
    name: 'format',
    required: false,
    enum: ['json', 'markdown'],
  })
  @ApiOkResponse({
    description:
      'Weekly social concepts batch generated and staged in agent_runs + agent_approval_requests.',
  })
  async stageSocialConcepts(
    @Body() body?: unknown,
    @Query('daysAhead') daysAheadRaw?: string,
    @Query('limit') limitRaw?: string,
    @Query('campaignTheme') campaignThemeQuery?: string,
    @Query('count') countRaw?: string,
    @Query('pillars') pillarsRaw?: string,
    @Query('formats') formatsRaw?: string,
    @Query('editorialFocus') editorialFocusQuery?: string,
    @Query('format') formatQuery?: string,
    @Res({ passthrough: true }) res?: Response,
  ): Promise<WeeklySocialConceptsBatch | string> {
    const parsedBody = this.parseOptionalObjectBody(
      body,
      StageSocialConceptsRequestSchema,
      'social-concepts',
    );
    const daysAhead =
      parsedBody.daysAhead ?? this.parseOptionalInt(daysAheadRaw, 'daysAhead');
    const limit = parsedBody.limit ?? this.parseOptionalInt(limitRaw, 'limit');
    const count = parsedBody.count ?? this.parseOptionalInt(countRaw, 'count');
    const pillars =
      parsedBody.pillars ??
      this.parseOptionalEnumList<SocialConceptPillar>(
        pillarsRaw,
        SocialConceptPillarSchema,
        'pillars',
      );
    const formats =
      parsedBody.formats ??
      this.parseOptionalEnumList<SocialConceptFormat>(
        formatsRaw,
        SocialConceptFormatSchema,
        'formats',
      );
    const campaignTheme = parsedBody.campaignTheme ?? campaignThemeQuery;
    const editorialFocus = parsedBody.editorialFocus ?? editorialFocusQuery;
    const normalizedFormat = (parsedBody.format ?? formatQuery ?? 'json')
      .trim()
      .toLowerCase();

    if (normalizedFormat !== 'json' && normalizedFormat !== 'markdown') {
      throw new BadRequestException(
        'format must be either "json" or "markdown".',
      );
    }

    const batch =
      await this.socialConceptGeneratorService.generateWeeklyConcepts({
        daysAhead,
        limit,
        campaignTheme,
        count,
        pillars,
        formats,
        editorialFocus,
        persistRun: true,
      });

    if (normalizedFormat === 'markdown') {
      res?.type('text/markdown; charset=utf-8');
      return this.socialConceptGeneratorService.formatAsMarkdown(batch);
    }

    return batch;
  }

  @Post('social-concepts/from-brief')
  @UseGuards(FirebaseAuthGuard, AdminEmailGuard)
  @ApiBearerAuth()
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Generate 1-7 weekly social concepts from a provided WeeklyContentBrief payload (Admin only)',
  })
  @ApiQuery({ name: 'count', required: false, type: Number })
  @ApiQuery({ name: 'pillars', required: false, type: String })
  @ApiQuery({ name: 'formats', required: false, type: String })
  @ApiQuery({ name: 'editorialFocus', required: false, type: String })
  @ApiQuery({
    name: 'format',
    required: false,
    enum: ['json', 'markdown'],
  })
  @ApiOkResponse({
    description:
      'Weekly social concepts batch generated strictly from the supplied brief.',
  })
  async generateSocialConceptsFromBrief(
    @Body() body: unknown,
    @Query('count') countRaw?: string,
    @Query('pillars') pillarsRaw?: string,
    @Query('formats') formatsRaw?: string,
    @Query('editorialFocus') editorialFocusQuery?: string,
    @Query('format') format?: string,
    @Res({ passthrough: true }) res?: Response,
  ): Promise<WeeklySocialConceptsBatch | string> {
    const normalizedFormat = (format ?? 'json').trim().toLowerCase();
    if (normalizedFormat !== 'json' && normalizedFormat !== 'markdown') {
      throw new BadRequestException(
        'format must be either "json" or "markdown".',
      );
    }

    const queryCount = this.parseOptionalInt(countRaw, 'count');
    const queryPillars = this.parseOptionalEnumList<SocialConceptPillar>(
      pillarsRaw,
      SocialConceptPillarSchema,
      'pillars',
    );
    const queryFormats = this.parseOptionalEnumList<SocialConceptFormat>(
      formatsRaw,
      SocialConceptFormatSchema,
      'formats',
    );

    let brief: WeeklyContentBrief;
    let count = queryCount;
    let pillars = queryPillars;
    let formats = queryFormats;
    let editorialFocus = editorialFocusQuery;

    if (
      body &&
      typeof body === 'object' &&
      !Array.isArray(body) &&
      'brief' in body
    ) {
      const wrapped = SocialConceptFromBriefRequestSchema.safeParse(body);
      if (!wrapped.success) {
        throw new BadRequestException(
          `Invalid WeeklyContentBrief payload: ${wrapped.error.issues.map((i) => i.message).join('; ')}`,
        );
      }
      brief = wrapped.data.brief;
      count = wrapped.data.count ?? count;
      pillars = wrapped.data.pillars ?? pillars;
      formats = wrapped.data.formats ?? formats;
      editorialFocus = wrapped.data.editorialFocus ?? editorialFocus;
    } else {
      const parsed = WeeklyContentBriefSchema.safeParse(body);
      if (!parsed.success) {
        throw new BadRequestException(
          `Invalid WeeklyContentBrief payload: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
        );
      }
      brief = parsed.data;
    }

    const options = {
      count,
      pillars,
      formats,
      editorialFocus,
    };

    const batch = this.socialConceptGeneratorService.generateFromBrief(
      brief,
      options,
    );
    await this.socialConceptGeneratorService.recordSocialConceptsRun(
      batch,
      options,
    );

    if (normalizedFormat === 'markdown') {
      res?.type('text/markdown; charset=utf-8');
      return this.socialConceptGeneratorService.formatAsMarkdown(batch);
    }

    return batch;
  }

  @Post('generate-weekly')
  @UseGuards(SchedulerOrAdminGuard)
  @ApiBearerAuth()
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Generate weekly Top Picks newsletter template using Gemini (Admin & Scheduler)',
  })
  @ApiCreatedResponse({
    description: 'The newsletter draft has been successfully generated.',
    type: GenerateNewsletterResponseDto,
  })
  async generateWeekly(
    @Body() dto: GenerateNewsletterDto,
  ): Promise<GenerateNewsletterResponseDto> {
    return this.newsletterService.generateNewsletter(dto);
  }

  @Post('preview-sources')
  @UseGuards(SchedulerOrAdminGuard)
  @ApiBearerAuth()
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Preview approved source concerts before generating a newsletter draft (Admin & Scheduler)',
  })
  @ApiOkResponse({
    description:
      'The source concerts and optional parsed calendar events that would be injected into the newsletter prompt.',
    type: NewsletterSourcePreviewResponseDto,
  })
  async previewSources(
    @Body() dto: GenerateNewsletterDto,
  ): Promise<NewsletterSourcePreviewResponseDto> {
    return this.newsletterService.previewNewsletterSources(dto);
  }

  @Post('push-beehiiv-draft')
  @UseGuards(SchedulerOrAdminGuard)
  @ApiBearerAuth()
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Push generated HTML newsletter content to Beehiiv API v2 as a template-based draft (Admin & Scheduler)',
  })
  @ApiOkResponse({
    description: 'The draft post details created on Beehiiv.',
  })
  async pushBeehiivDraft(
    @Body() dto: PushBeehiivDraftDto,
  ): Promise<BeehiivDraftResponse> {
    const formattedHtml = this.newsletterService.convertMarkdownToHtml(
      dto.htmlContent,
    );
    return this.beehiivService.createDraftFromHtml({
      title: dto.title,
      htmlContent: formattedHtml,
      postTemplateId: dto.postTemplateId,
      publicationId: dto.publicationId,
    });
  }

  @Post('audit-distribution')
  @UseGuards(SchedulerOrAdminGuard)
  @ApiBearerAuth()
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Audit candidate concerts for regional and genre representation balance (Admin & Scheduler)',
  })
  @ApiOkResponse({
    description: 'Regional and genre distribution balance audit report.',
  })
  async auditDistribution(@Body() dto: AuditDistributionDto) {
    return this.auditorService.auditDistribution(dto.events);
  }

  @Post('harvest-lineup')
  @UseGuards(SchedulerOrAdminGuard)
  @ApiBearerAuth()
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Harvest supporting acts or festival multi-band rosters for CRM discovery (Admin & Scheduler)',
  })
  @ApiOkResponse({
    description: 'Discovered candidate artists and CRM expansion report.',
  })
  async harvestLineup(@Body() dto: HarvestLineupDto) {
    let artistNames: string[] = [];
    if (dto.sourceType === 'support_act') {
      const parsed = this.harvesterService.extractSupportActs(dto.rawText);
      artistNames = [parsed.headliner, ...parsed.supportingActs];
    } else {
      artistNames = this.harvesterService.parseFestivalLineup(dto.rawText);
    }

    return this.harvesterService.processDiscoveredArtists(
      artistNames,
      dto.sourceType,
      dto.sourceTitle,
      dto.autoCreateInDb,
    );
  }

  @Post('feedback/diff')
  @UseGuards(SchedulerOrAdminGuard)
  @ApiBearerAuth()
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Run ground-truth diff between original draft and published Beehiiv post (Admin & Scheduler)',
  })
  @ApiOkResponse({
    description:
      'Editorial diff report detailing retained, added, and cut shows and voice calibrations.',
  })
  async diffDraftVsPublished(@Body() dto: NewsletterFeedbackDiffDto) {
    const post = await this.beehiivService.getPost(
      dto.postId,
      dto.publicationId,
    );
    const publishedHtml = post.content?.free?.web || '';
    return this.feedbackService.diffDraftVsPublished(
      dto.postId,
      dto.draftContent,
      publishedHtml,
    );
  }

  @Get('feedback/stats/:postId')
  @UseGuards(SchedulerOrAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Fetch Beehiiv post engagement metrics and compute artist/venue click affinities (Admin & Scheduler)',
  })
  @ApiOkResponse({
    description: 'Post engagement metrics and entity affinity weights.',
  })
  async getPostFeedbackStats(@Param('postId') postId: string) {
    const stats = await this.beehiivService.getPostStats(postId);
    return this.feedbackService.calculateEngagementAffinities(stats);
  }

  @Get('rundown/prior-week')
  @UseGuards(SchedulerOrAdminGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Compile deterministic (0% LLM) Prior-Week EZ Vibes Rundown (Admin & Scheduler)',
  })
  @ApiQuery({ name: 'windowKey', required: false, type: String })
  @ApiQuery({ name: 'beehiivPostId', required: false, type: String })
  @ApiOkResponse({
    description:
      'Deterministic prior-week rundown with verifiedFacts, measuredSignals, unavailableSignals, and markdownSummary.',
  })
  async getPriorWeekRundown(
    @Query('windowKey') windowKey?: string,
    @Query('beehiivPostId') beehiivPostId?: string,
  ) {
    if (!this.priorWeekRundownService) {
      throw new BadRequestException(
        'PriorWeekRundownService is not configured.',
      );
    }
    return this.priorWeekRundownService.compileRundown({
      windowKey,
      beehiivPostId,
    });
  }

  @Get('editorial-preferences')
  @UseGuards(FirebaseAuthGuard, AdminEmailGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Get persistent Firenze editorial preferences & weekly editor notes from agent_memories (Admin only)',
  })
  @ApiQuery({ name: 'windowKey', required: false, type: String })
  async getEditorialPreferences(@Query('windowKey') windowKey?: string) {
    if (!this.editorialPreferencesService) {
      throw new BadRequestException(
        'EditorialPreferencesService is not configured.',
      );
    }
    const trimmedWindowKey = windowKey?.trim();
    if (trimmedWindowKey && !EDITION_WINDOW_KEY_REGEX.test(trimmedWindowKey)) {
      throw new BadRequestException(
        `Invalid windowKey "${trimmedWindowKey}". Expected YYYY-MM-DD format.`,
      );
    }
    const preferences = await this.editorialPreferencesService.getPreferences();
    return {
      ...preferences,
      activeWeeklyNotes:
        this.editorialPreferencesService.getWeeklyNotesForWindow(
          preferences,
          trimmedWindowKey,
        ),
    };
  }

  @Put('editorial-preferences')
  @UseGuards(FirebaseAuthGuard, AdminEmailGuard)
  @ApiBearerAuth()
  @ApiOperation({
    summary:
      'Update persistent Firenze editorial preferences & optional per-windowKey weekly editor notes in agent_memories (Admin only)',
  })
  async updateEditorialPreferences(
    @Body() body: unknown,
    @Req() req?: Request & { user?: { email?: string; uid?: string } },
  ) {
    if (!this.editorialPreferencesService) {
      throw new BadRequestException(
        'EditorialPreferencesService is not configured.',
      );
    }
    const parsed = UpdateFirenzeEditorialPreferencesSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(
        `Invalid editorial preferences payload: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
      );
    }
    const updatedBy = req?.user?.email || req?.user?.uid || 'admin';
    return this.editorialPreferencesService.upsertPreferences(
      parsed.data,
      updatedBy,
    );
  }

  @Post('editions/:windowKey/delta-refresh')
  @UseGuards(SchedulerOrAdminGuard)
  @ApiBearerAuth()
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Re-run Sunday/Monday Delta Refresh for a canonical windowKey with Beehiiv external edit guard (Admin & Scheduler)',
  })
  async deltaRefreshEdition(
    @Param('windowKey') windowKey: string,
    @Body() body?: unknown,
    @Req() req?: Request & { user?: { email?: string; uid?: string } },
  ) {
    if (!this.sundayWorkflowService) {
      throw new BadRequestException(
        'SundayCatalogIntelligenceWorkflowService is not configured.',
      );
    }
    const trimmedWindowKey = windowKey?.trim() ?? '';
    if (!EDITION_WINDOW_KEY_REGEX.test(trimmedWindowKey)) {
      throw new BadRequestException(
        `Invalid windowKey "${windowKey}". Expected YYYY-MM-DD Tuesday anchor.`,
      );
    }
    const parsedBody = this.parseOptionalObjectBody(
      body,
      DeltaRefreshRequestSchema,
      'delta-refresh',
    );
    return this.sundayWorkflowService.runDeltaRefresh(trimmedWindowKey, {
      forceOverwrite: parsedBody.forceOverwrite,
      skipSourceSync: parsedBody.skipSourceSync,
      dryRun: parsedBody.dryRun,
      initiatedByPrincipal: req?.user?.email || req?.user?.uid || 'admin',
    });
  }

  @Post('editions/sunday-pack/trigger')
  @UseGuards(SchedulerOrAdminGuard)
  @ApiBearerAuth()
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary:
      'Trigger durable Sunday Catalog Intelligence & Editorial Pack workflow (Google OIDC Scheduler & Admin)',
  })
  async triggerSundayPack(
    @Body() body?: unknown,
    @Req() req?: AuthenticatedRequest,
  ) {
    const parsedBody = this.parseOptionalObjectBody(
      body,
      SundayPackTriggerRequestSchema,
      'sunday-pack/trigger',
    );
    const windowKey = parsedBody.windowKey
      ? resolveCanonicalEditionWindow(parsedBody.windowKey).windowKey
      : getUpcomingTuesdayWindowKey();
    const initiatedByPrincipal = req?.callerPrincipal?.identifier ?? null;

    if (parsedBody.dryRun === true) {
      if (!this.sundayWorkflowService) {
        throw new ServiceUnavailableException(
          'SundayCatalogIntelligenceWorkflowService is not configured.',
        );
      }
      const result = await this.sundayWorkflowService.runDeltaRefresh(
        windowKey,
        {
          dryRun: true,
          skipSourceSync: true,
          initiatedByPrincipal,
        },
      );
      return {
        accepted: true,
        dryRun: true,
        deduplicated: false,
        windowKey,
        workflowId: SUNDAY_CATALOG_INTELLIGENCE_WORKFLOW_ID,
        dispatched: false,
        result,
      };
    }

    if (!this.workflowRunner || !this.workflowTasksDispatcher) {
      throw new ServiceUnavailableException(
        'Workflow durable dispatch is not configured.',
      );
    }

    this.workflowTasksDispatcher.assertConfigured();

    const { deduplicated, run } =
      await this.workflowRunner.startOrDeduplicateRun({
        workflowId: SUNDAY_CATALOG_INTELLIGENCE_WORKFLOW_ID,
        windowKey,
        triggerType: 'cron',
        missionKey: 'NIDO-OPS-001',
        initiatedByPrincipal,
        inputSummary: {
          windowKey,
          dryRun: false,
          skipSourceSync: false,
          forceOverwrite: false,
        },
      });

    const shouldDispatch = !deduplicated || run.status === 'queued';
    if (shouldDispatch) {
      await this.workflowTasksDispatcher.dispatchRun(run.id);
    }

    return {
      accepted: true,
      dryRun: false,
      deduplicated,
      runId: run.id,
      workflowId: SUNDAY_CATALOG_INTELLIGENCE_WORKFLOW_ID,
      windowKey,
      status: run.status,
      dispatched: shouldDispatch,
    };
  }

  @Post('subscribe')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Publicly subscribe an email address to the EZ Vibes Weekly Top Picks newsletter',
  })
  @ApiOkResponse({
    description: 'Subscription confirmation status.',
  })
  async subscribe(@Body() dto: SubscribeNewsletterDto, @Req() req?: Request) {
    if (dto.website && dto.website.trim().length > 0) {
      throw new BadRequestException('Invalid subscription request.');
    }

    const clientIp = extractClientIp(req);
    this.subscribeRateLimiter.enforce(clientIp);

    return this.beehiivService.subscribeEmail(dto);
  }

  resetSubscribeRateLimits(): void {
    this.subscribeRateLimiter.reset();
  }

  private parseOptionalObjectBody<T extends Record<string, unknown>>(
    body: unknown,
    schema: z.ZodType<T>,
    endpointName: string,
  ): Partial<T> {
    if (body === undefined || body === null || body === '') {
      return {};
    }
    if (typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException(
        `Invalid ${endpointName} request body: expected a JSON object.`,
      );
    }
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(
        `Invalid ${endpointName} request body: ${parsed.error.issues.map((i) => i.message).join('; ')}`,
      );
    }
    return parsed.data;
  }

  private parseOptionalInt(
    raw: string | undefined,
    fieldName: string,
  ): number | undefined {
    if (raw === undefined || raw.trim() === '') {
      return undefined;
    }
    const parsed = Number(raw);
    if (!Number.isInteger(parsed)) {
      throw new BadRequestException(`${fieldName} must be an integer.`);
    }
    return parsed;
  }

  private parseOptionalEnumList<T extends string>(
    raw: string | undefined,
    schema: z.ZodType<T>,
    fieldName: string,
  ): T[] | undefined {
    if (raw === undefined || raw.trim() === '') {
      return undefined;
    }
    const values = raw
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0);
    if (values.length === 0) {
      return undefined;
    }
    const parsed: T[] = [];
    for (const value of values) {
      const result = schema.safeParse(value);
      if (!result.success) {
        throw new BadRequestException(
          `Invalid value "${value}" for ${fieldName}.`,
        );
      }
      parsed.push(result.data);
    }
    return parsed;
  }
}
