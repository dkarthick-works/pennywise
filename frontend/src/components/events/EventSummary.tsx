import { Link } from "react-router-dom";
import type { EventStatus, EventSummaryDTO, PlannedEvent } from "../../api/events";
import { eventBudgetSnapshot, eventStatusLabel } from "../../lib/events";
import { money2 } from "../../lib/money";
import { prettyDate } from "../../lib/dates";
import { IconCalendar, IconCheck, IconChevR } from "../ui/Icons";

export const eventAccountingNote = "Saving costs here does not change your cash flow.";
export const eventSyncNote = "Saving also updates this event’s transactions.";
export function EventStatusChip({ status }: { status: EventStatus }) {
  return <span className={`chip event-status-${status}`}>{status === "completed" && <IconCheck size={12} />}<span>{eventStatusLabel[status]}</span></span>;
}
export function EventBudgetBar({ expected, actual }: { expected: number; actual: number }) {
  const snap = eventBudgetSnapshot(expected, actual);
  return <div className="event-list-used">
    <div className="event-list-bar-wrap"><div className="event-list-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, snap.usedPct ?? 0)} aria-valuetext={`${snap.usedPct ?? 0}% of estimate recorded`} aria-label="Spent versus budget"><span style={{ width: `${snap.barPct}%`, background: snap.remaining < 0 ? "var(--neg)" : "var(--accent)" }} /></div>{snap.usedPct == null ? <span className="event-list-bar-value muted">—</span> : <strong className="event-list-bar-value">{snap.usedPct}% used</strong>}</div>
  </div>;
}
export function EventSummary({ summary }: { summary: EventSummaryDTO }) {
  return <section className="card card-pad event-summary" aria-label="Event totals">
    <div><div className="stat-lbl">{summary.budget_complete ? "Expected total" : "Known expected total"}</div><strong className="num">{money2(summary.expected_total)}</strong>
      {!summary.budget_complete && <p className="muted">{summary.item_count === 0 ? "No items yet" : `Estimate incomplete · ${summary.missing_expected_count} missing`}</p>}</div>
    <div><div className="stat-lbl">{summary.actuals_complete ? "Actual incurred so far" : "Recorded actual total"}</div><strong className="num">{money2(summary.actual_total)}</strong>
      {!summary.actuals_complete && <p className="muted">{summary.item_count === 0 ? "No costs entered" : `Actuals incomplete · ${summary.missing_actual_count} missing`}</p>}</div>
    {summary.budget_complete && summary.expected_total > 0 && <div className="event-span"><EventBudgetBar expected={summary.expected_total} actual={summary.actual_total} /></div>}
  </section>;
}
export function EventListCard({ event, returnState }: { event: PlannedEvent; returnState: { eventsReturn: string } }) {
  const { summary } = event;
  const canCompare = summary.actuals_complete && summary.budget_complete;
  const { remaining } = eventBudgetSnapshot(summary.expected_total, summary.actual_total);
  const variance = remaining > 0 ? `${money2(remaining)} under budget` : remaining < 0 ? `${money2(-remaining)} over budget` : "On budget";
  const titleId = `event-title-${event.id}`;
  // The name link stretches over the whole card (::after); the costs link sits above it.
  return <article role="listitem" className="card card-pad event-list-item">
      <div className="event-list-head">
        <div className="event-list-title">
          <h2 className="event-list-name" id={titleId}><Link to={`/events/${event.id}`} state={returnState}>{event.name}</Link></h2>
          <span className="event-list-date"><IconCalendar size={14} />{event.target_date ? `${prettyDate(event.target_date)} ${event.target_date.slice(0, 4)}` : "Date not set"}</span>
        </div>
        <div className="event-list-states"><EventStatusChip status={event.status} />{(event.converted_at || event.converted_transaction_id) && <span className="chip event-converted-chip">In transactions</span>}</div>
        <IconChevR size={18} />
      </div>
      <div className="event-list-foot">{summary.item_count ? <dl className="event-list-metrics">
        <div><dt>{summary.budget_complete ? "Expected" : "Known estimate"}</dt><dd>{summary.missing_expected_count === summary.item_count ? "—" : money2(summary.expected_total)}</dd></div>
        <div><dt>{summary.actuals_complete ? "Actual" : "Recorded actual"}</dt><dd>{summary.missing_actual_count === summary.item_count ? "—" : money2(summary.actual_total)}</dd></div>
        <div><dt>{canCompare ? "Budget result" : "Cost items"}</dt><dd>{canCompare ? variance : `${summary.item_count - summary.missing_actual_count}/${summary.item_count} actuals entered`}</dd></div>
      </dl> : <p className="event-empty-line">No costs yet</p>}
        <Link className="btn btn-soft" to={`/events/${event.id}/edit?focus=costs`} state={returnState} aria-describedby={titleId}>{summary.item_count ? "Record costs" : "Add costs"}</Link>
      </div>
  </article>;
}
