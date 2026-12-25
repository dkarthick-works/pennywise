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
    expect(screen.getByText("Date not set")).toBeInTheDocument();
    expect(screen.queryByText(/under budget/i)).not.toBeInTheDocument();
    expect(screen.getByText("0/1 actuals entered")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByText("Page 2");
    expect(listEvents).toHaveBeenCalledWith({ status: undefined, limit: 50, offset: 50 }, expect.any(AbortSignal));
    fireEvent.click(screen.getByRole("button", { name: "Planned" })); await screen.findByText("Page 1");
    expect(screen.getByRole("button", { name: "Planned" })).toHaveAttribute("aria-pressed", "true");
    expect(listEvents).toHaveBeenCalledWith({ status: "planned", limit: 50, offset: 0 }, expect.any(AbortSignal));
  });
  it("marks converted events as already added to transactions", async () => {
    vi.mocked(listEvents).mockResolvedValue({ events: [eventFixture({ converted_at: "2026-09-10T00:00:00Z" }), eventFixture({ id: "event-2", converted_transaction_id: "txn-1" })], limit: 50, offset: 0, has_more: false });
    mount("/events?status=completed");
    expect(await screen.findAllByText("In transactions")).toHaveLength(2);
  });
});
