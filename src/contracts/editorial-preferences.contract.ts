import { z } from 'zod';

const WeeklyEditorNotesBaseSchema = z.object({
  weekendRecap: z.string().max(4000).optional(),
  featuredShowHint: z.string().max(1000).optional(),
  partnerShoutout: z.string().max(1000).optional(),
  updatedAt: z.string().datetime().optional(),
});

export const WeeklyEditorNotesSchema = WeeklyEditorNotesBaseSchema.strict();

export type WeeklyEditorNotes = z.infer<typeof WeeklyEditorNotesSchema>;

const FirenzeEditorialPreferencesBaseSchema = z.object({
  priorityArtists: z.array(z.string().min(1).max(120)).max(500).default([]),
  partnerVenues: z.array(z.string().min(1).max(160)).max(500).default([]),
  preferredRegions: z.array(z.string().min(1).max(120)).max(50).default([]),
  preferredGenres: z.array(z.string().min(1).max(80)).max(100).default([]),
  weeklyNotes: z
    .record(z.string().regex(/^\d{4}-\d{2}-\d{2}$/), WeeklyEditorNotesSchema)
    .default({}),
  updatedAt: z.string().datetime().optional(),
  updatedBy: z.string().max(255).optional(),
});

export const FirenzeEditorialPreferencesSchema =
  FirenzeEditorialPreferencesBaseSchema.strict();

/**
 * Non-strict schema for reading legacy/forward-compatible JSONB records from agent_memories.
 * Strips unknown keys instead of discarding persisted operator preferences.
 */
export const FirenzeEditorialPreferencesReadSchema = z.object({
  priorityArtists: z.array(z.string().min(1).max(120)).max(500).default([]),
  partnerVenues: z.array(z.string().min(1).max(160)).max(500).default([]),
  preferredRegions: z.array(z.string().min(1).max(120)).max(50).default([]),
  preferredGenres: z.array(z.string().min(1).max(80)).max(100).default([]),
  weeklyNotes: z
    .record(
      z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      WeeklyEditorNotesBaseSchema,
    )
    .default({}),
  updatedAt: z.string().datetime().optional(),
  updatedBy: z.string().max(255).optional(),
});

export type FirenzeEditorialPreferences = z.infer<
  typeof FirenzeEditorialPreferencesSchema
>;

export const UpdateFirenzeEditorialPreferencesSchema = z
  .object({
    priorityArtists: z.array(z.string().min(1).max(120)).max(500).optional(),
    partnerVenues: z.array(z.string().min(1).max(160)).max(500).optional(),
    preferredRegions: z.array(z.string().min(1).max(120)).max(50).optional(),
    preferredGenres: z.array(z.string().min(1).max(80)).max(100).optional(),
    windowKey: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'windowKey must be YYYY-MM-DD')
      .optional(),
    weeklyNotes: WeeklyEditorNotesSchema.optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.weeklyNotes !== undefined && !data.windowKey) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['windowKey'],
        message: 'windowKey is required when weeklyNotes is provided.',
      });
    }
  });

export type UpdateFirenzeEditorialPreferencesInput = z.infer<
  typeof UpdateFirenzeEditorialPreferencesSchema
>;
