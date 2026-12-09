import axios from "axios";
import { useEffect, useId, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  getUnmappedCategories,
  getCategoryGroups,
  getTransactionCategoryTexts,
  createCategoryGroup,
  createCategoryMapping,
  updateCategoryGroup,
  deleteCategoryGroup,
  deleteCategoryMapping,
  groupSpendHistoryKeys,
} from "../api/ledger";
import { IconPlus, IconSearch, IconX } from "../components/ui/Icons";
import type { CategoryGroup } from "../types";
import "./categories.css";

type Tab = "unmapped" | "groups";

const catKeys = {
  unmapped: ["categories", "unmapped"] as const,
  groups: ["categories", "groups"] as const,
  texts: (groupId: string) => ["categories", "texts", groupId] as const,
};

function invalidateAll(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: ["categories"] });
  qc.invalidateQueries({ queryKey: ["group-spend"] });
  qc.invalidateQueries({ queryKey: groupSpendHistoryKeys.all });
}

function errorMessage(e: unknown, fallback: string) {
  if (axios.isAxiosError(e)) {
    return (e.response?.data as { error?: string })?.error || fallback;
  }
  return e instanceof Error ? e.message : fallback;
}

function useDebouncedValue<T>(value: T, delayMs = 250) {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);

  return debounced;
}

// ─── Assign row (Needs Mapping tab) ─────────────────────────────────────────

function AssignRow({
  text,
  groups,
  onDone,
}: {
  text: string;
  groups: CategoryGroup[];
  onDone: () => void;
}) {
  const [mode, setMode] = useState<"existing" | "new">(groups.length ? "existing" : "new");
  const [newName, setNewName] = useState("");
  const [err, setErr] = useState("");

  const assign = useMutation({
    mutationFn: (groupId?: string) => {
      if (groupId) return createCategoryMapping({ raw_category: text, group_id: groupId });
      const name = newName.trim();
      if (!name) throw new Error("Enter a group name");
      return createCategoryMapping({ raw_category: text, group_name: name });
    },
    onSuccess: onDone,
    onError: (e: unknown) => {
      setErr(errorMessage(e, "Could not save mapping"));
    },
  });

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        flexWrap: "wrap",
        alignItems: "stretch",
        gap: 9,
        padding: "14px 0",
        borderBottom: "1px solid var(--border-2)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <span style={{ fontWeight: 600, fontSize: 14 }}>{text}</span>

        {groups.length > 0 && (
          <div className="seg" style={{ flex: "none" }}>
            <button className={mode === "existing" ? "on" : ""} onClick={() => setMode("existing")}>
              Existing
            </button>
            <button className={mode === "new" ? "on" : ""} onClick={() => setMode("new")}>
              New group
            </button>
          </div>
        )}
      </div>

      {mode === "existing" && groups.length > 0 ? (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {groups.map((g) => (
            <button
              key={g.id}
              className="btn btn-soft"
              style={{ padding: "7px 12px", borderRadius: 999 }}
              disabled={assign.isPending}
              onClick={() => { setErr(""); assign.mutate(g.id); }}
              title={`Map "${text}" to ${g.name}`}
            >
              {g.name}
            </button>
          ))}
        </div>
      ) : (
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <input
            className="input"
            style={{ flex: "1 1 180px", maxWidth: 280, height: 36, padding: "7px 10px" }}
            placeholder="Group name…"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && assign.mutate(undefined)}
          />
          <button
            className="btn btn-primary"
            style={{ padding: "7px 14px", width: "auto", height: 36 }}
            disabled={assign.isPending}
            onClick={() => { setErr(""); assign.mutate(undefined); }}
          >
            Create & map
          </button>
        </div>
      )}

      {err && <span style={{ color: "var(--neg)", fontSize: 12.5, width: "100%" }}>{err}</span>}
    </div>
  );
}

// ─── Group card (Groups tab) ────────────────────────────────────────────────

function AddCategoryTextControl({
  group,
  onChanged,
}: {
  group: CategoryGroup;
  onChanged: () => void;
}) {
  const qc = useQueryClient();
  const searchId = useId();
  const [term, setTerm] = useState("");
  const [err, setErr] = useState("");
  const query = term.trim();
  const debouncedQuery = useDebouncedValue(query);
  const textsKey = catKeys.texts(group.id);

  const { data: matches = [], isFetching } = useQuery({
    queryKey: [...textsKey, debouncedQuery],
    queryFn: () => getTransactionCategoryTexts({ q: debouncedQuery, excludeGroupId: group.id }),
    enabled: debouncedQuery.length > 0,
  });

  const add = useMutation({
    mutationFn: (rawCategory: string) =>
      createCategoryMapping({ raw_category: rawCategory, group_id: group.id }),
    onSuccess: (_, rawCategory) => {
      qc.setQueriesData<string[]>({ queryKey: textsKey }, (cached) =>
        cached?.filter((text) => text !== rawCategory),
      );
      setErr("");
      onChanged();
    },
    onError: (e: unknown) => {
      setErr(errorMessage(e, "Could not add category text"));
    },
  });

  return (
    <div className="category-group-picker">
      <label className="category-group-section-title" htmlFor={searchId}>Add labels</label>
      <div className="input-wrap input-wrap--lead category-group-search">
        <span className="input-lead" aria-hidden="true"><IconSearch size={16} className="category-group-icon" /></span>
        <input
          id={searchId}
          className="input"
          placeholder="Search transaction text to add…"
          aria-describedby={`${searchId}-hint`}
          value={term}
          onChange={(e) => { setTerm(e.target.value); setErr(""); }}
        />
      </div>
      <p id={`${searchId}-hint`} className="category-group-note">
        Labels can belong to more than one group.
      </p>

      {err && <p role="alert" className="category-group-error">{err}</p>}

      {debouncedQuery && (
        matches.length === 0 ? (
          <p role="status" className="category-group-note category-group-search-status">
            {isFetching ? "Searching…" : "No available transaction text found."}
          </p>
        ) : (
          <ul className="category-group-list category-group-results" aria-label="Matching labels">
            {matches.map((text) => (
              <li key={text}>
                <button
                  type="button"
                  className="category-group-suggestion"
                  disabled={add.isPending}
                  onClick={() => add.mutate(text)}
                >
                  <span>{text}</span>
                  <span className="category-group-add-icon" aria-hidden="true"><IconPlus size={15} className="category-group-icon" /></span>
                </button>
              </li>
            ))}
          </ul>
        )
      )}
    </div>
  );
}

function GroupCard({
  group,
  onChanged,
}: {
  group: CategoryGroup;
  onChanged: () => void;
}) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(group.name);

  const rename = useMutation({
    mutationFn: () => updateCategoryGroup(group.id, { name: name.trim() }),
    onSuccess: () => { setEditing(false); onChanged(); },
  });

  const removeGroup = useMutation({
    mutationFn: () => deleteCategoryGroup(group.id),
    onSuccess: onChanged,
  });

  const removeMapping = useMutation({
    mutationFn: (mappingId: string) => deleteCategoryMapping(mappingId),
    onSuccess: (_, mappingId) => {
      qc.setQueryData<CategoryGroup[]>(catKeys.groups, (groups) =>
        groups?.map((g) => g.id === group.id
          ? { ...g, mappings: g.mappings.filter((m) => m.id !== mappingId) }
          : g),
      );
      onChanged();
    },
  });

  return (
    <article className="card card-pad category-group-card">
      <header className="category-group-header">
        {editing ? (
          <div className="category-group-rename">
            <input
              className="input"
              aria-label="Group name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && rename.mutate()}
            />
            <div className="category-group-actions">
              <button className="btn btn-primary" onClick={() => rename.mutate()}>
                Save
              </button>
              <button className="btn btn-soft" onClick={() => { setEditing(false); setName(group.name); }}>
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <h2 className="category-group-name">{group.name}</h2>
        )}
        {!editing && (
          <div className="category-group-actions">
            <button className="btn btn-ghost" onClick={() => setEditing(true)}>
              Rename
            </button>
            <button
              className="btn btn-ghost category-group-delete"
              onClick={() => { if (confirm(`Delete group "${group.name}" and its mappings? Text in other groups will stay there.`)) removeGroup.mutate(); }}
            >
              Delete group
            </button>
          </div>
        )}
      </header>

      <div className="category-group-body">
        <AddCategoryTextControl group={group} onChanged={onChanged} />

        <div className="category-group-assigned">
          <h3 className="category-group-section-title">
            Assigned labels <span className="category-group-count num">{group.mappings.length}</span>
          </h3>
          {removeMapping.isError && (
            <p role="alert" className="category-group-error">
              {errorMessage(removeMapping.error, "Could not remove label. Try again.")}
            </p>
          )}

          {group.mappings.length === 0 ? (
            <p className="category-group-note">No labels assigned yet. Search your transactions to add one.</p>
          ) : (
            <ul className="category-group-list" aria-label="Assigned labels">
              {group.mappings.map((m) => (
                <li key={m.id} className="category-group-mapping">
                  <span>{m.raw_category}</span>
                  <button
                    type="button"
                    className="x-btn"
                    title="Remove from this group"
                    aria-label={`Remove ${m.raw_category} from ${group.name}`}
                    disabled={removeMapping.isPending}
                    onClick={() => removeMapping.mutate(m.id)}
                  >
                    <IconX size={14} className="category-group-icon" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </article>
  );
}

// ─── Page ───────────────────────────────────────────────────────────────────

function CustomGroupCard({
  onCreated,
}: {
  onCreated: () => void;
}) {
  const [name, setName] = useState("");
  const [err, setErr] = useState("");

  const create = useMutation({
    mutationFn: () => {
      const trimmed = name.trim();
      if (!trimmed) throw new Error("Enter a group name");
      return createCategoryGroup({ name: trimmed });
    },
    onSuccess: () => {
      setName("");
      setErr("");
      onCreated();
    },
    onError: (e: unknown) => {
      setErr(errorMessage(e, "Could not create group"));
    },
  });

  return (
    <div className="card card-pad" style={{ marginTop: 16 }}>
      <h3 className="card-h" style={{ marginBottom: 4 }}>Custom groups</h3>
      <p className="muted" style={{ fontSize: 12.5, margin: "0 0 12px" }}>
        Create an optional group, then open Groups to search your transaction text and add labels.
      </p>
      <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
        <input
          className="input"
          style={{ flex: "1 1 180px", maxWidth: 280, height: 36, padding: "7px 10px" }}
          placeholder="Group name…"
          value={name}
          onChange={(e) => { setName(e.target.value); setErr(""); }}
          onKeyDown={(e) => e.key === "Enter" && create.mutate()}
        />
        <button
          className="btn btn-primary"
          style={{ padding: "7px 14px", width: "auto", height: 36 }}
          disabled={create.isPending}
          onClick={() => create.mutate()}
        >
          Create group
        </button>
      </div>
      {err && <p style={{ color: "var(--neg)", fontSize: 12.5, margin: "8px 0 0" }}>{err}</p>}
    </div>
  );
}

export function CategoriesPage() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<Tab>("unmapped");
  const [search, setSearch] = useState("");

  const { data: unmapped = [], isLoading: loadingUnmapped } = useQuery({
    queryKey: catKeys.unmapped,
    queryFn: getUnmappedCategories,
  });

  const { data: groups = [], isLoading: loadingGroups } = useQuery({
    queryKey: catKeys.groups,
    queryFn: getCategoryGroups,
  });

  const refresh = () => invalidateAll(qc);

  const filteredUnmapped = unmapped.filter((t) =>
    t.toLowerCase().includes(search.toLowerCase())
  );

  const filteredGroups = groups.filter((g) =>
    g.name.toLowerCase().includes(search.toLowerCase()) ||
    g.mappings.some((m) => m.raw_category.toLowerCase().includes(search.toLowerCase()))
  );

  return (
    <div className="content fade-in" style={{ maxWidth: 760 }}>
      <div className="page-head">
        <div>
          <h1 className="page-title">Categories</h1>
          <p className="page-sub">
            Map transaction labels to high-level groups for future dashboards.
          </p>
        </div>
        <div className="seg">
          <button className={tab === "unmapped" ? "on" : ""} onClick={() => setTab("unmapped")}>
            Needs mapping
          </button>
          <button className={tab === "groups" ? "on" : ""} onClick={() => setTab("groups")}>
            Groups
          </button>
        </div>
      </div>

      <div style={{ marginBottom: 16 }}>
        <input
          className="input"
          style={{ width: "100%", maxWidth: 360, padding: "8px 12px" }}
          placeholder="Search category text or group…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>

      {tab === "unmapped" ? (
        <div className="card card-pad">
          <h3 className="card-h" style={{ marginBottom: 4 }}>Unmapped category text</h3>
          <p className="muted" style={{ fontSize: 12.5, margin: "0 0 16px" }}>
            These labels appear in your transactions but are not assigned to any group yet.
          </p>

          {loadingUnmapped || loadingGroups ? (
            <p className="muted" style={{ fontSize: 13 }}>Loading…</p>
          ) : filteredUnmapped.length === 0 ? (
            <>
              <p className="muted" style={{ fontSize: 13 }}>
                {unmapped.length === 0
                  ? "All category text has at least one group. Use custom groups for optional overlap."
                  : "No matches."}
              </p>
              {unmapped.length === 0 && (
                <CustomGroupCard
                  onCreated={() => {
                    refresh();
                    setTab("groups");
                  }}
                />
              )}
            </>
          ) : (
            filteredUnmapped.map((text) => (
              <AssignRow key={text} text={text} groups={groups} onDone={refresh} />
            ))
          )}
        </div>
      ) : (
        <>
          {loadingGroups ? (
            <p className="muted" style={{ fontSize: 13 }}>Loading…</p>
          ) : filteredGroups.length === 0 ? (
            <div className="card card-pad">
              <p className="muted" style={{ fontSize: 13, margin: 0 }}>
                {groups.length === 0
                  ? "No groups yet. Finish primary mapping, then create a custom group from Needs mapping."
                  : "No matches."}
              </p>
            </div>
          ) : (
            filteredGroups.map((g) => (
              <GroupCard key={g.id} group={g} onChanged={refresh} />
            ))
          )}
        </>
      )}
    </div>
  );
}
