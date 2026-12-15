import { expect, test } from "@playwright/test";
import type { Subscription } from "../src/api/subscriptions";

for (const width of [1440, 390]) {
  test(`Browse and edit subscription renewals at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: 960 });
    await page.addInitScript(() => sessionStorage.setItem("pennywise_access_token", "test-token"));
    const plans: Subscription[] = [
      { id: "a", name: "Home internet", amount: 1199, frequency: "monthly", due_day: 5, next_due: "2028-03-05", kind: "cash", billed_this_month: true },
      { id: "b", name: "Music", amount: 120.25, frequency: "monthly", due_day: 19, next_due: "2028-02-19", kind: "credit", billed_this_month: false },
      { id: "c", name: "Cloud storage", amount: 1200, frequency: "yearly", due_day: 19, next_due: "2028-02-19", kind: "cash", billed_this_month: false },
      { id: "d", name: "Streaming", amount: 299, frequency: "monthly", due_day: 31, next_due: "2028-02-29", kind: "credit", billed_this_month: false },
    ];
    const writes: string[] = [];
    await page.route("**/api/**", async route => {
      const req = route.request();
      const { pathname, searchParams } = new URL(req.url());
      if (req.method() !== "GET") writes.push(`${req.method()} ${pathname}`);
      if (pathname === "/api/me") return route.fulfill({ json: { user_id: "test", email: "test@example.com", display_name: "Test" } });
      if (pathname === "/api/subscriptions") return route.fulfill({ json: { subscriptions: plans, suggestions: [], today: "2028-02-15" } });
      if (pathname === "/api/subscriptions/b" && req.method() === "PUT") {
        expect(req.postDataJSON()).toEqual({ name: "Music", amount: 150, frequency: "monthly", due_day: 19, kind: "credit" });
        plans[1].amount = 150;
        return route.fulfill({ json: plans[1] });
      }
      if (pathname === "/api/transactions") return route.fulfill({ json: searchParams.get("month") === "2028-02" ? [
        { id: "t1", subscription_id: "a", date: "2028-02-05", category: "Home internet", section: "flexible", amount: 999, kind: "cash" },
        { id: "t2", subscription_id: "old", date: "2028-02-10", category: "Stopped plan", section: "flexible", amount: 40, kind: "cash" },
      ] : [] });
      return route.fulfill({ json: {} });
    });
    await page.goto("/subscriptions");
    const calendar = page.getByRole("region", { name: "Subscription calendar" });
    await page.getByRole("button", { name: "Calendar", exact: true }).click();
    await expect(calendar).toContainText("5 renewals ₹2,658.25");
    await expect(calendar).toContainText("Remaining ₹1,619.25");
    const details = page.getByRole("list", { name: "Selected renewals" });
    await expect(details.getByRole("listitem")).toHaveCount(2);
    await page.screenshot({ path: testInfo.outputPath("calendar.png"), fullPage: true });
    await calendar.getByRole("button", { name: /5 February: Home internet/ }).click();
    await expect(details).toContainText("Recorded");
    await expect(details).toContainText("₹999");
    await calendar.getByRole("button", { name: /10 February: Stopped plan/ }).click();
    await expect(details.getByRole("button")).toHaveCount(0);
    await calendar.getByLabel("Next month").click();
    await expect(calendar.getByRole("button", { name: /31 March: Streaming/ })).toBeVisible();
    await expect(calendar).not.toContainText("Cloud storage");
    await calendar.getByLabel("Calendar month").selectOption("2028-12");
    await calendar.getByLabel("Next month").click();
    await expect(calendar.getByLabel("Calendar month")).toHaveValue("2029-01");
    await calendar.getByRole("button", { name: "This month" }).click();
    await calendar.getByLabel("Previous month").click();
    await expect(calendar).toContainText("No renewals in January 2028");
    await page.reload();
    await expect(calendar).toBeVisible();
    expect(writes).toEqual([]);
    await details.getByRole("button", { name: "Edit schedule for Music" }).click();
    await details.getByLabel("Monthly amount").fill("150");
    await details.getByRole("button", { name: "Save changes" }).click();
    await expect(calendar).toContainText("Remaining ₹1,649");
    expect(writes).toEqual(["PUT /api/subscriptions/b"]);
    expect(await page.locator(".main").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.getByRole("button", { name: "List", exact: true }).click();
    await expect(page.getByRole("button", { name: "Edit Music" })).toContainText("₹150");
  });
}
