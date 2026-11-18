import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

const SCREENSHOT_DIR = process.env.SCREENSHOT_DIR ?? "test-results/screenshots";

async function expectNoSeriousA11yIssues(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();

  const seriousOrCritical = results.violations.filter(
    (v) => v.impact === "serious" || v.impact === "critical",
  );
  expect(seriousOrCritical).toEqual([]);
}

test.describe("Phase 0 Foundation E2E", () => {
  test("redirects unauthenticated visitors from protected routes to /", async ({ page }) => {
    await page.goto("/today");
    await expect(page).toHaveURL("http://localhost:3000/");
    await expect(page.getByRole("heading", { name: "Dev Command Center" })).toBeVisible();
    await expectNoSeriousA11yIssues(page);
  });

  test("initiates GitHub and Google OAuth flows, signs in to /today inside the shell, navigates routes, and signs out", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, "landing-1440.png"),
      fullPage: true,
    });

    // Verify Google OAuth button initiates Google provider flow
    await page.getByRole("button", { name: "Continue with Google" }).click();
    await expect(page.getByTestId("oauth-provider")).toHaveText("Authorize google");

    // Return to landing and complete sign-in via GitHub OAuth
    await page.goto("/");
    await page.getByRole("button", { name: "Continue with GitHub" }).click();
    await expect(page.getByTestId("oauth-provider")).toHaveText("Authorize github");
    await page.getByTestId("oauth-approve").click();

    // Land on empty /today inside the shell
    await expect(page).toHaveURL("http://localhost:3000/today");
    await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
    await expect(page.locator('[data-page="today"]')).toBeAttached();

    // Verify keyboard/nav links across placeholder routes
    for (const route of [
      { label: "Contests", path: "/contests", pageKey: "contests" },
      { label: "Upsolve", path: "/upsolve", pageKey: "upsolve" },
      { label: "Hackathons", path: "/hackathons", pageKey: "hackathons" },
      { label: "Activity", path: "/activity", pageKey: "activity" },
      { label: "Today", path: "/today", pageKey: "today" },
    ]) {
      const nav = page.getByRole("navigation", { name: "Primary navigation" });
      await nav.getByRole("link", { name: route.label }).click();
      await expect(page).toHaveURL(`http://localhost:3000${route.path}`);
      await expect(page.getByRole("heading", { level: 1, name: route.label })).toBeVisible();
      await expect(page.locator(`[data-page="${route.pageKey}"]`)).toBeAttached();
    }

    // Sign out via account menu in the icon rail
    const rail = page.getByRole("complementary", { name: "Sidebar" });
    await rail.getByRole("button", { name: /Account menu/i }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();

    await expect(page).toHaveURL("http://localhost:3000/");
    await expect(page.getByRole("button", { name: "Continue with GitHub" })).toBeVisible();

    // Visiting /today after sign-out redirects back to /
    await page.goto("/today");
    await expect(page).toHaveURL("http://localhost:3000/");
  });

  test("renders responsive shell and passes axe at 1440, 1024, 768, and 390 px", async ({
    page,
  }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Continue with GitHub" }).click();
    await page.getByTestId("oauth-approve").click();
    await expect(page).toHaveURL("http://localhost:3000/today");

    const viewports = [
      { width: 1440, height: 900, expectRail: true, expectTabBar: false },
      { width: 1024, height: 768, expectRail: true, expectTabBar: false },
      { width: 768, height: 1024, expectRail: true, expectTabBar: false },
      { width: 390, height: 844, expectRail: false, expectTabBar: true },
    ] as const;

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });

      const rail = page.getByRole("complementary", { name: "Sidebar" });
      const mobileNav = page.getByRole("navigation", {
        name: "Mobile navigation",
      });

      if (vp.expectRail) {
        await expect(rail).toBeVisible();
        const railBox = await rail.boundingBox();
        expect(railBox?.width).toBe(56);
      } else {
        await expect(rail).toBeHidden();
      }

      if (vp.expectTabBar) {
        await expect(mobileNav).toBeVisible();
        const tabLinks = mobileNav.getByRole("link");
        await expect(tabLinks).toHaveCount(5);
        for (let i = 0; i < 5; i += 1) {
          const box = await tabLinks.nth(i).boundingBox();
          expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
        }
      } else {
        await expect(mobileNav).toBeHidden();
      }

      // Check there is no unintended horizontal scroll
      const hasOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      expect(hasOverflow).toBe(false);

      await expectNoSeriousA11yIssues(page);

      await page.screenshot({
        path: path.join(SCREENSHOT_DIR, `shell-${String(vp.width)}.png`),
        fullPage: true,
      });
    }
  });
});
