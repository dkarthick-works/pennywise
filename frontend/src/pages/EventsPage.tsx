import { useEffect } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { useEventList } from "../hooks/useEvents";
import { EventListCard, eventAccountingNote } from "../components/events/EventSummary";
import { eventStatuses, eventStatusLabel } from "../lib/events";

export function EventsPage() {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const rawStatus = params.get("status");
  const filter = rawStatus === "all" ? rawStatus : eventStatuses.find(status => status === rawStatus) ?? "in_progress";
  const status = filter === "all" ? undefined : filter;
  const rawOffset = params.get("offset") ?? "0";
  const offset = /^\d+$/.test(rawOffset) && Number(rawOffset) <= 2147483647 ? Number(rawOffset) : 0;
  const query = useEventList({ status, limit: 50, offset });
  const notice = location.state?.eventNotice;
  const returnState = { eventsReturn: `/events${location.search}` };
  function page(next: number) { setParams({ status: filter, ...(next ? { offset: String(next) } : {}) }); }
  useEffect(() => {
    if (query.isSuccess && query.data.events.length === 0 && offset > 0) {
      setParams({ status: filter, offset: String(Math.max(0, offset - 50)) }, { replace: true });
    }
  }, [query.isSuccess, query.data, offset, filter, setParams]);
  return <div className="content fade-in events-page">
    <div className="page-head"><div><h1 className="page-title">Events</h1><p className="page-sub">Plan costs and track what your events actually cost.</p></div><Link className="btn btn-primary" to="/events/new" state={returnState}>+ Create event</Link></div>
    {typeof notice === "string" && <p role="status" className="event-notice">{notice}</p>}
    <div id="events-filter" className="event-filter" role="group" aria-label="Filter by event status">
      <button type="button" aria-pressed={filter === "all"} onClick={() => setParams({ status: "all" })}>All events</button>
      {eventStatuses.map(s => <button type="button" key={s} aria-pressed={status === s} onClick={() => setParams({ status: s })}>{eventStatusLabel[s]}</button>)}
    </div>
    {query.isPending ? <p role="status">Loading events…</p> : query.isError ? <div role="alert"><p>Could not load events.</p><button className="btn btn-soft" onClick={() => void query.refetch()}>Retry</button></div> : !query.data.events.length ? <section className="card card-pad event-list-empty"><h2 className="card-h">{status ? `No ${eventStatusLabel[status].toLowerCase()} events` : "No events yet"}</h2><p className="muted">{status ? "Switch to All events to see events in other stages." : "Create a plan for a trip, repair, or celebration. You can add estimates and bills as you go."}</p>{status ? <button className="btn btn-soft" onClick={() => setParams({ status: "all" })}>Show all events</button> : <Link className="btn btn-primary" to="/events/new" state={returnState}>Create your first event</Link>}</section> : <>
      <div className="event-list" role="list">{query.data.events.map(e => <EventListCard key={e.id} event={e} returnState={returnState} />)}</div>
      {(offset > 0 || query.data.has_more) && <nav className="event-actions event-pagination" aria-label="Events pages"><button className="btn btn-soft" disabled={offset === 0} onClick={() => page(Math.max(0, offset - 50))}>Previous</button><span>Page {Math.floor(offset / 50) + 1}</span><button className="btn btn-soft" disabled={!query.data.has_more} onClick={() => page(offset + 50)}>Next</button></nav>}
    </>}
    <p className="muted event-list-accounting">{eventAccountingNote} Add a completed event to Transactions if you haven’t already recorded its payments.</p>
  </div>;
}
