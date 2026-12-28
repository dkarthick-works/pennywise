import { Link } from "react-router-dom";
import type { EventStatus, EventSummaryDTO, PlannedEvent } from "../../api/events";
import { eventBudgetSnapshot, eventStatusLabel } from "../../lib/events";
import { money2 } from "../../lib/money";
import { prettyDate } from "../../lib/dates";
import { IconCheck, IconChevR } from "../ui/Icons";

export const eventAccountingNote = "Saving costs here does not change your cash flow.";
export const eventSyncNote = "Saving also updates this event’s transactions.";
export function EventStatusChip({ status }: { status: EventStatus }) {
  return <span className={`chip event-status-${status}`}>{status === "completed" && <IconCheck size={14} />}<span>{eventStatusLabel[status]}</span></span>;
}
function EventBudgetBar({ expected, actual }: { expected: number; actual: number }) {
  const { usedPct, barPct, remaining } = eventBudgetSnapshot(expected, actual);
  return <div className="bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, usedPct ?? 0)} aria-valuetext={`${usedPct ?? 0}% of estimate recorded`} aria-label="Spent versus budget"><i style={{ width: `${barPct}%`, background: remaining < 0 ? "var(--neg)" : "var(--accent)" }} /></div>;
}
export function EventSummary({ summary }: { summary: EventSummaryDTO }) {
  return <section className="card card-pad event-summary" aria-label="Event totals">
    <div><div className="stat-lbl">{summary.budget_complete ? "Expected total" : "Known expected total"}</div><strong className="num">{money2(summary.expected_total)}</strong>
      {!summary.budget_complete && <p className="muted">{summary.item_count === 0 ? "No items yet" : `Estimate incomplete · ${summary.missing_expected_count} missing`}</p>}</div>
    <div><div className="stat-lbl">{summary.actuals_complete ? "Actual incurred so far" : "Recorded actual total"}</div><strong className="num">{money2(summary.actual_total)}</strong>
      {!summary.actuals_complete && <p className="muted">{summary.item_count === 0 ? "No costs entered" : `Actuals incomplete · ${summary.missing_actual_count} missing`}</p>}</div>
    {summary.budget_complete && summary.expected_total > 0 && <div className="event-span event-budget"><EventBudgetBar expected={summary.expected_total} actual={summary.actual_total} /><strong>{eventBudgetSnapshot(summary.expected_total, summary.actual_total).usedPct}% used</strong></div>}
  </section>;
}
// What the row's amounts mean, in one line. Partial estimates are never shown as the full budget.
function EventAmounts({ summary }: { summary: EventSummaryDTO }) {
  const estimated = summary.missing_expected_count < summary.item_count;
  const recorded = summary.missing_actual_count < summary.item_count;
  if (!estimated && !recorded) return <p>No amounts yet</p>;
  const expected = money2(summary.expected_total);
  const partial = summary.budget_complete ? "" : " estimated so far";
  if (!recorded) return <p>{expected}{partial || " expected"}</p>;
  return <p><strong>{money2(summary.actual_total)}</strong> {estimated ? `of ${expected}${partial}` : "recorded, no estimate"}</p>;
}
function eventProgress(summary: EventSummaryDTO): string {
  if (!summary.item_count) return "No costs yet";
  if (!summary.actuals_complete || !summary.budget_complete) return `${summary.item_count - summary.missing_actual_count} of ${summary.item_count} ${summary.item_count === 1 ? "cost" : "costs"} recorded`;
  const { remaining } = eventBudgetSnapshot(summary.expected_total, summary.actual_total);
  return remaining > 0 ? `${money2(remaining)} under budget` : remaining < 0 ? `${money2(-remaining)} over budget` : "On budget";
}
export function EventRow({ event, showStatus, returnState }: { event: PlannedEvent; showStatus: boolean; returnState: { eventsReturn: string } }) {
  const { summary } = event;
  const titleId = `event-title-${event.id}`;
  // The name link stretches over the whole row (::after); the costs link sits above it.
  return <article role="listitem" className="event-row">
    <div className="event-row-head">
      <h2 className="event-row-name" id={titleId}><Link to={`/events/${event.id}`} state={returnState}>{event.name}</Link></h2>
      <div className="event-row-states">{showStatus && <EventStatusChip status={event.status} />}{(event.converted_at || event.converted_transaction_id) && <span className="chip event-converted-chip">In transactions</span>}</div>
      <IconChevR size={18} />
    </div>
    <p>{event.target_date ? `${prettyDate(event.target_date)} ${event.target_date.slice(0, 4)}` : "Date not set"} · {eventProgress(summary)}</p>
    {summary.budget_complete && summary.expected_total > 0 && <EventBudgetBar expected={summary.expected_total} actual={summary.actual_total} />}
    <div className="event-row-foot">
      {summary.item_count > 0 && <EventAmounts summary={summary} />}
      <Link className="btn btn-soft" to={`/events/${event.id}/edit?focus=costs`} state={returnState} aria-describedby={titleId}>{summary.item_count ? "Record costs" : "Add costs"}</Link>
    </div>
  </article>;
}
