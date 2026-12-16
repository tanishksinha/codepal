import { z } from "zod";

export const GithubContributionDaySchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  contributionCount: z.number().int().min(0),
  weekday: z.number().int().min(0).max(6).optional(),
});

export const GithubContributionWeekSchema = z.object({
  firstDay: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  contributionDays: z.array(GithubContributionDaySchema),
});

export const GithubContributionCalendarSchema = z.object({
  totalContributions: z.number().int().min(0),
  weeks: z.array(GithubContributionWeekSchema),
});

export const GithubGraphQlErrorSchema = z.object({
  type: z.string().optional(),
  message: z.string(),
});

/**
 * Schema derived directly from the captured real GitHub GraphQL API response
 * in tests/fixtures/github/contribution-calendar.json (SPEC §5).
 */
export const GithubContributionResponseSchema = z.object({
  data: z
    .object({
      user: z
        .object({
          login: z.string(),
          contributionsCollection: z.object({
            contributionCalendar: GithubContributionCalendarSchema,
          }),
        })
        .nullable(),
    })
    .optional(),
  errors: z.array(GithubGraphQlErrorSchema).optional(),
});

export const NormalizedGithubCalendarSchema = z.object({
  login: z.string(),
  totalContributions: z.number().int().min(0),
  days: z.array(
    z.object({
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      contributionCount: z.number().int().min(0),
    }),
  ),
});

export type NormalizedGithubCalendar = z.infer<typeof NormalizedGithubCalendarSchema>;
export type GithubContributionResponse = z.infer<typeof GithubContributionResponseSchema>;
