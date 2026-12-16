import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const PORT = Number(process.env.CF_FIXTURE_PORT ?? "54398");
const FIXTURES_DIR = path.resolve(import.meta.dirname, "../fixtures/codeforces");

function loadJson(name) {
  return JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, name), "utf8"));
}

const rawContests = loadJson("contest.list.json");
const rawProblemset = loadJson("problemset.problems.json");
const rawUserInfo = loadJson("user.info.json");
const rawUserNotFound = loadJson("user.info.not-found.json");
const rawUserStatus = loadJson("user.status.json");
const rawUserRating = loadJson("user.rating.json");

let outage = false;
let timestamps = [];
let extraOkSubmissions = [];
let nextExtraSubId = 999_000_100;

function nowSec() {
  return Math.floor(Date.now() / 1000);
}

function buildContests() {
  const base = nowSec();
  let beforeIdx = 0;
  const beforeOffsets = [2 * 3600, 2 * 86400, 5 * 86400, 9 * 86400];

  return {
    status: "OK",
    result: rawContests.result.map((c) => {
      if (c.phase === "BEFORE") {
        const offset = beforeOffsets[beforeIdx] ?? (beforeIdx + 5) * 86400;
        beforeIdx += 1;
        return { ...c, startTimeSeconds: base + offset };
      }
      if (c.id === 2279) {
        return { ...c, startTimeSeconds: base - 4 * 86400 };
      }
      if (c.id === 2261) {
        return { ...c, startTimeSeconds: base - 9 * 86400 };
      }
      return c;
    }),
  };
}

function buildE2eCoderSubmissions() {
  const base = nowSec();
  const c2279Start = base - 4 * 86400;
  const c2261Start = base - 9 * 86400;

  const baseSubs = [
    {
      id: 900_000_010,
      contestId: 2279,
      creationTimeSeconds: c2279Start + 900,
      problem: {
        contestId: 2279,
        index: "A",
        name: "Round 2279 A",
        rating: 1400,
        tags: ["greedy"],
      },
      author: {
        contestId: 2279,
        members: [{ handle: "e2e_coder" }],
        participantType: "CONTESTANT",
      },
      verdict: "OK",
    },
    {
      id: 900_000_009,
      contestId: 2279,
      creationTimeSeconds: c2279Start + 2400,
      problem: { contestId: 2279, index: "B", name: "Round 2279 B", rating: 1700, tags: ["dp"] },
      author: {
        contestId: 2279,
        members: [{ handle: "e2e_coder" }],
        participantType: "CONTESTANT",
      },
      verdict: "WRONG_ANSWER",
    },
    {
      id: 900_000_008,
      contestId: 2261,
      creationTimeSeconds: c2261Start + 600,
      problem: { contestId: 2261, index: "A", name: "Round 2261 A", rating: 800, tags: ["math"] },
      author: {
        contestId: 2261,
        members: [{ handle: "e2e_coder" }],
        participantType: "CONTESTANT",
      },
      verdict: "OK",
    },
    {
      id: 900_000_007,
      contestId: 2261,
      creationTimeSeconds: c2261Start + 1500,
      problem: {
        contestId: 2261,
        index: "B",
        name: "Round 2261 B",
        rating: 1100,
        tags: ["greedy"],
      },
      author: {
        contestId: 2261,
        members: [{ handle: "e2e_coder" }],
        participantType: "CONTESTANT",
      },
      verdict: "OK",
    },
    {
      id: 900_000_006,
      contestId: 2261,
      creationTimeSeconds: c2261Start + 3000,
      problem: {
        contestId: 2261,
        index: "D1",
        name: "Round 2261 D1",
        rating: 1300,
        tags: ["binary search"],
      },
      author: {
        contestId: 2261,
        members: [{ handle: "e2e_coder" }],
        participantType: "CONTESTANT",
      },
      verdict: "TIME_LIMIT_EXCEEDED",
    },
  ];

  return [...extraOkSubmissions, ...baseSubs];
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = "";
    req.on("data", (chunk) => {
      data += chunk;
    });
    req.on("end", () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        resolve({});
      }
    });
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${String(PORT)}`);

  if (url.pathname === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (url.pathname === "/__control/timestamps" && req.method === "GET") {
    let minGapMs = null;
    for (let i = 1; i < timestamps.length; i += 1) {
      const gap = timestamps[i] - timestamps[i - 1];
      if (minGapMs === null || gap < minGapMs) minGapMs = gap;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ timestamps, minGapMs }));
    return;
  }

  if (url.pathname === "/__control/reset" && req.method === "POST") {
    outage = false;
    timestamps = [];
    extraOkSubmissions = [];
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (url.pathname === "/__control/outage" && req.method === "POST") {
    const body = await readBody(req);
    outage = Boolean(body.down);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ outage }));
    return;
  }

  if (url.pathname === "/__control/add-ok" && req.method === "POST") {
    const body = await readBody(req);
    nextExtraSubId += 1;
    extraOkSubmissions.unshift({
      id: nextExtraSubId,
      contestId: Number(body.contestId),
      creationTimeSeconds: nowSec(),
      problem: {
        contestId: Number(body.contestId),
        index: String(body.index),
        name: String(body.name ?? `Problem ${String(body.index)}`),
        rating: 1700,
        tags: ["dp"],
      },
      author: {
        contestId: Number(body.contestId),
        members: [{ handle: "e2e_coder" }],
        participantType: "PRACTICE",
      },
      verdict: "OK",
    });
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, id: nextExtraSubId }));
    return;
  }

  // Record every real Codeforces API call timestamp
  if (url.pathname.startsWith("/api/")) {
    timestamps.push(Date.now());
  }

  if (outage) {
    res.writeHead(503, { "Content-Type": "text/html; charset=utf-8" });
    res.end("<html><body>Codeforces temporarily unavailable</body></html>");
    return;
  }

  if (url.pathname === "/api/contest.list") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(buildContests()));
    return;
  }

  if (url.pathname === "/api/problemset.problems") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(rawProblemset));
    return;
  }

  if (url.pathname === "/api/user.info") {
    const handles = (url.searchParams.get("handles") ?? "").toLowerCase();
    if (handles === "e2e_coder") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          status: "OK",
          result: [
            {
              handle: "e2e_coder",
              rating: 1620,
              maxRating: 1680,
              rank: "expert",
              maxRank: "expert",
            },
          ],
        }),
      );
      return;
    }
    if (handles === "tourist") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(rawUserInfo));
      return;
    }
    res.writeHead(400, { "Content-Type": "application/json" });
    res.end(JSON.stringify(rawUserNotFound));
    return;
  }

  if (url.pathname === "/api/user.rating") {
    const handle = (url.searchParams.get("handle") ?? "").toLowerCase();
    if (handle === "e2e_coder") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          status: "OK",
          result: [
            {
              contestId: 2279,
              contestName: "Codeforces Round 1133 (Div. 1)",
              handle: "e2e_coder",
              rank: 850,
              ratingUpdateTimeSeconds: nowSec() - 4 * 86400,
              oldRating: 1580,
              newRating: 1620,
            },
          ],
        }),
      );
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(rawUserRating));
    return;
  }

  if (url.pathname === "/api/user.status") {
    const handle = (url.searchParams.get("handle") ?? "").toLowerCase();
    const from = Math.max(1, Number(url.searchParams.get("from") ?? "1"));
    const count = Math.max(1, Number(url.searchParams.get("count") ?? "500"));
    const all = handle === "e2e_coder" ? buildE2eCoderSubmissions() : rawUserStatus.result;
    const slice = all.slice(from - 1, from - 1 + count);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "OK", result: slice }));
    return;
  }

  // Mock GitHub GraphQL contributionCalendar endpoint for Phase 5 E2E
  if (url.pathname === "/graphql" && req.method === "POST") {
    let rawBody = "";
    for await (const chunk of req) {
      rawBody += chunk.toString("utf8");
    }
    let login = "e2e-builder";
    try {
      const parsed = JSON.parse(rawBody);
      if (parsed?.variables?.login) login = String(parsed.variables.login);
    } catch {
      // keep default
    }

    // Build contribution days relative to today in Asia/Kolkata:
    // today = 4 contribs (2 pts), yesterday = 0 (missed -> freeze eligible!),
    // today-2 = 6 contribs (3 pts), today-3 = 2 contribs (1 pt).
    const fmtIst = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    const todayIso = fmtIst.format(new Date());
    const [y, m, d] = todayIso.split("-").map(Number);
    const shiftDay = (delta) => {
      const dt = new Date(Date.UTC(y, m - 1, d + delta));
      return dt.toISOString().slice(0, 10);
    };

    const counts = new Map([
      [shiftDay(0), 4],
      [shiftDay(-2), 6],
      [shiftDay(-3), 2],
      [shiftDay(-10), 8],
    ]);

    const contributionDays = [];
    for (let offset = -13; offset <= 0; offset += 1) {
      const dayStr = shiftDay(offset);
      const dt = new Date(`${dayStr}T00:00:00Z`);
      contributionDays.push({
        date: dayStr,
        contributionCount: counts.get(dayStr) ?? 0,
        weekday: dt.getUTCDay(),
      });
    }

    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        data: {
          user: {
            login,
            contributionsCollection: {
              contributionCalendar: {
                totalContributions: 20,
                weeks: [
                  { firstDay: shiftDay(-13), contributionDays: contributionDays.slice(0, 7) },
                  { firstDay: shiftDay(-6), contributionDays: contributionDays.slice(7) },
                ],
              },
            },
          },
        },
      }),
    );
    return;
  }

  res.writeHead(404, { "Content-Type": "application/json" });
  res.end(JSON.stringify({ status: "FAILED", comment: "Unknown method" }));
});

server.listen(PORT, "127.0.0.1", () => {
  process.stdout.write(`CF fixture server listening on http://127.0.0.1:${String(PORT)}\n`);
});
