/**
 * Priority scoring constants for the Upsolve Queue (SPEC section 8.2).
 * Higher priority ranks first.
 */
export const UPSOLVE_CONFIG = {
  /** Target rating offset above current rating (rating + 100). */
  targetOffset: 100,
  /** Rating distance at which closeness drops to 0. */
  closenessSpread: 400,
  /** Neutral closeness score for unrated problems. */
  unratedCloseness: 0.5,
  /** Bonus when the user attempted the problem during the contest with WA or TLE. */
  closeAttemptBonus: 0.25,
  /** Maximum age penalty weight; decays with a 21-day half-life. */
  agePenaltyWeight: 0.5,
  /** Half-life in days for the age penalty. */
  ageHalfLifeDays: 21,
  /** Verdicts that indicate the user was close during the contest. */
  closeAttemptVerdicts: new Set<string>(["WRONG_ANSWER", "TIME_LIMIT_EXCEEDED"]),
  /** Priority change threshold below which we skip noisy DB updates. */
  priorityEpsilon: 0.001,
} as const;
