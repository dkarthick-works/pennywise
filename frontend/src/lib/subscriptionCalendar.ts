import { billingCycles, type Subscription } from "../api/subscriptions";
import type { Transaction } from "../types";
import { monthKey, shiftDateToMonth } from "./dates";

export interface Renewal {
  date: string;
  name: string;
  amount: number;
  kind: Transaction["kind"];
  recorded: boolean;
  schedule?: Subscription;
}

export function renewalTotal(rows: Renewal[]) {
  return rows.reduce((sum, row) => sum + Math.round(row.amount * 100), 0) / 100;
}

function monthIndex(date: string) {
  const [year, month] = date.split("-").map(Number);
  return year * 12 + month;
}

// Never reconstruct history from today's schedule. The ledger keeps the actual
// date and amount even after a rename, price change or stop.
export function renewalsForMonth(month: string, today: string, subs: Subscription[], transactions: Transaction[]) {
  const active = new Map(subs.map(sub => [sub.id, sub]));
  const recorded = new Set<string>();
  const rows: Renewal[] = [];
  for (const t of transactions) {
    if (!t.subscription_id || monthKey(t.date) !== month) continue;
    recorded.add(t.subscription_id);
    rows.push({ date: t.date, name: t.category, amount: t.amount, kind: t.kind,
      recorded: true, schedule: active.get(t.subscription_id) });
  }
  for (const sub of subs) {
    const elapsed = monthIndex(month) - monthIndex(sub.next_due);
    if (elapsed < 0 || elapsed % billingCycles[sub.frequency].months !== 0) continue;
    // Use the original day, not the possibly clamped day of the next renewal.
    const date = shiftDateToMonth(`${month}-${sub.due_day}`, month);
    // The two reads can straddle a worker commit. Prefer the recorded bill.
    if (date <= today && recorded.has(sub.id)) continue;
    rows.push({ date, name: sub.name, amount: sub.amount, kind: sub.kind, recorded: false, schedule: sub });
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
}
