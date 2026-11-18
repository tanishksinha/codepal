import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { describe, expect, it, vi } from "vitest";
import { Panel } from "@/components/ui/panel";

async function expectNoAxeViolations(container: HTMLElement) {
  const results = await axe.run(container, {
    rules: {
      // jsdom does not compute layout/canvas color contrast; Playwright runs full axe with color-contrast.
      "color-contrast": { enabled: false },
    },
  });
  const seriousOrCritical = results.violations.filter(
    (v) => v.impact === "serious" || v.impact === "critical",
  );
  expect(seriousOrCritical).toEqual([]);
}

describe("Panel component", () => {
  it("renders ready state as a labeled section with optional gridArea and action", async () => {
    const { container } = render(
      <Panel
        title="Upsolve Queue"
        gridArea="queue"
        action={<button type="button">Sync now</button>}
        state="ready"
      >
        <p>5 items queued</p>
      </Panel>,
    );

    const region = screen.getByRole("region", { name: "Upsolve Queue" });
    expect(region).toBeInTheDocument();
    expect(region).toHaveStyle({ gridArea: "queue" });
    expect(screen.getByText("5 items queued")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Sync now" })).toBeInTheDocument();

    await expectNoAxeViolations(container);
  });

  it("renders loading state with aria-busy and caller-provided skeleton", async () => {
    const { container } = render(
      <Panel
        title="Contest Radar"
        state="loading"
        skeleton={<div data-testid="radar-skeleton">Loading rows</div>}
      />,
    );

    const region = screen.getByRole("region", { name: "Contest Radar" });
    expect(region).toHaveAttribute("aria-busy", "true");
    expect(screen.getByTestId("radar-skeleton")).toBeInTheDocument();

    await expectNoAxeViolations(container);
  });

  it("renders empty state with a terminal '$' prompt", async () => {
    const { container } = render(
      <Panel
        title="Upsolve Queue"
        state="empty"
        empty={{ message: "Queue clear. Nothing owed. Go build." }}
      />,
    );

    expect(screen.getByText("$")).toBeInTheDocument();
    expect(screen.getByText("Queue clear. Nothing owed. Go build.")).toBeInTheDocument();

    await expectNoAxeViolations(container);
  });

  it("renders error state with role='alert', icon + text, and triggers onRetry", async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();

    const { container } = render(
      <Panel
        title="Contest Radar"
        state="error"
        error={{
          message: "Codeforces isn't answering. Showing data from 14:05. Retrying.",
          onRetry,
        }}
      />,
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent(
      "Codeforces isn't answering. Showing data from 14:05. Retrying.",
    );

    const retryButton = screen.getByRole("button", { name: /retry/i });
    await user.click(retryButton);
    expect(onRetry).toHaveBeenCalledTimes(1);

    await expectNoAxeViolations(container);
  });
});
