import { describe, expect, it } from "vitest";
import {
  filterAndRankPaletteItems,
  recordRecentPaletteId,
  scorePaletteItem,
  type PaletteCommandItem,
} from "@/lib/palette";

const SAMPLE_ITEMS: PaletteCommandItem[] = [
  {
    id: "nav:today",
    group: "navigate",
    title: "Today",
    subtitle: "Daily command center",
    aliases: ["home", "today"],
    keywords: ["dashboard"],
  },
  {
    id: "nav:contests",
    group: "navigate",
    title: "Contests",
    subtitle: "Upcoming Codeforces rounds",
    aliases: ["cf", "contests"],
    keywords: ["radar", "codeforces"],
  },
  {
    id: "nav:upsolve",
    group: "navigate",
    title: "Upsolve",
    subtitle: "Pending contest problems",
    aliases: ["upsolve", "queue"],
    keywords: ["problems"],
  },
  {
    id: "nav:hackathons",
    group: "navigate",
    title: "Hackathons",
    subtitle: "Tracker & deadlines",
    aliases: ["hk", "hackathons"],
    keywords: ["events"],
  },
  {
    id: "action:ics-next",
    group: "actions",
    title: "Download next contest (.ics)",
    subtitle: "Codeforces Round 1142",
    aliases: ["ics"],
    keywords: ["calendar", "download"],
  },
  {
    id: "focused:snooze-1d",
    group: "focused",
    title: "Snooze B. Round 2279 B (1 day)",
    subtitle: "Focused upsolve row",
    aliases: ["snooze"],
    keywords: ["delay", "hide", "later"],
  },
  {
    id: "search:upsolve:1",
    group: "search",
    title: "B. Round 2279 B",
    subtitle: "Codeforces Round 1133 · 1700",
    aliases: [],
    keywords: ["dp", "greedy", "2279"],
  },
];

describe("src/lib/palette fuzzy search, aliases, and recents", () => {
  it("prioritizes exact alias words (cf, upsolve, hk, ics)", () => {
    const cfResults = filterAndRankPaletteItems(SAMPLE_ITEMS, "cf", []);
    expect(cfResults[0]?.id).toBe("nav:contests");

    const hkResults = filterAndRankPaletteItems(SAMPLE_ITEMS, "hk", []);
    expect(hkResults[0]?.id).toBe("nav:hackathons");

    const icsResults = filterAndRankPaletteItems(SAMPLE_ITEMS, "ics", []);
    expect(icsResults[0]?.id).toBe("action:ics-next");

    const upsolveResults = filterAndRankPaletteItems(SAMPLE_ITEMS, "upsolve", []);
    expect(upsolveResults[0]?.id).toBe("nav:upsolve");
  });

  it("surfaces focused-row actions when typing a verb like snooze", () => {
    const results = filterAndRankPaletteItems(SAMPLE_ITEMS, "snooze", []);
    expect(results[0]?.id).toBe("focused:snooze-1d");
  });

  it("matches search items by tag or fuzzy subsequence", () => {
    const byTag = filterAndRankPaletteItems(SAMPLE_ITEMS, "dp", []);
    expect(byTag.some((item) => item.id === "search:upsolve:1")).toBe(true);

    const fuzzy = filterAndRankPaletteItems(SAMPLE_ITEMS, "r2279b", []);
    expect(fuzzy.some((item) => item.id === "search:upsolve:1")).toBe(true);
    const first = SAMPLE_ITEMS[0];
    expect(first).toBeDefined();
    if (first) {
      expect(scorePaletteItem(first, "zzzznotfound")).toBe(0);
    }
  });

  it("orders recent items first when query is empty and deduplicates/caps recent history", () => {
    let recents: string[] = [];
    recents = recordRecentPaletteId(recents, "nav:upsolve", 3);
    recents = recordRecentPaletteId(recents, "action:ics-next", 3);
    recents = recordRecentPaletteId(recents, "nav:contests", 3);
    recents = recordRecentPaletteId(recents, "nav:upsolve", 3);
    recents = recordRecentPaletteId(recents, "nav:hackathons", 3);

    expect(recents).toEqual(["nav:hackathons", "nav:upsolve", "nav:contests"]);

    const ranked = filterAndRankPaletteItems(SAMPLE_ITEMS, "", recents);
    expect(ranked.slice(0, 3).map((i) => i.id)).toEqual([
      "nav:hackathons",
      "nav:upsolve",
      "nav:contests",
    ]);
  });
});
