import { z } from "zod";

/*
 * Schemas written from real responses saved in tests/fixtures/codeforces (captured 2026-12-14).
 * Unknown keys are stripped (zod default). Only fields the app uses are required.
 */

export const CfFailedEnvelopeSchema = z.object({
  status: z.literal("FAILED"),
  comment: z.string(),
});

export function cfOkEnvelope<T extends z.ZodType>(result: T) {
  return z.object({ status: z.literal("OK"), result });
}

export const CfContestPhaseSchema = z.enum([
  "BEFORE",
  "CODING",
  "PENDING_SYSTEM_TEST",
  "SYSTEM_TEST",
  "FINISHED",
]);

export const CfContestSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  type: z.string(),
  phase: CfContestPhaseSchema,
  frozen: z.boolean().optional(),
  durationSeconds: z.number().int().nonnegative(),
  startTimeSeconds: z.number().int().optional(),
  relativeTimeSeconds: z.number().int().optional(),
});
export type CfContest = z.infer<typeof CfContestSchema>;

export const CfProblemSchema = z.object({
  contestId: z.number().int().optional(),
  index: z.string().min(1).max(10),
  name: z.string(),
  type: z.string().optional(),
  points: z.number().optional(),
  rating: z.number().int().optional(),
  tags: z.array(z.string()).default([]),
});
export type CfProblem = z.infer<typeof CfProblemSchema>;

export const CfProblemStatisticSchema = z.object({
  contestId: z.number().int().optional(),
  index: z.string(),
  solvedCount: z.number().int(),
});

export const CfProblemsetSchema = z.object({
  problems: z.array(CfProblemSchema),
  problemStatistics: z.array(CfProblemStatisticSchema),
});
export type CfProblemset = z.infer<typeof CfProblemsetSchema>;

export const CfParticipantTypeSchema = z.enum([
  "CONTESTANT",
  "PRACTICE",
  "VIRTUAL",
  "MANAGER",
  "OUT_OF_COMPETITION",
]);
export type CfParticipantType = z.infer<typeof CfParticipantTypeSchema>;

export const CfPartySchema = z.object({
  contestId: z.number().int().optional(),
  members: z.array(z.object({ handle: z.string(), name: z.string().optional() })),
  participantType: CfParticipantTypeSchema,
  teamId: z.number().int().optional(),
  teamName: z.string().optional(),
  ghost: z.boolean().optional(),
  startTimeSeconds: z.number().int().optional(),
});

export const CfSubmissionSchema = z.object({
  id: z.number().int(),
  contestId: z.number().int().optional(),
  creationTimeSeconds: z.number().int(),
  relativeTimeSeconds: z.number().int().optional(),
  problem: CfProblemSchema,
  author: CfPartySchema,
  // Absent while the submission is still being judged.
  verdict: z.string().optional(),
});
export type CfSubmission = z.infer<typeof CfSubmissionSchema>;

export const CfUserSchema = z.object({
  handle: z.string(),
  rating: z.number().int().optional(),
  maxRating: z.number().int().optional(),
  rank: z.string().optional(),
  maxRank: z.string().optional(),
  avatar: z.string().optional(),
  titlePhoto: z.string().optional(),
});
export type CfUser = z.infer<typeof CfUserSchema>;

export const CfRatingChangeSchema = z.object({
  contestId: z.number().int(),
  contestName: z.string(),
  handle: z.string(),
  rank: z.number().int(),
  ratingUpdateTimeSeconds: z.number().int(),
  oldRating: z.number().int(),
  newRating: z.number().int(),
});
export type CfRatingChange = z.infer<typeof CfRatingChangeSchema>;

export const CfContestListSchema = z.array(CfContestSchema);
export const CfUserListSchema = z.array(CfUserSchema);
export const CfSubmissionListSchema = z.array(CfSubmissionSchema);
export const CfRatingChangeListSchema = z.array(CfRatingChangeSchema);

/** Codeforces handles: 3 to 24 characters of letters, digits, underscore, dot and hyphen. */
export const CfHandleSchema = z
  .string()
  .trim()
  .min(3)
  .max(24)
  .regex(/^[A-Za-z0-9_.-]+$/);
