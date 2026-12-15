import { z } from "zod";

export const DevpostLocationSchema = z.object({
  icon: z.string().optional(),
  location: z.string().optional().default(""),
});

/**
 * Zod schema derived directly from captured real Devpost JSON response
 * (`tests/fixtures/devpost/hackathons.json`).
 */
export const DevpostHackathonSchema = z.object({
  id: z.number().int().positive(),
  title: z.string().min(1),
  url: z.string().min(1),
  displayed_location: DevpostLocationSchema.optional(),
  open_state: z.string().optional().default(""),
  prize_amount: z.string().optional().default(""),
  submission_period_dates: z.string().optional().default(""),
  invite_only: z.boolean().optional().default(false),
  eligibility_requirement_invite_only_description: z.string().nullable().optional(),
});

export const DevpostHackathonsResponseSchema = z.object({
  hackathons: z.array(DevpostHackathonSchema),
});

export type DevpostHackathon = z.infer<typeof DevpostHackathonSchema>;
