import { z } from "zod";

export const SyncStepSchema = z.enum(["contests", "user", "problems", "submissions", "done"]);
export type SyncStep = z.infer<typeof SyncStepSchema>;

export const SyncCursorSchema = z.object({
  step: SyncStepSchema,
  handle: z.string().nullable(),
  from: z.number().int().positive(),
  fetched: z.number().int().nonnegative(),
  stopAtId: z.number().int().nullable(),
  newestSeenId: z.number().int().nullable(),
  contestsCount: z.number().int().nonnegative().optional(),
  problemsCount: z.number().int().nonnegative().optional(),
});
export type SyncCursor = z.infer<typeof SyncCursorSchema>;

export function INITIAL_SYNC_CURSOR(handle: string | null, stopAtId: number | null): SyncCursor {
  return {
    step: "contests",
    handle,
    from: 1,
    fetched: 0,
    stopAtId,
    newestSeenId: stopAtId,
  };
}

export type SyncStepResult =
  | { kind: "contests_done"; contestCount: number }
  | { kind: "user_done" }
  | { kind: "problems_done"; problemCount: number }
  | {
      kind: "submissions_page";
      receivedCount: number;
      pageSize: number;
      reachedStopId: boolean;
      newestSeenId: number | null;
    };

export function nextSyncCursor(cursor: SyncCursor, result: SyncStepResult): SyncCursor {
  switch (result.kind) {
    case "contests_done":
      return {
        ...cursor,
        contestsCount: result.contestCount,
        step: cursor.handle ? "user" : "done",
      };
    case "user_done":
      return {
        ...cursor,
        step: "problems",
      };
    case "problems_done":
      return {
        ...cursor,
        problemsCount: result.problemCount,
        step: "submissions",
        from: 1,
      };
    case "submissions_page": {
      const nextFetched = cursor.fetched + result.receivedCount;
      const nextNewest =
        result.newestSeenId !== null &&
        (cursor.newestSeenId === null || result.newestSeenId > cursor.newestSeenId)
          ? result.newestSeenId
          : cursor.newestSeenId;
      const finished = result.reachedStopId || result.receivedCount < result.pageSize;
      return {
        ...cursor,
        fetched: nextFetched,
        from: cursor.from + result.receivedCount,
        newestSeenId: nextNewest,
        step: finished ? "done" : "submissions",
      };
    }
  }
}

export function parseSyncCursor(raw: unknown): SyncCursor | null {
  const parsed = SyncCursorSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

export function formatSyncProgressLine(cursor: SyncCursor): string {
  const count = cursor.fetched.toLocaleString("en-US");
  if (cursor.step === "done") {
    return `fetching submissions ${count} / ${count}`;
  }
  if (cursor.step === "submissions") {
    return `fetching submissions ${count} …`;
  }
  if (cursor.step === "problems") {
    return "syncing problemset catalog …";
  }
  if (cursor.step === "user") {
    return `validating handle ${cursor.handle ?? ""} …`;
  }
  return "fetching upcoming contests …";
}
