import fs from "node:fs";
import path from "node:path";
import { http, HttpResponse, type JsonBodyType } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { fetchUpcomingCtftimeEvents } from "@/lib/integrations/ctftime/client";
import {
  fetchUpcomingDevpostHackathons,
  isDevpostApiAllowedByRobots,
} from "@/lib/integrations/devpost/client";

const ctftimeFixture = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), "tests/fixtures/ctftime/events.json"), "utf8"),
) as JsonBodyType;

const devpostFixture = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), "tests/fixtures/devpost/hackathons.json"), "utf8"),
) as JsonBodyType;

const server = setupServer();

describe("Opportunity integrations (CTFtime & Devpost) via MSW fixtures", () => {
  beforeAll(() => {
    server.listen({ onUnhandledRequest: "error" });
  });
  afterEach(() => {
    server.resetHandlers();
  });
  afterAll(() => {
    server.close();
  });

  it("validates and normalizes real CTFtime events with link-back and HTML-stripped prizes", async () => {
    server.use(
      http.get("https://ctftime.org/api/v1/events/", () => HttpResponse.json(ctftimeFixture)),
    );

    const events = await fetchUpcomingCtftimeEvents({
      baseUrl: "https://ctftime.org/api/v1",
      skipLimiter: true,
    });

    expect(events.length).toBe(5);
    const first = events[0];
    expect(first).toBeDefined();
    expect(first?.source).toBe("ctftime");
    expect(first?.sourceUrl).toBe("https://ctftime.org/event/3475/");
    expect(first?.mode).toBe("online");
    expect(first?.registrationDeadline).toBeNull();

    // Onsite event maps to offline with location preserved
    const onsite = events.find((e) => e.externalId === "3523");
    expect(onsite?.mode).toBe("offline");
    expect(onsite?.location).toBe("UAE, Dubai");

    // HTML tags inside CTFtime prizes are stripped cleanly
    const backdoor = events.find((e) => e.externalId === "3472");
    expect(backdoor?.prizeText).not.toContain("<a ");
  });

  it("checks Devpost robots.txt, strips HTML from prize_amount, and never invents timestamps", async () => {
    expect(isDevpostApiAllowedByRobots("User-agent: *\nDisallow:\n")).toBe(true);
    expect(isDevpostApiAllowedByRobots("User-agent: *\nDisallow: /api/\n")).toBe(false);

    server.use(
      http.get("https://devpost.com/robots.txt", () =>
        HttpResponse.text("User-agent: *\nDisallow:\n"),
      ),
      http.get("https://devpost.com/api/hackathons", () => HttpResponse.json(devpostFixture)),
    );

    const items = await fetchUpcomingDevpostHackathons({
      baseUrl: "https://devpost.com",
      skipLimiter: true,
    });
    expect(items.length).toBe(5);
    expect(items[0]?.source).toBe("devpost");
    expect(items[0]?.prizeText).toBe("$120,000");
    expect(items[0]?.startsAt).toBeNull();
    expect(items[0]?.endsAt).toBeNull();
  });

  it("refuses to fetch Devpost if robots.txt disallows /api/hackathons", async () => {
    server.use(
      http.get("https://devpost.com/robots.txt", () =>
        HttpResponse.text("User-agent: *\nDisallow: /api/hackathons\n"),
      ),
    );

    await expect(
      fetchUpcomingDevpostHackathons({ baseUrl: "https://devpost.com", skipLimiter: true }),
    ).rejects.toThrow(/robots\.txt/i);
  });
});
