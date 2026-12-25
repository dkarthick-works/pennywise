import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EventForm } from "./EventForm";
import { EventsApiError } from "../../api/events";
import { eventFixture } from "../../test/eventFixture";
import type { PlannedEventDetail } from "../../api/events";

function mount(event?: PlannedEventDetail, save = vi.fn().mockResolvedValue(eventFixture()), reload = vi.fn().mockResolvedValue(eventFixture({ version: 2 }))) {
  const view = render(<MemoryRouter initialEntries={["/edit"]}><Routes><Route path="/edit" element={<EventForm event={event} onSave={save} onReload={reload} returnPath="/events" />} /><Route path="/events/:id" element={<p>Saved detail</p>} /><Route path="/events" element={<p>Events list</p>} /></Routes></MemoryRouter>);
  return { ...view, save, reload };
}
afterEach(() => vi.restoreAllMocks());
describe("EventForm", () => {
  it("creates a named empty plan with defaults", async () => {
    const { save } = mount(); fireEvent.change(screen.getByLabelText("Event name"), { target: { value: "New plan" } });
    expect(screen.getByText("Notes and settings").closest("details")).not.toHaveAttribute("open");
    fireEvent.click(screen.getByText("Notes and settings"));
    expect(screen.getByRole("checkbox")).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Create event" }));
    await screen.findByText("Saved detail");
    expect(save).toHaveBeenCalledWith({ name: "New plan", note: "", target_date: null, status: "planned", suggestions_enabled: true, items: [] });
  });
  it("saves zero actual distinctly from unknown and retains item ID/version", async () => {
    const event = eventFixture(); event.items[0].date = "2026-09-08";
    const { save } = mount(event);
    fireEvent.change(screen.getByLabelText("Item 1 actual incurred cost"), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "Save event" })); await screen.findByText("Saved detail");
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ version: 1, items: [{ id: "item-1", name: "Service bill", expected_cost: 8000.25, actual_cost: 0, date: "2026-09-08" }] }));
  });
  it("asks for a date once a line has an actual cost", async () => {
    const { save } = mount(eventFixture());
    fireEvent.change(screen.getByLabelText("Item 1 actual incurred cost"), { target: { value: "50" } });
    fireEvent.click(screen.getByRole("button", { name: "Save event" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Add a date for “Service bill”");
    expect(save).not.toHaveBeenCalled();
  });
  it("focuses new items and previews entered costs without treating blanks as zero", () => {
    mount(eventFixture());
    expect(screen.getByText("None entered")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Add cost item" }));
    expect(screen.getByLabelText("Item 1 name")).toHaveValue("Service bill");
    expect(screen.getByLabelText("Item 2 name")).toHaveFocus();
    fireEvent.change(screen.getByLabelText("Item 2 actual incurred cost"), { target: { value: "0" } });
    expect(screen.getByText("Total actual").nextElementSibling).toHaveTextContent("₹01 of 2 entered");
    fireEvent.change(screen.getByLabelText("Item 2 actual incurred cost"), { target: { value: "1.123" } });
    expect(screen.getByText("Check entered costs")).toBeInTheDocument();
  });
  it("reorders retained rows without moving IDs and supports new rows", async () => {
    const event = eventFixture(); event.items.push({ id: "item-2", name: "Second", expected_cost: null, actual_cost: null, date: null, position: 1, transaction_id: null });
    const { save } = mount(event);
    fireEvent.keyDown(screen.getByRole("button", { name: "Reorder item 2" }), { key: "ArrowUp" });
    fireEvent.click(screen.getByRole("button", { name: "Save event" })); await screen.findByText("Saved detail");
    expect(save.mock.calls[0][0].items.map((i: { id: string }) => i.id)).toEqual(["item-2", "item-1"]);
  });
  it("groups costs in lakhs at rest, shows plain digits while editing, and saves numbers", async () => {
    const event = eventFixture(); event.items[0].date = "2026-09-08";
    const { save } = mount(event);
    const actual = screen.getByLabelText("Item 1 actual incurred cost");
    expect(screen.getByLabelText("Item 1 expected cost")).toHaveValue("8,000.25");
    fireEvent.focus(actual);
    fireEvent.change(actual, { target: { value: "2,03,500" } });
    expect(actual).toHaveValue("203500");
    fireEvent.blur(actual);
    expect(actual).toHaveValue("2,03,500");
    fireEvent.click(screen.getByRole("button", { name: "Save event" })); await screen.findByText("Saved detail");
    expect(save.mock.calls[0][0].items[0].actual_cost).toBe(203500);
  });
  it("reorders by dragging the grip and ignores a cancelled drag", () => {
    const event = eventFixture();
    for (const n of [2, 3]) event.items.push({ id: `item-${n}`, name: `Item ${n}`, expected_cost: null, actual_cost: null, date: null, position: n - 1, transaction_id: null });
    mount(event);
    const rows = screen.getAllByRole("group", { name: /^Cost item/ });
    rows.forEach((row, i) => { row.getBoundingClientRect = () => ({ top: i * 50, height: 50 }) as DOMRect; row.scrollIntoView = vi.fn(); });
    const names = () => screen.getAllByLabelText(/^Item \d name$/).map(i => (i as HTMLInputElement).value);
    const grip = screen.getByRole("button", { name: "Reorder item 1" });
    grip.setPointerCapture = vi.fn();
    fireEvent.pointerDown(grip, { button: 0, clientY: 25 });
    fireEvent.pointerMove(grip, { clientY: 140 });
    expect(rows[2]).toHaveClass("drop-after");
    fireEvent.pointerCancel(grip);
    expect(names()).toEqual(["Service bill", "Item 2", "Item 3"]);
    fireEvent.pointerDown(grip, { button: 0, clientY: 25 });
    fireEvent.pointerUp(grip, { clientY: 140 });
    expect(names()).toEqual(["Item 2", "Item 3", "Service bill"]);
  });
  it("keeps draft and original version after a conflict until explicit reload", async () => {
    const save = vi.fn().mockRejectedValue(new EventsApiError("changed", 409));
    const { reload } = mount(eventFixture(), save);
    fireEvent.change(screen.getByLabelText("Event name"), { target: { value: "My unsaved name" } });
    fireEvent.click(screen.getByRole("button", { name: "Save event" }));
    await screen.findByRole("alert"); expect(screen.getByLabelText("Event name")).toHaveValue("My unsaved name");
    expect(screen.getByRole("button", { name: "Save event" })).toBeDisabled();
    vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "Discard draft and reload" }));
    await waitFor(() => expect(screen.getByLabelText("Event name")).toHaveValue("Car service"));
    expect(reload).toHaveBeenCalledOnce(); expect(screen.getByRole("button", { name: "Save event" })).not.toBeDisabled();
  });
  it("ignores changed query props while editing", () => {
    const save = vi.fn();
    const props = { onSave: save, returnPath: "/events" };
    const view = render(<MemoryRouter><EventForm {...props} event={eventFixture()} /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText("Event name"), { target: { value: "Draft" } });
    view.rerender(<MemoryRouter><EventForm {...props} event={eventFixture({ name: "Remote", version: 9 })} /></MemoryRouter>);
    expect(screen.getByLabelText("Event name")).toHaveValue("Draft");
  });
  it("guards sidebar exits and cancellation with a dirty draft", () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false); mount();
    fireEvent.change(screen.getByLabelText("Event name"), { target: { value: "Draft" } });
    expect(window.dispatchEvent(new Event("events:before-navigate", { cancelable: true }))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByLabelText("Event name")).toHaveValue("Draft"); expect(confirm).toHaveBeenCalledTimes(2);
  });
  it("displays backend completion errors without changing the chosen status", async () => {
    mount(eventFixture(), vi.fn().mockRejectedValue(new EventsApiError("completed events require actual cost for every item", 400)));
    fireEvent.change(screen.getByLabelText("Status"), { target: { value: "completed" } });
    fireEvent.click(screen.getByRole("button", { name: "Save event" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("require actual cost");
    expect(screen.getByLabelText("Status")).toHaveValue("completed");
  });
});
