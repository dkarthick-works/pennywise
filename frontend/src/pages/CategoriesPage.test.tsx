import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AxiosHeaders } from "axios";
import { afterEach, expect, it, vi } from "vitest";
import * as ledger from "../api/ledger";
import type { CategoryGroup } from "../types";
import { CategoriesPage } from "./CategoriesPage";

vi.mock("../api/ledger", async (importActual) => ({
  ...await importActual<typeof import("../api/ledger")>(),
  getUnmappedCategories: vi.fn(),
  getCategoryGroups: vi.fn(),
  getTransactionCategoryTexts: vi.fn(),
  createCategoryMapping: vi.fn(),
  deleteCategoryMapping: vi.fn(),
}));

afterEach(() => vi.restoreAllMocks());

it("keeps the search and remaining suggestions available between label additions", async () => {
  const group: CategoryGroup = { id: "reserves", name: "Reserve Spends", mappings: [] };
  const labels = ["From Savings", "From Emergency Fund"];
  vi.mocked(ledger.getUnmappedCategories).mockResolvedValue([]);
  vi.mocked(ledger.getCategoryGroups).mockImplementation(async () => [
    { ...group, mappings: [...group.mappings] },
  ]);
  const refreshSearch = new Promise<string[]>((resolve) => {
    // Hold the search refresh until both clicks have saved, as on a slow connection.
    vi.mocked(ledger.createCategoryMapping).mockImplementation(async ({ raw_category }) => {
      const mapping = { id: raw_category, raw_category, group_id: group.id };
      group.mappings.push(mapping);
      if (group.mappings.length === labels.length) resolve([]);
      return mapping;
    });
  });
  vi.mocked(ledger.getTransactionCategoryTexts)
    .mockResolvedValueOnce(labels)
    .mockReturnValue(refreshSearch);

  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const user = userEvent.setup();
  render(<QueryClientProvider client={client}><CategoriesPage /></QueryClientProvider>);
  await user.click(screen.getByRole("button", { name: "Groups" }));
  const search = await screen.findByPlaceholderText("Search transaction text to add…");
  await user.type(search, "From ");
  await user.click(await screen.findByRole("button", { name: labels[0] }));

  await waitFor(() => {
    expect(screen.queryByRole("button", { name: labels[0] })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: labels[1] })).toBeEnabled();
    expect(search).toHaveValue("From ");
  });
  await user.click(screen.getByRole("button", { name: labels[1] }));

  expect(await screen.findByText("No available transaction text found.")).toBeInTheDocument();
  expect(search).toHaveValue("From ");
  for (const label of labels) {
    expect(await screen.findByText(label)).toBeInTheDocument();
    expect(ledger.createCategoryMapping).toHaveBeenCalledWith({ raw_category: label, group_id: group.id });
  }
});

it("removes a label without confirmation and returns it to the current search", async () => {
  const label = "From Savings";
  const mapping = { id: "savings", raw_category: label };
  const group: CategoryGroup = { id: "reserves", name: "Reserve Spends", mappings: [mapping] };
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  vi.mocked(ledger.getUnmappedCategories).mockResolvedValue([]);
  vi.mocked(ledger.getCategoryGroups).mockImplementation(async () => [{ ...group }]);
  vi.mocked(ledger.getTransactionCategoryTexts).mockImplementation(async () =>
    group.mappings.length ? [] : [label],
  );
  vi.mocked(ledger.deleteCategoryMapping).mockImplementation(async () => {
    group.mappings = [];
    return { data: null, status: 204, statusText: "No Content", headers: {}, config: { headers: new AxiosHeaders() } };
  });

  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const user = userEvent.setup();
  render(<QueryClientProvider client={client}><CategoriesPage /></QueryClientProvider>);
  await user.click(screen.getByRole("button", { name: "Groups" }));
  const search = await screen.findByPlaceholderText("Search transaction text to add…");
  await user.type(search, "From ");
  expect(await screen.findByText("No available transaction text found.")).toBeInTheDocument();

  const removeButton = { name: `Remove ${label} from ${group.name}` };
  await user.click(screen.getByRole("button", removeButton));

  expect(confirm).not.toHaveBeenCalled();
  expect(ledger.deleteCategoryMapping).toHaveBeenCalledWith(mapping.id);
  expect(await screen.findByRole("button", { name: label })).toBeEnabled();
  expect(screen.queryByRole("button", removeButton)).not.toBeInTheDocument();
  expect(search).toHaveValue("From ");
});
