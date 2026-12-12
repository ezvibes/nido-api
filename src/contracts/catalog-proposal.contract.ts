import { z } from 'zod';

/**
 * Bounded change types for catalog change proposals.
 * additions: new shows discovered in external feeds.
 * updates: changes to existing scheduled/approved concerts.
 * cancellations: external feed marked event as cancelled/postponed.
 * duplicates: external feed event matches existing approved concert with no detected changes.
 */
export const CatalogChangeTypeSchema = z.enum([
  'addition',
  'update',
  'cancellation',
  'duplicate',
]);

export type CatalogChangeType = z.infer<typeof CatalogChangeTypeSchema>;

/**
 * Review status for staged catalog change proposals.
 */
export const CatalogProposalStatusSchema = z.enum([
  'pending',
  'approved',
  'rejected',
]);

export type CatalogProposalStatus = z.infer<typeof CatalogProposalStatusSchema>;

/**
 * Verification mode indicating how proposed patch details were resolved.
 */
export const VerificationModeSchema = z.enum([
  'deterministic',
  'heuristic',
  'gemini',
  'deterministic_fallback',
]);

export type VerificationMode = z.infer<typeof VerificationModeSchema>;

/**
 * Single field difference representation between target concert and proposed incoming event.
 */
export const FieldDiffSchema = z
  .object({
    field: z.string(),
    oldValue: z.unknown().nullable(),
    newValue: z.unknown().nullable(),
  })
  .strict();

export type FieldDiff = z.infer<typeof FieldDiffSchema>;

/**
 * Map of field diffs for staged update / cancellation proposals.
 */
export const FieldDiffMapSchema = z.record(
  z.string(),
  z
    .object({
      oldValue: z.unknown().nullable(),
      newValue: z.unknown().nullable(),
    })
    .strict(),
);

export type FieldDiffMap = z.infer<typeof FieldDiffMapSchema>;

/**
 * Source identity contract for incoming feed events.
 */
export const FeedSourceIdentitySchema = z
  .object({
    sourceId: z.string().min(1).max(128),
    sourceType: z
      .enum(['ical', 'gcal', 'feed', 'api', 'custom'])
      .default('ical'),
    sourceUrl: z.string().url().max(2048).optional(),
    sourceName: z.string().max(128).optional(),
  })
  .strict();

export type FeedSourceIdentity = z.infer<typeof FeedSourceIdentitySchema>;

/**
 * Detailed provenance tracking for every staged proposal.
 * Preserves source identity, raw event payload, and deterministic extraction details.
 */
export const ProposalProvenanceSchema = z
  .object({
    sourceId: z.string().min(1).max(128),
    sourceType: z.string().min(1).max(64),
    sourceUrl: z.string().optional().nullable(),
    sourceName: z.string().optional().nullable(),
    sourceEventId: z.string().min(1).max(255),
    retrievedAt: z.string(),
    rawEvent: z.record(z.string(), z.unknown()),
    extractionMethod: VerificationModeSchema.default('deterministic'),
    confidence: z.number().min(0).max(1).optional(),
    warnings: z.array(z.string()).optional(),
  })
  .strict();

export type ProposalProvenance = z.infer<typeof ProposalProvenanceSchema>;

/**
 * Proposed venue details normalized from raw feed event location.
 */
export const ProposedVenuePatchSchema = z
  .object({
    name: z.string().min(1),
    address: z.string().optional(),
    city: z.string().optional(),
    state: z.string().optional(),
    postalCode: z.string().optional(),
    country: z.string().optional(),
  })
  .strict();

export type ProposedVenuePatch = z.infer<typeof ProposedVenuePatchSchema>;

/**
 * Proposed concert details staged for human admin review.
 * Does NOT mutate canonical concerts or bands until explicitly approved.
 */
export const ProposedConcertPatchSchema = z
  .object({
    title: z.string().min(1),
    startsAt: z.string().datetime(),
    endsAt: z.string().datetime().nullable().optional(),
    venue: ProposedVenuePatchSchema.nullable().optional(),
    artistNames: z.array(z.string()).default([]),
    genre: z.string().nullable().optional(),
    description: z.string().nullable().optional(),
    ticketUrl: z.string().nullable().optional(),
    ageRestriction: z.string().nullable().optional(),
    price: z.string().nullable().optional(),
    catalogStatus: z
      .enum(['active', 'hidden', 'archived', 'cancelled', 'postponed'])
      .optional(),
  })
  .strict();

export type ProposedConcertPatch = z.infer<typeof ProposedConcertPatchSchema>;

/**
 * Universal feed event representation consumed by deterministic reconciliation.
 */
export const FeedEventInputSchema = z
  .object({
    id: z.string().min(1),
    status: z.string().optional(),
    summary: z.string().optional(),
    description: z.string().optional(),
    location: z.string().optional(),
    start: z
      .object({
        dateTime: z.string().optional(),
        date: z.string().optional(),
        timeZone: z.string().optional(),
      })
      .optional(),
    end: z
      .object({
        dateTime: z.string().optional(),
        date: z.string().optional(),
        timeZone: z.string().optional(),
      })
      .optional(),
    updated: z.string().optional(),
    created: z.string().optional(),
    htmlLink: z.string().optional(),
  })
  .passthrough();

export type FeedEventInput = z.infer<typeof FeedEventInputSchema>;

/**
 * Input for offline feed event reconciliation.
 */
export const ReconciliationAdditionInputSchema = z
  .object({
    source: FeedSourceIdentitySchema,
    event: FeedEventInputSchema,
    retrievedAt: z.string().optional(),
    targetConcertId: z.string().uuid().optional(),
  })
  .strict();

export type ReconciliationAdditionInput = z.infer<
  typeof ReconciliationAdditionInputSchema
>;

/**
 * Output summary produced by proposal reconciliation.
 */
export const ReconciliationSummarySchema = z
  .object({
    proposalId: z.string().uuid(),
    sourceId: z.string(),
    sourceEventId: z.string(),
    changeType: CatalogChangeTypeSchema,
    status: CatalogProposalStatusSchema,
    isDuplicate: z.boolean(),
    completenessPassed: z.boolean().default(false),
    verificationMode: VerificationModeSchema.default('deterministic'),
  })
  .strict();

export type ReconciliationSummary = z.infer<typeof ReconciliationSummarySchema>;

/**
 * 1-Click batch approval DTO schema.
 */
export const BatchProposalApprovalDtoSchema = z
  .object({
    proposalIds: z.array(z.string().uuid()).min(1),
  })
  .strict();

export type BatchProposalApprovalDto = z.infer<
  typeof BatchProposalApprovalDtoSchema
>;

/**
 * Source Registry schema.
 */
export const CatalogSourceSchema = z
  .object({
    id: z.string().min(1).max(128),
    name: z.string().min(1).max(255),
    sourceType: z.enum(['gcal', 'ical']),
    url: z.string().min(1),
    region: z.string().default('nc'),
    isActive: z.boolean().default(true),
    lastFetchedAt: z.string().datetime().nullable().optional(),
    lastSnapshotUri: z.string().nullable().optional(),
  })
  .strict();

export type CatalogSourceContract = z.infer<typeof CatalogSourceSchema>;
