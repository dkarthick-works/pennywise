import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EventsPage } from "./EventsPage";
import { listEvents } from "../api/events";
import { eventFixture } from "../test/eventFixture";
vi.mock("../api/events", async original => ({ ...await original<typeof import("../api/events")>(), listEvents: vi.fn() }));
function mount() { const qc = new QueryClient({ defaultOptions: { queries: { retry: false, retryDelay: 0 } } }); return render(<QueryClientProvider client={qc}><MemoryRouter initialEntries={["/events"]}><EventsPage /></MemoryRouter></QueryClientProvider>); }
beforeEach(() => vi.clearAllMocks());
describe("Events list", () => {
  it("shows empty state and separate create navigation", async () => {
    vi.mocked(listEvents).mockResolvedValue({ events: [], limit: 50, offset: 0, has_more: false }); mount();
    expect(await screen.findByText(/No events yet/)).toBeInTheDocument(); expect(screen.getByRole("link", { name: /Create your first/ })).toHaveAttribute("href", "/events/new");
  });
  it("renders server summaries, links, status filter, and next page", async () => {
    vi.mocked(listEvents).mockResolvedValue({ events: [eventFixture()], limit: 50, offset: 0, has_more: true }); mount();
    expect(await screen.findByRole("link", { name: "Car service" })).toHaveAttribute("href", "/events/event-1");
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
    vi.mocked(listEvents).mockResolvedValue({ events: [eventFixture({ converted_transaction_id: "txn-1" })], limit: 50, offset: 0, has_more: false });
    mount();
    expect(await screen.findByText("In transactions")).toBeInTheDocument();
  });
});
