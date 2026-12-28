import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { EventsApiError } from "../../api/events";
import type { EventInput, EventUpdateInput, PlannedEventDetail } from "../../api/events";
import { eventAmount, eventDraft, eventStatuses, eventStatusLabel, newEventItem, serializeEvent } from "../../lib/events";
import type { EventItemDraft } from "../../lib/events";
import { money2 } from "../../lib/money";
import { formatIndianAmount } from "../../lib/parseAmount";
import { eventAccountingNote, eventSyncNote } from "./EventSummary";
import { IconChevL, IconGrip, IconPlus, IconTrash } from "../ui/Icons";
import { DateField } from "../ui/DateField";

interface Props {
  event?: PlannedEventDetail;
  onSave: (input: EventInput | EventUpdateInput) => Promise<PlannedEventDetail>;
  onReload?: () => Promise<PlannedEventDetail>;
  returnPath: string;
}
// Shows 2,03,500 at rest and plain digits while editing; the draft never holds commas.
function CostInput({ value, onChange, ...props }: { id: string; "aria-label": string; value: string; autoFocus?: boolean; onChange: (value: string) => void }) {
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const clicked = useRef(false);
  // Dropping the commas on focus loses the browser's Tab selection, so typing would append digits.
  // A click keeps its cursor.
  useLayoutEffect(() => { if (focused && !clicked.current) inputRef.current?.select(); clicked.current = false; }, [focused]);
  let shown = value;
  if (!focused) try { shown = formatIndianAmount(eventAmount(value)); } catch { /* keep invalid text visible to fix */ }
  return <input {...props} ref={inputRef} onPointerDown={() => { clicked.current = !focused; }} className="input" inputMode="decimal" placeholder="Not entered" value={shown} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} onChange={e => onChange(e.target.value.replaceAll(",", ""))} />;
}
export function EventForm({ event, onSave, onReload, returnPath }: Props) {
  const navigate = useNavigate();
  const location = useLocation();
  // Freeze base/version until a successful save or explicit reload, never on query refetch.
  const [base, setBase] = useState(event);
  const [initial, setInitial] = useState(() => eventDraft(event));
  const [draft, setDraft] = useState(() => eventDraft(event));
  const costMode = !!event && new URLSearchParams(location.search).get("focus") === "costs";
  const rowsRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ from: number; to: number; startY: number; dy: number } | null>(null);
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
      if (!count) return <span className="event-total-note">None entered</span>;
      return <>{money2(Number(paise) / 100)}{count < draft.items.length && <span className="event-total-note">{count} of {draft.items.length} entered</span>}</>;
    } catch { return <span className="event-total-note">Check entered costs</span>; }
  }
  function leave() {
    if ((dirty || pending) && !window.confirm("Discard unsaved event changes and leave?")) return;
    navigate(unavailable ? "/events" : returnPath, { state: location.state });
  }
  function patchItem(key: string, patch: Partial<EventItemDraft>) {
    setDraft(d => ({ ...d, items: d.items.map(i => i.key === key ? { ...i, ...patch } : i) }));
  }
  function move(from: number, to: number) {
    if (to === from || to < 0 || to >= draft.items.length) return;
    setDraft(d => { const items = [...d.items]; items.splice(to, 0, ...items.splice(from, 1)); return { ...d, items }; });
  }
  // The landing index is the number of other rows whose midpoint is above the pointer.
  function dropIndex(e: React.PointerEvent, from: number) {
    const rows = [...(rowsRef.current?.children ?? [])].slice(0, draft.items.length);
    return rows.filter((row, i) => { const r = row.getBoundingClientRect(); return i !== from && r.top + r.height / 2 < e.clientY; }).length;
  }
  function dragClass(index: number) {
    if (!drag) return "";
    if (index === drag.from) return " is-dragging";
    if (index !== drag.to) return "";
    return drag.to < drag.from ? " drop-before" : " drop-after";
  }
  function remove(item: EventItemDraft) {
    if (item.id && !window.confirm(`Remove “${item.name}”? Saving removes this item${base?.converted_at ? ", its costs, and its transaction" : " and its costs"}; item history cannot be restored.`)) return;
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
    <button type="button" className="btn btn-soft" onClick={leave} disabled={pending}><IconChevL size={16} /> {base ? "Back to event" : "Back to events"}</button>
    <div className="page-head"><div><h1 className="page-title">{costMode ? "Record event costs" : base ? "Edit event" : "Create event"}</h1><p className="page-sub">{base ? base.name : "Start with a name. Add costs now or come back to them later."}</p></div></div>
    <form className="card card-pad event-form" onSubmit={submit}>
      <fieldset disabled={pending} className="event-fieldset">
        {!costMode && <>
          <div className="event-meta-grid">
            <div className="field"><label htmlFor="event-name">Event name</label><input id="event-name" className="input" placeholder="e.g. Vehicle service" value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} required maxLength={200} autoFocus /></div>
            <div className="field"><label htmlFor="event-date">Target date (optional)</label><DateField id="event-date" label="Target date (optional)" bias="future" optional value={draft.date} onChange={date => setDraft(d => ({ ...d, date }))} /></div>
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
        <div className="event-editor-heading"><h2 className="card-h">Cost items</h2><p className="muted">Include unpaid bills in actual costs. Leave unknown costs blank; use 0 if nothing was owed. Each actual cost needs a date.</p></div>
        {base?.converted_at ? <p className="muted">{eventSyncNote}</p> : costMode && <p className="muted">{eventAccountingNote}</p>}
        <div className="event-items-editor" ref={rowsRef}>
          {draft.items.map((item, index) => <fieldset className={`event-item-row${dragClass(index)}`} style={drag?.from === index ? { transform: `translateY(${drag.dy}px)` } : undefined} aria-label={`Cost item ${index + 1}`} key={item.key}>
            <button type="button" className="btn btn-ghost event-item-grip" aria-label={`Reorder item ${index + 1}`} title="Drag to reorder, or press ↑ / ↓" disabled={draft.items.length < 2}
              onPointerDown={e => { if (e.button !== 0) return; e.currentTarget.setPointerCapture(e.pointerId); setDrag({ from: index, to: index, startY: e.pageY, dy: 0 }); }}
              onPointerMove={e => { if (!drag) return; const to = dropIndex(e, index); setDrag({ ...drag, to, dy: e.pageY - drag.startY }); rowsRef.current?.children[to].scrollIntoView({ block: "nearest" }); }}
              onPointerUp={e => { if (!drag) return; move(index, dropIndex(e, index)); setDrag(null); }}
              onPointerCancel={() => setDrag(null)}
              onKeyDown={e => { const delta = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0; if (!delta || drag) return; e.preventDefault(); move(index, index + delta); }}
            ><IconGrip size={16} /></button>
            <div className="event-item-name"><label htmlFor={`name-${item.key}`}>Item</label><input id={`name-${item.key}`} className="input" aria-label={`Item ${index + 1} name`} placeholder="e.g. Venue deposit" value={item.name} maxLength={200} required onChange={e => patchItem(item.key, { name: e.target.value })} /></div>
            <div><label htmlFor={`expected-${item.key}`}>Expected (₹)</label><CostInput id={`expected-${item.key}`} aria-label={`Item ${index + 1} expected cost`} value={item.expected} onChange={expected => patchItem(item.key, { expected })} /></div>
            <div><label htmlFor={`actual-${item.key}`}>Actual (₹)</label><CostInput id={`actual-${item.key}`} aria-label={`Item ${index + 1} actual incurred cost`} value={item.actual} autoFocus={costMode && item.key === firstActual?.key} onChange={actual => patchItem(item.key, { actual })} /></div>
            <div className="event-item-date"><label htmlFor={`date-${item.key}`}>Date</label><DateField id={`date-${item.key}`} label={`Item ${index + 1} date`} optional value={item.date} onChange={date => patchItem(item.key, { date })} /></div>
            <button type="button" className="btn btn-ghost event-item-delete" aria-label={`Remove item ${index + 1}`} onClick={() => remove(item)}><IconTrash size={16} /></button>
          </fieldset>)}
          <button type="button" className="event-add-row" disabled={draft.items.length >= 500} onClick={addItem} autoFocus={costMode && !draft.items.length}><IconPlus size={16} /> Add cost item</button>
        </div>
        {draft.items.length > 0 && <div className="event-draft-totals">
          <span className="event-total-label" aria-hidden="true">Total</span>
          <dl>
            <div><dt>Total expected</dt><dd>{costTotal("expected")}</dd></div>
            <div><dt>Total actual</dt><dd>{costTotal("actual")}</dd></div>
          </dl>
        </div>}
      </fieldset>
      {error && <p className="err-msg" role="alert" tabIndex={-1} ref={errorRef}>{error}</p>}
      {blocked && <button type="button" className="btn btn-soft" onClick={() => void reload()} disabled={pending}>Discard draft and reload</button>}
      <div className="event-actions event-form-actions"><button type="submit" className="btn btn-primary" disabled={pending || blocked || unavailable}>{pending ? "Saving…" : costMode ? "Save costs" : base ? "Save event" : "Create event"}</button><button type="button" className="btn btn-ghost" onClick={leave} disabled={pending}>{unavailable ? "Back to events" : "Cancel"}</button></div>
    </form>
  </>;
}
