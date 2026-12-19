import { z } from 'zod';
import { InstagramInsightMetricSchema } from './instagram.contract';

export const NumericOrUnavailableSchema = z.union([
  z.number().nonnegative(),
  z.literal('unavailable'),
]);

export type NumericOrUnavailable = z.infer<typeof NumericOrUnavailableSchema>;

export const RundownEditionFactSchema = z.object({
  source: z.enum(['newsletter_editions', 'beehiiv_discovery', 'none']),
  windowKey: z.string().nullable(),
  beehiivPostId: z.string().nullable(),
  status: z.enum(['draft', 'confirmed']).nullable(),
  title: z.string().nullable(),
  webUrl: z.string().nullable(),
  draftStagedAt: z.string().datetime().nullable(),
  publishedAt: z.string().datetime().nullable(),
});

export const RundownFeaturedConcertFactSchema = z.object({
  id: z.string(),
  title: z.string(),
  eventDate: z.string().nullable(),
  venueName: z.string().nullable(),
  city: z.string().nullable(),
  ticketUrl: z.string().nullable(),
});

export const RundownVerifiedFactsSchema = z.object({
  edition: RundownEditionFactSchema,
  featuredConcerts: z.array(RundownFeaturedConcertFactSchema),
  spotlights: z.record(z.string(), z.unknown()).nullable(),
});

export const RundownBeehiivSignalsSchema = z.object({
  postId: z.string().nullable(),
  recipientsCount: NumericOrUnavailableSchema,
  openRate: NumericOrUnavailableSchema,
  clickRate: NumericOrUnavailableSchema,
  totalClicks: NumericOrUnavailableSchema,
  uniqueClicks: NumericOrUnavailableSchema,
  unsubscribes: NumericOrUnavailableSchema,
  topLinks: z.array(
    z.object({
      url: z.string(),
      clicks: z.number(),
      uniqueClicks: z.number(),
    }),
  ),
  editorialDiff: z
    .object({
      postId: z.string(),
      draftWordCount: z.number(),
      publishedWordCount: z.number(),
      retainedShows: z.array(z.string()),
      addedShows: z.array(z.string()),
      removedShows: z.array(z.string()),
      voiceCalibrations: z.array(z.string()),
      summary: z.string(),
    })
    .nullable(),
  engagementAffinity: z
    .object({
      postId: z.string(),
      openRate: NumericOrUnavailableSchema,
      clickRate: NumericOrUnavailableSchema,
      totalClicks: NumericOrUnavailableSchema,
      ticketLinkClicks: z.number(),
      spotifyClicks: z.number(),
      entityAffinities: z.array(
        z.object({
          entityName: z.string(),
          type: z.enum(['artist', 'venue', 'general']),
          clicks: z.number(),
          uniqueClicks: z.number(),
          affinityWeight: z.number(),
        }),
      ),
      topPerformers: z.array(z.string()),
      curationAdvice: z.array(z.string()),
    })
    .nullable(),
});

export const RundownInstagramMediaSignalSchema = z.object({
  id: z.string(),
  mediaType: z.string(),
  permalink: z.string().nullable(),
  timestamp: z.string().nullable(),
  likeCount: z.number().int().nonnegative().nullable(),
  commentsCount: z.number().int().nonnegative().nullable(),
  insights: z
    .object({
      reach: InstagramInsightMetricSchema,
      impressions: InstagramInsightMetricSchema,
      likes: InstagramInsightMetricSchema,
      comments: InstagramInsightMetricSchema,
      shares: InstagramInsightMetricSchema,
      saved: InstagramInsightMetricSchema,
      plays: InstagramInsightMetricSchema,
      totalInteractions: InstagramInsightMetricSchema,
    })
    .nullable(),
});

export const RundownInstagramSignalsSchema = z.object({
  status: z.enum(['available', 'unavailable']),
  mediaCount: z.number().int().nonnegative(),
  recentMedia: z.array(RundownInstagramMediaSignalSchema),
});

export const RundownMeasuredSignalsSchema = z.object({
  beehiiv: RundownBeehiivSignalsSchema,
  instagram: RundownInstagramSignalsSchema,
});

export const RundownUnavailableSignalSchema = z.object({
  source: z.enum([
    'beehiiv',
    'instagram',
    'newsletter_editions',
    'feedback_loop',
  ]),
  signal: z.string().min(1),
  reason: z.string().min(1),
});

export const PriorWeekRundownSchema = z.object({
  generatedAt: z.string().datetime(),
  verifiedFacts: RundownVerifiedFactsSchema,
  measuredSignals: RundownMeasuredSignalsSchema,
  unavailableSignals: z.array(RundownUnavailableSignalSchema),
  markdownSummary: z.string(),
});

export type PriorWeekRundown = z.infer<typeof PriorWeekRundownSchema>;
export type RundownUnavailableSignal = z.infer<
  typeof RundownUnavailableSignalSchema
>;
