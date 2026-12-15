import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DailyTrioPanel } from "@/components/features/today/daily-trio-panel";
import { AppToastProvider } from "@/components/ui/toast";
import type {
  SimpleActionResult,
  SwapActionResult,
  ToggleCsesActionResult,
} from "@/app/actions/trio";
import type { DailyTrioBundle } from "@/lib/db/trio";

const swapMock = vi.fn<() => Promise<SwapActionResult>>();
const toggleCsesMock = vi.fn<() => Promise<ToggleCsesActionResult>>();
const setTagsMock = vi.fn<() => Promise<SimpleActionResult>>();

vi.mock("@/app/actions/trio", () => ({
  swapDailyTrioSlot: () => swapMock(),
  toggleCsesTrioDone: () => toggleCsesMock(),
  setShowTrioTags: () => setTagsMock(),
}));

function renderPanel(bundle: DailyTrioBundle) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={qc}>
      <AppToastProvider>
        <DailyTrioPanel initialTrio={bundle} cfHandle="e2e_coder" />
      </AppToastProvider>
    </QueryClientProvider>,
  );
}

const BASE_BUNDLE: DailyTrioBundle = {
  day: "2026-12-14",
  ratingBase: 1600,
  showTrioTags: false,
  slots: [
    {
      day: "2026-12-14",
      slot: "warmup",
      problemRef: {
        kind: "codeforces",
        contestId: 1900,
        index: "B",
        name: "Warmup Problem",
        rating: 1300,
        tags: ["greedy", "math"],
      },
      swapped: false,
      completedAt: null,
    },
    {
      day: "2026-12-14",
      slot: "stretch",
      problemRef: {
        kind: "codeforces",
        contestId: 1901,
        index: "D",
        name: "Stretch Problem",
        rating: 1700,
        tags: ["dp"],
      },
      swapped: false,
      completedAt: null,
    },
    {
      day: "2026-12-14",
      slot: "cses",
      problemRef: {
        kind: "cses",
        taskId: 1068,
        title: "Weird Algorithm",
        category: "Introductory Problems",
        sortOrder: 1,
      },
      swapped: false,
      completedAt: null,
    },
  ],
};

describe("DailyTrioPanel", () => {
  it("hides tags by default, reveals them on toggle, swaps once, and ticks off CSES", async () => {
    const user = userEvent.setup();
    setTagsMock.mockResolvedValue({ ok: true });
    swapMock.mockResolvedValue({
      ok: true,
      slot: {
        day: "2026-12-14",
        slot: "warmup",
        problemRef: {
          kind: "codeforces",
          contestId: 1905,
          index: "A",
          name: "Swapped Warmup",
          rating: 1400,
          tags: ["strings"],
        },
        swapped: true,
        completedAt: null,
      },
    });
    toggleCsesMock.mockResolvedValue({
      ok: true,
      completedAt: "2026-12-14T12:00:00.000Z",
    });

    renderPanel(BASE_BUNDLE);

    // Tags hidden by default
    expect(screen.queryByTestId("trio-tags-warmup")).not.toBeInTheDocument();
    expect(screen.queryByText("greedy")).not.toBeInTheDocument();

    // Toggle tags visible
    await user.click(screen.getByTestId("trio-toggle-tags"));
    await waitFor(() => {
      expect(screen.getByTestId("trio-tags-warmup")).toBeInTheDocument();
    });
    expect(screen.getByText("greedy")).toBeInTheDocument();
    expect(screen.getByText("Introductory Problems")).toBeInTheDocument();

    // Swap Warm-up once -> updates card and disables Swap button
    const swapBtn = screen.getByTestId("trio-swap-warmup");
    await user.click(swapBtn);
    await waitFor(() => {
      expect(screen.getByText("A. Swapped Warmup")).toBeInTheDocument();
    });
    expect(screen.getByTestId("trio-swap-warmup")).toBeDisabled();

    // Tick off CSES manually
    await user.click(screen.getByTestId("trio-cses-toggle"));
    await waitFor(() => {
      expect(screen.getByTestId("trio-progress-count")).toHaveTextContent("1/3 done");
    });
  });

  it("shows exact completion copy when all three slots are complete", () => {
    const completedBundle: DailyTrioBundle = {
      ...BASE_BUNDLE,
      slots: BASE_BUNDLE.slots.map((s) => ({
        ...s,
        completedAt: "2026-12-14T12:00:00.000Z",
      })),
    };

    renderPanel(completedBundle);
    expect(screen.getByTestId("trio-complete-banner")).toHaveTextContent("Trio done. Streak safe.");
    expect(screen.getByTestId("trio-progress-count")).toHaveTextContent("3/3 done");
  });
});
