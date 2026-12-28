import {
  Injectable,
  Logger,
  InternalServerErrorException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Agent, Runner } from '@google/adk';
import { BeehiivService, BeehiivDraftResponse } from './beehiiv.service';
import {
  NewsletterCatalogService,
  NewsletterSourceConcert,
} from './newsletter-catalog.service';
import { NewsletterAgentToolRegistry } from './agent/newsletter-agent-tool-registry.service';
import { TypeOrmSessionService } from '../apis/agents/session/typeorm-session.service';
import { AgentSupervisorService } from '../apis/agents/agent-supervisor.service';
import { AgentOpsPersistenceService } from '../apis/agents/agent-ops-persistence.service';
import {
  type AgentUsageTotals,
  createUnavailableAgentUsageTotals,
} from '../contracts';
import {
  extractGeminiUsageTotals,
  type GeminiUsageMetadataLike,
  mergeAgentUsageTotals,
} from '../common/ai/gemini-usage.util';
import { formatNewsletterMarkdownToHtml } from './newsletter-html-formatter.util';
import { VenueScoutCoBillCacheService } from './venue-scout-co-bill-cache.service';
import { EditorialPreferencesService } from './editorial-preferences.service';
import { PriorWeekRundownService } from './prior-week-rundown.service';
import { NewsletterEdition } from './entities/newsletter-edition.entity';
import { resolveCanonicalEditionWindow } from './newsletter-window.util';
import {
  JAMBASE_NC_ICAL_URL,
  GOOGLE_CALENDAR_EZ_VIBES_ICAL_URL,
  EZ_VIBES_CORE_ARTISTS,
  EZ_VIBES_CORE_VENUES,
  EZ_VIBES_CORE_FESTIVALS,
} from './newsletter.constants';
import * as fs from 'fs/promises';
import * as path from 'path';

const DEFAULT_GEMINI_MODEL = 'gemini-3.6-flash';

type NewsletterEditionType = 'weekly' | 'monthly' | 'custom';

export interface NewsletterSourcePreview {
  dateRangeLabel: string;
  concerts: NewsletterSourceConcert[];
  calendarEvents: NewsletterSourceConcert[];
  concertsCount: number;
  calendarEventsCount: number;
  totalCount: number;
}

export interface NewsletterRequestParams {
  startDate?: string;
  endDate?: string;
  editionType?: NewsletterEditionType;
  dateRangeLabel?: string;
  weekendRecap?: string;
  featuredShow?: string;
  featuredFestival?: string;
  rawCalendarData?: string;
  useDatabase?: boolean;
  includeJambaseCalendar?: boolean;
  includeGoogleCalendar?: boolean;
  featuredOnly?: boolean;
  topPicksOnly?: boolean;
  excludeConcertIds?: string[];
  cities?: string[];
  genres?: string[];
  venues?: string[];
  region?: string;
  strictFiltering?: boolean;
  autoPushToBeehiiv?: boolean;
  postTemplateId?: string;
  windowKey?: string;
  suppressNestedRunPersistence?: boolean;
}

interface GoogleCalendarEvent {
  summary?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  location?: string;
  description?: string;
}

@Injectable()
export class NewsletterService {
  private readonly logger = new Logger(NewsletterService.name);

  constructor(
    private readonly newsletterCatalogService: NewsletterCatalogService,
    private readonly configService: ConfigService,
    private readonly beehiivService: BeehiivService,
    private readonly toolRegistry: NewsletterAgentToolRegistry,
    private readonly sessionService: TypeOrmSessionService,
    @Optional()
    private readonly supervisorService?: AgentSupervisorService,
    @Optional()
    private readonly venueScoutCacheService?: VenueScoutCoBillCacheService,
    @Optional()
    private readonly agentOpsPersistence?: AgentOpsPersistenceService,
    @Optional()
    private readonly editorialPreferencesService?: EditorialPreferencesService,
    @Optional()
    private readonly priorWeekRundownService?: PriorWeekRundownService,
    @Optional()
    @InjectRepository(NewsletterEdition)
    private readonly editionRepository?: Repository<NewsletterEdition>,
  ) {}

  /**
   * Main entry point to generate the weekly, monthly, or custom top picks newsletter.
   */
  async generateNewsletter(params: NewsletterRequestParams): Promise<{
    newsletterDraft: string;
    concertsCount: number;
    beehiivDraft?: BeehiivDraftResponse;
    usageTotals?: AgentUsageTotals | null;
    sessionId?: string;
  }> {
    const apiKey = this.configService.get<string>('GEMINI_API_KEY')?.trim();
    if (!apiKey) {
      throw new InternalServerErrorException(
        'GEMINI_API_KEY is not configured in the application environment.',
      );
    }

    const modelName =
      this.configService.get<string>('GEMINI_MODEL')?.trim() ||
      DEFAULT_GEMINI_MODEL;

    const resolvedWindow =
      params.windowKey && !params.startDate && !params.endDate
        ? (() => {
            const win = resolveCanonicalEditionWindow(params.windowKey);
            return { start: win.windowStart, end: win.windowEnd };
          })()
        : this.resolveDates(
            params.startDate,
            params.endDate,
            params.editionType || 'weekly',
            params.dateRangeLabel,
          );
    const { start: windowStart, end: windowEnd } = resolvedWindow;
    const preview = await this.previewNewsletterSources(params);
    const combinedConcerts = [...preview.concerts, ...preview.calendarEvents];

    if (combinedConcerts.length === 0) {
      this.logger.warn(
        `No verified concerts or calendar events found for range ${preview.dateRangeLabel}`,
      );
    }

    const cacheService =
      this.venueScoutCacheService ?? new VenueScoutCoBillCacheService();
    const venueScoutContext = cacheService.formatPromptHydrationContext(
      combinedConcerts,
      { windowStart, windowEnd },
    );

    const {
      editorialPreferencesContext,
      weeklyNotesContext,
      resolvedRecapNotes,
      resolvedFeaturedShow,
    } = await this.resolveEditorialPreferencesContext(params);
    const priorWeekContext = await this.buildPriorWeekPromptContext(
      params.windowKey,
    );
    const approvedConcertsManifest =
      this.formatApprovedConcertsManifest(combinedConcerts);

    const systemInstruction = await this.buildPrompt({
      dateRange: preview.dateRangeLabel,
      editionType: params.editionType || 'weekly',
      recapNotes: resolvedRecapNotes,
      featuredShow: resolvedFeaturedShow,
      featuredFestival: params.featuredFestival,
      rawCalendarData:
        'Use the fetchApprovedConcertsTool to retrieve verified catalog events, and verify URLs as necessary.',
      approvedConcertsManifest,
      venueScoutContext,
      priorWeekContext,
      editorialPreferencesContext,
      weeklyNotesContext,
    });

    const allTools = this.toolRegistry.getTools();
    const agentTools =
      params.autoPushToBeehiiv === true
        ? allTools
        : allTools.filter((tool) => tool.name !== 'stageBeehiivDraft');

    const agent = new Agent({
      name: 'Firenze',
      model: modelName,
      description:
        "Nido's live music curation and editorial agent. Prepares the weekly top picks newsletter.",
      // Function provider disables ADK session-state interpolation so literal Beehiiv merge tags like {{ referral_program }} do not throw.
      instruction: () => systemInstruction,
      tools: agentTools,
    });

    // Set API key for ADK models to pick up if they fallback to environment vars
    process.env.GEMINI_API_KEY = apiKey;
    process.env.GOOGLE_GENAI_API_KEY = apiKey;

    const runner = new Runner({
      agent,
      sessionService: this.sessionService,
      appName: 'nido-newsletter-agent',
    });

    this.logger.log(
      `Invoking ADK Agent "Firenze" (${modelName}) to generate newsletter draft...`,
    );
    let activeSessionId: string | undefined;
    let persistedRunId: string | undefined;
    let accumulatedUsage: AgentUsageTotals | null = null;
    const shouldPersistNestedRun = params.suppressNestedRunPersistence !== true;
    try {
      const session = await this.sessionService.createSession({
        appName: 'nido-newsletter-agent',
        userId: 'admin',
      });
      activeSessionId = session.id;
      if (shouldPersistNestedRun) {
        this.supervisorService?.recordAgentRunStart({
          runId: session.id,
          agentKey: 'firenze',
          workflow: 'Weekly Top Picks Curation (@google/adk)',
          missionSummary: `Drafting ${params.editionType || 'weekly'} newsletter (${preview.dateRangeLabel})`,
          initiator: 'admin',
          model: modelName,
        });
      }

      if (shouldPersistNestedRun && this.agentOpsPersistence) {
        try {
          const opsRun = await this.agentOpsPersistence.createRun({
            agentKey: 'firenze',
            workflowId: 'firenze.newsletter.generate',
            externalEvidenceRef: `session:${session.id}`,
            triggerType: 'manual',
            executorType: 'agent',
            aiInvoked: true,
            inputSummary: {
              sessionId: session.id,
              editionType: params.editionType || 'weekly',
              dateRangeLabel: preview.dateRangeLabel,
              concertsCount: preview.totalCount,
              autoPushToBeehiiv: Boolean(params.autoPushToBeehiiv),
            },
          });
          persistedRunId = opsRun.id;
          await this.agentOpsPersistence.transitionRunStatus(
            opsRun.id,
            'running',
          );
        } catch (persistErr) {
          this.logger.warn(
            `Best-effort AgentOpsPersistenceService run start failed: ${persistErr instanceof Error ? persistErr.message : String(persistErr)}`,
          );
        }
      }

      let text = '';
      let stagedHtml = '';
      let stagedTitle = '';
      let beehiivDraftInfo: any = undefined;

      const userMessageText = `Please draft the ${params.editionType || 'weekly'} newsletter for ${preview.dateRangeLabel}.
Start by fetching the approved concerts and verifying ticket URLs.
${params.autoPushToBeehiiv ? `Once the draft is ready, please stage it to Beehiiv as a draft using stageBeehiivDraftTool.` : `Format and output the complete drafted newsletter text in your response. Do not call stageBeehiivDraftTool.`}`;

      for await (const event of runner.runAsync({
        userId: 'admin',
        sessionId: session.id,
        newMessage: {
          role: 'user',
          parts: [{ text: userMessageText }],
        },
      })) {
        const eventUsage = (
          event as { usageMetadata?: GeminiUsageMetadataLike } | undefined
        )?.usageMetadata;
        if (eventUsage) {
          const parsedUsage = extractGeminiUsageTotals(eventUsage, modelName);
          accumulatedUsage = accumulatedUsage
            ? mergeAgentUsageTotals(accumulatedUsage, parsedUsage)
            : parsedUsage;
        }
        if (event.content && event.content.parts) {
          for (const part of event.content.parts) {
            if (part.text) {
              text += part.text;
            }

            // Extract content if the model embedded the newsletter in stageBeehiivDraft arguments
            const fc = (part as any).functionCall;
            if (fc) {
              if (fc.name === 'stageBeehiivDraft' && fc.args?.htmlContent) {
                stagedHtml = fc.args.htmlContent;
                stagedTitle = fc.args.title || '';
              } else if (fc.name === 'adk_request_confirmation') {
                const orig = fc.args?.originalFunctionCall;
                if (
                  orig?.name === 'stageBeehiivDraft' &&
                  orig.args?.htmlContent
                ) {
                  stagedHtml = orig.args.htmlContent;
                  stagedTitle = orig.args.title || '';
                }
              }
            }

            if ((part as any).functionResponse) {
              const fr = (part as any).functionResponse;
              if (fr.name === 'stageBeehiivDraft' && fr.response?.success) {
                beehiivDraftInfo = {
                  id: fr.response.id,
                  status: fr.response.status,
                  title: fr.response.title,
                };
              }
            }
          }
        }
      }

      // If text was empty but model staged the content into stageBeehiivDraft tool call, recover it
      if (!text && stagedHtml) {
        this.logger.log(
          `Recovered newsletter draft from staged tool call payload ("${stagedTitle}").`,
        );
        text = stagedHtml;
      }

      if (!text) {
        throw new InternalServerErrorException(
          'Gemini API returned an empty newsletter draft.',
        );
      }

      // Keep explicit manual push as fallback if ADK agent didn't push when autoPushToBeehiiv is true
      let beehiivDraft: BeehiivDraftResponse | undefined;

      const postTitle =
        stagedTitle || `EZ Vibes Top Picks: ${preview.dateRangeLabel}`;
      const htmlContent = this.convertMarkdownToHtml(text);

      if (params.autoPushToBeehiiv) {
        if (beehiivDraftInfo) {
          this.logger.log(
            `Agent automatically pushed generated newsletter to Beehiiv.`,
          );
          beehiivDraft = beehiivDraftInfo;
        } else {
          this.logger.log(
            `Agent did not auto-push. Falling back to auto-pushing generated newsletter to Beehiiv: "${postTitle}"`,
          );
          beehiivDraft = await this.beehiivService.createDraftFromHtml({
            title: postTitle,
            htmlContent: htmlContent,
            postTemplateId: params.postTemplateId,
          });
        }
        if (shouldPersistNestedRun && activeSessionId) {
          this.supervisorService?.recordAgentRunComplete({
            runId: activeSessionId,
            agentKey: 'firenze',
            status: 'succeeded',
            outputSummary: `Generated & staged "${postTitle}" (${preview.totalCount} concerts) to Beehiiv.`,
            usageTotals: accumulatedUsage,
          });
        }
      } else if (shouldPersistNestedRun && activeSessionId) {
        this.supervisorService?.recordAgentWaitingForHuman({
          runId: activeSessionId,
          agentKey: 'firenze',
          gateTitle: `Confirm Beehiiv Draft: ${postTitle}`,
          gateSummary: `Firenze curated ${preview.totalCount} concerts for ${preview.dateRangeLabel}. Ready for operator confirmation.`,
          usageTotals: accumulatedUsage,
          newsletterDraft: {
            title: postTitle,
            dateRangeLabel: preview.dateRangeLabel,
            concertsCount: preview.totalCount,
            htmlContent,
          },
        });
      }

      if (
        shouldPersistNestedRun &&
        persistedRunId &&
        this.agentOpsPersistence
      ) {
        const finalUsage =
          accumulatedUsage ??
          createUnavailableAgentUsageTotals({
            modelName,
            provider: 'google-gemini',
          });
        try {
          await this.agentOpsPersistence.transitionRunStatus(
            persistedRunId,
            params.autoPushToBeehiiv ? 'succeeded' : 'waiting_for_approval',
            {
              outputSummary: {
                title: postTitle,
                dateRangeLabel: preview.dateRangeLabel,
                concertsCount: preview.totalCount,
                beehiivDraftId: beehiivDraft?.id ?? null,
              },
              usageTotals: finalUsage,
            },
          );
        } catch (persistErr) {
          this.logger.warn(
            `Best-effort AgentOpsPersistenceService run completion failed: ${persistErr instanceof Error ? persistErr.message : String(persistErr)}`,
          );
        }
      }

      return {
        newsletterDraft: text,
        concertsCount: preview.totalCount,
        beehiivDraft,
        usageTotals: accumulatedUsage,
        sessionId: activeSessionId,
      };
    } catch (err) {
      if (
        shouldPersistNestedRun &&
        persistedRunId &&
        this.agentOpsPersistence
      ) {
        try {
          await this.agentOpsPersistence.transitionRunStatus(
            persistedRunId,
            'failed',
            {
              terminalErrorCategory: 'GEMINI_ADK_ERROR',
              usageTotals:
                accumulatedUsage ??
                createUnavailableAgentUsageTotals({
                  modelName,
                  provider: 'google-gemini',
                }),
            },
          );
        } catch (persistErr) {
          this.logger.warn(
            `Best-effort AgentOpsPersistenceService run failure update failed: ${persistErr instanceof Error ? persistErr.message : String(persistErr)}`,
          );
        }
      }
      if (shouldPersistNestedRun && activeSessionId) {
        this.supervisorService?.recordAgentRunComplete({
          runId: activeSessionId,
          agentKey: 'firenze',
          status: 'failed',
          outputSummary: `Newsletter generation failed: ${err.message}`,
          errorCategory: 'GEMINI_ADK_ERROR',
          usageTotals: accumulatedUsage,
        });
      }
      this.logger.error(
        `Gemini API generation failed: ${err.message}`,
        err.stack,
      );
      throw new InternalServerErrorException(
        `Gemini generation failed: ${err.message}`,
      );
    } finally {
      if (!shouldPersistNestedRun && activeSessionId) {
        this.supervisorService?.clearNestedLiveSession?.(
          activeSessionId,
          'firenze',
        );
      }
    }
  }

  async previewNewsletterSources(
    params: NewsletterRequestParams,
  ): Promise<NewsletterSourcePreview> {
    const resolved =
      params.windowKey && !params.startDate && !params.endDate
        ? (() => {
            const win = resolveCanonicalEditionWindow(params.windowKey);
            return {
              start: win.windowStart,
              end: win.windowEnd,
              label: params.dateRangeLabel || win.dateRangeLabel,
            };
          })()
        : this.resolveDates(
            params.startDate,
            params.endDate,
            params.editionType || 'weekly',
            params.dateRangeLabel,
          );
    const { start, end, label } = resolved;

    let concerts: NewsletterSourceConcert[] = [];
    if (params.useDatabase !== false) {
      concerts = await this.newsletterCatalogService.findApprovedConcerts({
        start,
        end,
        cities: params.cities,
        genres: params.genres,
        venues: params.venues,
        region: params.region,
        strictFiltering: params.strictFiltering,
        featuredOnly: params.featuredOnly,
        topPicksOnly: params.topPicksOnly,
        excludeConcertIds: params.excludeConcertIds,
      });
    }

    const rawCalendarEvents: NewsletterSourceConcert[] = [];

    if (params.includeJambaseCalendar) {
      try {
        const jambaseEvents = await this.parseCalendarData(
          JAMBASE_NC_ICAL_URL,
          start.toISOString(),
          end.toISOString(),
          'JamBase Calendar',
        );
        rawCalendarEvents.push(...jambaseEvents);
      } catch (err: any) {
        this.logger.warn(
          `Failed to fetch or parse JamBase iCal feed: ${err.message}`,
        );
      }
    }

    if (params.includeGoogleCalendar) {
      try {
        const gcalEvents = await this.parseCalendarData(
          GOOGLE_CALENDAR_EZ_VIBES_ICAL_URL,
          start.toISOString(),
          end.toISOString(),
          'Google Calendar',
        );
        rawCalendarEvents.push(...gcalEvents);
      } catch (err: any) {
        this.logger.warn(
          `Failed to fetch or parse Google Calendar feed: ${err.message}`,
        );
      }
    }

    if (params.rawCalendarData) {
      const customEvents = await this.parseCalendarData(
        params.rawCalendarData,
        start.toISOString(),
        end.toISOString(),
        'Calendar Feed',
      );
      rawCalendarEvents.push(...customEvents);
    }

    // Deduplicate calendar events against database concerts and each other by normalized title + date
    const seenConcertKeys = new Set(
      concerts.map(
        (c) =>
          `${(c.title || '').toLowerCase().trim()}_${(c.date || '').trim()}`,
      ),
    );

    const calendarEvents: NewsletterSourceConcert[] = [];
    for (const event of rawCalendarEvents) {
      const key = `${(event.title || '').toLowerCase().trim()}_${(event.date || '').trim()}`;
      if (!seenConcertKeys.has(key)) {
        seenConcertKeys.add(key);
        calendarEvents.push(event);
      }
    }

    return {
      dateRangeLabel: label,
      concerts,
      calendarEvents,
      concertsCount: concerts.length,
      calendarEventsCount: calendarEvents.length,
      totalCount: concerts.length + calendarEvents.length,
    };
  }

  async buildPriorWeekPromptContext(activeWindowKey?: string): Promise<string> {
    const lines: string[] = [
      '### PRIOR-WEEK EDITION CONTEXT (DETERMINISTIC — DO NOT INVENT UNAVAILABLE SIGNALS)',
    ];

    let hasAnyEvidence = false;

    if (this.priorWeekRundownService) {
      try {
        const rundown = await this.priorWeekRundownService.compileRundown({
          includeInstagram: false,
          excludeWindowKey: activeWindowKey,
        });
        hasAnyEvidence = true;
        lines.push(
          `- **Latest Prior Edition:** windowKey=${rundown.verifiedFacts.edition.windowKey ?? 'none'}, postId=${rundown.verifiedFacts.edition.beehiivPostId ?? 'none'}, status=${rundown.verifiedFacts.edition.status ?? 'none'}, title=${rundown.verifiedFacts.edition.title ?? 'none'}`,
        );
        if (rundown.verifiedFacts.featuredConcerts.length > 0) {
          lines.push(
            `- **Prior Featured / Top Pick Shows (avoid repeating):** ${rundown.verifiedFacts.featuredConcerts
              .slice(0, 8)
              .map(
                (c) =>
                  `${c.title}${c.venueName ? ` @ ${c.venueName}` : ''}${c.eventDate ? ` (${c.eventDate.slice(0, 10)})` : ''}`,
              )
              .join('; ')}`,
          );
        }
        const bh = rundown.measuredSignals.beehiiv;
        lines.push(
          `- **Measured Beehiiv Signals:** recipients=${bh.recipientsCount}, open_rate=${bh.openRate}, click_rate=${bh.clickRate}, total_clicks=${bh.totalClicks}, unique_clicks=${bh.uniqueClicks}, unsubscribes=${bh.unsubscribes}`,
        );
        if (rundown.unavailableSignals.length > 0) {
          lines.push(
            `- **Unavailable Signals (do NOT guess or fabricate):** ${rundown.unavailableSignals
              .map((s) => `${s.source}.${s.signal}`)
              .join(', ')}`,
          );
        }
      } catch (err: any) {
        this.logger.warn(
          `Prior-week rundown context skipped: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    if (this.editionRepository) {
      try {
        const recentEditions = await this.editionRepository.find({
          order: { publishedAt: 'DESC', createdAt: 'DESC' },
          take: 3,
        });
        const priorEditions = recentEditions.filter(
          (ed) => !activeWindowKey || ed.windowKey !== activeWindowKey,
        );
        if (priorEditions.length > 0) {
          hasAnyEvidence = true;
          lines.push('- **Recent Edition Ledger (last 2-3 editions):**');
          for (const ed of priorEditions.slice(0, 3)) {
            const meta = ed.spotlightMetadata ?? {};
            const subject =
              typeof meta.subjectLine === 'string'
                ? meta.subjectLine
                : typeof meta.title === 'string'
                  ? meta.title
                  : 'untitled';
            const theme =
              typeof meta.campaignTheme === 'string'
                ? `, theme="${meta.campaignTheme}"`
                : '';
            lines.push(
              `  - ${ed.windowKey} [${ed.status}]: "${subject}"${theme} (${ed.featuredConcertIds?.length ?? 0} featured concerts)`,
            );
          }
        }
      } catch (err: any) {
        this.logger.warn(
          `Recent newsletter_editions context skipped: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    if (!hasAnyEvidence) {
      lines.push(
        '- No prior edition context available. Treat all engagement signals as `unavailable`.',
      );
    }

    return lines.join('\n');
  }

  private async resolveEditorialPreferencesContext(
    params: NewsletterRequestParams,
  ): Promise<{
    editorialPreferencesContext?: string;
    weeklyNotesContext?: string;
    resolvedRecapNotes?: string;
    resolvedFeaturedShow?: string;
  }> {
    if (!this.editorialPreferencesService) {
      return {
        resolvedRecapNotes: params.weekendRecap,
        resolvedFeaturedShow: params.featuredShow,
      };
    }

    try {
      const prefs = await this.editorialPreferencesService.getPreferences();
      const weeklyNotes =
        this.editorialPreferencesService.getWeeklyNotesForWindow(
          prefs,
          params.windowKey,
        );
      return {
        editorialPreferencesContext:
          this.editorialPreferencesService.formatGlobalPreferencesContext(
            prefs,
          ),
        weeklyNotesContext:
          this.editorialPreferencesService.formatWeeklyNotesContext(
            prefs,
            params.windowKey,
          ),
        resolvedRecapNotes:
          params.weekendRecap?.trim() || weeklyNotes?.weekendRecap,
        resolvedFeaturedShow:
          params.featuredShow?.trim() || weeklyNotes?.featuredShowHint,
      };
    } catch (err: any) {
      this.logger.warn(
        `Editorial preferences lookup failed; continuing with request params: ${err instanceof Error ? err.message : String(err)}`,
      );
      return {
        resolvedRecapNotes: params.weekendRecap,
        resolvedFeaturedShow: params.featuredShow,
      };
    }
  }

  formatApprovedConcertsManifest(concerts: NewsletterSourceConcert[]): string {
    const MAX_MANIFEST_ITEMS = 30;
    if (concerts.length === 0) {
      return 'Approved concerts count: 0. Do NOT invent or list any shows in Top Picks Schedule; emit the exact empty-calendar notice.';
    }
    const lines: string[] = [
      `Approved concerts count: ${concerts.length} (STRICT GROUND TRUTH — list ONLY concerts from this manifest; NEVER invent, pad, or extrapolate additional shows):`,
    ];
    const bounded = concerts.slice(0, MAX_MANIFEST_ITEMS);
    bounded.forEach((concert, idx) => {
      const dateStr = (concert.date || 'Unknown Date').slice(0, 16);
      const artistsPart = concert.artists?.trim()
        ? ` | Artists: ${concert.artists.trim()}`
        : '';
      const ticketPart = concert.ticketUrl?.trim()
        ? ` | Ticket URL: ${concert.ticketUrl.trim()}`
        : ' | Ticket URL: none';
      lines.push(
        `${idx + 1}. ${concert.title} | Date: ${dateStr} | Venue: ${concert.venue}${artistsPart}${ticketPart}`,
      );
    });
    if (concerts.length > MAX_MANIFEST_ITEMS) {
      lines.push(
        `... (${concerts.length - MAX_MANIFEST_ITEMS} additional approved concerts available via fetchApprovedConcertsTool)`,
      );
    }
    return lines.join('\n');
  }

  async buildPrompt(params: {
    dateRange: string;
    editionType: string;
    recapNotes?: string;
    featuredShow?: string;
    featuredFestival?: string;
    rawCalendarData: string;
    approvedConcertsManifest?: string;
    venueScoutContext?: string;
    priorWeekContext?: string;
    editorialPreferencesContext?: string;
    weeklyNotesContext?: string;
  }): Promise<string> {
    const promptPath = path.join(
      process.cwd(),
      '.gemini/prompts/weekly_top_picks.md',
    );
    let template = '';
    try {
      template = await fs.readFile(promptPath, 'utf-8');
    } catch (err) {
      template = this.getDefaultPromptTemplate();
    }

    const editionType = params.editionType || 'weekly';
    if (editionType === 'monthly') {
      template = template.replace(
        'draft the weekly "Top Picks" newsletter',
        'draft the monthly "Top Picks" newsletter',
      );
      template = template.replace(
        '# EZ Vibes Weekly Top Picks:',
        '# EZ Vibes Monthly Top Picks:',
      );
    } else if (editionType === 'custom') {
      template = template.replace(
        '# EZ Vibes Weekly Top Picks:',
        '# EZ Vibes Top Picks:',
      );
    }

    // Strip any INPUT VARIABLES placeholder section so the entire static instruction,
    // taste profile, core rosters, and output format form a single byte-for-byte
    // invariant prefix for Gemini implicit context caching.
    const staticTemplatePrefix = template
      .replace(/\n*---\s*\n+### INPUT VARIABLES[\s\S]*$/i, '')
      .replace(/\n*### INPUT VARIABLES[\s\S]*?(?=\n---\n|$)/i, '')
      .trimEnd();

    const staticEditorialProfile = `### EDITORIAL TASTE PROFILE & VOICE GUIDELINES (LEARNED FROM PRODUCTION EDITIONS)
- **Voice & Identity:** You are the authentic editorial voice of Evan and Camille, founders of EZ Vibes. Warm, soulful, local NC scene insider, community-first.
- **Scene DNA:** Jam-adjacent, funk, soul, bluegrass, roots, psychedelic rock, Americana, reggae.
- **Priority Artist Radar:** ${EZ_VIBES_CORE_ARTISTS.join(', ')}.
- **Priority Venue Roster:** ${EZ_VIBES_CORE_VENUES.join(', ')}.
- **Priority Festival Roster:** ${EZ_VIBES_CORE_FESTIVALS.join(', ')}.
- **Strict Grounding Rule (Zero Hallucination):** The Priority Artist Radar, Priority Venue Roster, and Priority Festival Roster above are ranking and highlighting preferences ONLY — NEVER a source of shows. ONLY include concerts present in the verified approved catalog for this window. If only 1–3 concerts are approved, list ONLY those 1–3 concerts and NEVER invent, pad, or extrapolate additional shows.
- **Language Discipline:** Natural scene vocabulary ("in the pocket", "heaters", "heads", "bring a friend"). Strictly avoid corporate superlatives ("a night you won't forget", "must-see sensation"), fake firsthand attendance, or forced hype.
- **Production Benchmark Rules:**
  - The EZ Vibes Update: 90–140 words max (1–2 short paragraphs). If no recap notes were provided, emit [EDITOR RECAP PLACEHOLDER].
  - Featured Show: 80–120 words max (1–2 punchy paragraphs, zero nested subheadings). Omit Featured Festival unless explicitly provided.
  - Top Picks Schedule: Title Case H3 date headers (### Friday, April 24), comma-separated artist bills (never "w/" or "with"), doors/showtimes on venue line, 1-sentence *The Vibe:* (12–22 words max). Never put door/show times in parentheses at the end of *The Vibe*.
  - High-Signal Mid-Post Poll: 4 specific shows/venues from the issue or regional guide roll-call (no generic fluff polls).
  - Sign-off: "Find a show and bring a friend,\\nEvan Bonertz and Camille Tate from EZ Vibes".`;

    const recapValue =
      params.recapNotes?.trim() ||
      '[EDITOR RECAP PLACEHOLDER] (No weekly recap notes provided — do not fabricate personal attendance.)';

    const dynamicBlocks: string[] = ['### PER-RUN DYNAMIC CONTEXT', ''];

    // Put semi-static global editorial preferences first inside dynamic context for max prefix cache overlap.
    if (params.editorialPreferencesContext?.trim()) {
      dynamicBlocks.push(params.editorialPreferencesContext.trim(), '');
    }

    dynamicBlocks.push(
      `- **Date Range:** ${params.dateRange}`,
      `- **Weekend Recap Notes:** ${recapValue}`,
      `- **Featured Show Notes:** ${params.featuredShow || 'None specified.'}`,
      `- **Featured Festival Notes:** ${params.featuredFestival || 'None specified.'}`,
      `- **Raw Calendar Dump / ICS Feed Data:** ${params.rawCalendarData}`,
      ...(params.approvedConcertsManifest?.trim()
        ? [
            '',
            '### APPROVED CONCERT MANIFEST (GROUND TRUTH FOR THIS WINDOW)',
            params.approvedConcertsManifest.trim(),
          ]
        : []),
      '',
      '### VENUE SCOUT & CO-BILL CACHE',
      params.venueScoutContext ||
        'No cached venue scout or co-bill metadata provided.',
    );

    if (params.priorWeekContext?.trim()) {
      dynamicBlocks.push('', params.priorWeekContext.trim());
    }

    if (params.weeklyNotesContext?.trim()) {
      dynamicBlocks.push('', params.weeklyNotesContext.trim());
    }

    return `${staticTemplatePrefix}\n\n${staticEditorialProfile}\n\n---\n\n${dynamicBlocks.join('\n')}`;
  }

  public convertMarkdownToHtml(markdown: string): string {
    return formatNewsletterMarkdownToHtml(markdown);
  }

  private resolveDates(
    startDateStr?: string,
    endDateStr?: string,
    editionType: NewsletterEditionType = 'weekly',
    customLabel?: string,
  ): { start: Date; end: Date; label: string } {
    const now = new Date();
    let start: Date;
    let end: Date;

    if (startDateStr && endDateStr) {
      start = new Date(startDateStr);
      end = new Date(endDateStr);
    } else {
      const dayOfWeek = now.getDay();
      const daysUntilTuesday = (2 - dayOfWeek + 7) % 7;
      start = new Date(now);
      start.setDate(now.getDate() + daysUntilTuesday);
      start.setHours(0, 0, 0, 0);

      end = new Date(start);
      end.setDate(start.getDate() + 5);
      end.setHours(23, 59, 59, 999);
    }

    const options: Intl.DateTimeFormatOptions = {
      weekday: 'long',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    };
    const startFmt = start.toLocaleDateString('en-US', options);
    const endFmt = end.toLocaleDateString('en-US', options);

    let label = customLabel;
    if (
      label &&
      /^\d{4}-\d{2}-\d{2}\s*[-–—]\s*\d{4}-\d{2}-\d{2}$/.test(label.trim())
    ) {
      const parts = label.trim().split(/\s*[-–—]\s*/);
      const s = new Date(parts[0] + 'T00:00:00');
      const e = new Date(parts[1] + 'T23:59:59');
      const sMonth = s.toLocaleDateString('en-US', { month: 'short' });
      const eMonth = e.toLocaleDateString('en-US', { month: 'short' });
      label =
        sMonth === eMonth && s.getFullYear() === e.getFullYear()
          ? `${sMonth} ${s.getDate()} – ${e.getDate()}, ${s.getFullYear()}`
          : `${sMonth} ${s.getDate()} – ${eMonth} ${e.getDate()}, ${e.getFullYear()}`;
    }

    if (!label) {
      label = `${startFmt} - ${endFmt}`;
    }

    return { start, end, label };
  }

  private async parseCalendarData(
    rawInput: string,
    timeMin?: string,
    timeMax?: string,
    sourceName: string = 'Calendar Feed (ICS)',
  ): Promise<NewsletterSourceConcert[]> {
    let content = rawInput.trim();

    if (content.startsWith('http://') || content.startsWith('https://')) {
      try {
        const response = await fetch(content, {
          method: 'GET',
          headers: {
            'User-Agent': 'Mozilla/5.0',
            Accept: 'text/calendar,text/plain,application/ics,*/*',
          },
        });
        if (!response.ok) return [];
        content = (await response.text()).trim();
      } catch {
        return [];
      }
    }

    if (content.includes('BEGIN:VCALENDAR')) {
      try {
        const events = this.parseIcalEvents(content).filter((event) =>
          this.isWithinRange(event, timeMin, timeMax),
        );

        return events.map((event) => {
          const parsedStart = this.parseIcalDate(
            event.start?.dateTime || event.start?.date,
          );
          return {
            title: event.summary || 'Untitled show',
            date: parsedStart
              ? parsedStart.toISOString()
              : event.start?.dateTime || event.start?.date || 'Unknown Date',
            venue: event.location || 'Unknown Venue',
            description: event.description || '',
            isTopPick: false,
            topPickScore: 0,
            isHighlightArtist: false,
            isPartnerArtist: false,
            source: sourceName,
          };
        });
      } catch {
        // Fall back
      }
    }

    if (content.startsWith('[') || content.startsWith('{')) {
      try {
        const parsed = JSON.parse(content);
        const array = Array.isArray(parsed) ? parsed : [parsed];
        return array.map((item) => ({
          title: item.title || item.summary || item.name || 'Untitled show',
          date: item.date || item.start || item.dateTime || 'Unknown Date',
          venue: item.venue || item.location || 'Unknown Venue',
          description: item.description || item.desc || '',
          isTopPick: false,
          topPickScore: 0,
          isHighlightArtist: false,
          isPartnerArtist: false,
          source: 'Calendar Feed (JSON)',
        }));
      } catch {
        // Fall back
      }
    }

    return [
      {
        rawText: content,
        title: 'Raw calendar text',
        date: 'Unknown Date',
        venue: 'Unknown Venue',
        isTopPick: false,
        topPickScore: 0,
        isHighlightArtist: false,
        isPartnerArtist: false,
        source: 'Calendar Text Dump',
      },
    ];
  }

  private parseIcalEvents(text: string): GoogleCalendarEvent[] {
    // Unfold RFC 5545 folded continuation lines before property extraction
    const unfolded = text.replace(/\r?\n[ \t]/g, '');
    const lines = unfolded.split(/\r?\n/);
    const events: GoogleCalendarEvent[] = [];
    let current: GoogleCalendarEvent | null = null;

    for (const line of lines) {
      if (line === 'BEGIN:VEVENT') {
        current = {};
      } else if (line === 'END:VEVENT') {
        if (current) events.push(current);
        current = null;
      } else if (current) {
        const summary = this.extractIcalPropValue(line, 'SUMMARY');
        if (summary !== null) {
          current.summary = this.unescapeIcalText(summary);
          continue;
        }
        const location = this.extractIcalPropValue(line, 'LOCATION');
        if (location !== null) {
          current.location = this.unescapeIcalText(location);
          continue;
        }
        const description = this.extractIcalPropValue(line, 'DESCRIPTION');
        if (description !== null) {
          current.description = this.unescapeIcalText(description);
          continue;
        }
        const dtStart = this.extractIcalPropValue(line, 'DTSTART');
        if (dtStart !== null) {
          current.start = { dateTime: dtStart.trim() };
        }
      }
    }

    return events;
  }

  private extractIcalPropValue(line: string, propName: string): string | null {
    const match = line.match(new RegExp(`^${propName}(?:;[^:]*)?:(.*)$`, 'i'));
    return match ? (match[1] ?? '') : null;
  }

  private unescapeIcalText(value: string): string {
    return value
      .replace(/\\n/gi, '\n')
      .replace(/\\,/g, ',')
      .replace(/\\;/g, ';')
      .replace(/\\\\/g, '\\');
  }

  private parseIcalDate(rawValue?: string): Date | null {
    const trimmed = rawValue?.trim();
    if (!trimmed) return null;

    const dateOnly = trimmed.match(/^(\d{4})(\d{2})(\d{2})$/);
    if (dateOnly) {
      const parsed = new Date(
        `${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}T12:00:00.000Z`,
      );
      return Number.isNaN(parsed.getTime()) ? null : parsed;
    }

    const dateTime = trimmed.match(
      /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/i,
    );
    if (dateTime) {
      const iso = `${dateTime[1]}-${dateTime[2]}-${dateTime[3]}T${dateTime[4]}:${dateTime[5]}:${dateTime[6]}${dateTime[7] ? 'Z' : ''}`;
      const parsed = new Date(iso);
      return Number.isNaN(parsed.getTime()) ? null : parsed;
    }

    const parsed = new Date(trimmed);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }

  private isWithinRange(
    event: GoogleCalendarEvent,
    min?: string,
    max?: string,
  ): boolean {
    if (!min || !max) return true;
    const startStr = event.start?.dateTime || event.start?.date;
    const date = this.parseIcalDate(startStr);
    if (!date) return false;
    return date >= new Date(min) && date <= new Date(max);
  }

  private getDefaultPromptTemplate(): string {
    return `You are the lead editor for EZ Vibes, an open live music discovery catalog.
Create a high-energy, engaging weekly live music newsletter for the target date range provided in PER-RUN DYNAMIC CONTEXT.

### Formatting Instructions:
1. Quick Hits section with weekend highlights and top picks.
2. Featured Show breakdown with artist, venue, and vibe.
3. Chronological listing of top picks grouped by genre or venue.
4. Keep the tone enthusiastic, accurate, and concise.`;
  }
}
