import { z } from 'zod';

export const WeeklyEditorNotesSchema = z
  .object({
    weekendRecap: z.string().max(4000).optional(),
    featuredShowHint: z.string().max(1000).optional(),
    partnerShoutout: z.string().max(1000).optional(),
    updatedAt: z.string().datetime().optional(),
  })
  .strict();

export type WeeklyEditorNotes = z.infer<typeof WeeklyEditorNotesSchema>;

export const FirenzeEditorialPreferencesSchema = z
  .object({
    priorityArtists: z.array(z.string().min(1).max(120)).max(500).default([]),
    partnerVenues: z.array(z.string().min(1).max(160)).max(500).default([]),
    preferredRegions: z.array(z.string().min(1).max(120)).max(50).default([]),
    preferredGenres: z.array(z.string().min(1).max(80)).max(100).default([]),
    weeklyNotes: z
      .record(z.string().regex(/^\d{4}-\d{2}-\d{2}$/), WeeklyEditorNotesSchema)
      .default({}),
    updatedAt: z.string().datetime().optional(),
    updatedBy: z.string().max(255).optional(),
  })
  .strict();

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
  .strict();

export type UpdateFirenzeEditorialPreferencesInput = z.infer<
  typeof UpdateFirenzeEditorialPreferencesSchema
>;
