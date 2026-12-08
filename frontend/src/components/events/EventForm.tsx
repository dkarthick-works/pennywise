import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { EventsApiError } from "../../api/events";
import type { EventInput, EventUpdateInput, PlannedEventDetail } from "../../api/events";
import { eventAmount, eventDraft, eventStatuses, eventStatusLabel, newEventItem, serializeEvent } from "../../lib/events";
import type { EventItemDraft } from "../../lib/events";
import { money2 } from "../../lib/money";
import { eventAccountingNote } from "./EventSummary";
import { IconArrowD, IconArrowU, IconPlus, IconTrash } from "../ui/Icons";

interface Props {
  event?: PlannedEventDetail;
  onSave: (input: EventInput | EventUpdateInput) => Promise<PlannedEventDetail>;
  onReload?: () => Promise<PlannedEventDetail>;
  returnPath: string;
}
export function EventForm({ event, onSave, onReload, returnPath }: Props) {
  const navigate = useNavigate();
  const location = useLocation();
  // Freeze base/version until a successful save or explicit reload, never on query refetch.
  const [base, setBase] = useState(event);
  const [initial, setInitial] = useState(() => eventDraft(event));
  const [draft, setDraft] = useState(() => eventDraft(event));
  const costMode = !!event && new URLSearchParams(location.search).get("focus") === "costs";
  const nameToFocus = useRef<string>(null);
  const firstActual = draft.items.find(item => item.actual === "") ?? draft.items[0];
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [blocked, setBlocked] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const errorRef = useRef<HTMLParagraphElement>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(initial);
  useEffect(() => {
    if (!dirty && !pending) return;
    const unload = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    const guard = (e: Event) => { if (!window.confirm("Discard unsaved event changes and leave?")) e.preventDefault(); };
    window.addEventListener("beforeunload", unload);
    window.addEventListener("events:before-navigate", guard);
    return () => { window.removeEventListener("beforeunload", unload); window.removeEventListener("events:before-navigate", guard); };
  }, [dirty, pending]);
  useEffect(() => { if (error) errorRef.current?.focus(); }, [error]);
  useEffect(() => {
    if (!nameToFocus.current) return;
    document.getElementById(`name-${nameToFocus.current}`)?.focus();
    nameToFocus.current = null;
  }, [draft.items]);
  function addItem() {
    const item = newEventItem();
    nameToFocus.current = item.key;
    setDraft(d => ({ ...d, items: [...d.items, item] }));
  }
  function costTotal(field: "expected" | "actual") {
    try {
      let paise = 0n;
      let count = 0;
      for (const item of draft.items) {
        const amount = eventAmount(item[field]);
        if (amount !== null) { paise += BigInt(Math.round(amount * 100)); count++; }
      }
      return count ? `${money2(Number(paise) / 100)} · ${count}/${draft.items.length} entered` : "None entered";
    } catch { return "Check entered costs"; }
  }
  function leave() {
    if ((dirty || pending) && !window.confirm("Discard unsaved event changes and leave?")) return;
    navigate(unavailable ? "/events" : returnPath, { state: location.state });
  }
  function patchItem(key: string, patch: Partial<EventItemDraft>) {
    setDraft(d => ({ ...d, items: d.items.map(i => i.key === key ? { ...i, ...patch } : i) }));
  }
  function move(index: number, delta: number) {
    setDraft(d => { const items = [...d.items]; [items[index], items[index + delta]] = [items[index + delta], items[index]]; return { ...d, items }; });
  }
  function remove(item: EventItemDraft) {
    if (item.id && !window.confirm(`Remove “${item.name}”? Saving removes this item and its costs; item history cannot be restored.`)) return;
    setDraft(d => ({ ...d, items: d.items.filter(i => i.key !== item.key) }));
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault(); if (pending || blocked || unavailable) return;
    setError("");
    try {
      const input = serializeEvent(draft);
      setPending(true);
      const saved = await onSave(base ? { ...input, version: base.version } : input);
      navigate(`/events/${saved.id}`, { replace: true, state: location.state });
    } catch (e) {
      if (e instanceof EventsApiError && e.status === 409) {
        setBlocked(true); setError("This event changed elsewhere. Your draft is preserved. Reload the latest version before saving.");
      } else if (e instanceof EventsApiError && e.status === 404) {
        setUnavailable(true); setError("This event is no longer available. Your unsaved text is preserved until you leave.");
      } else {
        setError((e instanceof Error ? e.message : "Could not save event.") + (!base && e instanceof EventsApiError && !e.status ? ". The save may have reached the server. Check All events before creating again." : ""));
      }
    } finally { setPending(false); }
  }
  async function reload() {
    if (!onReload || !window.confirm("Discard this draft and reload the latest event?")) return;
    setPending(true);
    try { const latest = await onReload(); const fresh = eventDraft(latest); setBase(latest); setInitial(fresh); setDraft(fresh); setBlocked(false); setError(""); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not reload event."); }
    finally { setPending(false); }
  }
  return <>
    <button type="button" className="btn btn-soft" onClick={leave} disabled={pending}>← {base ? "Back to event" : "Back to events"}</button>
    <div className="page-head"><div><h1 className="page-title">{costMode ? "Record event costs" : base ? "Edit event" : "Create event"}</h1><p className="page-sub">{base ? base.name : "Start with a name. Add costs now or come back to them later."}</p></div></div>
    <form className="card card-pad event-form" onSubmit={submit}>
      <fieldset disabled={pending} className="event-fieldset">
        {!costMode && <>
          <div className="event-meta-grid">
            <div className="field"><label htmlFor="event-name">Event name</label><input id="event-name" className="input" placeholder="e.g. Vehicle service" value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} required maxLength={200} autoFocus /></div>
            <div className="field"><label htmlFor="event-date">Target date (optional)</label><div className="event-actions"><input id="event-date" className="input" type="date" value={draft.date} onChange={e => setDraft({ ...draft, date: e.target.value })} />{draft.date && <button type="button" className="btn btn-ghost" onClick={() => setDraft({ ...draft, date: "" })}>Clear date</button>}</div></div>
          </div>
          <details className="event-disclosure">
            <summary>Notes and settings</summary>
            <div className="event-meta-grid">
              <div className="field"><label htmlFor="event-status">Status</label><select id="event-status" className="input" value={draft.status} onChange={e => setDraft({ ...draft, status: e.target.value as typeof draft.status })}>{eventStatuses.map(s => <option key={s} value={s}>{eventStatusLabel[s]}</option>)}</select></div>
              <div className="field event-span"><label htmlFor="event-note">Note (optional)</label><textarea id="event-note" className="input" rows={3} maxLength={5000} value={draft.note} onChange={e => setDraft({ ...draft, note: e.target.value })} /></div>
            </div>
            <label className="event-checkbox"><input type="checkbox" checked={draft.suggestions} onChange={e => setDraft({ ...draft, suggestions: e.target.checked })} />Suggest this when it fits my free money</label>
          </details>
        </>}
        <div className="event-editor-heading"><h2 className="card-h">Cost items</h2><p className="muted">Include unpaid bills in actual costs. Leave unknown costs blank; use 0 if nothing was owed.</p></div>
        {costMode && <p className="muted">{eventAccountingNote}</p>}
        <div className="event-items-editor">
          {draft.items.map((item, index) => <fieldset className="event-item-row" aria-label={`Cost item ${index + 1}`} key={item.key}>
            <div className="event-item-name"><label htmlFor={`name-${item.key}`}>Item {index + 1} name</label><input id={`name-${item.key}`} className="input" placeholder="e.g. Venue deposit" value={item.name} maxLength={200} required onChange={e => patchItem(item.key, { name: e.target.value })} /></div>
            <div><label htmlFor={`expected-${item.key}`}>Expected (₹)</label><input id={`expected-${item.key}`} className="input" aria-label={`Item ${index + 1} expected cost`} inputMode="decimal" placeholder="Not entered" value={item.expected} onChange={e => patchItem(item.key, { expected: e.target.value })} /></div>
            <div><label htmlFor={`actual-${item.key}`}>Actual (₹)</label><input id={`actual-${item.key}`} className="input" aria-label={`Item ${index + 1} actual incurred cost`} inputMode="decimal" placeholder="Not entered" value={item.actual} autoFocus={costMode && item.key === firstActual?.key} onChange={e => patchItem(item.key, { actual: e.target.value })} /></div>
            <div className="event-item-actions">
              <button type="button" className="btn btn-ghost" aria-label={`Move item ${index + 1} up`} disabled={index === 0} onClick={() => move(index, -1)}><IconArrowU size={17} /></button>
              <button type="button" className="btn btn-ghost" aria-label={`Move item ${index + 1} down`} disabled={index === draft.items.length - 1} onClick={() => move(index, 1)}><IconArrowD size={17} /></button>
              <button type="button" className="btn btn-ghost event-item-delete" aria-label={`Remove item ${index + 1}`} onClick={() => remove(item)}><IconTrash size={17} /></button>
            </div>
          </fieldset>)}
          <button type="button" className="event-add-row" disabled={draft.items.length >= 500} onClick={addItem} autoFocus={costMode && !draft.items.length}><IconPlus size={17} /> Add cost item</button>
        </div>
        {draft.items.length > 0 && <dl className="event-draft-totals">
          <div><dt>Expected so far</dt><dd>{costTotal("expected")}</dd></div>
          <div><dt>Actual so far</dt><dd>{costTotal("actual")}</dd></div>
        </dl>}
      </fieldset>
      {error && <p className="err-msg" role="alert" tabIndex={-1} ref={errorRef}>{error}</p>}
      {blocked && <button type="button" className="btn btn-soft" onClick={() => void reload()} disabled={pending}>Discard draft and reload</button>}
      <div className="event-actions event-form-actions"><button type="submit" className="btn btn-primary" disabled={pending || blocked || unavailable}>{pending ? "Saving…" : costMode ? "Save costs" : base ? "Save event" : "Create event"}</button><button type="button" className="btn btn-ghost" onClick={leave} disabled={pending}>{unavailable ? "Back to events" : "Cancel"}</button></div>
    </form>
  </>;
}
