import { useId, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  billingCycles, listSubscriptions, saveSubscription, stopSubscription,
  type Frequency, type Subscription, type SubscriptionInput,
} from "../api/subscriptions";
import { SubscriptionCalendar } from "./SubscriptionCalendar";
import { IconArrowR, IconCalendar, IconMenu, IconPlus } from "../components/ui/Icons";
import { monthKey, prettyDate, shiftDateToMonth, shiftMonth } from "../lib/dates";
import { money2 } from "../lib/money";
import { invalidateAllTransactionCaches } from "../lib/monthCaches";
import "./subscriptions.css";
import { DateField } from "../components/ui/DateField";

const scheduleKey = ["subscriptions"] as const;
const viewKey = "pennywise.subscriptionView";

function prefersCalendar() {
  try { return localStorage.getItem(viewKey) === "calendar"; }
  catch { return false; }
}
const methods = { cash: "Cash", credit: "Credit card" };

function renewalLabel(date: string, today: string) {
  return date.slice(0, 4) === today.slice(0, 4) ? prettyDate(date) : `${prettyDate(date)} ${date.slice(0, 4)}`;
}

function monthlyAverage(subs: Subscription[]) {
  // Sum annual costs in paise, then round once for the monthly estimate.
  const annualPaise = subs.reduce((sum, sub) =>
    sum + Math.round(sub.amount * 100) * (12 / billingCycles[sub.frequency].months), 0);
  return Math.round(annualPaise / 12) / 100;
}

function ordinal(day: number) {
  if (day >= 11 && day <= 13) return day + "th";
  return day + (["th", "st", "nd", "rd"][day % 10] ?? "th");
}

function SubscriptionForm({ today, subscription, onClose, notice, setNotice }: {
  today: string;
  notice?: string;
  setNotice: (message: string) => void;
  subscription?: Subscription;
  onClose?: () => void;
}) {
  const qc = useQueryClient();
  const id = useId();
  const nameField = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(subscription?.name ?? "");
  const [amount, setAmount] = useState(subscription?.amount.toString() ?? "");
  const [frequency, setFrequency] = useState<Frequency>(subscription?.frequency ?? "monthly");
  const [day, setDay] = useState(subscription?.due_day.toString() ?? "");
  const [renewal, setRenewal] = useState(subscription?.next_due ?? "");
  const [kind, setKind] = useState<SubscriptionInput["kind"]>(subscription?.kind ?? "cash");
  const [confirmStop, setConfirmStop] = useState(false);

  const change = useMutation({
    mutationFn: (input: SubscriptionInput | { stop: string }): Promise<Subscription | undefined> =>
      "stop" in input ? stopSubscription(input.stop) : saveSubscription(input, subscription?.id),
    onSuccess: async (saved) => {
      invalidateAllTransactionCaches(qc);
      await qc.invalidateQueries({ queryKey: scheduleKey });
      if (onClose) {
        setNotice("");
        return onClose();
      }
      if (!saved) return;
      setNotice(`${saved.name} added. Next entry: ${renewalLabel(saved.next_due, today)}.`);
      setName("");
      setAmount("");
      setDay("");
      setRenewal("");
      setFrequency("monthly");
      requestAnimationFrame(() => nameField.current?.focus());
    },
  });

  const monthly = frequency === "monthly";
  const earliest = subscription?.billed_this_month ? shiftMonth(monthKey(today), 1) + "-01" : today;
  const billingMonth = monthKey(earliest);
  const due = monthly
    ? day && shiftDateToMonth(`${billingMonth}-${day.padStart(2, "0")}`, billingMonth)
    : renewal;
  const preview = !due
    ? monthly ? "Choose the day you’re billed each month." : "Choose the next renewal date."
    : !monthly && due < earliest ? `Choose ${renewalLabel(earliest, today)} or later.`
    : due <= today ? `Records ${prettyDate(due)} now unless a matching expense already exists.`
    : `Next entry: ${renewalLabel(due, today)}.`;
  const average = Number(amount) / billingCycles[frequency].months;

  return (
    <form className="subscription-form" aria-label={subscription ? "Edit subscription" : "New subscription"}
      onSubmit={event => {
        event.preventDefault();
        if (change.isPending || confirmStop) return;
        // The status line already says which date is needed.
        if (!monthly && (!renewal || renewal < earliest)) return document.getElementById(id + "renewal")?.focus();
        const details = { name: name.trim(), amount: Number(amount), kind };
        change.mutate(frequency === "monthly"
          ? { ...details, frequency, due_day: Number(day) }
          : { ...details, frequency, next_due: renewal });
      }}>
      <fieldset disabled={change.isPending}>
        {confirmStop && subscription ? (
          <div className="subscription-actions">
            <p>Stop recording <strong>{subscription.name}</strong>? Past expenses stay in your ledger. This won’t cancel the service.</p>
            <button type="button" className="btn btn-ghost" onClick={() => setConfirmStop(false)}>Keep subscription</button>
            <button type="button" className="btn subscription-stop" onClick={() => change.mutate({ stop: subscription.id })}>Stop recording</button>
          </div>
        ) : (
          <>
            <div className="subscription-fields">
              <div className="field">
                <label htmlFor={id + "name"}>Subscription name</label>
                <input ref={nameField} id={id + "name"} className="input" value={name}
                  list="subscription-names" autoComplete="off" placeholder="e.g. Netflix" required maxLength={200}
                  pattern=".*\S.*" onChange={e => { setName(e.target.value); setNotice(""); }} />
              </div>
              <div className="field">
                <label htmlFor={id + "frequency"}>Frequency</label>
                <select id={id + "frequency"} className="input" value={frequency}
                  onChange={e => { setFrequency(e.target.value as Frequency); setNotice(""); }}>
                  {Object.entries(billingCycles).map(([key, cycle]) => (
                    <option key={key} value={key}>{cycle.label}</option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label htmlFor={id + "amount"}>{monthly ? "Monthly amount" : "Amount per bill"} (₹)</label>
                <input id={id + "amount"} className="input" type="number" inputMode="decimal" required
                  min="0.01" max="999999999999.99" step="0.01" placeholder="0.00"
                  value={amount} onChange={e => setAmount(e.target.value)} />
              </div>
              <div className="field subscription-due">
                {monthly ? <>
                  <label htmlFor={id + "day"}>Due day</label>
                  <select id={id + "day"} className="input" required value={day} onChange={e => { setDay(e.target.value); setNotice(""); }}>
                    <option value="" disabled>Day</option>
                    {Array.from({ length: 31 }, (_, i) => <option key={i} value={i + 1}>{ordinal(i + 1)}</option>)}
                  </select>
                </> : <>
                  <label htmlFor={id + "renewal"}>Next renewal</label>
                  <DateField id={id + "renewal"} label="Next renewal" bias="future"
                    value={renewal} onChange={date => { setRenewal(date); setNotice(""); }} />
                </>}
              </div>
              <div className="field">
                <span className="stat-lbl">Payment method</span>
                <div className="seg" role="group" aria-label="Payment method">
                  {(["cash", "credit"] as const).map(key => (
                    <button type="button" key={key} className={kind === key ? "on" : ""}
                      aria-pressed={kind === key} onClick={() => setKind(key)}>{methods[key]}</button>
                  ))}
                </div>
              </div>
            </div>
            <div className="subscription-actions">
              <p role="status">
                {notice || preview}
                {monthly && Number(day) > 28 && " Shorter months use the last day."}
                {!monthly && average > 0 && ` That’s ${money2(average)} per month on average.`}
              </p>
              {subscription && <>
                <button className="btn subscription-stop" type="button" onClick={() => setConfirmStop(true)}>Stop</button>
                <button className="btn btn-ghost" type="button" onClick={onClose}>Cancel</button>
              </>}
              <button className="btn btn-primary" type="submit">
                {!subscription && <IconPlus size={16} />}
                {change.isPending ? "Saving…" : subscription ? "Save changes" : "Add subscription"}
              </button>
            </div>
          </>
        )}
        {change.isError && <p role="alert">{change.error.message}</p>}
      </fieldset>
    </form>
  );
}

function ScheduleRow({ sub, today, setNotice }: { sub: Subscription; today: string; setNotice: (message: string) => void }) {
  const [editing, setEditing] = useState(false);
  return (
    <li>
      {editing ? (
        <SubscriptionForm subscription={sub} today={today} setNotice={setNotice} onClose={() => setEditing(false)} />
      ) : (
        <button className="subscription-row" aria-label={`Edit ${sub.name}`} onClick={() => setEditing(true)}>
          <span className="subscription-name"><strong>{sub.name}</strong><small>{methods[sub.kind]} · {sub.frequency === "monthly" ? `${ordinal(sub.due_day)} of each month` : billingCycles[sub.frequency].label}</small></span>
          <span className="subscription-date"><IconCalendar size={15} /> Next: {renewalLabel(sub.next_due, today)}</span>
          <strong className="num">{money2(sub.amount)}</strong>
          <span className="subscription-edit">Edit</span>
        </button>
      )}
    </li>
  );
}

export function SubscriptionsPage({ setMonth }: { setMonth: (month: string) => void }) {
  const navigate = useNavigate();
  const [notice, setNotice] = useState("");
  const [calendar, setCalendar] = useState(prefersCalendar);
  const [calendarMonth, setCalendarMonth] = useState("");
  const [adding, setAdding] = useState(false);

  function changeView(showCalendar: boolean) {
    setCalendar(showCalendar);
    try { localStorage.setItem(viewKey, showCalendar ? "calendar" : "list"); }
    catch { /* The switch still works if storage is blocked. */ }
  }

  const { data, isError, refetch } = useQuery({
    queryKey: scheduleKey,
    queryFn: ({ signal }) => listSubscriptions(signal),
    refetchOnWindowFocus: "always",
    refetchInterval: 60_000,
  });
  const subs = data?.subscriptions ?? [];
  const mixedCycles = subs.some(sub => sub.frequency !== "monthly");
  const activeNames = new Set(subs.map(sub => sub.name.toLowerCase()));

  return (
    <div className="content fade-in subscriptions">
      <div className="page-head">
        <div>
          <h1 className="page-title">Subscriptions</h1>
          <p className="page-sub">Expenses are recorded on the due date (IST). Pennywise doesn’t make payments.</p>
        </div>
        {data && <button className="btn btn-ghost" onClick={() => {
          setMonth(calendar && calendarMonth ? calendarMonth : monthKey(data.today));
          navigate("/record", { state: { section: "flexible" } });
        }}>View transactions <IconArrowR size={16} /></button>}
      </div>
      {isError && <div role="alert">Couldn’t load the latest subscriptions. <button className="btn btn-soft" onClick={() => refetch()}>Retry</button></div>}
      {!data && !isError && <p role="status">Loading subscriptions…</p>}
      {data && <>
        <datalist id="subscription-names">
          {data.suggestions.filter(name => !activeNames.has(name.toLowerCase())).map((name, i) => <option key={i} value={name} />)}
        </datalist>
        <div className="subscription-view">
          <div className="seg" role="group" aria-label="Schedule view">
            <button aria-pressed={!calendar} className={calendar ? "" : "on"} onClick={() => changeView(false)}><IconMenu size={16} /> List</button>
            <button aria-pressed={calendar} className={calendar ? "on" : ""} onClick={() => changeView(true)}><IconCalendar size={16} /> Calendar</button>
          </div>
          {calendar && <button className={`btn ${adding ? "btn-ghost" : "btn-primary"}`} aria-expanded={adding}
            onClick={() => setAdding(!adding)}>{adding ? "Hide form" : <><IconPlus size={16} /> Add subscription</>}</button>}
        </div>
        <div className="card" hidden={calendar && !adding}>
          <SubscriptionForm today={data.today} notice={notice} setNotice={setNotice} />
        </div>
        {calendar ? <SubscriptionCalendar today={data.today} subs={subs}
          month={calendarMonth || monthKey(data.today)} setMonth={setCalendarMonth}
          renderEditor={(sub, close) => <SubscriptionForm subscription={sub} today={data.today} setNotice={setNotice} onClose={close} />}
        /> : subs.length > 0 && <section aria-label="Subscription schedule">
          <div className="subscription-summary">
            <h2>Upcoming <span>({subs.length})</span></h2>
            <span>{mixedCycles && "Monthly average: "}<strong className="num">{money2(monthlyAverage(subs))}</strong>{!mixedCycles && " / month"}</span>
          </div>
          <ul className="card subscription-list">
            {subs.map(sub => <ScheduleRow key={sub.id} sub={sub} today={data.today} setNotice={setNotice} />)}
          </ul>
        </section>}
      </>}
    </div>
  );
}
