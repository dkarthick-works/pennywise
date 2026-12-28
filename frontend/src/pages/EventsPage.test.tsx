import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EventsPage } from "./EventsPage";
import { listEvents } from "../api/events";
import { eventFixture } from "../test/eventFixture";
vi.mock("../api/events", async original => ({ ...await original<typeof import("../api/events")>(), listEvents: vi.fn() }));
function mount(path = "/events") { const qc = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } }); return render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={[path]}><EventsPage /></MemoryRouter></QueryClientProvider>); }
beforeEach(() => vi.clearAllMocks());
describe("Events list", () => {
  it("defaults to in-progress events and lets users see all events from the empty state", async () => {
    vi.mocked(listEvents).mockResolvedValue({ events: [], limit: 50, offset: 0, has_more: false }); mount();
    expect(await screen.findByRole("heading", { name: "No in progress events" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "In progress" })).toHaveAttribute("aria-pressed", "true");
    expect(listEvents).toHaveBeenLastCalledWith({ status: "in_progress", limit: 50, offset: 0 }, expect.any(AbortSignal));
    fireEvent.click(screen.getByRole("button", { name: "Show all events" }));
    expect(await screen.findByRole("heading", { name: "No events yet" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Create your first/ })).toHaveAttribute("href", "/events/new");
    expect(listEvents).toHaveBeenLastCalledWith({ status: undefined, limit: 50, offset: 0 }, expect.any(AbortSignal));
  });
  it("renders server summaries, links, status filter, and next page", async () => {
    vi.mocked(listEvents).mockResolvedValue({ events: [eventFixture()], limit: 50, offset: 0, has_more: true }); mount("/events?status=all");
    expect(await screen.findByRole("link", { name: "Car service" })).toHaveAttribute("href", "/events/event-1");
    expect(screen.getByRole("link", { name: "Record costs" })).toHaveAttribute("href", "/events/event-1/edit?focus=costs");
    expect(screen.queryByText(/under budget/i)).not.toBeInTheDocument();
    expect(screen.getByText("Date not set · 0 of 1 cost recorded")).toBeInTheDocument();
    expect(screen.getByText("₹8,000.25 expected")).toBeInTheDocument();
    expect(screen.getAllByText("Planned")).toHaveLength(2); // filter + status chip
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByText("Page 2");
    expect(listEvents).toHaveBeenCalledWith({ status: undefined, limit: 50, offset: 50 }, expect.any(AbortSignal));
    fireEvent.click(screen.getByRole("button", { name: "Planned" })); await screen.findByText("Page 1");
    expect(screen.getByRole("button", { name: "Planned" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getAllByText("Planned")).toHaveLength(1); // the filter already says it
    expect(listEvents).toHaveBeenCalledWith({ status: "planned", limit: 50, offset: 0 }, expect.any(AbortSignal));
  });
  it("never presents a partial estimate as the budget, and compares only complete totals", async () => {
    const summary = eventFixture().summary;
    vi.mocked(listEvents).mockResolvedValue({ events: [
      eventFixture({ summary: { ...summary, item_count: 2, actual_total: 500, missing_expected_count: 1, budget_complete: false } }),
      eventFixture({ id: "event-2", summary: { ...summary, actual_total: 9000.25, missing_actual_count: 0, actuals_complete: true } }),
    ], limit: 50, offset: 0, has_more: false });
    mount("/events?status=all");
    expect(await screen.findByText(/of ₹8,000.25 estimated so far/)).toBeInTheDocument();
    expect(screen.getByText(/₹1,000 over budget/)).toBeInTheDocument();
    expect(screen.getAllByRole("progressbar")).toHaveLength(1);
  });
  it("marks converted events as already added to transactions", async () => {
    vi.mocked(listEvents).mockResolvedValue({ events: [eventFixture({ converted_at: "2026-09-10T00:00:00Z" }), eventFixture({ id: "event-2", converted_transaction_id: "txn-1" })], limit: 50, offset: 0, has_more: false });
    mount("/events?status=completed");
    expect(await screen.findAllByText("In transactions")).toHaveLength(2);
  });
});
