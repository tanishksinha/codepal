import { describe, expect, it } from "vitest";
import {
  DEFAULT_CHECKLIST_ITEMS,
  deriveSourceLabel,
  getDeadlineChipState,
  pickNearestOpenDeadline,
  sortCardsByNearestDeadline,
  type HackathonCardDeadline,
} from "@/lib/hackathons/deadlines";
import { filterDiscoverOpportunities, type DiscoverOpportunity } from "@/lib/hackathons/discover";
import {
  comparePositions,
  generatePositionBetween,
  generatePositionList,
} from "@/lib/hackathons/fractional-index";
import { parseSafeMarkdown } from "@/lib/hackathons/markdown";
import {
  buildGhTemplateCommand,
  buildGitHubGenerateUrl,
  parseGitHubTemplateUrl,
} from "@/lib/hackathons/templates";

describe("Hackathon pure domain logic", () => {
  describe("fractional indexing", () => {
    it("generates strictly ordered keys for empty, prepend, append, and 100 midpoint insertions", () => {
      const first = generatePositionBetween(null, null);
      const before = generatePositionBetween(null, first);
      const after = generatePositionBetween(first, null);
      expect(comparePositions(before, first)).toBeLessThan(0);
      expect(comparePositions(first, after)).toBeLessThan(0);

      let left = first;
      const right = after;
      const inserted: string[] = [left];
      for (let i = 0; i < 100; i += 1) {
        const mid = generatePositionBetween(left, right);
        expect(comparePositions(left, mid)).toBeLessThan(0);
        expect(comparePositions(mid, right)).toBeLessThan(0);
        inserted.push(mid);
        left = mid;
      }
      inserted.push(right);

      const sorted = [...inserted].sort(comparePositions);
      expect(sorted).toEqual(inserted);
    });

    it("handles reordering cleanly after deleting middle, head, and tail items", () => {
      const keys = generatePositionList(5);
      expect(keys).toHaveLength(5);
      const [, k1, , k3, k4] = keys;
      if (!k1 || !k3 || !k4) throw new Error("Expected 5 keys");

      // Delete head (index 0) and middle (index 2)
      const remaining = [k1, k3, k4];

      // Move tail to front
      const newHead = generatePositionBetween(null, remaining[0]);
      expect(comparePositions(newHead, k1)).toBeLessThan(0);

      // Delete tail and insert between k1 and k3
      const between = generatePositionBetween(k1, k3);
      expect(comparePositions(k1, between)).toBeLessThan(0);
      expect(comparePositions(between, k3)).toBeLessThan(0);

      // Append after k3
      const appended = generatePositionBetween(k3, null);
      expect(comparePositions(k3, appended)).toBeLessThan(0);

      const ordered = [newHead, k1, between, k3, appended];
      expect([...ordered].sort(comparePositions)).toEqual(ordered);
    });
  });

  describe("deadlines, urgency chips, source badges, and list sorting", () => {
    const now = new Date("2026-12-15T12:00:00Z");

    it("classifies urgency states with icon and words per SPEC 8.4", () => {
      // > 7 days -> neutral
      const far = getDeadlineChipState("2026-12-28T12:00:00Z", now);
      expect(far.tone).toBe("neutral");
      expect(far.urgency).toBe("far");
      expect(far.icon).toBe("calendar");
      expect(far.label).toContain("13d");

      // 72h..7d -> neutral
      const week = getDeadlineChipState("2026-12-20T12:00:00Z", now);
      expect(week.tone).toBe("neutral");
      expect(week.urgency).toBe("upcoming");
      expect(week.label).toContain("5d");

      // < 72h -> warning (amber)
      const soon = getDeadlineChipState("2026-12-17T16:00:00Z", now);
      expect(soon.tone).toBe("warning");
      expect(soon.urgency).toBe("soon");
      expect(soon.icon).toBe("clock");
      expect(soon.label).toContain("2d");

      // < 24h -> danger (red)
      const urgent = getDeadlineChipState("2026-12-15T18:30:00Z", now);
      expect(urgent.tone).toBe("danger");
      expect(urgent.urgency).toBe("urgent");
      expect(urgent.icon).toBe("alert");
      expect(urgent.label).toContain("6h");

      // past -> muted (grey)
      const past = getDeadlineChipState("2026-12-14T12:00:00Z", now);
      expect(past.tone).toBe("muted");
      expect(past.urgency).toBe("past");
      expect(past.icon).toBe("history");
      expect(past.label.toLowerCase()).toContain("past");
    });

    it("picks nearest open upcoming deadline, falling back to overdue open deadline", () => {
      const deadlines: HackathonCardDeadline[] = [
        { id: "d1", kind: "idea", label: "Idea PPT", dueAt: "2026-12-15T14:00:00Z", done: true },
        { id: "d2", kind: "final", label: "Final", dueAt: "2026-12-19T12:00:00Z", done: false },
        {
          id: "d3",
          kind: "custom",
          label: "Prototype",
          dueAt: "2026-12-16T12:00:00Z",
          done: false,
        },
        { id: "d4", kind: "event", label: "Past Open", dueAt: "2026-12-10T12:00:00Z", done: false },
      ];

      expect(pickNearestOpenDeadline(deadlines, now)?.id).toBe("d3");

      const onlyOverdue: HackathonCardDeadline[] = [
        { id: "p1", kind: "idea", label: "Old", dueAt: "2026-12-10T12:00:00Z", done: false },
        { id: "p2", kind: "final", label: "Recent", dueAt: "2026-12-14T12:00:00Z", done: false },
      ];
      expect(pickNearestOpenDeadline(onlyOverdue, now)?.id).toBe("p2");

      const allDone: HackathonCardDeadline[] = [
        { id: "x1", kind: "final", label: "Done", dueAt: "2026-12-16T12:00:00Z", done: true },
      ];
      expect(pickNearestOpenDeadline(allDone, now)).toBeNull();
    });

    it("sorts cards for List view by nearest open deadline", () => {
      const sorted = sortCardsByNearestDeadline(
        [
          { id: "none", title: "No dates", deadlines: [] },
          {
            id: "later",
            title: "Later",
            deadlines: [
              {
                id: "1",
                kind: "final",
                label: "Final",
                dueAt: "2026-12-22T00:00:00Z",
                done: false,
              },
            ],
          },
          {
            id: "soonest",
            title: "Soonest",
            deadlines: [
              { id: "2", kind: "idea", label: "Idea", dueAt: "2026-12-16T00:00:00Z", done: false },
            ],
          },
          {
            id: "past",
            title: "Overdue",
            deadlines: [
              {
                id: "3",
                kind: "idea",
                label: "Missed",
                dueAt: "2026-12-14T00:00:00Z",
                done: false,
              },
            ],
          },
        ],
        now,
      );
      expect(sorted.map((c) => c.id)).toEqual(["soonest", "later", "past", "none"]);
    });

    it("derives clean source labels and exports the 6 default checklist items", () => {
      expect(deriveSourceLabel("ctftime", "https://example.org")).toBe("CTFtime");
      expect(deriveSourceLabel("devpost", "https://foo.devpost.com")).toBe("Devpost");
      expect(deriveSourceLabel("link", "https://unstop.com/hackathons/abc")).toBe("Unstop");
      expect(deriveSourceLabel("link", "https://ethindia.devfolio.co/")).toBe("Devfolio");
      expect(deriveSourceLabel("link", "https://hack.mit.edu/")).toBe("hack.mit.edu");
      expect(deriveSourceLabel("manual", null)).toBe("Manual");
      expect(DEFAULT_CHECKLIST_ITEMS).toEqual([
        "Form team",
        "Idea doc or PPT",
        "Repo created",
        "Demo video",
        "Deployed link",
        "Submission filed",
      ]);
    });
  });

  describe("template vault URL validation and commands", () => {
    it("accepts only canonical https://github.com/<owner>/<repo> URLs", () => {
      expect(parseGitHubTemplateUrl("https://github.com/vercel/next.js/")).toEqual({
        owner: "vercel",
        repo: "next.js",
        canonicalUrl: "https://github.com/vercel/next.js",
      });

      const invalid = [
        "http://github.com/owner/repo",
        "https://gitlab.com/owner/repo",
        "https://github.com/owner/repo/tree/main",
        "https://github.com/owner",
        "https://github.com/owner/repo?tab=readme",
        "https://github.com/owner/repo#section",
        "https://evil-github.com/owner/repo",
        "javascript:alert(1)",
      ];
      for (const bad of invalid) {
        expect(parseGitHubTemplateUrl(bad), `expected ${bad} to be rejected`).toBeNull();
      }
    });

    it("builds generate URL and shell-safe gh repo create command", () => {
      expect(buildGitHubGenerateUrl("tanishk", "hack-starter")).toBe(
        "https://github.com/tanishk/hack-starter/generate",
      );
      expect(
        buildGhTemplateCommand("Smart India Hack 2026; rm -rf /", "tanishk", "hack-starter"),
      ).toBe(
        "gh repo create smart-india-hack-2026-rm-rf --template tanishk/hack-starter --private --clone",
      );
    });
  });

  describe("sanitized Markdown parser", () => {
    it("parses headings, lists, code, bold/italic, and marks external links cleanly while blocking XSS", () => {
      const blocks = parseSafeMarkdown(
        [
          "# Architecture",
          "",
          "Use **Next.js** and `pg_cron` — see [Docs](https://nextjs.org/docs) and [XSS](javascript:alert(1)).",
          "",
          "- <script>alert(1)</script>",
          "- <img src=x onerror=alert(1)>",
          "",
          "```ts",
          "const x = 1;",
          "```",
        ].join("\n"),
      );

      expect(blocks[0]).toMatchObject({ type: "heading", level: 1 });
      const para = blocks[1];
      expect(para?.type).toBe("paragraph");
      if (para?.type === "paragraph") {
        const links = para.inlines.filter((i) => i.type === "link");
        expect(links).toHaveLength(1);
        expect(links[0]).toMatchObject({
          type: "link",
          href: "https://nextjs.org/docs",
          external: true,
        });
      }
      // Raw HTML tags stay literal text, never executable elements
      const list = blocks[2];
      expect(list?.type).toBe("list");
      const code = blocks[3];
      expect(code).toMatchObject({ type: "code", content: "const x = 1;" });
    });
  });

  describe("discover filtering", () => {
    const now = new Date("2026-12-15T00:00:00Z");
    const sample: DiscoverOpportunity[] = [
      {
        id: "1",
        source: "ctftime",
        externalId: "3475",
        title: "BSides Algiers 2026",
        url: "https://bsides.example",
        sourceUrl: "https://ctftime.org/event/3475/",
        mode: "online",
        location: null,
        prizeText: "Vouchers",
        eligibility: "Open",
        startsAt: "2026-12-18T19:00:00Z",
        endsAt: "2026-12-20T07:00:00Z",
        registrationDeadline: null,
        fetchedAt: "2026-12-15T00:00:00Z",
      },
      {
        id: "2",
        source: "ctftime",
        externalId: "3500",
        title: "Tokyo Onsite Finals",
        url: "https://tokyo.example",
        sourceUrl: "https://ctftime.org/event/3500/",
        mode: "offline",
        location: "Tokyo, Japan",
        prizeText: null,
        eligibility: "Students",
        startsAt: "2027-01-25T09:00:00Z",
        endsAt: "2027-01-26T18:00:00Z",
        registrationDeadline: null,
        fetchedAt: "2026-12-15T00:00:00Z",
      },
    ];

    it("filters by mode, date range, and text query", () => {
      expect(
        filterDiscoverOpportunities(
          sample,
          { mode: "online", dateRange: "all", query: "" },
          now,
        ).map((o) => o.id),
      ).toEqual(["1"]);

      expect(
        filterDiscoverOpportunities(sample, { mode: "all", dateRange: "7d", query: "" }, now).map(
          (o) => o.id,
        ),
      ).toEqual(["1"]);

      expect(
        filterDiscoverOpportunities(
          sample,
          { mode: "all", dateRange: "all", query: "tokyo" },
          now,
        ).map((o) => o.id),
      ).toEqual(["2"]);
    });
  });
});
