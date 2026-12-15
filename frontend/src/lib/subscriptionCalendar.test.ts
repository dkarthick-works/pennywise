import { describe, expect, it } from "vitest";
import type { Subscription } from "../api/subscriptions";
import type { Transaction } from "../types";
import { renewalsForMonth, renewalTotal } from "./subscriptionCalendar";

const plan: Subscription = {
  id: "a", name: "Internet", frequency: "monthly", amount: 1199.10, kind: "cash",
  next_due: "2028-02-29", due_day: 31, billed_this_month: false,
};
const posted: Transaction = {
  id: "t", subscription_id: plan.id, section: "flexible", category: "Old name", amount: 999.20,
  date: "2028-01-27", kind: "credit",
};

describe("subscription calendar", () => {
  it.each([
    ["monthly", "2028-03", "2028-03-31"],
    ["quarterly", "2028-05", "2028-05-31"],
    ["half_yearly", "2028-08", "2028-08-31"],
    ["yearly", "2029-02", "2029-02-28"],
    ["yearly", "2032-02", "2032-02-29"],
  ] as const)("projects %s to %s without drifting", (frequency, month, date) => {
    const sub = { ...plan, frequency };
    const project = (key: string) => renewalsForMonth(key, "2028-02-15", [sub], []);
    expect(project("2028-02")[0].date).toBe("2028-02-29");
    expect(project(month)).toMatchObject([{ date, amount: 1199.10, recorded: false }]);
    expect(project("2028-01")).toEqual([]);
    if (frequency !== "monthly") expect(project("2028-03")).toEqual([]);
  });

  it("uses linked transactions for history, even after price changes and stops", () => {
    const txns = [posted, { ...posted, id: "unlinked", subscription_id: undefined }];
    const rows = renewalsForMonth("2028-01", "2028-02-15", [plan], txns);
    expect(rows).toMatchObject([{ date: posted.date, name: "Old name", kind: "credit", amount: 999.20, recorded: true, schedule: plan }]);
    expect(renewalsForMonth("2028-01", "2028-02-15", [], txns)[0].schedule).toBeUndefined();
    expect(renewalsForMonth("2028-01", "2028-02-15", [plan], [])).toEqual([]);
  });

  it("counts one recorded bill across a worker refresh, plus a same-day projection in paise", () => {
    const rows = renewalsForMonth("2028-02", "2028-02-29", [plan, { ...plan, id: "b" }],
      [{ ...posted, date: "2028-02-29" }]);
    expect(rows).toHaveLength(2);
    expect(renewalTotal(rows)).toBe(2198.30);
    expect(renewalTotal(rows.filter(r => !r.recorded))).toBe(1199.10);
  });
});
