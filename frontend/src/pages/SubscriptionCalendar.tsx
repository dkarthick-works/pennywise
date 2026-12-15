import { useRef, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { getTxnsByMonth } from "../api/ledger";
import { billingCycles, type Subscription } from "../api/subscriptions";
import { IconCheck, IconChevD, IconChevL, IconChevR } from "../components/ui/Icons";
import { MONTH_NAMES, monthKey, monthLabel, shiftMonth } from "../lib/dates";
import { money2 } from "../lib/money";
import { renewalsForMonth, renewalTotal, type Renewal } from "../lib/subscriptionCalendar";
import "./subscriptionCalendar.css";

const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const methods = { cash: "Cash", credit: "Credit card", settlement: "Settlement" };
const dateLabel = new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

function status(row: Renewal, today: string) {
  if (row.recorded) return "Recorded";
  return row.date < today ? "Pending" : row.date === today ? "Due today" : "Upcoming";
}

function RenewalMark({ recorded }: { recorded: boolean }) {
  return recorded ? <IconCheck size={14} /> : <span className="renewal-dot" />;
}

interface CalendarProps {
  today: string;
  subs: Subscription[];
  month: string;
  setMonth: (month: string) => void;
  renderEditor: (sub: Subscription, close: () => void) => ReactNode;
}

export function SubscriptionCalendar({ today, subs, month, setMonth, renderEditor }: CalendarProps) {
  const current = monthKey(today);
  const [selection, setSelection] = useState("");
  const detailList = useRef<HTMLUListElement>(null);
  const [editing, setEditing] = useState("");
  // GET only: opening a Record month would seed blank essential expenses.
  const ledger = useQuery({
    queryKey: ["txns", "month", month],
    queryFn: () => getTxnsByMonth(month),
    refetchInterval: month === current ? 60_000 : false,
    refetchOnWindowFocus: "always",
    refetchOnMount: "always",
  });
  const rows = renewalsForMonth(month, today, subs, ledger.data ?? []);
  const remaining = rows.filter(row => !row.recorded);
  const byDate = new Map<string, Renewal[]>();
  for (const row of rows) {
    const group = byDate.get(row.date) ?? [];
    group.push(row);
    byDate.set(row.date, group);
  }
  const selected = byDate.has(selection) ? selection : remaining[0]?.date ?? rows.at(-1)?.date;
  const details = byDate.get(selected) ?? [];
  const [year, number] = month.split("-").map(Number);
  const offset = (new Date(Date.UTC(year, number - 1, 1)).getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(year, number, 0)).getUTCDate();
  const cells = Math.ceil((offset + days) / 7) * 7;

  function navigate(target: string) {
    setEditing("");
    setSelection("");
    setMonth(target);
  }

  return (
    <section aria-label="Subscription calendar" className="renewals">
      <div className="renewal-toolbar">
        <div className="renewal-navigation">
          <div className="msel">
            <button className="arw" aria-label="Previous month" disabled={month === "1000-01"}
              onClick={() => navigate(shiftMonth(month, -1))}><IconChevL size={18} /></button>
            <label className="lbl">{monthLabel(month)} <IconChevD size={15} />
              <select aria-label="Calendar month" value={month} onChange={e => navigate(e.target.value)}>
                {MONTH_NAMES.map((name, i) => <option key={name} value={`${year}-${String(i + 1).padStart(2, "0")}`}>{name} {year}</option>)}
              </select>
            </label>
            <button className="arw" aria-label="Next month" disabled={month === "9999-12"}
              onClick={() => navigate(shiftMonth(month, 1))}><IconChevR size={18} /></button>
          </div>
          {current !== month && <button className="btn btn-ghost" onClick={() => navigate(current)}>This month</button>}
        </div>
        {ledger.isSuccess && <div className="renewal-totals" aria-live="polite">
          <span>{rows.length} {rows.length === 1 ? "renewal" : "renewals"} <strong className="num">{money2(renewalTotal(rows))}</strong></span>
          {month === current && <span>Remaining <strong className="num">{money2(renewalTotal(remaining))}</strong></span>}
        </div>}
      </div>
      {ledger.isPending ? <p role="status">Loading renewals…</p> : ledger.isError ? (
        <p role="alert">Couldn’t load recorded expenses. <button className="btn btn-soft" onClick={() => ledger.refetch()}>Retry</button></p>
      ) : <>
        <div className="renewal-week" aria-hidden="true">{weekdays.map(day => <span key={day}>{day}</span>)}</div>
        <div className="renewal-grid" role="group" aria-label={monthLabel(month)}>
          {Array.from({ length: cells }, (_, i) => {
            const day = i - offset + 1;
            if (day < 1 || day > days) return <span className="renewal-spacer" key={i} />;
            const date = `${month}-${String(day).padStart(2, "0")}`;
            const bills = byDate.get(date);
            const dayNumber = <time dateTime={date} aria-current={date === today ? "date" : undefined}>{day}</time>;
            if (!bills) return <span className="renewal-day" key={i}>{dayNumber}</span>;
            const label = bills.map(b => `${b.name}, ${money2(b.amount)}, ${status(b, today)}`).join("; ");
            return <button key={i} className={`renewal-day ${bills.every(b => b.recorded) ? "recorded" : "due"}`}
              aria-pressed={selected === date} aria-label={`${dateLabel.format(new Date(date))}: ${label}`} title={label}
              onClick={() => {
                setSelection(date);
                setEditing("");
                requestAnimationFrame(() => detailList.current?.scrollIntoView({ block: "nearest" }));
              }}>
              {dayNumber}
              <span className="renewal-marks" aria-hidden="true">
                {bills.slice(0, 2).map((bill, index) => <RenewalMark key={index} recorded={bill.recorded} />)}
                {bills.length > 2 && <span>+{bills.length - 2}</span>}
              </span>
              <span className="renewal-label">{bills.length === 1 ? bills[0].name : `${bills.length} renewals`}</span>
              <strong>{money2(renewalTotal(bills))}</strong>
            </button>;
          })}
        </div>
        <div className="renewal-key">
          <span><RenewalMark recorded /> Recorded</span><span><RenewalMark recorded={false} /> Scheduled</span>
        </div>
        {selected ? <>
          <div className="renewal-heading" aria-live="polite">
            <h3>{dateLabel.format(new Date(selected))}</h3><strong className="num">{money2(renewalTotal(details))}</strong>
          </div>
          <ul className="card subscription-list" ref={detailList} aria-label="Selected renewals">
            {details.map(({ schedule, name, kind, amount, recorded }, i) => (
              <li key={`${selected}-${schedule?.id}-${i}`}>
                {schedule && editing === schedule.id ? renderEditor(schedule, () => setEditing("")) : (
                  <div className="renewal-detail">
                    <span className="subscription-name"><strong>{name}</strong>
                      <small>{status(details[i], today)} · {methods[kind]}{!recorded && schedule && ` · ${billingCycles[schedule.frequency].label}`}</small>
                    </span>
                    <strong className="num">{money2(amount)}</strong>
                    {schedule && <button className="btn btn-ghost" aria-label={`Edit schedule for ${schedule.name}`}
                      onClick={() => {
                        setEditing(schedule.id);
                        requestAnimationFrame(() => detailList.current?.querySelector("input")?.focus());
                      }}>Edit schedule</button>}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </> : <p className="renewal-empty">No renewals in {monthLabel(month)}.</p>}
      </>}
    </section>
  );
}
