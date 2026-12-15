import { z } from "zod";

export const CtftimeOrganizerSchema = z.object({
  id: z.number().int(),
  name: z.string(),
});

export const CtftimeDurationSchema = z.object({
  days: z.number().int().nonnegative(),
  hours: z.number().int().nonnegative(),
});

/**
 * Zod schema derived directly from captured real CTFtime API v1 response
 * (`tests/fixtures/ctftime/events.json`).
 */
export const CtftimeEventSchema = z.object({
  id: z.number().int().positive(),
  ctf_id: z.number().int().optional(),
  title: z.string().min(1),
  url: z.string().optional().default(""),
  ctftime_url: z.string().min(1),
  start: z.string().min(1),
  finish: z.string().min(1),
  onsite: z.boolean().default(false),
  location: z.string().optional().default(""),
  restrictions: z.string().optional().default(""),
  prizes: z.string().optional().default(""),
  format: z.string().optional().default(""),
  weight: z.number().optional(),
  participants: z.number().int().optional(),
  organizers: z.array(CtftimeOrganizerSchema).optional().default([]),
  duration: CtftimeDurationSchema.optional(),
});

export const CtftimeEventsResponseSchema = z.array(CtftimeEventSchema);

export type CtftimeEvent = z.infer<typeof CtftimeEventSchema>;
