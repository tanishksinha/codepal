import fs from "node:fs";
import path from "node:path";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { deriveGithubEvents } from "@/lib/activity";
import {
  fetchGithubContributionCalendar,
  getCachedGithubContributionCalendar,
  GithubNotConfiguredError,
  GithubUnavailableError,
  GithubUserNotFoundError,
} from "@/lib/integrations/github";
import { MemoryCacheStore } from "@/lib/net/cache";

const FIXTURE_PATH = path.resolve(
  import.meta.dirname,
  "../../fixtures/github/contribution-calendar.json",
);
const FIXTURE_JSON = JSON.parse(fs.readFileSync(FIXTURE_PATH, "utf8")) as Record<string, unknown>;
const BASE_URL = "https://mock-github.test";

const server = setupServer();

beforeAll(() => {
  server.listen({ onUnhandledRequest: "error" });
});

afterEach(() => {
  server.resetHandlers();
});

afterAll(() => {
  server.close();
});

describe("GitHub contributionCalendar client (MSW + real captured fixture)", () => {
  it("parses the captured real GitHub GraphQL fixture and derives capped activity events", async () => {
    let seenAuthHeader: string | null = null;
    server.use(
      http.post(`${BASE_URL}/graphql`, ({ request }) => {
        seenAuthHeader = request.headers.get("authorization");
        return HttpResponse.json(FIXTURE_JSON);
      }),
    );

    const calendar = await fetchGithubContributionCalendar({
      login: "torvalds",
      token: "test_token_do_not_log",
      baseUrl: BASE_URL,
      skipLimiter: true,
    });

    expect(seenAuthHeader).toBe("Bearer test_token_do_not_log");
    expect(calendar.login).toBe("torvalds");
    expect(calendar.totalContributions).toBeGreaterThan(0);
    expect(calendar.days.length).toBeGreaterThanOrEqual(365);

    const derived = deriveGithubEvents(calendar.days);
    expect(derived.length).toBeGreaterThan(0);
    expect(derived.every((e) => e.points >= 1 && e.points <= 3)).toBe(true);
    expect(derived.every((e) => e.ref === `gh:${e.day}`)).toBe(true);
  });

  it("caches responses for 30 minutes via getOrFetch", async () => {
    let hits = 0;
    server.use(
      http.post(`${BASE_URL}/graphql`, () => {
        hits += 1;
        return HttpResponse.json(FIXTURE_JSON);
      }),
    );

    const store = new MemoryCacheStore();
    const first = await getCachedGithubContributionCalendar("torvalds", {
      store,
      token: "test_token",
      baseUrl: BASE_URL,
      skipLimiter: true,
    });
    const second = await getCachedGithubContributionCalendar("torvalds", {
      store,
      token: "test_token",
      baseUrl: BASE_URL,
      skipLimiter: true,
    });

    expect(hits).toBe(1);
    expect(first.value.login).toBe("torvalds");
    expect(second.value.totalContributions).toBe(first.value.totalContributions);
  });

  it("throws GithubUserNotFoundError when GraphQL returns user: null or NOT_FOUND", async () => {
    server.use(
      http.post(`${BASE_URL}/graphql`, () =>
        HttpResponse.json({
          data: { user: null },
          errors: [{ type: "NOT_FOUND", message: "Could not resolve to a User" }],
        }),
      ),
    );

    await expect(
      fetchGithubContributionCalendar({
        login: "nonexistent-user-xyz",
        token: "test_token",
        baseUrl: BASE_URL,
        skipLimiter: true,
      }),
    ).rejects.toBeInstanceOf(GithubUserNotFoundError);
  });

  it("throws GithubNotConfiguredError when token is missing and GithubUnavailableError on 503", async () => {
    await expect(
      fetchGithubContributionCalendar({
        login: "torvalds",
        token: "",
        baseUrl: BASE_URL,
        skipLimiter: true,
      }),
    ).rejects.toBeInstanceOf(GithubNotConfiguredError);

    server.use(
      http.post(`${BASE_URL}/graphql`, () => new HttpResponse("Unavailable", { status: 503 })),
    );

    await expect(
      fetchGithubContributionCalendar({
        login: "torvalds",
        token: "test_token",
        baseUrl: BASE_URL,
        skipLimiter: true,
      }),
    ).rejects.toBeInstanceOf(GithubUnavailableError);
  });
});
