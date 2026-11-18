import { describe, expect, it, vi } from "vitest";
import { FakeClock } from "@/lib/net/clock";
import { withRetry } from "@/lib/net/retry";

describe("withRetry", () => {
  it("retries retryable errors with bounded exponential backoff and succeeds", async () => {
    const clock = new FakeClock(1_000);
    let attempts = 0;

    const result = await withRetry(
      () => {
        attempts += 1;
        if (attempts < 3) {
          return Promise.reject(new Error("Call limit exceeded"));
        }
        return Promise.resolve("ok");
      },
      {
        maxAttempts: 4,
        baseDelayMs: 500,
        maxDelayMs: 4_000,
        clock,
        random: () => 0.5, // deterministic jitter = 0.5 * cap
        isRetryable: (err) => err instanceof Error && err.message.includes("Call limit exceeded"),
      },
    );

    expect(result).toBe("ok");
    expect(attempts).toBe(3);
    // Attempt 1 fails -> cap min(4000, 500 * 2^0) = 500 -> * 0.5 = 250ms
    // Attempt 2 fails -> cap min(4000, 500 * 2^1) = 1000 -> * 0.5 = 500ms
    expect(clock.now()).toBe(1_000 + 250 + 500);
  });

  it("does not retry when isRetryable returns false", async () => {
    const clock = new FakeClock(1_000);
    const fn = vi.fn().mockRejectedValue(new Error("400 Bad Request"));

    await expect(
      withRetry(fn, {
        maxAttempts: 4,
        baseDelayMs: 500,
        maxDelayMs: 4_000,
        clock,
        isRetryable: () => false,
      }),
    ).rejects.toThrow("400 Bad Request");

    expect(fn).toHaveBeenCalledTimes(1);
    expect(clock.now()).toBe(1_000);
  });
});
