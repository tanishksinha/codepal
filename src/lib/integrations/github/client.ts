import "server-only";
import { getServerEnv } from "@/env/server";
import { type CacheResult, type CacheStore, getOrFetch, RedisCacheStore } from "@/lib/net/cache";
import { getProviderSlotLimiter, readBoundedText } from "@/lib/net/provider-limiters";
import { getRedis } from "@/lib/net/redis";
import { withRetry } from "@/lib/net/retry";
import {
  GithubContributionResponseSchema,
  NormalizedGithubCalendarSchema,
  type NormalizedGithubCalendar,
} from "./schemas";

const DEFAULT_GITHUB_API_BASE = "https://api.github.com";
const GITHUB_SLOT_INTERVAL_MS = 500;
const REQUEST_TIMEOUT_MS = 10_000;

/** Cache duration from SPEC §5 (30 minutes). */
export const GITHUB_CACHE_TTL_SECONDS = 30 * 60;

export class GithubNotConfiguredError extends Error {
  constructor() {
    super("GITHUB_TOKEN is not configured");
    this.name = "GithubNotConfiguredError";
  }
}

export class GithubUserNotFoundError extends Error {
  constructor(login: string) {
    super(`GitHub user not found: ${login}`);
    this.name = "GithubUserNotFoundError";
  }
}

export class GithubUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GithubUnavailableError";
  }
}

const CONTRIBUTION_CALENDAR_QUERY = `
query ContributionCalendar($login: String!, $from: DateTime!, $to: DateTime!) {
  user(login: $login) {
    login
    contributionsCollection(from: $from, to: $to) {
      contributionCalendar {
        totalContributions
        weeks {
          firstDay
          contributionDays {
            date
            contributionCount
            weekday
          }
        }
      }
    }
  }
}
`;

export interface FetchGithubCalendarOptions {
  login: string;
  from?: Date;
  to?: Date;
  token?: string;
  baseUrl?: string;
  skipLimiter?: boolean;
}

/**
 * Fetches the last year of a user's GitHub contribution calendar via GraphQL (SPEC §5).
 * Validated with Zod, bounded to 1 MB, retried on transient failures, and rate-limited.
 */
export async function fetchGithubContributionCalendar(
  options: FetchGithubCalendarOptions,
): Promise<NormalizedGithubCalendar> {
  const env = options.token !== undefined && options.baseUrl !== undefined ? null : getServerEnv();
  const token = options.token ?? env?.GITHUB_TOKEN;
  if (!token) {
    throw new GithubNotConfiguredError();
  }

  const login = options.login.trim();
  const to = options.to ?? new Date();
  const from = options.from ?? new Date(to.getTime() - 365 * 86_400_000);
  const base = (options.baseUrl ?? env?.GITHUB_API_BASE ?? DEFAULT_GITHUB_API_BASE).replace(
    /\/+$/,
    "",
  );
  const endpoint = `${base}/graphql`;

  const limiter = options.skipLimiter
    ? null
    : getProviderSlotLimiter("github", GITHUB_SLOT_INTERVAL_MS);

  const rawJson = await withRetry(
    async () => {
      if (limiter) {
        await limiter.acquire();
      }
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          "User-Agent": "Cockpit/1.0 (+https://cockpit.local)",
          Accept: "application/json",
        },
        body: JSON.stringify({
          query: CONTRIBUTION_CALENDAR_QUERY,
          variables: {
            login,
            from: from.toISOString(),
            to: to.toISOString(),
          },
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        cache: "no-store",
      });

      if (!res.ok) {
        const err = new GithubUnavailableError(
          `GitHub GraphQL returned HTTP ${String(res.status)}`,
        );
        if (res.status === 429 || res.status >= 500) {
          throw err;
        }
        throw Object.assign(err, { nonRetryable: true });
      }

      const body = await readBoundedText(res);
      return JSON.parse(body) as unknown;
    },
    {
      maxAttempts: 2,
      baseDelayMs: 500,
      isRetryable: (err) => !(err instanceof Error && "nonRetryable" in err),
    },
  );

  const parsed = GithubContributionResponseSchema.parse(rawJson);

  if (parsed.errors && parsed.errors.length > 0) {
    const notFound = parsed.errors.some((e) => e.type === "NOT_FOUND");
    if (notFound) {
      throw new GithubUserNotFoundError(login);
    }
    throw new GithubUnavailableError(parsed.errors[0]?.message ?? "GitHub GraphQL error");
  }

  const user = parsed.data?.user;
  if (!user) {
    throw new GithubUserNotFoundError(login);
  }

  const calendar = user.contributionsCollection.contributionCalendar;
  const days = calendar.weeks.flatMap((week) =>
    week.contributionDays.map((d) => ({
      date: d.date,
      contributionCount: d.contributionCount,
    })),
  );

  return NormalizedGithubCalendarSchema.parse({
    login: user.login,
    totalContributions: calendar.totalContributions,
    days,
  });
}

let cacheStoreInstance: RedisCacheStore | null = null;

function getGithubCacheStore(): CacheStore {
  if (!cacheStoreInstance) {
    cacheStoreInstance = new RedisCacheStore(getRedis());
  }
  return cacheStoreInstance;
}

/**
 * Fetches GitHub contribution calendar with the 30-minute Redis cache (SPEC §5).
 */
export function getCachedGithubContributionCalendar(
  login: string,
  options: {
    force?: boolean;
    store?: CacheStore;
    token?: string;
    baseUrl?: string;
    skipLimiter?: boolean;
  } = {},
): Promise<CacheResult<NormalizedGithubCalendar>> {
  const normalized = login.trim().toLowerCase();
  const store = options.store ?? getGithubCacheStore();
  return getOrFetch(`gh:contrib:${normalized}`, {
    freshSeconds: options.force ? 0 : GITHUB_CACHE_TTL_SECONDS,
    staleSeconds: GITHUB_CACHE_TTL_SECONDS * 12,
    schema: NormalizedGithubCalendarSchema,
    store,
    fetcher: () =>
      fetchGithubContributionCalendar({
        login: login.trim(),
        token: options.token,
        baseUrl: options.baseUrl,
        skipLimiter: options.skipLimiter,
      }),
  });
}
