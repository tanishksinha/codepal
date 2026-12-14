import { describe, expect, it } from "vitest";
import { CF_SLOT_INTERVAL_MS, CodeforcesClient } from "@/lib/integrations/codeforces";
import { MemorySlotStore, SlotLimiter } from "@/lib/net/slot-limiter";

const RUN_SMOKE = process.env.CF_SMOKE === "1";

describe.skipIf(!RUN_SMOKE)("Codeforces real API smoke test (manual flag CF_SMOKE=1)", () => {
  it("fetches contest.list and user.info respecting the 2.2 s global slot interval", async () => {
    const limiter = new SlotLimiter({
      key: "cf:smoke",
      intervalMs: CF_SLOT_INTERVAL_MS,
      store: new MemorySlotStore(),
    });
    const client = new CodeforcesClient({ limiter });

    const t0 = Date.now();
    const contests = await client.contestList();
    const t1 = Date.now();
    const user = await client.userInfo(process.env.CF_SMOKE_HANDLE ?? "tourist");
    const t2 = Date.now();

    expect(contests.length).toBeGreaterThan(100);
    expect(user.handle.length).toBeGreaterThan(0);
    expect(t2 - t0).toBeGreaterThanOrEqual(2000);
    expect(t1).toBeGreaterThanOrEqual(t0);
  }, 30_000);
});
