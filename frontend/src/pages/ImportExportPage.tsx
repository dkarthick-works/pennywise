import { useMemo, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { exportChits, importChits } from "../api/chits";
import { exportTransactions, importTransactions } from "../api/ledger";
import { idempotentSender } from "../lib/idempotency";
import { exportLents, importLents } from "../api/lents";
import { AmountInput, DateCell, RowCategoryInput } from "../components/record/TableCells";
import { IconCheck, IconDownload, IconExport, IconX } from "../components/ui/Icons";
import { currentMonth } from "../lib/dates";
import { defaultExportRange, downloadBlob, isValidExportRange } from "../lib/export";
import {
  LENT_ARCHIVE_MAX_BYTES,
  lentTransferCounts,
  parseLentTransferJSON,
} from "../lib/lentTransfer";
import {
  CHIT_ARCHIVE_MAX_BYTES,
  chitTransferCounts,
  parseChitTransferJSON,
} from "../lib/chitTransfer";
import {
  allRowsValid,
  countRowErrors,
  parseImportCSV,
  revalidateRows,
  toImportPayload,
  type ImportParsedRow,
} from "../lib/import";
import { invalidateImportCaches } from "../lib/monthCaches";
import type { ChitTransferArchive, LentTransferArchive, Section, TxnKind } from "../types";
import { DateField } from "../components/ui/DateField";

const SECTIONS: Section[] = ["essential", "flexible", "daily", "income"];
const KINDS: TxnKind[] = ["cash", "credit"];

function ImportReviewTable({
  rows,
  onChange,
  onRemove,
}: {
  rows: ImportParsedRow[];
  onChange: (rows: ImportParsedRow[]) => void;
  onRemove: (index: number) => void;
}) {
  function updateRow(index: number, patch: Partial<ImportParsedRow["row"]>) {
    const next = rows.map((r, i) => {
      if (i !== index) return r;
      const row = { ...r.row, ...patch };
      return { row, errors: {} as ImportParsedRow["errors"] };
    });
    onChange(revalidateRows(next));
  }

  return (
    <div style={{ overflowX: "auto", marginTop: 16 }}>
      <table className="tbl">
        <thead>
          <tr>
            <th style={{ width: 158 }}>Date</th>
            <th style={{ width: 120 }}>Section</th>
            <th style={{ minWidth: 180 }}>Category</th>
            <th style={{ width: 130 }}>Amount</th>
            <th style={{ width: 100 }}>Kind</th>
            <th style={{ width: 44 }} />
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} style={Object.keys(r.errors).length > 0 ? { background: "oklch(0.97 0.03 25 / 0.35)" } : undefined}>
              <td>
                <DateCell value={r.row.date} onChange={(v) => updateRow(i, { date: v })} />
                {r.errors.date && <div className="import-field-err">{r.errors.date}</div>}
              </td>
              <td>
                <select
                  className="cell-input"
                  value={r.row.section}
                  onChange={(e) => updateRow(i, { section: e.target.value as Section })}
                >
                  {SECTIONS.map((s) => (
                    <option key={s} value={s}>{s}</option>
                  ))}
                </select>
                {r.errors.section && <div className="import-field-err">{r.errors.section}</div>}
              </td>
              <td>
                <RowCategoryInput value={r.row.category} onChange={(v) => updateRow(i, { category: v })} />
                {r.errors.category && <div className="import-field-err">{r.errors.category}</div>}
              </td>
              <td>
                <AmountInput reportNegative value={r.row.amount} onChange={(v) => updateRow(i, { amount: v ?? 0 })} />
                {r.errors.amount && <div className="import-field-err">{r.errors.amount}</div>}
              </td>
              <td>
                <select
                  className="cell-input"
                  value={r.row.kind}
                  onChange={(e) => updateRow(i, { kind: e.target.value as TxnKind })}
                >
                  {KINDS.map((k) => (
                    <option key={k} value={k}>{k}</option>
                  ))}
                </select>
                {r.errors.kind && <div className="import-field-err">{r.errors.kind}</div>}
              </td>
              <td>
                <button className="x-btn" onClick={() => onRemove(i)} aria-label="Remove row">
                  <IconX size={16} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ImportExportPage() {
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);

  const initialRange = useMemo(() => defaultExportRange(currentMonth()), []);
  const [from, setFrom] = useState(initialRange.from);
  const [to, setTo] = useState(initialRange.to);
  const [exportError, setExportError] = useState("");
  const [exported, setExported] = useState(false);

  const [importRows, setImportRows] = useState<ImportParsedRow[]>([]);
  const [importFileError, setImportFileError] = useState("");
  const [importError, setImportError] = useState("");
  const [imported, setImported] = useState<number | null>(null);

  const lentFileRef = useRef<HTMLInputElement>(null);
  const [lentExportError, setLentExportError] = useState("");
  const [lentExported, setLentExported] = useState(false);
  const [lentArchive, setLentArchive] = useState<LentTransferArchive | null>(null);
  const [lentFileError, setLentFileError] = useState("");
  const [lentImportError, setLentImportError] = useState("");
  const [lentImported, setLentImported] = useState<{ lents: number; repayments: number } | null>(null);

  const chitFileRef = useRef<HTMLInputElement>(null);
  const [chitExportError, setChitExportError] = useState("");
  const [chitExported, setChitExported] = useState(false);
  const [chitArchive, setChitArchive] = useState<ChitTransferArchive | null>(null);
  const [chitRawArchiveText, setChitRawArchiveText] = useState("");
  const [chitFileError, setChitFileError] = useState("");
  const [chitImportError, setChitImportError] = useState("");
  const [chitImported, setChitImported] = useState<{ chits: number; installments: number } | null>(null);

  const exportValidationError = isValidExportRange(from, to);

  const exportMut = useMutation({
    mutationFn: () => exportTransactions(from, to),
    onMutate: () => {
      setExportError("");
      setExported(false);
    },
    onSuccess: ({ blob, filename }) => {
      downloadBlob(blob, filename);
      setExported(true);
      setTimeout(() => setExported(false), 2200);
    },
    onError: (e) => {
      setExportError(e instanceof Error ? e.message : "Export failed");
    },
  });

  const [sendImport] = useState(idempotentSender);
  const importMut = useMutation({
    mutationFn: async () => {
      const payload = toImportPayload(importRows);
      return sendImport((key) => importTransactions(payload, key));
    },
    onMutate: () => {
      setImportError("");
      setImported(null);
    },
    onSuccess: (res) => {
      setImported(res.imported);
      setImportRows([]);
      if (fileRef.current) fileRef.current.value = "";
      invalidateImportCaches(qc, res.months);
    },
    onError: (e) => {
      setImportError(e instanceof Error ? e.message : "Import failed");
    },
  });

  const lentExportMut = useMutation({
    mutationFn: exportLents,
    retry: false,
    onMutate: () => {
      setLentExportError("");
      setLentExported(false);
    },
    onSuccess: ({ blob, filename }) => {
      downloadBlob(blob, filename);
      setLentExported(true);
      setTimeout(() => setLentExported(false), 2200);
    },
    onError: (e) => {
      setLentExportError(e instanceof Error ? e.message : "Export failed");
    },
  });

  const lentImportMut = useMutation({
    mutationFn: async () => {
      if (!lentArchive) throw new Error("Choose a lent archive first.");
      return importLents(lentArchive);
    },
    retry: false,
    onMutate: () => {
      setLentImportError("");
      setLentImported(null);
    },
    onSuccess: (result) => {
      setLentImported({
        lents: result.imported_lents,
        repayments: result.imported_repayments,
      });
      setLentArchive(null);
      if (lentFileRef.current) lentFileRef.current.value = "";
      void qc.invalidateQueries({ queryKey: ["lents"] });
      void qc.invalidateQueries({ queryKey: ["lent"] });
    },
    onError: (e) => {
      setLentImportError(e instanceof Error ? e.message : "Import failed");
    },
  });

  const chitExportMut = useMutation({
    mutationFn: () => exportChits(),
    retry: false,
    onMutate: () => {
      setChitExportError("");
      setChitExported(false);
    },
    onSuccess: ({ blob, filename }) => {
      downloadBlob(blob, filename);
      setChitExported(true);
      setTimeout(() => setChitExported(false), 2200);
    },
    onError: (e) => {
      setChitExportError(e instanceof Error ? e.message : "Export failed");
    },
  });

  const chitImportMut = useMutation({
    mutationFn: async () => {
      if (!chitRawArchiveText) throw new Error("Choose a chit archive first.");
      return importChits(chitRawArchiveText);
    },
    retry: false,
    onMutate: () => {
      setChitImportError("");
      setChitImported(null);
    },
    onSuccess: (result) => {
      setChitImported({
        chits: result.imported_chits,
        installments: result.imported_installments,
      });
      setChitArchive(null);
      setChitRawArchiveText("");
      if (chitFileRef.current) chitFileRef.current.value = "";
      void qc.invalidateQueries({ queryKey: ["chits"] });
      void qc.invalidateQueries({ queryKey: ["chit"] });
    },
    onError: (e) => {
      setChitImportError(e instanceof Error ? e.message : "Import failed");
    },
  });

  function submitExport() {
    if (exportValidationError) {
      setExportError(exportValidationError);
      return;
    }
    exportMut.mutate();
  }

  function onFileChange(file: File | undefined) {
    setImportFileError("");
    setImportError("");
    setImported(null);
    if (!file) {
      setImportRows([]);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === "string" ? reader.result : "";
      const { rows, fileError } = parseImportCSV(text);
      if (fileError) {
        setImportFileError(fileError);
        setImportRows([]);
        return;
      }
      setImportRows(rows);
    };
    reader.onerror = () => {
      setImportFileError("Could not read file.");
      setImportRows([]);
    };
    reader.readAsText(file);
  }

  function onLentFileChange(file: File | undefined) {
    setLentFileError("");
    setLentImportError("");
    setLentImported(null);
    setLentArchive(null);
    if (!file) return;
    if (file.size > LENT_ARCHIVE_MAX_BYTES) {
      setLentFileError("Archive exceeds the maximum size of 25 MiB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === "string" ? reader.result : "";
      const result = parseLentTransferJSON(text);
      if (result.fileError) {
        setLentFileError(result.fileError);
        return;
      }
      setLentArchive(result.archive);
    };
    reader.onerror = () => {
      setLentFileError("Could not read the lent archive.");
    };
    reader.readAsText(file);
  }

  function clearLentImport() {
    setLentArchive(null);
    setLentFileError("");
    setLentImportError("");
    setLentImported(null);
    if (lentFileRef.current) lentFileRef.current.value = "";
  }

  function onChitFileChange(file: File | undefined) {
    setChitFileError("");
    setChitImportError("");
    setChitImported(null);
    setChitArchive(null);
    setChitRawArchiveText("");
    if (!file) return;
    if (file.size > CHIT_ARCHIVE_MAX_BYTES) {
      setChitFileError("Archive exceeds the maximum size of 5 MiB.");
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === "string" ? reader.result : "";
      const result = parseChitTransferJSON(text);
      if (result.fileError) {
        setChitFileError(result.fileError);
        return;
      }
      setChitArchive(result.archive);
      setChitRawArchiveText(result.rawArchiveText);
    };
    reader.onerror = () => {
      setChitFileError("Could not read the chit archive.");
    };
    reader.readAsText(file);
  }

  function clearChitImport() {
    setChitArchive(null);
    setChitRawArchiveText("");
    setChitFileError("");
    setChitImportError("");
    setChitImported(null);
    if (chitFileRef.current) chitFileRef.current.value = "";
  }

  function removeRow(index: number) {
    setImportRows((prev) => revalidateRows(prev.filter((_, i) => i !== index)));
  }

  const importErrorCount = countRowErrors(importRows);
  const canImport = importRows.length > 0 && allRowsValid(importRows);
  const shownExportError = exportError || exportValidationError;

  return (
    <div className="content fade-in" style={{ maxWidth: 960 }}>
      <div className="page-head">
        <div>
          <h1 className="page-title">Import / Export</h1>
          <p className="page-sub">Move transaction, lent, and chit data in and out of Pennywise.</p>
        </div>
      </div>

      <div className="card card-pad" style={{ marginBottom: 20 }}>
        <h3 className="card-h" style={{ marginBottom: 4 }}>
          <IconExport size={16} /> Export transactions
        </h3>
        <p className="muted" style={{ fontSize: 13, marginTop: 10, lineHeight: 1.6 }}>
          Export cash and credit transactions for a date range of up to 6 months. Settlement rows are not included.
          Income is included. Both start and end dates are included.
        </p>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 14, marginTop: 20 }}>
          <div className="field">
            <label htmlFor="export-from">From</label>
            <DateField id="export-from" label="From" value={from} onChange={setFrom} />
          </div>
          <div className="field">
            <label htmlFor="export-to">To</label>
            <DateField id="export-to" label="To" value={to} onChange={setTo} />
          </div>
        </div>

        {shownExportError && (
          <div style={{ color: "var(--neg)", fontSize: 13, fontWeight: 600, marginTop: 8 }}>
            {shownExportError}
          </div>
        )}

        <div style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 18, flexWrap: "wrap" }}>
          <button
            className="btn btn-primary"
            style={{ width: "auto" }}
            onClick={submitExport}
            disabled={exportMut.isPending || !!exportValidationError}
          >
            {exportMut.isPending ? "Exporting..." : "Export CSV"}
          </button>
          {exported && (
            <span style={{ color: "var(--pos)", fontSize: 13, fontWeight: 600, display: "flex", alignItems: "center", gap: 5 }}>
              <IconCheck size={16} /> Download started
            </span>
          )}
        </div>
      </div>

      <div className="card card-pad">
        <h3 className="card-h" style={{ marginBottom: 4 }}>
          <IconDownload size={16} /> Import transactions
        </h3>
        <p className="muted" style={{ fontSize: 13, marginTop: 10, lineHeight: 1.6 }}>
          Upload a Pennywise export CSV. Review and fix any errors, then import. Settlement rows are rejected.
          Category mappings are not applied — map new categories manually after import.
        </p>

        <div style={{ marginTop: 18 }}>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv"
            className="input"
            onChange={(e) => onFileChange(e.target.files?.[0])}
          />
        </div>

        {(importFileError || importError) && (
          <div style={{ color: "var(--neg)", fontSize: 13, fontWeight: 600, marginTop: 8 }}>
            {importFileError || importError}
          </div>
        )}

        {importRows.length > 0 && (
          <>
            <div className="import-summary" style={{ marginTop: 14 }}>
              {importRows.length} row{importRows.length === 1 ? "" : "s"}
              {importErrorCount > 0
                ? ` · ${importErrorCount} with errors · fix all errors to import`
                : " · ready to import"}
            </div>
            <ImportReviewTable rows={importRows} onChange={setImportRows} onRemove={removeRow} />
            <div style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 18, flexWrap: "wrap" }}>
              <button
                className="btn btn-primary"
                style={{ width: "auto" }}
                onClick={() => importMut.mutate()}
                disabled={importMut.isPending || !canImport}
              >
                {importMut.isPending ? "Importing..." : `Import ${importRows.length} row${importRows.length === 1 ? "" : "s"}`}
              </button>
              <button
                className="btn btn-soft"
                style={{ width: "auto" }}
                onClick={() => {
                  setImportRows([]);
                  setImportFileError("");
                  setImportError("");
                  if (fileRef.current) fileRef.current.value = "";
                }}
              >
                Clear
              </button>
            </div>
          </>
        )}

        {imported !== null && importRows.length === 0 && (
          <span style={{ color: "var(--pos)", fontSize: 13, fontWeight: 600, display: "flex", alignItems: "center", gap: 5, marginTop: 14 }}>
            <IconCheck size={16} /> Imported {imported} transaction{imported === 1 ? "" : "s"}
          </span>
        )}
      </div>

      <div className="card card-pad" style={{ marginTop: 20 }}>
        <h3 className="card-h" style={{ marginBottom: 4 }}>
          <IconExport size={16} /> Export lents
        </h3>
        <p className="muted" style={{ fontSize: 13, marginTop: 10, lineHeight: 1.6 }}>
          Download all lent records, including settled lents and their repayment history, as a versioned JSON archive.
        </p>
        {lentExportError && (
          <div style={{ color: "var(--neg)", fontSize: 13, fontWeight: 600, marginTop: 8 }}>
            {lentExportError}
          </div>
        )}
        <div style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 18, flexWrap: "wrap" }}>
          <button
            className="btn btn-primary"
            style={{ width: "auto" }}
            onClick={() => lentExportMut.mutate()}
            disabled={lentExportMut.isPending}
          >
            {lentExportMut.isPending ? "Exporting..." : "Export JSON"}
          </button>
          {lentExported && (
            <span style={{ color: "var(--pos)", fontSize: 13, fontWeight: 600, display: "flex", alignItems: "center", gap: 5 }}>
              <IconCheck size={16} /> Download started
            </span>
          )}
        </div>
      </div>

      <div className="card card-pad" style={{ marginTop: 20 }}>
        <h3 className="card-h" style={{ marginBottom: 4 }}>
          <IconDownload size={16} /> Import lents
        </h3>
        <p className="muted" style={{ fontSize: 13, marginTop: 10, lineHeight: 1.6 }}>
          Upload a Pennywise lent archive to add copies of its lents and repayment history. Repeating an import duplicates the records.
        </p>
        <div style={{ marginTop: 18 }}>
          <input
            ref={lentFileRef}
            type="file"
            accept=".json,application/json"
            className="input"
            onChange={(e) => onLentFileChange(e.target.files?.[0])}
          />
        </div>

        {(lentFileError || lentImportError) && (
          <div style={{ color: "var(--neg)", fontSize: 13, fontWeight: 600, marginTop: 8 }}>
            {lentFileError || lentImportError}
          </div>
        )}

        {lentArchive && (() => {
          const counts = lentTransferCounts(lentArchive);
          return (
            <>
              <div className="import-summary" style={{ marginTop: 14 }}>
                {counts.lents} lent{counts.lents === 1 ? "" : "s"} · {counts.repayments} repayment{counts.repayments === 1 ? "" : "s"} · ready to import
              </div>
              <div style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 18, flexWrap: "wrap" }}>
                <button
                  className="btn btn-primary"
                  style={{ width: "auto" }}
                  onClick={() => lentImportMut.mutate()}
                  disabled={lentImportMut.isPending}
                >
                  {lentImportMut.isPending ? "Importing..." : "Import lent archive"}
                </button>
                <button
                  className="btn btn-soft"
                  style={{ width: "auto" }}
                  onClick={clearLentImport}
                >
                  Clear
                </button>
              </div>
            </>
          );
        })()}

        {lentImported && !lentArchive && (
          <span style={{ color: "var(--pos)", fontSize: 13, fontWeight: 600, display: "flex", alignItems: "center", gap: 5, marginTop: 14 }}>
            <IconCheck size={16} /> Imported {lentImported.lents} lent{lentImported.lents === 1 ? "" : "s"} and {lentImported.repayments} repayment{lentImported.repayments === 1 ? "" : "s"}
          </span>
        )}
      </div>

      <div className="card card-pad" style={{ marginTop: 20 }}>
        <h3 className="card-h" style={{ marginBottom: 4 }}>
          <IconExport size={16} /> Export chits
        </h3>
        <p className="muted" style={{ fontSize: 13, marginTop: 10, lineHeight: 1.6 }}>
          Download all chit funds and their installments as a versioned JSON archive. If the archive is too large,
          export individual chits from their detail pages.
        </p>
        {chitExportError && (
          <div style={{ color: "var(--neg)", fontSize: 13, fontWeight: 600, marginTop: 8 }}>
            {chitExportError}
          </div>
        )}
        <div style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 18, flexWrap: "wrap" }}>
          <button
            className="btn btn-primary"
            style={{ width: "auto" }}
            onClick={() => chitExportMut.mutate()}
            disabled={chitExportMut.isPending}
          >
            {chitExportMut.isPending ? "Exporting..." : "Export JSON"}
          </button>
          {chitExported && (
            <span style={{ color: "var(--pos)", fontSize: 13, fontWeight: 600, display: "flex", alignItems: "center", gap: 5 }}>
              <IconCheck size={16} /> Download started
            </span>
          )}
        </div>
      </div>

      <div className="card card-pad" style={{ marginTop: 20 }}>
        <h3 className="card-h" style={{ marginBottom: 4 }}>
          <IconDownload size={16} /> Import chits
        </h3>
        <p className="muted" style={{ fontSize: 13, marginTop: 10, lineHeight: 1.6 }}>
          Upload a Pennywise chit archive to add copies of its funds and installments. Repeating an import duplicates
          records; existing chits are never changed.
        </p>
        <div style={{ marginTop: 18 }}>
          <input
            ref={chitFileRef}
            type="file"
            accept=".json,application/json"
            className="input"
            onChange={(e) => onChitFileChange(e.target.files?.[0])}
          />
        </div>

        {(chitFileError || chitImportError) && (
          <div style={{ color: "var(--neg)", fontSize: 13, fontWeight: 600, marginTop: 8 }}>
            {chitFileError || chitImportError}
          </div>
        )}

        {chitArchive && (() => {
          const counts = chitTransferCounts(chitArchive);
          return (
            <>
              <div className="import-summary" style={{ marginTop: 14 }}>
                {counts.chits} chit{counts.chits === 1 ? "" : "s"} · {counts.installments} installment{counts.installments === 1 ? "" : "s"} · ready to import
              </div>
              <div style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 18, flexWrap: "wrap" }}>
                <button
                  className="btn btn-primary"
                  style={{ width: "auto" }}
                  onClick={() => chitImportMut.mutate()}
                  disabled={chitImportMut.isPending}
                >
                  {chitImportMut.isPending ? "Importing..." : "Import chit archive"}
                </button>
                <button
                  className="btn btn-soft"
                  style={{ width: "auto" }}
                  onClick={clearChitImport}
                >
                  Clear
                </button>
              </div>
            </>
          );
        })()}

        {chitImported && !chitArchive && (
          <span style={{ color: "var(--pos)", fontSize: 13, fontWeight: 600, display: "flex", alignItems: "center", gap: 5, marginTop: 14 }}>
            <IconCheck size={16} /> Imported {chitImported.chits} chit{chitImported.chits === 1 ? "" : "s"} and {chitImported.installments} installment{chitImported.installments === 1 ? "" : "s"}
          </span>
        )}
      </div>
    </div>
  );
}
