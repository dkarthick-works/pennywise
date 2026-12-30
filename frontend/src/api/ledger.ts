// All Pennywise API calls. Every function returns the unwrapped data so callers
// can pass them directly into React Query queryFn / mutationFn.

import axios from "axios";
import client from "./client";
import { parseContentDisposition } from "../lib/export";
import { idempotencyHeaders } from "../lib/idempotency";
import type {
  Transaction,
  TransactionSearchResponse,
  Settings,
  Budgets,
  MonthlyBudget,
  Templates,
  Profile,
  MonthState,
  OpenMonthResponse,
  Insights,
  DashboardMonthly,
  CreditUsageSummary,
  CreditTransactionsResponse,
  CreditTransactionView,
  CategoryGroupSpend,
  CategoryGroupTransactions,
  GroupSpendHistoryResponse,
  CategoryGroup,
  CategoryMapping,
  ImportRowPayload,
  ImportResult,
  ParseTransactionsRequest,
  ParseTransactionsResponse,
  TransactionNameSuggestionSection,
  TransactionNameSuggestionsResponse,
} from "../types";

// ─── Profile ─────────────────────────────────────────────────────────────

export const getProfile = () =>
  client.get<Profile>("/api/profile").then((r) => r.data);

export const updateProfile = (body: { display_name: string; email: string }) =>
  client.put<Profile>("/api/profile", body).then((r) => r.data);

// ─── Settings ─────────────────────────────────────────────────────────────

export const getSettings = () =>
  client.get<Settings>("/api/settings").then((r) => r.data);

export const budgetKeys = {
  all: ["budgets"] as const,
  month: (month: string) => ["budgets", month] as const,
};

export const getMonthlyBudget = (month: string) =>
  client.get<MonthlyBudget>(`/api/budgets/${month}`).then((r) => r.data);

export const putMonthlyBudget = (month: string, budgets: Budgets) =>
  client
    .put<MonthlyBudget>(`/api/budgets/${month}`, {
      essential: budgets.essential,
      flexible: budgets.flexible,
      daily: budgets.daily,
    })
    .then((r) => r.data);

export const updatePreferences = (body: { currency: string; theme: string }) =>
  client.put<Settings>("/api/settings/preferences", body).then((r) => r.data);

// Set (1..31) or clear (null) the credit card statement closing day. Dedicated
// endpoint so a currency/theme save never touches this and vice versa.
export const updateCreditStatementDay = (day: number | null) =>
  client
    .put<Settings>("/api/settings/credit-billing-cycle", { credit_statement_day: day })
    .then((r) => r.data);

// Set (positive amount) or clear (null) the credit spending threshold. Dedicated
// endpoint so an unrelated settings save never touches this and vice versa.
export const updateCreditSpendingThreshold = (value: number | null) =>
  client
    .put<Settings>("/api/settings/credit-spending-threshold", { credit_spending_threshold: value })
    .then((r) => r.data);

// ─── Templates ────────────────────────────────────────────────────────────

export const getTemplates = () =>
  client.get<Templates>("/api/templates").then((r) => r.data);

export const putTemplates = (section: "essential", labels: string[]) =>
  client.put<Templates>(`/api/templates/${section}`, { labels }).then((r) => r.data);

// ─── Transactions ─────────────────────────────────────────────────────────

export const getTxnsByMonth = (month: string) =>
  client.get<Transaction[]>("/api/transactions", { params: { month } }).then((r) => r.data);

export const getTxnsByYear = (year: string) =>
  client.get<Transaction[]>("/api/transactions", { params: { year } }).then((r) => r.data);

export async function exportTransactions(
  from: string,
  to: string
): Promise<{ blob: Blob; filename: string }> {
  try {
    const r = await client.get<Blob>("/api/transactions/export", {
      params: { from, to },
      responseType: "blob",
    });
    return {
      blob: r.data,
      filename:
        parseContentDisposition(r.headers["content-disposition"]) ??
        `pennywise-transactions-${from}_${to}.csv`,
    };
  } catch (e) {
    if (axios.isAxiosError(e) && e.response?.data instanceof Blob) {
      const text = await e.response.data.text();
      let message = "Export failed";
      try {
        const body = JSON.parse(text) as { error?: string };
        message = body.error ?? message;
      } catch {
        // The backend normally returns JSON errors, but keep the UI readable if not.
      }
      throw new Error(message, { cause: e });
    }
    throw e;
  }
}

export const createTxn = (body: Omit<Transaction, "id" | "settled">, key?: string) =>
  client
    .post<Transaction>("/api/transactions", body, { headers: idempotencyHeaders(key) })
    .then((r) => r.data)
    .catch((e) => {
      if (axios.isAxiosError(e) && e.response?.data && typeof e.response.data === "object") {
        const body = e.response.data as { error?: string };
        throw new Error(body.error ?? "Could not save entry", { cause: e });
      }
      throw e;
    });

export const parseTransactions = (request: ParseTransactionsRequest) =>
  client
    .post<ParseTransactionsResponse>("/api/transactions/parse", request)
    .then((r) => r.data)
    .catch((e) => {
      if (axios.isAxiosError(e) && e.response?.data && typeof e.response.data === "object") {
        const body = e.response.data as { error?: string };
        throw new Error(body.error ?? "Could not generate previews", { cause: e });
      }
      throw e;
    });

export const importTransactions = (rows: ImportRowPayload[], key?: string) =>
  client.post<ImportResult>("/api/transactions/import", { rows }, { headers: idempotencyHeaders(key) }).then((r) => r.data).catch((e) => {
    if (axios.isAxiosError(e) && e.response?.data && typeof e.response.data === "object") {
      const body = e.response.data as { error?: string };
      throw new Error(body.error ?? "Import failed", { cause: e });
    }
    throw e;
  });

export const updateTxn = (id: string, patch: Partial<Omit<Transaction, "id">>) =>
  client.patch<Transaction>(`/api/transactions/${id}`, patch).then((r) => r.data);

export const deleteTxn = (id: string) =>
  client.delete(`/api/transactions/${id}`);

// ─── Open credits picker (settlement cell) ────────────────────────────────

export const getOpenCredits = (section: string, excludeId?: string) =>
  client
    .get<Transaction[]>(`/api/sections/${section}/open-credits`, {
      params: excludeId ? { exclude: excludeId } : {},
    })
    .then((r) => r.data);

// ─── Autocomplete suggestions ─────────────────────────────────────────────

export const getTransactionNameSuggestions = (
  params: {
    section: TransactionNameSuggestionSection;
    q: string;
    limit?: number;
  },
  signal?: AbortSignal
) =>
  client
    .get<TransactionNameSuggestionsResponse>("/api/transaction-names/suggestions", {
      params: {
        section: params.section,
        q: params.q.trim(),
        limit: params.limit ?? 10,
      },
      signal,
    })
    .then((r) => r.data);

// ─── Insights ─────────────────────────────────────────────────────────────

export const getInsights = () =>
  client.get<Insights>("/api/insights").then((r) => r.data);

// ─── Dashboard ─────────────────────────────────────────────────────────────

export const getDashboardMonthly = (month: string) =>
  client.get<DashboardMonthly>("/api/dashboard/monthly", { params: { month } }).then((r) => r.data);

export const getGroupSpend = (month: string): Promise<CategoryGroupSpend[]> =>
  client.get<CategoryGroupSpend[]>("/api/dashboard/group-spend", { params: { month } }).then((r) => r.data);

export const groupSpendHistoryKeys = {
  all: ["dashboard", "group-spend-history"] as const,
  detail: (groupId: string, to: string, months: number) =>
    ["dashboard", "group-spend-history", groupId, to, months] as const,
};

export const getGroupSpendHistory = ({
  to,
  months,
  groupIds,
  signal,
}: {
  to: string;
  months: 3 | 6 | 12;
  groupIds?: string[];
  signal?: AbortSignal;
}) =>
  client
    .get<GroupSpendHistoryResponse>("/api/dashboard/group-spend/history", {
      params: {
        to,
        months,
        group_ids: groupIds?.length ? groupIds.join(",") : undefined,
      },
      signal,
    })
    .then((r) => r.data);

// ─── Credit usage ───────────────────────────────────────────────────────────

// Centralized query keys so cross-month invalidation can target the whole
// credit-usage/detail space with a prefix match.
export const creditUsageKeys = {
  all: ["dashboard", "credit-usage"] as const,
  summary: (month: string) => ["dashboard", "credit-usage", month] as const,
  detailAll: ["dashboard", "credit-transactions"] as const,
  detail: (month: string, view: CreditTransactionView) =>
    ["dashboard", "credit-transactions", month, view] as const,
};

export const getCreditUsage = (month: string) =>
  client
    .get<CreditUsageSummary>("/api/dashboard/credit-usage", { params: { month } })
    .then((r) => r.data);

export const getCreditTransactions = (month: string, view: CreditTransactionView) =>
  client
    .get<CreditTransactionsResponse>("/api/dashboard/credit-transactions", {
      params: { month, view },
    })
    .then((r) => r.data);

export const getCategoryGroupTransactions = (groupId: string, month: string) =>
  client
    .get<CategoryGroupTransactions>(`/api/category-groups/${groupId}/transactions`, { params: { month } })
    .then((r) => r.data);

// ─── Month state ──────────────────────────────────────────────────────────

export const getMonthState = (month: string) =>
  client.get<MonthState>(`/api/months/${month}`).then((r) => r.data);

export const setMonthClosed = (month: string, closed: boolean) =>
  client.put<MonthState>(`/api/months/${month}/closed`, { closed }).then((r) => r.data);

export const openMonth = (month: string) =>
  client.post<OpenMonthResponse>(`/api/months/${month}/open`).then((r) => r.data);

// ─── Category grouping ──────────────────────────────────────────────────────

export const getUnmappedCategories = () =>
  client.get<string[]>("/api/categories/unmapped").then((r) => r.data);

export const getCategoryGroups = () =>
  client.get<CategoryGroup[]>("/api/category-groups").then((r) => r.data);

export const createCategoryGroup = (body: { name: string }) =>
  client.post<CategoryGroup>("/api/category-groups", body).then((r) => r.data);

export const updateCategoryGroup = (id: string, body: { name: string }) =>
  client.patch<CategoryGroup>(`/api/category-groups/${id}`, body).then((r) => r.data);

export const deleteCategoryGroup = (id: string) =>
  client.delete(`/api/category-groups/${id}`);

export const getCategoryMappings = () =>
  client.get<CategoryMapping[]>("/api/category-mappings").then((r) => r.data);

export const getTransactionCategoryTexts = (params: { q?: string; excludeGroupId?: string }) =>
  client
    .get<string[]>("/api/categories/texts", {
      params: { q: params.q, exclude_group_id: params.excludeGroupId },
    })
    .then((r) => r.data);

export const createCategoryMapping = (body: {
  raw_category: string;
  group_id?: string;
  group_name?: string;
}) => client.post<CategoryMapping>("/api/category-mappings", body).then((r) => r.data);

export const deleteCategoryMapping = (id: string) =>
  client.delete(`/api/category-mappings/${id}`);

// Search spans all months; cancellation prevents stale requests.
export const searchTransactions = (q: string, signal?: AbortSignal, cursor?: string) =>
  client
    .get<TransactionSearchResponse>("/api/transactions/search", {
      params: { q, limit: 20, sort: "date_desc", cursor },
      signal,
    })
    .then((r) => r.data);
