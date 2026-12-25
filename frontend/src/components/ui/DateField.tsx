import { useEffect, useRef, useState } from "react";
import { IconCalendar } from "./Icons";
import QuickDate, { type QuickDateElement } from "./quick-date.js";

/**
 * The app's date input: a plain box showing the date, which opens <quick-date>
 * in a popover. onChange fires once, when the popover closes with a new date.
 */
export function DateField({ id, label, value, onChange, bias = "past", optional, autoFocus, cell }: {
  id?: string;
  label: string;
  /** YYYY-MM-DD, or "" for no date. */
  value: string;
  onChange: (value: string) => void;
  /** Which side of today unclear text means. */
  bias?: "past" | "future";
  /** The date can be cleared. */
  optional?: boolean;
  autoFocus?: boolean;
  /** Borderless look for table cells. */
  cell?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pickerRef = useRef<QuickDateElement>(null);
  const date = QuickDate.fromIso(value);
  const text = date ? QuickDate.show(date) : value || "Choose date";

  // Below the box, moved up when it would not fit (the calendar adds height).
  function place() {
    const dialog = dialogRef.current;
    if (!dialog || !buttonRef.current) return;
    const box = buttonRef.current.getBoundingClientRect();
    const fit = (at: number, size: number, limit: number) => `${Math.max(8, Math.min(at, limit - size - 8))}px`;
    dialog.style.left = fit(box.left, dialog.offsetWidth, window.innerWidth);
    dialog.style.top = fit(box.bottom + 4, dialog.offsetHeight, window.innerHeight);
  }

  function close() {
    dialogRef.current?.close(); // returns focus to the button
    setOpen(false);
  }
  function save(next: string) {
    close();
    if (next !== value) onChange(next);
  }
  /** False when the text is not a date, so bad text is never saved as "no date". */
  function commit() {
    const picker = pickerRef.current!;
    if (!picker.value && !(optional && !picker.text.trim())) return false;
    save(picker.value);
    return true;
  }
  const latestCommit = useRef(commit);
  latestCommit.current = commit;

  useEffect(() => {
    if (!open) return;
    const picker = pickerRef.current!;
    picker.value = value;
    dialogRef.current!.showModal();
    place();
    // Native listeners: the calendar redraws itself on click, so React cannot see these targets.
    const onClick = (e: MouseEvent) => {
      if ((e.target as Element).closest("[data-date]")) latestCommit.current();
    };
    // Escape in the calendar closes only the calendar.
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && (e.target as Element).closest(".cal")) { e.preventDefault(); e.stopPropagation(); }
    };
    picker.addEventListener("click", onClick);
    picker.addEventListener("keydown", onKeyDown);
    return () => {
      picker.removeEventListener("click", onClick);
      picker.removeEventListener("keydown", onKeyDown);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a refetch must not replace half-typed text
  }, [open]);

  return (
    <>
      <button
        ref={buttonRef}
        id={id}
        type="button"
        // Safari focuses a clicked button only with an explicit tabIndex; draft rows rely on that focus.
        tabIndex={0}
        autoFocus={autoFocus}
        className={cell ? "cell-input date-cell" : "input date-field"}
        aria-haspopup="dialog"
        aria-label={`${label} ${text}. Activate to edit.`}
        onClick={() => setOpen(true)}
      >
        <span className={value ? undefined : "date-empty"}>{text}</span>
        {!cell && <IconCalendar size={16} />}
      </button>
      {open && (
        <dialog
          ref={dialogRef}
          className="date-dialog"
          aria-label={`Edit ${label}`}
          onCancel={(e) => { e.preventDefault(); close(); }}
          onClick={(e) => { if (e.target !== e.currentTarget) place(); else if (!commit()) close(); }}
          onKeyDown={(e) => {
            e.stopPropagation(); // Escape must not also close a dialog behind this one
            if (e.key !== "Enter" || e.nativeEvent.isComposing || !(e.target instanceof HTMLInputElement)) return;
            e.preventDefault(); // do not submit the form around us
            commit();
          }}
        >
          <div className="date-dialog-body">
            {/* BIAS: React would assign lowercase `bias` as a property, which has no setter. HTML lowercases attribute names. */}
            <quick-date ref={pickerRef} label={label} BIAS={bias} />
            <div className="date-dialog-actions">
              {optional && value && <button type="button" className="btn btn-ghost" onClick={() => save("")}>Clear date</button>}
              <button type="button" className="btn btn-primary" onClick={commit}>Done</button>
            </div>
          </div>
        </dialog>
      )}
    </>
  );
}
