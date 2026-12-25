import { expect, it, vi } from "vitest";
import client from "./client";
import { searchTransactions } from "./ledger";

vi.mock("./client", () => ({ default: { get: vi.fn() } }));

it("requests search results newest first on every page", async () => {
  vi.mocked(client.get).mockResolvedValue({ data: {} });
  await searchTransactions("coffee", undefined, "next");
  expect(client.get).toHaveBeenCalledWith("/api/transactions/search", {
    params: { q: "coffee", limit: 20, sort: "date_desc", cursor: "next" },
    signal: undefined,
  });
});
