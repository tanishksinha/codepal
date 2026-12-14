import { z } from "zod";
import { type Clock, systemClock } from "@/lib/net/clock";
import { withRetry } from "@/lib/net/retry";
import { type SlotLimiter } from "@/lib/net/slot-limiter";
import {
  CfApiError,
  CfHandleNotFoundError,
  CfRateLimitedError,
  CfUnavailableError,
} from "./errors";
import {
  type CfContest,
  CfContestListSchema,
  CfFailedEnvelopeSchema,
  type CfProblemset,
  CfProblemsetSchema,
  type CfRatingChange,
  CfRatingChangeListSchema,
  type CfSubmission,
  CfSubmissionListSchema,
  type CfUser,
  CfUserListSchema,
} from "./schemas";

export const CF_DEFAULT_BASE_URL = "https://codeforces.com/api";
/** One global slot per 2.2 s (SPEC section 5: the API allows one call per 2 s). */
export const CF_SLOT_INTERVAL_MS = 2200;
/** Extra back-off applied to the global limiter after "Call limit exceeded". */
export const CF_CALL_LIMIT_BACKOFF_MS = 5000;

export interface CodeforcesClientOptions {
  limiter: SlotLimiter;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  clock?: Clock;
  timeoutMs?: number;
  maxAttempts?: number;
}

type Params = Record<string, string | number | boolean>;

function isRetryable(error: unknown): boolean {
  return error instanceof CfRateLimitedError || error instanceof CfUnavailableError;
}

export class CodeforcesClient {
  private readonly limiter: SlotLimiter;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly clock: Clock;
  private readonly timeoutMs: number;
  private readonly maxAttempts: number;

  constructor(options: CodeforcesClientOptions) {
    this.limiter = options.limiter;
    this.baseUrl = (options.baseUrl ?? CF_DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.clock = options.clock ?? systemClock;
    this.timeoutMs = options.timeoutMs ?? 20_000;
    this.maxAttempts = options.maxAttempts ?? 4;
  }

  contestList(): Promise<CfContest[]> {
    return this.call("contest.list", { gym: false }, CfContestListSchema);
  }

  problemsetProblems(): Promise<CfProblemset> {
    return this.call("problemset.problems", {}, CfProblemsetSchema);
  }

  async userInfo(handle: string): Promise<CfUser> {
    const users = await this.call("user.info", { handles: handle }, CfUserListSchema, handle);
    const user = users[0];
    if (!user) throw new CfHandleNotFoundError(handle);
    return user;
  }

  /** Newest first. `from` is 1-based. */
  userStatus(handle: string, from: number, count: number): Promise<CfSubmission[]> {
    return this.call("user.status", { handle, from, count }, CfSubmissionListSchema, handle);
  }

  userRating(handle: string): Promise<CfRatingChange[]> {
    return this.call("user.rating", { handle }, CfRatingChangeListSchema, handle);
  }

  private call<S extends z.ZodType>(
    method: string,
    params: Params,
    schema: S,
    handle?: string,
  ): Promise<z.infer<S>> {
    return withRetry(() => this.callOnce(method, params, schema, handle), {
      maxAttempts: this.maxAttempts,
      baseDelayMs: 1000,
      maxDelayMs: 8000,
      clock: this.clock,
      isRetryable,
    });
  }

  private async callOnce<S extends z.ZodType>(
    method: string,
    params: Params,
    schema: S,
    handle?: string,
  ): Promise<z.infer<S>> {
    const url = new URL(`${this.baseUrl}/${method}`);
    for (const [key, value] of Object.entries(params)) {
      url.searchParams.set(key, String(value));
    }

    await this.limiter.acquire();

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(this.timeoutMs),
        cache: "no-store",
      });
    } catch (error) {
      throw new CfUnavailableError(error instanceof Error ? error.name : "network error");
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      // Maintenance pages and proxies answer with HTML.
      throw new CfUnavailableError(`non-JSON reply (HTTP ${String(response.status)})`);
    }

    const failed = CfFailedEnvelopeSchema.safeParse(body);
    if (failed.success) {
      const comment = failed.data.comment;
      if (/call limit exceeded/i.test(comment)) {
        await this.limiter.penalize(CF_CALL_LIMIT_BACKOFF_MS);
        throw new CfRateLimitedError();
      }
      if (handle !== undefined && /not found/i.test(comment)) {
        throw new CfHandleNotFoundError(handle);
      }
      throw new CfApiError(comment.slice(0, 200));
    }

    if (response.status >= 500) {
      throw new CfUnavailableError(`HTTP ${String(response.status)}`);
    }

    const envelope = z.object({ status: z.literal("OK"), result: z.unknown() }).safeParse(body);
    if (!envelope.success) {
      throw new CfApiError(`unexpected ${method} response shape`);
    }
    const parsed = schema.safeParse(envelope.data.result);
    if (!parsed.success) {
      throw new CfApiError(`unexpected ${method} result shape`);
    }
    return parsed.data;
  }
}
