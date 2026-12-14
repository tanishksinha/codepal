import type { CodeforcesClient } from "@/lib/integrations/codeforces";

export interface UpcomingContest {
  source: string;
  externalId: string;
  name: string;
  type: string;
  startsAtIso: string;
  durationSeconds: number;
  url: string;
}

/**
 * Common interface for contest providers (SPEC section 5 "Later").
 * Future sources (CLIST, AtCoder, LeetCode, CodeChef) implement this without refactoring callers.
 */
export interface ContestSource {
  readonly id: string;
  fetchUpcoming(): Promise<UpcomingContest[]>;
}

export class CodeforcesContestSource implements ContestSource {
  readonly id = "codeforces";
  private readonly client: CodeforcesClient;

  constructor(client: CodeforcesClient) {
    this.client = client;
  }

  async fetchUpcoming(): Promise<UpcomingContest[]> {
    const contests = await this.client.contestList();
    return contests
      .filter((c) => c.phase === "BEFORE" && c.startTimeSeconds !== undefined)
      .map((c) => ({
        source: this.id,
        externalId: String(c.id),
        name: c.name,
        type: c.type,
        startsAtIso: new Date((c.startTimeSeconds ?? 0) * 1000).toISOString(),
        durationSeconds: c.durationSeconds,
        url: `https://codeforces.com/contests/${String(c.id)}`,
      }))
      .sort((a, b) => a.startsAtIso.localeCompare(b.startsAtIso));
  }
}
