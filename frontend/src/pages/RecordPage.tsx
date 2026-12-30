import { useState, useEffect, useMemo, useRef, Fragment } from "react";
import type { ComponentType } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  openMonth, getSettings,
  createTxn, importTransactions, updateTxn, deleteTxn,
} from "../api/ledger";
import { idempotentSender } from "../lib/idempotency";
import { inr, money2 } from "../lib/money";
import { budgetColor } from "../lib/money";
import { monthCode, monthKey, shiftMonth, MONTH_NAMES, monthLabel, defaultDraftDate, prettyDate } from "../lib/dates";
import { settledCreditIds } from "../lib/txns";
import {
  invalidateMonthCaches,
  invalidateEventCaches,
  invalidateTransactionNameSuggestionSections,
  invalidateTransactionNameSuggestions,
} from "../lib/monthCaches";
import { StatusCell } from "../components/record/StatusCell";
import {
  StatusFilterHeader,
  availableStatuses,
  matchesStatusFilter,
  type StatusDisplay,
} from "../components/record/StatusFilter";
import { AmountInput, DateCell, RowCategoryInput, CategoryInput } from "../components/record/TableCells";
import { CopyLastMonthButton } from "../components/record/CopyLastMonthButton";
import { MonthDropdown } from "../components/record/MonthDropdown";
import { BudgetAmountInput } from "../components/budget/BudgetAmountInput";
import { budgetsFromMonthly, useMonthlyBudgetQuery, useSaveMonthlyBudget } from "../hooks/useMonthlyBudget";
import { createReserveDeposit, getIncomeActivity, listReserves, reserveKeys } from "../api/reserves";
import { ReserveDepositForm } from "../components/reserves/ReserveDepositForm";
import {
  IconChevL, IconChevR, IconPlus, IconX, IconCheck, IconLock, IconArrowR, IconDownload,
  IconRecord, IconCreditCard, IconTrend, IconWallet, IconZap, IconDashboard, IconEvents, IconChit, IconLent,
} from "../components/ui/Icons";
import type { ReserveDepositInput, Transaction, Section } from "../types";
import { preserveApiRowOrder, sortRowsByDateDesc } from "../lib/recordRowOrder";

// ─── Status legend ────────────────────────────────────────────────────────

function StatusLegend() {
  return (
    <div style={{ display: "flex", gap: 14, flexWrap: "wrap", padding: "10px 14px", borderTop: "1px solid var(--border-2)", fontSize: 12, color: "var(--ink-3)" }}>
      <span style={{ display: "flex", alignItems: "center", gap: 5 }}>
        <span className="chip" style={{ background: "var(--surface-2)", color: "var(--ink-3)" }}>Cash</span> paid now
      </span>
      <span style={{ display: "flex", alignItems: "center", gap: 5 }}>
        <span className="chip chip-pending">● Credit</span> not paid yet
      </span>
      <span style={{ display: "flex", alignItems: "center", gap: 5 }}>
        <span className="chip chip-paid"><IconCheck size={14} /> Settled</span> cleared later
      </span>
      <span style={{ display: "flex", alignItems: "center", gap: 5 }}>
        <span className="chip chip-cc"><IconArrowR size={14} /> Settles</span> clears credits
      </span>
    </div>
  );
}

// ─── Quick-add CTA (first tile) ───────────────────────────────────────────

function QuickAddTile({ onOpen }: { onOpen: () => void }) {
  return (
    <button
      className="card card-pad"
      onClick={onOpen}
      style={{
        textAlign: "left",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        gap: 18,
        minHeight: 168,
        cursor: "pointer",
        transition: ".15s",
        border: "1.5px dashed var(--accent)",
        background: "var(--surface)",
      }}
      onMouseEnter={(e) => {
        (e.currentTarget as HTMLElement).style.boxShadow = "var(--sh-md)";
        (e.currentTarget as HTMLElement).style.transform = "translateY(-2px)";
      }}
      onMouseLeave={(e) => {
        (e.currentTarget as HTMLElement).style.boxShadow = "var(--sh-sm)";
        (e.currentTarget as HTMLElement).style.transform = "none";
      }}
    >
      <div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
          <div
            style={{
              width: 40, height: 40, borderRadius: 10,
              background: "var(--accent)", display: "flex",
              alignItems: "center", justifyContent: "center", flex: "none",
            }}
          >
            <IconZap size={18} style={{ color: "#fff" }} />
          </div>
          <span style={{ fontWeight: 700, fontSize: 12, letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--accent)" }}>
            Fast path
          </span>
        </div>
        <div style={{ fontWeight: 700, fontSize: 22, letterSpacing: "-0.03em", lineHeight: 1.15, color: "var(--accent-ink)" }}>
          Log any spend
        </div>
        <p className="muted" style={{ margin: "8px 0 0", fontSize: 13, lineHeight: 1.4, maxWidth: "28ch" }}>
          One row for Bare Minimum, Subscriptions, Daily, or Income. No tile hopping.
        </p>
      </div>
      <span
        className="btn btn-primary"
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 6,
          alignSelf: "stretch",
          padding: "9px 14px",
          pointerEvents: "none",
        }}
      >
        Quick add
        <IconChevR size={16} style={{ color: "#fff" }} />
      </span>
    </button>
  );
}

// ─── Tile overview card ───────────────────────────────────────────────────

interface TileMeta {
  label: string; color: string; iconBg: string; icon: ComponentType<{ size?: number }>;
  tag: string; unit: string; desc: string;
}
function TileContent({ meta, children, action = "View entries" }: {
  meta: Omit<TileMeta, "unit" | "desc">;
  children: React.ReactNode;
  action?: string;
}) {
  return (
    <>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 10, marginBottom: 14 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div
            style={{
              width: 40, height: 40, borderRadius: 10, flex: "none",
              background: meta.iconBg, display: "flex",
              alignItems: "center", justifyContent: "center",
              color: meta.color,
            }}
          >
            <meta.icon size={18} />
          </div>
          <div>
            <div style={{ fontWeight: 700, fontSize: 16, letterSpacing: "-0.01em" }}>{meta.label}</div>
            <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>{meta.tag}</div>
          </div>
        </div>
      </div>
      {children}
      <div style={{ marginTop: 14, borderTop: "1px solid var(--border-2)", paddingTop: 10,
        display: "flex", alignItems: "center", gap: 4, fontSize: 13, fontWeight: 600,
        color: "var(--ink-2)", pointerEvents: "none" }}>
        <span style={{ color: meta.color, display: "flex" }}><meta.icon size={14} /></span> {action} <IconChevR size={14} />
      </div>
    </>
  );
}

function TileCard({ meta, rows, budget, budgetReady, onOpen }: {
  meta: TileMeta; rows: Transaction[]; budget: number; budgetReady: boolean; onOpen: () => void;
}) {
  const inc = rows.filter((r) => r.kind !== "settlement");
  const spent = inc.reduce((s, r) => s + r.amount, 0);
  const ratio = budget ? spent / budget : 0;
  const filled = inc.filter((r) => r.amount > 0).length;
  const credits = rows.filter((r) => r.kind === "credit").length;
  return (
    <button
      className="card card-pad"
      onClick={onOpen}
      style={{ textAlign: "left", display: "flex", flexDirection: "column", gap: 0, cursor: "pointer", transition: ".15s" }}
      onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.boxShadow = "var(--sh-md)"; (e.currentTarget as HTMLElement).style.transform = "translateY(-2px)"; }}
      onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.boxShadow = "var(--sh-sm)"; (e.currentTarget as HTMLElement).style.transform = "none"; }}
    >
      <TileContent meta={meta}>
        <div className="num" style={{ fontSize: 28, fontWeight: 700, letterSpacing: "-0.02em", lineHeight: 1.1 }}>{inr(spent)}</div>
        <div className="muted" style={{ fontSize: 13, marginBottom: 12 }}>
          of {budgetReady ? inr(budget) : "—"} · {credits > 0 ? `${credits} on credit` : `${filled} ${meta.unit}`}
        </div>
        <div className="bar"><i style={{ width: `${Math.min(ratio * 100, 100)}%`, background: budgetColor(ratio) }} /></div>
        <div style={{ display: "flex", justifyContent: "space-between", marginTop: 8, fontSize: 12 }}>
          <span style={{ fontWeight: 600, color: budgetColor(ratio) }}>
            {ratio > 1
              ? `${Math.round(ratio)}× budget`
              : `${Math.round(ratio * 100)}% used`}
          </span>
          <span className="muted num">{inr(Math.max(budget - spent, 0))} left</span>
        </div>
      </TileContent>
    </button>
  );
}

// ─── Tile detail header (budget edit + back) ──────────────────────────────

function TileBudgetHead({ meta, spent, budget, budgetReady, budgetError, saving, saveError, onBudget, onRetry, onBack }: {
  meta: TileMeta; spent: number; budget: number; budgetReady: boolean; budgetError: boolean;
  saving: boolean; saveError: boolean; onBudget: (v: number) => void; onRetry: () => void; onBack: () => void;
}) {
  const ratio = budgetReady && budget ? spent / budget : 0;
  return (
    <div style={{ marginBottom: 18 }}>
      <button className="btn btn-soft" style={{ padding: "6px 12px", marginBottom: 16 }} onClick={onBack}>
        <IconChevL size={16} /> All tiles
      </button>
      <div className="card card-pad" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 20, flexWrap: "wrap" }}>
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
            <span className="dot" style={{ background: meta.color, width: 10, height: 10 }} />
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, letterSpacing: "-0.02em" }}>{meta.label}</h2>
          </div>
          <p className="muted" style={{ margin: "4px 0 0", fontSize: 13 }}>{meta.desc}</p>
        </div>
        <div style={{ display: "flex", gap: 24, alignItems: "center", flexWrap: "wrap" }}>
          <div>
            <div className="stat-lbl" style={{ marginBottom: 3 }}>Incurred</div>
            <div className="num" style={{ fontSize: 22, fontWeight: 700, color: budgetReady ? budgetColor(ratio) : "var(--ink)" }}>{inr(spent)}</div>
          </div>
          <div>
            <label className="stat-lbl" style={{ display: "block", marginBottom: 3 }}>Section budget</label>
            {budgetError ? (
              <div>
                <p style={{ margin: "0 0 8px", color: "var(--neg)", fontSize: 13 }}>Could not load this month’s budget.</p>
                <button type="button" className="btn btn-soft" onClick={onRetry}>Retry</button>
              </div>
            ) : !budgetReady ? (
              <p className="muted" style={{ margin: 0, fontSize: 13 }}>Loading budget…</p>
            ) : (
              <BudgetAmountInput
                key={meta.label}
                value={budget}
                disabled={saving}
                aria-label={`${meta.label} section budget`}
                onCommit={onBudget}
              />
            )}
            {saveError && (
              <div style={{ marginTop: 8 }}>
                <p style={{ margin: "0 0 6px", color: "var(--neg)", fontSize: 12 }}>Couldn’t save budget.</p>
                <button type="button" className="btn btn-soft" onClick={onRetry}>Retry</button>
              </div>
            )}
          </div>
          {budgetReady && (
          <div style={{ minWidth: 120 }}>
            <div className="bar" style={{ marginBottom: 6 }}><i style={{ width: `${Math.min(ratio * 100, 100)}%`, background: budgetColor(ratio) }} /></div>
            <div style={{ fontSize: 12, fontWeight: 600, color: budgetColor(ratio) }}>{Math.round(ratio * 100)}% of budget</div>
          </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ─── Shared table row mutations ───────────────────────────────────────────

function useRowMutations(month: string, section: Section) {
  const qc = useQueryClient();
  const upd = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Partial<Transaction> }) => updateTxn(id, patch),
    onSuccess: (updated, { patch }) => {
      invalidateMonthCaches(qc, month);
      const destinationMonth = monthKey(updated.date);
      if (destinationMonth !== month) invalidateMonthCaches(qc, destinationMonth);
      const teachesName =
        Object.prototype.hasOwnProperty.call(patch, "category") ||
        Object.prototype.hasOwnProperty.call(patch, "section");
      if (teachesName) {
        invalidateTransactionNameSuggestionSections(qc, [section, updated.section]);
      }
    },
  });
  const del = useMutation({
    mutationFn: (id: string) => deleteTxn(id),
    onSuccess: () => {
      invalidateMonthCaches(qc, month);
      invalidateEventCaches(qc);
    },
  });
  const [send] = useState(idempotentSender);
  const add = useMutation({
    mutationFn: (t: Omit<Transaction, "id" | "settled">) => send((key) => createTxn(t, key)),
    onSuccess: (created) => {
      invalidateMonthCaches(qc, month);
      const createdMonth = monthKey(created.date);
      if (createdMonth !== month) invalidateMonthCaches(qc, createdMonth);
      invalidateTransactionNameSuggestions(qc, created.section);
    },
    // The row may have been saved even though the response was lost.
    onError: () => invalidateMonthCaches(qc, month),
  });
  return { upd, del, add };
}

function SaveError({ error }: { error: Error | null }) {
  if (!error) return null;
  return <div role="alert" style={{ padding: "0 14px 12px", color: "var(--neg)", fontSize: 13 }}>{error.message}</div>;
}

// ─── Draft row — blank line for Essential / Subscriptions ─────────────────
// The API rejects an empty category, so "Add" opens a local draft line and the
// row is only created once a name is entered (blur / Enter).

function DraftRow({ section, month, placeholder, add, onClose }: {
  section: Section;
  month: string;
  placeholder: string;
  add: ReturnType<typeof useRowMutations>["add"];
  onClose: () => void;
}) {
  const [date, setDate] = useState(`${month}-01`);
  const [amount, setAmount] = useState<number | null>(null);
  const [name, setName] = useState("");
  const submitted = useRef(false);
  const amountRejectedRef = useRef(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const [amountKey, setAmountKey] = useState(0);

  // `amt` is passed on Enter: the amount input reports its parsed value in the
  // same tick, before `amount` state has updated.
  function submit(v: string, amt: number | null = amount) {
    if (amountRejectedRef.current || (amt != null && amt < 0)) return;
    const category = v.trim();
    if (!category || submitted.current) return;
    submitted.current = true;
    add.mutate(
      { section, category, amount: amt ?? 0, date, kind: "cash" },
      {
        // Stay open with a fresh line so entries can be added back to back.
        onSuccess: () => {
          setName("");
          setAmount(null);
          amountRejectedRef.current = false;
          setAmountKey((k) => k + 1); // remount so the amount input's local text clears
          submitted.current = false;
          requestAnimationFrame(() => {
            // The old amount input reports its value once more as it unmounts; clear that too.
            setAmount(null);
            nameRef.current?.focus();
          });
        },
        onError: () => { submitted.current = false; },
      }
    );
  }

  return (
    <tr>
      <td><DateCell value={date} onChange={setDate} /></td>
      <td>
        <input
          className="cell-input"
          ref={nameRef}
          autoFocus
          value={name}
          placeholder={placeholder}
          onChange={(e) => setName(e.target.value)}
          onBlur={(e) => {
            // Moving to the amount/date cell keeps the draft open.
            const next = e.relatedTarget as HTMLElement | null;
            if (next && e.currentTarget.closest("tr")?.contains(next)) return;
            submit(name);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") submit(e.currentTarget.value);
            if (e.key === "Escape") onClose();
          }}
        />
      </td>
      <td><AmountInput key={amountKey} value={amount} onRejected={(rejected) => { amountRejectedRef.current = rejected; }} onChange={(v) => setAmount(v)} onEnterCommit={(parsed) => submit(name, parsed)} /></td>
      <td className="muted" style={{ fontSize: 13 }}>{add.isPending ? "Saving…" : "Enter a name to save"}</td>
      <td><button className="x-btn" onClick={onClose} aria-label="Discard"><IconX size={16} /></button></td>
    </tr>
  );
}

// ─── Essential tile ───────────────────────────────────────────────────────

function EssentialTile({ rows, section, month, settledSet, templates, onCopyPendingChange }: {
  rows: Transaction[]; section: Section; month: string; settledSet: Set<string>; templates: string[];
  onCopyPendingChange: (pending: boolean) => void;
}) {
  const qc = useQueryClient();
  const { upd, del, add } = useRowMutations(month, section);
  const [drafting, setDrafting] = useState(false);
  const [statusFilter, setStatusFilter] = useState<Set<StatusDisplay>>(new Set());
  const statusOptions = useMemo(() => availableStatuses(rows, settledSet), [rows, settledSet]);
  const ordered = useMemo(() => preserveApiRowOrder(rows), [rows]);
  const visible = useMemo(
    () => ordered.filter((r) => matchesStatusFilter(r, statusFilter, settledSet)),
    [ordered, statusFilter, settledSet]
  );

  // Labels in templates that don't yet have a matching row in this section.
  const existingCats = new Set(rows.map((r) => r.category));
  const missing = templates.filter((label) => !existingCats.has(label));

  const [sendTemplates] = useState(idempotentSender);
  const loadMut = useMutation({
    mutationFn: () =>
      sendTemplates((key) =>
        importTransactions(
          missing.map((label) => ({ section, category: label, amount: 0, date: `${month}-01`, kind: "cash" as const })),
          key
        )
      ),
    onSettled: () => invalidateMonthCaches(qc, month),
  });

  return (
    <div className="card" style={{ overflow: "visible" }}>
      <div style={{ overflowX: "auto" }}>
        <table className="tbl">
          <thead><tr>
            <th style={{ width: 158 }}>Date</th>
            <th style={{ minWidth: 190 }}>Category</th>
            <th style={{ width: 130 }}>Amount (₹)</th>
            <StatusFilterHeader active={statusFilter} onChange={setStatusFilter} options={statusOptions} />
            <th style={{ width: 44 }} />
          </tr></thead>
          <tbody>
            {visible.map((r) => (
              <tr key={r.id}>
                <td><DateCell value={r.date} onChange={(v) => upd.mutate({ id: r.id, patch: { date: v } })} /></td>
                <td>
                  {r.kind === "settlement"
                    ? <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "var(--ink-2)", fontSize: 13, padding: "6px 8px", fontStyle: "italic" }}>
                        <IconArrowR size={14} style={{ color: "var(--c-flexible)", flex: "none" }} />{r.category}
                      </span>
                    : <RowCategoryInput value={r.category} placeholder="e.g. Rent" onChange={(v) => upd.mutate({ id: r.id, patch: { category: v } })} />
                  }
                </td>
                <td><AmountInput value={r.amount} onChange={(v) => upd.mutate({ id: r.id, patch: { amount: v ?? 0 } })} /></td>
                <td><StatusCell row={r} section={section} month={month} settledSet={settledSet} /></td>
                <td><button className="x-btn" onClick={() => del.mutate(r.id)} aria-label="Remove"><IconX size={16} /></button></td>
              </tr>
            ))}
            {drafting && <DraftRow section={section} month={month} placeholder="e.g. Rent" add={add} onClose={() => setDrafting(false)} />}
            {visible.length === 0 && !drafting && (
              <tr>
                <td colSpan={5} className="muted" style={{ textAlign: "center", padding: "26px 0", fontSize: 13 }}>
                  {rows.length === 0
                    ? "No rows yet — add one or load from templates."
                    : "No rows match the status filter."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", padding: "10px 12px", borderTop: "1px solid var(--border-2)" }}>
        <button className="btn btn-soft" onClick={() => setDrafting(true)} disabled={drafting}>
          <IconPlus size={16} /> Add row
        </button>
        {templates.length > 0 && (
          <button
            className="btn btn-soft"
            onClick={() => loadMut.mutate()}
            disabled={missing.length === 0 || loadMut.isPending}
            title={missing.length === 0 ? "All template rows are already present" : `Add ${missing.length} template row${missing.length > 1 ? "s" : ""}`}
          >
            <IconDownload size={16} />
            {loadMut.isPending
              ? "Loading…"
              : missing.length === 0
                ? "Templates up to date"
                : `Load from templates (${missing.length})`}
          </button>
        )}
        <CopyLastMonthButton
          section={section}
          month={month}
          currentTxns={rows}
          onPendingChange={onCopyPendingChange}
          onCopied={() => setStatusFilter(new Set())}
        />
      </div>
      <SaveError error={add.error ?? loadMut.error} />
      <StatusLegend />
    </div>
  );
}

// ─── Flexible tile ────────────────────────────────────────────────────────

function FlexibleTile({ rows, section, month, settledSet, onCopyPendingChange }: {
  rows: Transaction[]; section: Section; month: string; settledSet: Set<string>;
  onCopyPendingChange: (pending: boolean) => void;
}) {
  const navigate = useNavigate();
  const { upd, del, add } = useRowMutations(month, section);
  const [drafting, setDrafting] = useState(false);
  const [statusFilter, setStatusFilter] = useState<Set<StatusDisplay>>(new Set());
  const statusOptions = useMemo(() => availableStatuses(rows, settledSet), [rows, settledSet]);
  const ordered = useMemo(() => preserveApiRowOrder(rows), [rows]);
  const visible = useMemo(
    () => ordered.filter((r) => matchesStatusFilter(r, statusFilter, settledSet)),
    [ordered, statusFilter, settledSet]
  );

  return (
    <div className="card" style={{ overflow: "visible" }}>
      <div style={{ overflowX: "auto" }}>
        <table className="tbl">
          <thead><tr>
            <th style={{ width: 158 }}>Date</th>
            <th style={{ minWidth: 180 }}>Subscription</th>
            <th style={{ width: 130 }}>Amount (₹)</th>
            <StatusFilterHeader active={statusFilter} onChange={setStatusFilter} options={statusOptions} />
            <th style={{ width: 44 }} />
          </tr></thead>
          <tbody>
            {visible.map((r) => (
              <tr key={r.id}>
                <td><DateCell value={r.date} onChange={(v) => upd.mutate({ id: r.id, patch: { date: v } })} /></td>
                <td>
                  {r.kind === "settlement"
                    ? <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "var(--ink-2)", fontSize: 13, padding: "6px 8px", fontStyle: "italic" }}>
                        <IconArrowR size={14} style={{ color: "var(--c-flexible)", flex: "none" }} />{r.category}
                      </span>
                    : <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                        <RowCategoryInput value={r.category} placeholder="e.g. Netflix" onChange={(v) => upd.mutate({ id: r.id, patch: { category: v } })} />
                        {r.subscription_id && <span className="chip chip-cc" title="Editing this expense won’t change the schedule">Scheduled</span>}
                      </div>
                  }
                </td>
                <td><AmountInput value={r.amount} onChange={(v) => upd.mutate({ id: r.id, patch: { amount: v ?? 0 } })} /></td>
                <td><StatusCell row={r} section={section} month={month} settledSet={settledSet} /></td>
                <td><button className="x-btn" onClick={() => del.mutate(r.id)} aria-label="Remove"><IconX size={16} /></button></td>
              </tr>
            ))}
            {drafting && <DraftRow section={section} month={month} placeholder="e.g. Netflix" add={add} onClose={() => setDrafting(false)} />}
            {visible.length === 0 && !drafting && (
              <tr>
                <td colSpan={5} className="muted" style={{ textAlign: "center", padding: "26px 0", fontSize: 13 }}>
                  {rows.length === 0
                    ? "Scheduled subscriptions appear here on their due dates."
                    : "No rows match the status filter."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", padding: "10px 12px", borderTop: "1px solid var(--border-2)" }}>
        <button className="btn btn-soft" onClick={() => setDrafting(true)} disabled={drafting}>
          <IconPlus size={16} /> Add one-off expense
        </button>
        <button className="btn btn-soft" onClick={() => navigate("/subscriptions")}>
          <IconCreditCard size={16} /> Manage subscriptions
        </button>
        <CopyLastMonthButton
          section={section}
          month={month}
          currentTxns={rows}
          onPendingChange={onCopyPendingChange}
          onCopied={() => setStatusFilter(new Set())}
        />
      </div>
      <SaveError error={add.error} />
      <StatusLegend />
    </div>
  );
}

// ─── Daily row — isolated component with local category state ─────────────
// Keeps category in local state so onChange only updates the ghost-autocomplete
// display; the server mutation fires only on blur (onCommit).

function dailyGroupLabel(d: string): string {
  if (!d) return "";
  const [y, m, dd] = d.split("-");
  return `${parseInt(dd, 10)} ${MONTH_NAMES[parseInt(m, 10) - 1]} ${y}`;
}

function DailyRow({ r, section, month, settledSet, upd, del }: {
  r: Transaction;
  section: Section;
  month: string;
  settledSet: Set<string>;
  upd: ReturnType<typeof useRowMutations>["upd"];
  del: ReturnType<typeof useRowMutations>["del"];
}) {
  const [cat, setCat] = useState(r.category);
  // Sync from server if another mutation changes this row
  useEffect(() => setCat(r.category), [r.category]);

  // Event costs are edited from their event, which keeps both in step.
  if (r.event_id) return (
    <tr>
      <td><span className="locked-cell">{prettyDate(r.date)} {r.date.slice(0, 4)}</span></td>
      <td><span className="locked-cell">{r.category}</span></td>
      <td><span className="locked-cell num">{money2(r.amount)}</span></td>
      <td><Link className="chip chip-cc" to={`/events/${r.event_id}`} aria-label={`Edit ${r.category} in its event`} title="Edit this from its event"><IconLock size={14} /> Event</Link></td>
      <td />
    </tr>
  );

  return (
    <tr>
      <td><DateCell value={r.date} onChange={(v) => upd.mutate({ id: r.id, patch: { date: v } })} /></td>
      <td>
        {r.kind === "settlement"
          ? <span style={{ display: "inline-flex", alignItems: "center", gap: 6, color: "var(--ink-2)", fontSize: 13, padding: "6px 8px", fontStyle: "italic" }}>
              <IconArrowR size={14} style={{ color: "var(--c-flexible)", flex: "none" }} />{r.category}
            </span>
          : <CategoryInput
              value={cat}
              section="daily"
              onChange={setCat}
              onCommit={(v) => { if (v !== r.category) upd.mutate({ id: r.id, patch: { category: v } }); }}
            />
        }
      </td>
      <td><AmountInput value={r.amount} onChange={(v) => upd.mutate({ id: r.id, patch: { amount: v ?? 0 } })} /></td>
      <td><StatusCell row={r} section={section} month={month} settledSet={settledSet} /></td>
      <td><button className="x-btn" onClick={() => del.mutate(r.id)} aria-label="Remove"><IconX size={16} /></button></td>
    </tr>
  );
}

// ─── Daily tile ───────────────────────────────────────────────────────────

function DailyTile({ rows, section, month, settledSet }: {
  rows: Transaction[]; section: Section; month: string; settledSet: Set<string>;
}) {
  const { upd, del, add } = useRowMutations(month, section);
  const [statusFilter, setStatusFilter] = useState<Set<StatusDisplay>>(new Set());
  const statusOptions = useMemo(() => availableStatuses(rows, settledSet), [rows, settledSet]);
  const blank = { date: defaultDraftDate(month, rows.map((r) => r.date)), category: "", amount: 0 };
  const [draft, setDraft] = useState(blank);
  const categoryCellRef = useRef<HTMLTableCellElement>(null);
  const amountRejectedRef = useRef(false);
  const [amountKey, setAmountKey] = useState(0);
  // After a save, put the cursor back on the name field for rapid entry.
  const resetDraft = () => {
    amountRejectedRef.current = false;
    setDraft((d) => ({ date: d.date, category: "", amount: 0 }));
    setAmountKey((k) => k + 1); // remount the amount input so its local text clears
    requestAnimationFrame(() => categoryCellRef.current?.querySelector("input")?.focus());
  };

  const sorted = useMemo(() => sortRowsByDateDesc(rows), [rows]);
  const visible = useMemo(
    () => sorted.filter((r) => matchesStatusFilter(r, statusFilter, settledSet)),
    [sorted, statusFilter, settledSet]
  );
  // Spend per day, same rule as the tile's "Incurred" (settlements clear earlier
  // credits, so they aren't new spend and are tallied separately). Uses all rows
  // so the status filter doesn't change a day's figures.
  const dayTotals = useMemo(() => {
    const totals = new Map<string, { spent: number; settled: number }>();
    for (const r of rows) {
      const t = totals.get(r.date) ?? { spent: 0, settled: 0 };
      if (r.kind === "settlement") t.settled += r.amount;
      else t.spent += r.amount;
      totals.set(r.date, t);
    }
    return totals;
  }, [rows]);
  const dateGroups = useMemo(() => {
    const groups: { date: string; rows: Transaction[] }[] = [];
    for (const r of visible) {
      const last = groups[groups.length - 1];
      if (last?.date === r.date) last.rows.push(r);
      else groups.push({ date: r.date, rows: [r] });
    }
    return groups;
  }, [visible]);

  function commit(amt?: number) {
    // Callers may be click/submit handlers, which pass an event or the category
    // text. Only an explicit number is the amount from the field.
    const amount = typeof amt === "number" ? amt : draft.amount;
    if (add.isPending || amountRejectedRef.current || amount < 0) return;
    if (!draft.category.trim() || !(amount > 0)) return;
    add.mutate(
      { section, category: draft.category.trim(), amount, date: draft.date || `${month}-01`, kind: "cash" },
      { onSuccess: resetDraft }
    );
  }

  return (
    <div className="card" style={{ overflow: "visible" }}>
      <div style={{ overflowX: "auto" }}>
        <table className="tbl">
          <thead><tr>
            <th style={{ width: 158 }}>Date</th>
            <th style={{ minWidth: 190 }}>Category</th>
            <th style={{ width: 130 }}>Amount (₹)</th>
            <StatusFilterHeader active={statusFilter} onChange={setStatusFilter} options={statusOptions} />
            <th style={{ width: 44 }} />
          </tr></thead>
          <tbody>
            {/* quick-add row */}
            <tr style={{ background: "var(--accent-soft)" }}>
              <td><DateCell value={draft.date} onChange={(v) => setDraft((d) => ({ ...d, date: v }))} /></td>
              <td ref={categoryCellRef}>
                <CategoryInput
                  value={draft.category}
                  section="daily"
                  placeholder="Type to add — e.g. Groceries"
                  onChange={(v) => setDraft((d) => ({ ...d, category: v }))}
                  onSubmit={() => commit()}
                />
              </td>
              <td><AmountInput key={amountKey} value={draft.amount} placeholder="0"
                onRejected={(rejected) => { amountRejectedRef.current = rejected; }}
                onChange={(v) => setDraft((d) => ({ ...d, amount: v ?? 0 }))}
                onEnterCommit={(parsed) => {
                  if (parsed == null || !(parsed > 0)) return;
                  commit(parsed);
                }}
              /></td>
              <td><span className="muted" style={{ fontSize: 12 }}>cash</span></td>
              <td>
                <button
                  className="btn btn-primary"
                  style={{ width: 34, height: 30, padding: 0, borderRadius: 8 }}
                  onClick={() => commit()}
                  aria-label="Add entry"
                >
                  <IconPlus size={16} />
                </button>
              </td>
            </tr>

            {dateGroups.map((group) => (
              <Fragment key={group.date}>
                <tr className="date-group-hdr">
                  <td colSpan={2}>
                    <span style={{ fontWeight: 600, fontSize: 13 }}>{dailyGroupLabel(group.date)}</span>
                    <span className="muted" style={{ fontSize: 12, marginLeft: 8 }}>
                      {group.rows.length} {group.rows.length === 1 ? "entry" : "entries"}
                    </span>
                    {(dayTotals.get(group.date)?.settled ?? 0) > 0 && (
                      <span
                        className="muted"
                        style={{ fontSize: 12, marginLeft: 8 }}
                        title="Credits settled this day. Not included in the day's total spent."
                      >
                        · settled {money2(dayTotals.get(group.date)!.settled)}
                      </span>
                    )}
                  </td>
                  <td className="num" style={{ textAlign: "right", paddingRight: 20, fontWeight: 600, fontSize: 13 }} title="Total spent this day">
                    {money2(dayTotals.get(group.date)?.spent ?? 0)}
                  </td>
                  <td colSpan={2} />
                </tr>
                {group.rows.map((r) => (
                  <DailyRow
                    key={r.id}
                    r={r}
                    section={section}
                    month={month}
                    settledSet={settledSet}
                    upd={upd}
                    del={del}
                  />
                ))}
              </Fragment>
            ))}

            {visible.length === 0 && (
              <tr>
                <td colSpan={5} className="muted" style={{ textAlign: "center", padding: "26px 0", fontSize: 13 }}>
                  {rows.length === 0
                    ? "No entries yet — add your first above."
                    : "No entries match the status filter."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <SaveError error={add.error} />
      <div style={{ padding: "10px 14px", borderTop: "1px solid var(--border-2)", fontSize: 12, color: "var(--ink-3)" }}>
        Tip — type at least 2 characters for suggestions, then use <span className="kbd">↑</span> <span className="kbd">↓</span> and <span className="kbd">Enter</span> to choose. New entries default to cash; tap the Status chip to flag Credit or a Settlement.
      </div>
    </div>
  );
}

// ─── Income tile ─────────────────────────────────────────────────────────
// Income is always cash received — no status picker, no credit/settlement.
// Functions like Daily: quick-add row at top, entries listed newest-first.

function IncomeTile({ rows, month, onCopyPendingChange }: {
  rows: Transaction[]; month: string; onCopyPendingChange: (pending: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { upd, del, add } = useRowMutations(month, "income");
  const blank = { date: defaultDraftDate(month, rows.map((r) => r.date)), category: "", amount: 0 };
  const [draft, setDraft] = useState(blank);
  const [destination, setDestination] = useState<"normal" | "reserves">("normal");
  const activity = useQuery({
    queryKey: reserveKeys.incomeActivity(month),
    queryFn: ({ signal }) => getIncomeActivity(month, signal),
    retry: false,
  });
  const reserves = useQuery({
    queryKey: reserveKeys.list(false),
    queryFn: ({ signal }) => listReserves(false, signal),
    retry: false,
  });
  const deposit = useMutation({
    mutationFn: (input: ReserveDepositInput) => createReserveDeposit(input),
    retry: false,
    onSuccess: async () => {
      setDestination("normal");
      await queryClient.invalidateQueries({ queryKey: reserveKeys.all });
    },
  });
  const sorted = sortRowsByDateDesc(rows);
  const activityByTransaction = new Map(
    (activity.data ?? []).filter((item) => item.transaction_id).map((item) => [item.transaction_id, item]),
  );
  const sentToReserves = (activity.data ?? []).filter((item) => item.nature === "sent_to_reserves");

  const sourceCellRef = useRef<HTMLTableCellElement>(null);
  const amountRejectedRef = useRef(false);
  const [amountKey, setAmountKey] = useState(0);
  // After a save, put the cursor back on the source field for rapid entry.
  const resetDraft = () => {
    amountRejectedRef.current = false;
    setDraft((d) => ({ date: d.date, category: "", amount: 0 }));
    setAmountKey((k) => k + 1); // remount the amount input so its local text clears
    requestAnimationFrame(() => sourceCellRef.current?.querySelector("input")?.focus());
  };

  function commit(amt?: number) {
    // Callers may be click/submit handlers, which pass an event or the category
    // text. Only an explicit number is the amount from the field.
    const amount = typeof amt === "number" ? amt : draft.amount;
    if (add.isPending || amountRejectedRef.current || amount < 0) return;
    if (!draft.category.trim() || !(amount > 0)) return;
    add.mutate(
      { section: "income", category: draft.category.trim(), amount, date: draft.date || `${month}-01`, kind: "cash" },
      { onSuccess: resetDraft }
    );
  }

  return (
    <div className="income-activity">
      <div className="seg income-destination" aria-label="Income destination">
        <button type="button" aria-pressed={destination === "normal"} className={destination === "normal" ? "on" : ""} onClick={() => setDestination("normal")}>Normal income</button>
        <button type="button" aria-pressed={destination === "reserves"} className={destination === "reserves" ? "on" : ""} onClick={() => setDestination("reserves")}>Send to reserves</button>
      </div>

      {destination === "reserves" ? (
        <section className="card card-pad income-reserve-form" aria-labelledby="send-reserves-heading">
          <h2 id="send-reserves-heading" className="card-h">Send to reserves</h2>
          <p className="muted">This records reserve activity directly and does not create normal income.</p>
          {reserves.isPending ? <p role="status">Loading reserves…</p> : reserves.isError ? <div role="alert">Could not load reserves.</div> : !reserves.data.length ? <p>No active reserves are available.</p> :
            <ReserveDepositForm reserves={reserves.data} initialDate={draft.date || `${month}-01`} submitting={deposit.isPending} onCancel={() => setDestination("normal")} onSave={deposit.mutateAsync} />}
        </section>
      ) : (
        <section aria-labelledby="normal-income-heading">
          <h2 id="normal-income-heading" className="income-group-title">Normal income</h2>
          <div className="card" style={{ overflow: "visible" }}>
            <div style={{ overflowX: "auto" }}>
              <table className="tbl">
                <thead><tr><th style={{ width: 158 }}>Date</th><th style={{ minWidth: 190 }}>Source</th><th style={{ width: 130 }}>Amount (₹)</th><th style={{ width: 44 }} /></tr></thead>
                <tbody>
                  <tr style={{ background: "oklch(0.955 0.035 155 / 0.4)" }}>
                    <td><DateCell value={draft.date} onChange={(v) => setDraft((d) => ({ ...d, date: v }))} /></td>
                    <td ref={sourceCellRef}><CategoryInput value={draft.category} section="income" placeholder="e.g. Salary, Freelance, Dividend" onChange={(v) => setDraft((d) => ({ ...d, category: v }))} onSubmit={() => commit()} /></td>
                    <td><AmountInput key={amountKey} value={draft.amount} placeholder="0"
                      onRejected={(rejected) => { amountRejectedRef.current = rejected; }}
                      onChange={(v) => setDraft((d) => ({ ...d, amount: v ?? 0 }))}
                      onEnterCommit={(parsed) => {
                        if (parsed == null || !(parsed > 0)) return;
                        commit(parsed);
                      }} /></td>
                    <td><button className="btn btn-primary" style={{ width: 34, height: 30, padding: 0, borderRadius: 8, background: "var(--pos)" }} onClick={() => commit()} aria-label="Add income"><IconPlus size={16} /></button></td>
                  </tr>
                  {sorted.map((r) => {
                    const item = activityByTransaction.get(r.id);
                    return <tr key={r.id}>
                      <td><DateCell value={r.date} onChange={(v) => upd.mutate({ id: r.id, patch: { date: v } })} /></td>
                      <td><RowCategoryInput value={r.category} onChange={(v) => upd.mutate({ id: r.id, patch: { category: v } })} />{item?.nature === "from_reserve" && <span className="chip chip-paid">From {item.reserve_name ?? "reserve"}</span>}</td>
                      <td><AmountInput value={r.amount} onChange={(v) => upd.mutate({ id: r.id, patch: { amount: v ?? 0 } })} /></td>
                      <td>{activity.isSuccess && (!item || item.nature === "normal_income") && <details className="income-row-menu"><summary aria-label="Income actions">•••</summary><button type="button" onClick={() => { if (window.confirm("Move this full income record to reserves? It will stop counting in normal income and historical Dashboard calculations.")) navigate("/reserves", { state: { convertIncome: r } }); }}>Move to reserves</button></details>}<button className="x-btn" onClick={() => del.mutate(r.id)} aria-label="Remove"><IconX size={16} /></button></td>
                    </tr>;
                  })}
                  {sorted.length === 0 && <tr><td colSpan={4} className="muted" style={{ textAlign: "center", padding: "26px 0", fontSize: 13 }}>No income logged yet — add your first above.</td></tr>}
                </tbody>
              </table>
            </div>
            <SaveError error={add.error} />
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", padding: "10px 12px", borderTop: "1px solid var(--border-2)" }}><CopyLastMonthButton section="income" month={month} currentTxns={rows} onPendingChange={onCopyPendingChange} /></div>
          </div>
        </section>
      )}

      <section className="income-sent-group" aria-labelledby="sent-reserves-heading">
        <h2 id="sent-reserves-heading" className="income-group-title">Sent to reserves</h2>
        <p className="muted">These entries are held in reserves. They are shown here for income history but are not included in normal income or Dashboard calculations.</p>
        {activity.isPending ? <p role="status">Loading income activity…</p> : activity.isError ? <div role="alert"><p>Could not load income activity.</p><button type="button" className="btn btn-soft" onClick={() => void activity.refetch()}>Retry income activity</button></div> : sentToReserves.length === 0 ? <div className="card card-pad"><p>No deposits were sent to reserves this month.</p></div> :
          <div className="grid">{sentToReserves.map((item) => <article className="card card-pad income-sent-item" key={item.reserve_operation_id}><div className="reserve-card-head"><div><span className="chip chip-paid">Sent to reserves</span><h3>{item.description}</h3><p className="muted">{item.date}</p></div><strong className="num reserve-balance">{money2(item.amount)}</strong></div><ul>{item.allocations.map((allocation) => <li key={allocation.id}>{allocation.reserve_name} · <span className="num">{money2(allocation.amount)}</span></li>)}</ul></article>)}</div>}
      </section>
    </div>
  );
}

// ─── Income tile overview card (no budget / progress bar) ────────────────

function IncomeTileCard({ meta, rows, onOpen }: { meta: TileMeta; rows: Transaction[]; onOpen: () => void }) {
  const total = rows.reduce((s, r) => s + r.amount, 0);
  return (
    <button
      className="card card-pad"
      onClick={onOpen}
      style={{ textAlign: "left", display: "flex", flexDirection: "column", gap: 0, cursor: "pointer", transition: ".15s" }}
      onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.boxShadow = "var(--sh-md)"; (e.currentTarget as HTMLElement).style.transform = "translateY(-2px)"; }}
      onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.boxShadow = "var(--sh-sm)"; (e.currentTarget as HTMLElement).style.transform = "none"; }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 14 }}>
        <div
          style={{
            width: 40, height: 40, borderRadius: 10, flex: "none",
            background: meta.iconBg, display: "flex",
            alignItems: "center", justifyContent: "center",
            color: meta.color,
          }}
        >
          <meta.icon size={18} />
        </div>
        <div>
          <div style={{ fontWeight: 700, fontSize: 16, letterSpacing: "-0.01em" }}>{meta.label}</div>
          <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>{meta.tag}</div>
        </div>
      </div>
      <div className="num" style={{ fontSize: 28, fontWeight: 700, letterSpacing: "-0.02em", lineHeight: 1.1, color: total > 0 ? "var(--pos)" : "var(--ink)" }}>
        {inr(total)}
      </div>
      <div className="muted" style={{ fontSize: 13, marginTop: 4, marginBottom: 12 }}>
        received · {rows.length} {rows.length === 1 ? "entry" : "entries"}
      </div>
      <div className="bar" style={{ opacity: 0 }} />
      <div style={{ height: 16, marginTop: 8 }} />
      <div style={{ marginTop: 14, borderTop: "1px solid var(--border-2)", paddingTop: 10,
        display: "flex", alignItems: "center", gap: 4, fontSize: 13, fontWeight: 600,
        color: "var(--pos)", pointerEvents: "none" }}>
        <IconTrend size={14} /> Great! Keep tracking <IconChevR size={14} />
      </div>
    </button>
  );
}

// ─── RecordPage ───────────────────────────────────────────────────────────

const META: Record<Section, TileMeta> = {
  essential: { label: "Bare Minimum",   color: "var(--c-essential)", icon: IconRecord,     iconBg: "var(--c-essential-soft, #fff3e0)", tag: "Mandatory monthly spend",   unit: "entries",     desc: "Rent, savings, EMIs — the non-negotiables. Rows clone into every new month." },
  flexible:  { label: "Subscriptions",  color: "var(--c-flexible)",  icon: IconCreditCard, iconBg: "var(--c-flexible-soft,  #e8f5e9)", tag: "Recurring flexible spend",  unit: "active",      desc: "Wifi, SaaS, domains. Mark each Cash, Credit, or a Settlement that clears credits." },
  daily:     { label: "Daily / Running",color: "var(--c-daily)",     icon: IconTrend,      iconBg: "var(--c-daily-soft,     #e3f2fd)", tag: "Fast everyday entry",       unit: "entries",     desc: "Friction-free logging. Default is cash — flag Credit or Settlement only when needed." },
  income:    { label: "Income",         color: "var(--pos)",         icon: IconWallet,     iconBg: "var(--pos-soft,         #e8f5e9)", tag: "Money coming in",           unit: "entries",     desc: "Log salary, freelance, dividends and any other income. Always recorded as cash received." },
};

export function RecordPage({ month, setMonth }: { month: string; setMonth: (m: string) => void }) {
  const navigate = useNavigate();
  const { state } = useLocation();
  const [tile, setTile] = useState<Section | null>(state?.section === "flexible" ? "flexible" : null);
  // Lifted from the tiles: while a "Copy last month" op is loading, confirming
  // or writing, month navigation is locked to avoid racing the open-month query.
  const [copyPending, setCopyPending] = useState(false);
  // Changing tiles unmounts the copy button, so drop any lock it still held.
  const selectTile = (t: Section | null) => { setCopyPending(false); setTile(t); };

  // Open-month call seeds templates if needed and returns this month's txns.
  const { data: monthData, isLoading } = useQuery({
    queryKey: ["open-month", month],
    queryFn: () => openMonth(month),
  });

  // Full txn list is also available in the shared "txns" cache (for dashboard).
  // Keep them in sync: when openMonth succeeds, populate the txns cache.
  const txns = monthData?.transactions ?? [];
  const closed = monthData?.closed ?? false;
  const settledSet = settledCreditIds(txns);

  const { data: settings } = useQuery({ queryKey: ["settings"], queryFn: getSettings });
  const budgetQuery = useMonthlyBudgetQuery(month);
  const budgetMut = useSaveMonthlyBudget();
  const budgetReady = budgetQuery.isSuccess && !!budgetQuery.data;
  const effectiveBudgets = budgetQuery.data
    ? budgetsFromMonthly(budgetQuery.data)
    : { essential: 0, flexible: 0, daily: 0 };

  function saveBudget(section: "essential" | "flexible" | "daily", value: number) {
    const current = budgetQuery.data;
    if (!current) return;
    const budgets = { ...budgetsFromMonthly(current), [section]: value };
    budgetMut.mutate({ month: current.month, budgets });
  }

  function retryBudget() {
    if (budgetQuery.isError) {
      void budgetQuery.refetch();
      return;
    }
    if (budgetMut.variables) budgetMut.mutate(budgetMut.variables);
  }

  const rowsOf = (sec: Section) => txns.filter((t) => t.section === sec);
  const incSpent = (sec: Section) =>
    rowsOf(sec).filter((r) => r.kind !== "settlement").reduce((s, r) => s + r.amount, 0);

  if (isLoading) {
    return (
      <div className="content">
        <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "60px 0", color: "var(--ink-3)", fontSize: 14.5 }}>
          Loading {monthLabel(month)}…
        </div>
      </div>
    );
  }

  return (
    <div className="content fade-in">
      <div className="page-head">
        <div style={{ flex: "1 1 200px", minWidth: 0 }}>
          <h1 className="page-title">Record Expense</h1>
          <p className="page-sub">
            Log this month's money. One date per row — flag Credit when cash hasn't left, Settlement when it clears a credit.
          </p>
        </div>
      </div>

      {/* month row */}
      <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: 24, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <button
            className="btn btn-soft"
            style={{ padding: "7px 10px" }}
            onClick={() => { setMonth(shiftMonth(month, -1)); selectTile(null); }}
            disabled={copyPending || budgetMut.isPending}
            aria-label="Previous month"
          >
            <IconChevL size={16} />
          </button>
          <span className="num" style={{ fontSize: 28, fontWeight: 700, letterSpacing: "-0.01em", color: closed ? "var(--ink-3)" : "var(--ink)" }}>
            {monthCode(month)}
          </span>
          <button
            className="btn btn-soft"
            style={{ padding: "7px 10px" }}
            onClick={() => { setMonth(shiftMonth(month, 1)); selectTile(null); }}
            disabled={copyPending || budgetMut.isPending}
            aria-label="Next month"
          >
            <IconChevR size={16} />
          </button>
          <MonthDropdown month={month} setMonth={(m) => { setMonth(m); selectTile(null); }} disabled={copyPending || budgetMut.isPending} />
        </div>
      </div>

      {closed && (
        <div className="card" style={{ display: "flex", alignItems: "center", gap: 10, padding: "11px 16px", marginBottom: 20, background: "var(--surface-2)", borderStyle: "dashed" }}>
          <IconLock size={16} style={{ color: "var(--ink-3)" }} />
          <span className="muted" style={{ fontSize: 13 }}>
            This month is marked closed for your records. You can still edit — it's a bookkeeping flag.
          </span>
        </div>
      )}

      {tile === null ? (
        <>
          <div className="grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gridAutoRows: "1fr" }}>
            <QuickAddTile onOpen={() => navigate("/record/entry")} />
            {/* Expense tiles with budget tracking */}
            {(["daily", "essential", "flexible"] as const).map((sec) => (
              <TileCard
                key={sec}
                meta={META[sec]}
                rows={rowsOf(sec)}
                budget={effectiveBudgets[sec]}
                budgetReady={budgetReady}
                onOpen={() => selectTile(sec)}
              />
            ))}
            {/* Income tile — no budget, shows total received */}
            <IncomeTileCard
              meta={META.income}
              rows={rowsOf("income")}
              onOpen={() => selectTile("income")}
            />
            {[
              { to: "/events", label: "Events", icon: IconEvents, tag: "Event expenses", desc: "Choose an event to record a cost or compare spending with your estimate." },
              { to: "/chits", label: "Chit funds", icon: IconChit, tag: "Monthly installments", desc: "Choose a fund to log an installment or check your payment history." },
              { to: "/lents", label: "Lent", icon: IconLent, tag: "Loans and repayments", desc: "Record money you lent, log a repayment or check who still owes you." },
            ].map((item) => (
              <Link key={item.to} to={item.to} aria-label={item.label} className="card card-pad record-shortcut">
                <TileContent
                  meta={{ ...item, color: "var(--accent-ink)", iconBg: "var(--accent-soft)" }}
                  action={`Open ${item.label}`}
                >
                  <div style={{ flex: 1, color: "var(--ink-2)" }}>{item.desc}</div>
                </TileContent>
              </Link>
            ))}
          </div>
          <div style={{ display: "flex", justifyContent: "flex-start", marginTop: 16 }}>
            <button
              type="button"
              className="btn btn-primary"
              style={{ width: "auto", padding: "11px 18px" }}
              onClick={() => navigate(`/dashboard?month=${month}`)}
              aria-label="Go to dashboard"
            >
            <IconDashboard size={16} style={{ color: "#fff" }} /> Dashboard <IconChevR size={16} style={{ color: "#fff" }} />
            </button>
          </div>
        </>
      ) : (
        <div className="fade-in">
          {tile !== "income" && (
            <TileBudgetHead
              meta={META[tile]}
              spent={incSpent(tile)}
              budget={effectiveBudgets[tile as "essential" | "flexible" | "daily"]}
              budgetReady={budgetReady}
              budgetError={budgetQuery.isError}
              saving={budgetMut.isPending}
              saveError={budgetMut.isError}
              onBudget={(v) => saveBudget(tile as "essential" | "flexible" | "daily", v)}
              onRetry={retryBudget}
              onBack={() => selectTile(null)}
            />
          )}
          {tile === "income" && (
            <div style={{ marginBottom: 18 }}>
              <button className="btn btn-soft" style={{ padding: "6px 12px", marginBottom: 16 }} onClick={() => selectTile(null)}>
                <IconChevL size={16} /> All tiles
              </button>
              <div className="card card-pad" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 20, flexWrap: "wrap" }}>
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: 9 }}>
                    <span className="dot" style={{ background: META.income.color, width: 10, height: 10 }} />
                    <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, letterSpacing: "-0.02em" }}>Income</h2>
                  </div>
                  <p className="muted" style={{ margin: "4px 0 0", fontSize: 13 }}>{META.income.desc}</p>
                </div>
                <div>
                  <div className="stat-lbl" style={{ marginBottom: 3 }}>Received this month</div>
                  <div className="num" style={{ fontSize: 22, fontWeight: 700, color: "var(--pos)" }}>
                    {inr(rowsOf("income").reduce((s, r) => s + r.amount, 0))}
                  </div>
                </div>
              </div>
            </div>
          )}
          {tile === "essential" && (
            <EssentialTile rows={rowsOf("essential")} section="essential" month={month} settledSet={settledSet} templates={settings?.templates.essential ?? []} onCopyPendingChange={setCopyPending} />
          )}
          {tile === "flexible" && (
            <FlexibleTile rows={rowsOf("flexible")} section="flexible" month={month} settledSet={settledSet} onCopyPendingChange={setCopyPending} />
          )}
          {tile === "daily" && (
            <DailyTile rows={rowsOf("daily")} section="daily" month={month} settledSet={settledSet} />
          )}
          {tile === "income" && (
            <IncomeTile rows={rowsOf("income")} month={month} onCopyPendingChange={setCopyPending} />
          )}
        </div>
      )}
    </div>
  );
}
