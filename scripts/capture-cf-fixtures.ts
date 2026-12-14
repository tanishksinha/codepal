/**
 * Reproducible script to capture real Codeforces API fixtures under tests/fixtures/codeforces/
 * using the 2.2s global slot limiter, then trim large lists deterministically.
 *
 * Usage: pnpm tsx scripts/capture-cf-fixtures.ts [handle]
 */
import fs from "node:fs/promises";
import path from "node:path";
import { MemorySlotStore, SlotLimiter } from "../src/lib/net/slot-limiter";

const OUT_DIR = path.resolve(import.meta.dirname, "../tests/fixtures/codeforces");
const BASE = "https://codeforces.com/api";
const handle = process.argv[2] ?? "tourist";

async function fetchJson(limiter: SlotLimiter, endpoint: string): Promise<unknown> {
  await limiter.acquire();
  const res = await fetch(`${BASE}/${endpoint}`, {
    headers: { accept: "application/json" },
  });
  return (await res.json()) as unknown;
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  const limiter = new SlotLimiter({
    key: "cf:capture",
    intervalMs: 2200,
    store: new MemorySlotStore(),
  });

  const contestList = (await fetchJson(limiter, "contest.list?gym=false")) as {
    status: string;
    result: Array<{ id: number; phase: string }>;
  };
  const problemset = (await fetchJson(limiter, "problemset.problems")) as {
    status: string;
    result: {
      problems: Array<{ contestId?: number; index: string; rating?: number }>;
      problemStatistics: Array<{ contestId?: number; index: string; solvedCount: number }>;
    };
  };
  const userInfo = await fetchJson(limiter, `user.info?handles=${encodeURIComponent(handle)}`);
  const userInfoNotFound = await fetchJson(
    limiter,
    "user.info?handles=this_handle_does_not_exist_zz9",
  );
  const userStatus = (await fetchJson(
    limiter,
    `user.status?handle=${encodeURIComponent(handle)}&from=1&count=30`,
  )) as {
    status: string;
    result: Array<{ contestId?: number }>;
  };
  const userRating = (await fetchJson(
    limiter,
    `user.rating?handle=${encodeURIComponent(handle)}`,
  )) as {
    status: string;
    result: Array<{ contestId: number }>;
  };

  const trimmedRatings = userRating.result.slice(-15);
  const neededContestIds = new Set<number>();
  for (const s of userStatus.result) {
    if (s.contestId !== undefined) neededContestIds.add(s.contestId);
  }
  for (const r of trimmedRatings) {
    neededContestIds.add(r.contestId);
  }

  let finishedKept = 0;
  const trimmedContests = contestList.result.filter((c) => {
    if (c.phase !== "FINISHED") return true;
    if (neededContestIds.has(c.id)) return true;
    if (finishedKept < 25) {
      finishedKept += 1;
      return true;
    }
    return false;
  });

  const keptContestIds = new Set(trimmedContests.map((c) => c.id));
  const trimmedProblems = problemset.result.problems.filter(
    (p) => p.contestId !== undefined && keptContestIds.has(p.contestId),
  );
  const problemKeys = new Set(trimmedProblems.map((p) => `${String(p.contestId ?? 0)}:${p.index}`));
  const trimmedStats = problemset.result.problemStatistics.filter((s) =>
    problemKeys.has(`${String(s.contestId ?? 0)}:${s.index}`),
  );

  const write = (name: string, data: unknown) =>
    fs.writeFile(path.join(OUT_DIR, name), `${JSON.stringify(data, null, 2)}\n`, "utf8");

  await write("contest.list.json", { status: contestList.status, result: trimmedContests });
  await write("problemset.problems.json", {
    status: problemset.status,
    result: { problems: trimmedProblems, problemStatistics: trimmedStats },
  });
  await write("user.info.json", userInfo);
  await write("user.info.not-found.json", userInfoNotFound);
  await write("user.status.json", userStatus);
  await write("user.rating.json", { status: userRating.status, result: trimmedRatings });
  await write("call-limit-exceeded.json", {
    status: "FAILED",
    comment: "Call limit exceeded",
  });
}

void main();
