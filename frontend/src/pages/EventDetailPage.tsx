import { useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { EventsApiError } from "../api/events";
import type { EventStatus } from "../api/events";
import { useEvent, useEventMutations } from "../hooks/useEvents";
import { eventKeys } from "../lib/eventQueryKeys";
import { eventsReturnPath, savedEventInput } from "../lib/events";
import { EventStatusChip, EventSummary } from "../components/events/EventSummary";
import { currentDate, prettyDate } from "../lib/dates";
import { money2 } from "../lib/money";
import type { Section } from "../types";
import { SECTION_LABEL } from "../lib/recordLabels";
import { DateField } from "../components/ui/DateField";

const TRANSACTION_MAX = 999999999999.99;
type ConvertSection = Exclude<Section, "income">;
const CONVERT_SECTIONS: ConvertSection[] = ["essential", "flexible", "daily"];
type Panel = "copy" | "convert" | "delete";

export function EventDetailPage() {
  const { id = "" } = useParams();
  return <EventWorkspace key={id} id={id} />;
}

function EventWorkspace({ id }: { id: string }) {
  const location = useLocation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const query = useEvent(id);
  const { update, duplicate, convert, remove } = useEventMutations();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [conflict, setConflict] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [panel, setPanel] = useState<Panel>();
  const [copyName, setCopyName] = useState("");
  const [copyDate, setCopyDate] = useState("");
  const [convertDate, setConvertDate] = useState("");
  const [convertSection, setConvertSection] = useState<ConvertSection>("daily");
  const pending = update.isPending || duplicate.isPending || convert.isPending || remove.isPending;
  const blocked = pending || conflict || unavailable;
  const back = eventsReturnPath(location.state);
  const event = query.data;
  const editPath = `/events/${id}/edit`;

  function failure(e: unknown, operation?: Panel) {
    if (e instanceof EventsApiError && e.status === 409) {
      setConflict(true);
      setError("This event changed elsewhere. Reload before trying again.");
    } else if (e instanceof EventsApiError && e.status === 404) {
      setUnavailable(true);
      setError("This event is no longer available.");
    } else if (e instanceof EventsApiError && !e.status && operation === "convert") {
      setConflict(true);
      setError("Could not confirm whether the transaction was added. Reload the event before trying again.");
    } else {
      const hint = operation === "copy" && e instanceof EventsApiError && !e.status ? " The copy may have been created. Check All events before trying again." : "";
      setError((e instanceof Error ? e.message : "Could not update event.") + hint);
    }
  }
  function openPanel(next: Panel) {
    setError("");
    setNotice("");
    setPanel(next);
    if (next === "convert") {
      setConvertDate(event?.target_date ?? currentDate());
      setConvertSection("daily");
    }
  }
  function closePanel() { setPanel(undefined); setError(""); }
  async function changeStatus(status: EventStatus) {
    if (!event || blocked) return;
    if (status === "cancelled" && !window.confirm(`Cancel “${event.name}”? Recorded costs will be kept.`)) return;
    setError("");
    setNotice("");
    setPanel(undefined);
    try {
      await update.mutateAsync({ id, body: savedEventInput(event, status) });
      setNotice(status === "completed" ? event.converted_transaction_id ? "Event completed." : "Event completed. You can now add its total to Transactions." : "Event status updated.");
    } catch (e) { failure(e); }
  }
  async function deleteCurrent(deleteTransaction?: boolean) {
    if (!event || blocked) return;
    setError("");
    try {
      await remove.mutateAsync({ id, version: event.version, ...(deleteTransaction === undefined ? {} : { deleteTransaction }) });
      navigate(back, { replace: true, state: { eventNotice: "Event deleted." } });
    } catch (e) {
      if (e instanceof EventsApiError && e.status === 404) {
        await qc.cancelQueries({ queryKey: eventKeys.detail(id) });
        qc.removeQueries({ queryKey: eventKeys.detail(id) });
        await qc.invalidateQueries({ queryKey: eventKeys.lists });
        navigate(back, { replace: true, state: { eventNotice: "This event was already unavailable." } });
      } else failure(e);
    }
  }
  async function copy(e: React.FormEvent) {
    e.preventDefault();
    if (blocked) return;
    setError("");
    try {
      const result = await duplicate.mutateAsync({ id, name: copyName.trim() || undefined, target_date: copyDate || undefined });
      navigate(`/events/${result.id}/edit`, { state: location.state });
    } catch (e) { failure(e, "copy"); }
  }
  async function submitConversion(e: React.FormEvent) {
    e.preventDefault();
    if (!event || event.status !== "completed" || event.converted_transaction_id || event.summary.actual_total > TRANSACTION_MAX || !convertDate || blocked) return;
    setError("");
    try {
      await convert.mutateAsync({ id, body: { version: event.version, date: convertDate, section: convertSection } });
      setPanel(undefined);
      setNotice("Transaction added.");
    } catch (e) { failure(e, "convert"); }
  }
  async function reload() {
    const result = await query.refetch();
    if (result.error) failure(result.error);
    else { setConflict(false); setError(""); }
  }

  const unavailableMessage = query.error instanceof EventsApiError && query.error.status === 404 ? "This event is no longer available." : "Could not load this event.";
  const canConvert = event?.status === "completed" && !event.converted_transaction_id && event.summary.actual_total <= TRANSACTION_MAX;
  return <div className="content fade-in events-page">
    <Link className="btn btn-soft" to={back}>← Back to events</Link>
    {!event ? query.isPending ? <p role="status">Loading event…</p> : <div role="alert"><p>{unavailableMessage}</p><button className="btn btn-soft" onClick={() => void query.refetch()}>Retry</button></div> : <>
      <div className="page-head event-workspace-head">
        <div><h1 className="page-title">{event.name}</h1><p className="page-sub">{event.target_date ? `Target date · ${prettyDate(event.target_date)} ${event.target_date.slice(0, 4)}` : "Date not set"}</p></div>
        <EventStatusChip status={event.status} />
      </div>
      {notice && <p role="status" className="event-notice">{notice}</p>}
      {error && (conflict || unavailable || !panel) && <p className="err-msg" role="alert">{error}</p>}
      {conflict && <button className="btn btn-soft" onClick={() => void reload()} disabled={query.isFetching}>Reload latest event</button>}
      <EventSummary summary={event.summary} />
      <section className="card card-pad" aria-labelledby="event-cost-heading">
        <div className="event-panel-head">
          <div><h2 className="card-h" id="event-cost-heading">Costs</h2><p className="muted">Saving costs here does not change your cash flow.</p></div>
          <button className={canConvert ? "btn btn-soft" : "btn btn-primary"} disabled={blocked} onClick={() => navigate(`${editPath}?focus=costs`, { state: location.state })}>{event.items.length ? "Record costs" : "Add costs"}</button>
        </div>
        {!event.items.length ? <p className="event-empty-line">Nothing to track yet. Add a cost as soon as you have an estimate or a bill.</p> : <table className="event-detail-items" aria-label="Cost items">
          <thead><tr><th scope="col">Item</th><th scope="col">Expected</th><th scope="col">Actual</th></tr></thead>
          <tbody>
            {event.items.map(item => <tr key={item.id}>
              <th scope="row">{item.name}{(item.date || item.actual_cost !== null) && <span className="event-item-when">{item.date ? `${prettyDate(item.date)} ${item.date.slice(0, 4)}` : "Date needed"}</span>}</th>
              <td className={item.expected_cost === null ? "muted" : "num"}>{item.expected_cost === null ? "Not entered" : money2(item.expected_cost)}</td>
              <td className={item.actual_cost === null ? "muted" : "num"}>{item.actual_cost === null ? "Not entered" : money2(item.actual_cost)}</td>
            </tr>)}
          </tbody>
        </table>}
      </section>
      <section className="card card-pad" aria-labelledby="event-transactions-heading">
        <div className="event-panel-head">
          <div><h2 className="card-h" id="event-transactions-heading">Transactions</h2>
            <p className="muted">{event.converted_transaction_id ? "A cash transaction was added. Changes to event costs do not update that transaction." : event.status === "completed" && !canConvert ? "The total exceeds the maximum for one transaction." : "You can add the completed event’s total as one cash expense. Skip this if you already recorded the payments in Transactions."}</p>
          </div>
          {event.converted_transaction_id ? <Link className="btn btn-soft" to="/record">Go to Transactions</Link> : canConvert ?
            panel !== "convert" && <button className="btn btn-primary" disabled={blocked} onClick={() => openPanel("convert")}>Add to Transactions</button> :
            event.status !== "completed" && event.status !== "cancelled" && <button className="btn btn-soft" disabled={blocked || !event.summary.can_complete} onClick={() => void changeStatus("completed")}>{update.isPending ? "Updating…" : "Complete event"}</button>}
        </div>
        {!event.converted_transaction_id && event.status !== "completed" && event.status !== "cancelled" && !event.summary.can_complete && <p className="event-empty-line">{event.items.length ? `Enter ${event.summary.missing_actual_count} remaining actual ${event.summary.missing_actual_count === 1 ? "cost" : "costs"} to complete this event. Zero counts as entered.` : "Add at least one cost item and enter its actual cost to complete this event."}</p>}
        {panel === "convert" && canConvert && <form className="event-inline-form" aria-label="Add event to Transactions" onSubmit={submitConversion}>
          <p className="event-transaction-amount"><strong className="num">{money2(event.summary.actual_total)}</strong> cash expense</p>
          <p className="muted">This increases spending for the month you choose and sets the event date to the transaction date.</p>
          {error && !conflict && !unavailable && <p className="err-msg" role="alert">{error}</p>}
          <fieldset disabled={blocked} className="event-fieldset event-meta-grid">
            <div className="field"><label htmlFor="convert-date">Transaction date</label><DateField id="convert-date" label="Transaction date" value={convertDate} onChange={setConvertDate} autoFocus /></div>
            <div className="field"><label htmlFor="convert-section">Section</label><select id="convert-section" className="input" value={convertSection} onChange={e => setConvertSection(e.target.value as ConvertSection)}>{CONVERT_SECTIONS.map(s => <option key={s} value={s}>{SECTION_LABEL[s]}</option>)}</select></div>
            <div className="event-actions event-span"><button type="submit" className="btn btn-primary" disabled={!convertDate}>{convert.isPending ? "Adding…" : "Add transaction"}</button><button type="button" className="btn btn-ghost" onClick={closePanel}>Cancel</button></div>
          </fieldset>
        </form>}
      </section>
      <section className="card card-pad" aria-labelledby="event-details-heading">
        <div className="event-panel-head">
          <div><h2 className="card-h" id="event-details-heading">Event details</h2><p className="muted">Free-money suggestions are {event.suggestions_enabled ? "on" : "off"}.</p></div>
          <button className="btn btn-soft" disabled={blocked} onClick={() => navigate(editPath, { state: location.state })}>Edit event</button>
        </div>
        {event.note && <p className="event-note">{event.note}</p>}
        <details className="event-disclosure">
          <summary>Manage event</summary>
          <div className="event-actions">
            {(event.status === "planned" || event.status === "cancelled") && <button className="btn btn-soft" disabled={blocked} onClick={() => void changeStatus("in_progress")}>{event.status === "cancelled" ? "Restart event" : "Start event"}</button>}
            {event.converted_transaction_id && event.status !== "completed" && <button className="btn btn-soft" disabled={blocked || !event.summary.can_complete} onClick={() => void changeStatus("completed")}>Complete event</button>}
            {event.status !== "planned" && <button className="btn btn-soft" disabled={blocked} onClick={() => void changeStatus("planned")}>Move to Planned</button>}
            {event.status === "completed" && <button className="btn btn-soft" disabled={blocked} onClick={() => void changeStatus("in_progress")}>Reopen event</button>}
            {event.status !== "cancelled" && <button className="btn btn-soft" disabled={blocked} onClick={() => void changeStatus("cancelled")}>Cancel event</button>}
            <button className="btn btn-soft" disabled={blocked} onClick={() => openPanel("copy")}>Duplicate</button>
            <button className="btn btn-ghost event-danger" disabled={blocked} onClick={() => openPanel("delete")}>Delete event</button>
          </div>
          {panel === "copy" && <form className="event-inline-form" aria-label="Duplicate event" onSubmit={copy}>
            <p className="muted">Copies estimates and notes into a new planned event. Actual costs aren’t copied.</p>
            {error && !conflict && !unavailable && <p className="err-msg" role="alert">{error}</p>}
            <fieldset disabled={blocked} className="event-fieldset event-meta-grid">
              <div className="field"><label htmlFor="copy-name">New name (optional)</label><input id="copy-name" className="input" maxLength={200} value={copyName} onChange={e => setCopyName(e.target.value)} placeholder={`${event.name} (copy)`} autoFocus /></div>
              <div className="field"><label htmlFor="copy-date">New date (optional)</label><DateField id="copy-date" label="New date (optional)" bias="future" optional value={copyDate} onChange={setCopyDate} /></div>
              <div className="event-actions event-span"><button type="submit" className="btn btn-primary">{duplicate.isPending ? "Creating copy…" : "Create copy"}</button><button type="button" className="btn btn-ghost" onClick={closePanel}>Cancel copy</button></div>
            </fieldset>
          </form>}
          {panel === "delete" && <div className="event-inline-form" role="group" aria-labelledby="event-delete-heading">
            <h3 className="card-h" id="event-delete-heading">Delete this event?</h3>
            <p className="muted">{event.converted_transaction_id ? "Keep the transaction to preserve it in your cash flow. Deleting both removes it from cash flow. You can’t undo this here." : "This removes the event and its costs from Events. You can’t undo this here."}</p>
            {error && !conflict && !unavailable && <p className="err-msg" role="alert">{error}</p>}
            <div className="event-actions">
              {event.converted_transaction_id ? <>
                <button className="btn btn-soft" disabled={blocked} onClick={() => void deleteCurrent(false)}>Delete event, keep transaction</button>
                <button className="btn btn-ghost event-danger" disabled={blocked} onClick={() => void deleteCurrent(true)}>Delete event and transaction</button>
              </> : <button className="btn btn-soft event-danger" disabled={blocked} onClick={() => void deleteCurrent()}>Confirm delete</button>}
              <button className="btn btn-ghost" onClick={closePanel} disabled={pending} autoFocus>Keep event</button>
            </div>
          </div>}
        </details>
      </section>
    </>}
  </div>;
}
