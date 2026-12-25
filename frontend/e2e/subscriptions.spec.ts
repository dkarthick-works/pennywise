import { expect, test } from "@playwright/test";
import type { Subscription } from "../src/api/subscriptions";

for (const width of [1440, 390]) {
  test(`Manage recurring subscriptions at ${width}px`, async ({ page }, testInfo) => {
    page.on("pageerror", error => { throw error; });
    await page.setViewportSize({ width, height: 844 });
    await page.addInitScript(() => sessionStorage.setItem("pennywise_access_token", "test-token"));
    const subscriptions: Subscription[] = [
      { id: "internet", name: "Home internet", amount: 1199, frequency: "monthly", billed_this_month: false, due_day: 19, kind: "cash", next_due: "2028-02-19" },
    ];
    await page.route("**/api/**", async route => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path === "/api/me") return route.fulfill({ json: { user_id: "test", email: "test@example.com", display_name: "Test" } });
      if (path === "/api/subscriptions" && req.method() === "GET") {
        return route.fulfill({ json: { subscriptions, suggestions: ["Music"], today: "2028-02-15" } });
      }
      if (path === "/api/subscriptions" && req.method() === "POST") {
        if (req.postDataJSON().frequency === "yearly") {
          expect(req.postDataJSON()).toEqual({ name: "Cloud storage", amount: 1200, kind: "cash", frequency: "yearly", next_due: "2029-01-09" });
          const sub = { ...req.postDataJSON(), id: "storage", due_day: 9, billed_this_month: false };
          subscriptions.push(sub);
          return route.fulfill({ status: 201, json: sub });
        }
        expect(req.postDataJSON()).toEqual({ name: "Music", amount: 99.95, kind: "credit", frequency: "monthly", due_day: 31 });
        const sub = { ...req.postDataJSON(), id: "music", next_due: "2028-02-29", billed_this_month: false };
        subscriptions.push(sub);
        return route.fulfill({ status: 201, json: sub });
      }
      if (path === "/api/subscriptions/music" && req.method() === "PUT") {
        expect(req.postDataJSON()).toEqual({ name: "Music", amount: 150, kind: "cash", frequency: "monthly", due_day: 10 });
        subscriptions[1] = { ...subscriptions[1], ...req.postDataJSON(), next_due: "2028-03-10", billed_this_month: true };
        return route.fulfill({ json: subscriptions[1] });
      }
      if (path === "/api/subscriptions/storage" && req.method() === "PUT") {
        expect(req.postDataJSON()).toEqual({ name: "Cloud storage", amount: 1200, kind: "cash", frequency: "quarterly", next_due: "2028-05-31" });
        subscriptions[1] = { ...subscriptions[1], ...req.postDataJSON(), due_day: 31 };
        return route.fulfill({ json: subscriptions[1] });
      }
      if (path === "/api/subscriptions/music" && req.method() === "DELETE") {
        subscriptions.pop();
        return route.fulfill({ status: 204 });
      }
      if (path.startsWith("/api/budgets/")) return route.fulfill({ json: { month: "2028-02", essential: 0, flexible: 500, daily: 0 } });
      if (path.endsWith("/open")) return route.fulfill({ json: {
        month: "2028-02", closed: false, seeded: true, transactions: [
          { id: "txn1", section: "flexible", category: "Music", amount: 150, kind: "cash", date: "2028-02-10", subscription_id: "music" },
        ],
      } });
      if (path === "/api/settings") return route.fulfill({ json: { templates: { essential: [] } } });
      return route.fulfill({ json: {} });
    });

    await page.goto("/subscriptions");
    await page.getByLabel("Subscription name").fill("Music");
    await page.getByLabel("Monthly amount").fill("99.95");
    await page.getByLabel("Due day").selectOption("31");
    await page.getByRole("button", { name: "Credit card" }).click();
    await expect(page.getByRole("status")).toContainText("Next entry: 29 Feb");
    await page.getByRole("button", { name: "Add subscription" }).click();
    const edit = page.getByRole("button", { name: "Edit Music" });
    await expect(edit).toContainText("Credit card");
    await expect(page.getByText("₹1,298.95")).toBeVisible();
    await expect(page.getByLabel("Subscription name")).toHaveValue("");
    await page.screenshot({ path: testInfo.outputPath("schedule.png") });
    await edit.click();
    const form = page.getByRole("form", { name: "Edit subscription" });
    await form.getByLabel("Monthly amount").fill("150");
    await form.getByRole("button", { name: "Cash" }).click();
    await form.getByLabel("Due day").selectOption("10");
    await expect(form.getByRole("status")).toContainText("10 Feb");
    await expect(page.locator(".main")).toBeVisible();
    expect(await page.locator(".main").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await form.getByRole("button", { name: "Save changes" }).click();
    await expect(edit).toContainText("10 Mar");
    await edit.click();
    await form.getByRole("button", { name: "Stop", exact: true }).click();
    await expect(form).toContainText("Past expenses stay");
    await form.getByRole("button", { name: "Stop recording" }).click();
    await expect(edit).toHaveCount(0);
    await expect(page.getByText("Music added.", { exact: false })).not.toBeVisible();
    const create = page.getByRole("form", { name: "New subscription" });
    const frequency = create.getByLabel("Frequency");
    await expect(frequency).toHaveValue("monthly");
    await create.getByLabel("Subscription name").fill("Cloud storage");
    await frequency.selectOption("half_yearly");
    await expect(create.getByLabel("Due day")).toHaveCount(0);
    await create.getByLabel("Amount per bill").fill("1200");
    await create.getByRole("button", { name: /^Next renewal/ }).click();
    await page.getByRole("textbox", { name: "Next renewal" }).fill("2029-01-09");
    await page.keyboard.press("Enter");
    await expect(create.getByRole("status")).toContainText("₹200 per month");
    await frequency.selectOption("yearly");
    await expect(create.getByRole("status")).toContainText("9 Jan 2029");
    await expect(create.getByRole("status")).toContainText("₹100 per month");
    await create.getByRole("button", { name: "Cash" }).click();
    await create.getByRole("button", { name: "Add subscription" }).click();
    const storage = page.getByRole("button", { name: "Edit Cloud storage" });
    await expect(storage).toContainText("Yearly");
    await expect(storage).toContainText("₹1,200");
    await expect(page.getByText("₹1,299", { exact: true })).toBeVisible();
    await expect(frequency).toHaveValue("monthly");
    await storage.click();
    await expect(form.getByRole("button", { name: /^Next renewal/ })).toHaveText("Tue, 9 Jan 2029");
    await form.getByLabel("Frequency").selectOption("quarterly");
    await form.getByRole("button", { name: /^Next renewal/ }).click();
    await page.getByRole("textbox", { name: "Next renewal" }).fill("2028-05-31");
    await page.keyboard.press("Enter");
    expect(await page.locator(".main").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.screenshot({ path: testInfo.outputPath("frequency.png") });
    await form.getByRole("button", { name: "Save changes" }).click();
    await expect(storage).toContainText("Quarterly");
    await expect(page.getByText("₹1,599", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "View transactions" }).click();
    await expect(page.getByText("Scheduled", { exact: true })).toBeVisible();
    await expect(page.getByText("Load from templates")).not.toBeVisible();
    await page.getByRole("button", { name: "Manage subscriptions" }).click();
    await expect(page).toHaveURL(/\/subscriptions$/);
  });
}
