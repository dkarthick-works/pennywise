import { useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DateField } from "./DateField";
import type { QuickDateElement } from "./quick-date.js";

// Fixed "today": Friday 25 Dec 2026
beforeEach(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(2026, 11, 25, 9)); });
afterEach(() => { vi.useRealTimers(); });

const onChange = vi.fn();
beforeEach(() => onChange.mockClear());

function Field({ initial = "", ...props }: { initial?: string; bias?: "past" | "future"; optional?: boolean }) {
  const [value, setValue] = useState(initial);
  return <DateField label="When" value={value} onChange={(v) => { onChange(v); setValue(v); }} {...props} />;
}
const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const open = () => { click(/^When /); return screen.getByRole<HTMLInputElement>("textbox", { name: "When" }); };
const type = (box: HTMLElement, value: string) => fireEvent.input(box, { target: { value } });
const enter = (box: HTMLElement) => fireEvent.keyDown(box, { key: "Enter" });
const picker = () => document.querySelector<QuickDateElement>("quick-date")!;

describe("quick-date", () => {
  it("prefills today with default=today and fires no change", () => {
    const el = document.createElement("quick-date") as QuickDateElement;
    el.setAttribute("bias", "past");
    el.setAttribute("default", "today");
    el.addEventListener("change", onChange);
    document.body.append(el);
    expect(el.value).toBe("2026-12-25");
    el.value = "2026-12-01";
    el.value = "";
    expect(el.text).toBe("");
    expect(onChange).not.toHaveBeenCalled();
    el.remove();
  });

  it("keeps bad text on blur, tidies good text, steps, and warns on the wrong side", () => {
    render(<Field />);
    const box = open();
    click("One day later");
    expect(picker().value).toBe("2026-12-26"); // + on an empty field gives tomorrow
    fireEvent.keyDown(box, { key: "ArrowUp" });
    fireEvent.keyDown(box, { key: "ArrowUp", shiftKey: true });
    expect(picker().value).toBe("2027-01-03");
    fireEvent.keyDown(box, { key: "ArrowDown" });
    fireEvent.keyDown(box, { key: "ArrowDown", shiftKey: true });
    expect(picker().value).toBe("2026-12-26");
    type(box, "+3");
    expect(screen.getByText(/Check this: it is in the future/)).toBeInTheDocument();
    fireEvent.blur(box);
    expect(box).toHaveValue("Mon, 28 Dec 2026");
    type(box, "zzz");
    fireEvent.blur(box);
    expect(box).toHaveValue("zzz");
    expect(picker().value).toBe("");
    expect(screen.getByText(/Not a date yet/)).toBeInTheDocument();
  });
});

describe("DateField", () => {
  it("shows a plain box until opened, then saves once on Enter without submitting the form", () => {
    const submit = vi.fn((e: React.FormEvent) => e.preventDefault());
    render(<form onSubmit={submit}><Field initial="2026-12-20" /></form>);
    expect(picker()).toBeNull();
    const box = open();
    expect(box).toHaveValue("Sun, 20 Dec 2026");
    type(box, "2");
    type(box, "24");
    expect(onChange).not.toHaveBeenCalled();
    expect(enter(box)).toBe(false); // default prevented
    expect(onChange.mock.calls).toEqual([["2026-12-24"]]);
    expect(picker()).toBeNull();
    expect(screen.getByRole("button", { name: /^When Thu, 24 Dec 2026/ })).toBeInTheDocument();
    expect(submit).not.toHaveBeenCalled();
  });

  it("saves in one tap: suggestion, other reading, calendar day", () => {
    render(<Field bias="future" />);
    open(); click("Tomorrow");
    type(open(), "5/6"); click("Or Thu, 6 May 2027?");
    open(); click("Open calendar"); click("10");
    expect(onChange.mock.calls).toEqual([["2026-12-26"], ["2027-05-06"], ["2027-05-10"]]);
  });

  it("never saves bad text or a cancelled edit", () => {
    render(<Field initial="2026-12-20" optional />);
    const box = open();
    type(box, "zzz");
    click("Done");
    enter(box);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    type(box, "24");
    act(() => { screen.getByRole("dialog").dispatchEvent(new Event("cancel", { cancelable: true })); });
    expect(picker()).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("clears only optional dates", () => {
    const { unmount } = render(<Field initial="2026-12-20" />);
    type(open(), "");
    click("Done");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Clear date" })).not.toBeInTheDocument();
    expect(onChange).not.toHaveBeenCalled();
    unmount();
    render(<Field initial="2026-12-20" optional />);
    open(); click("Clear date");
    expect(onChange.mock.calls).toEqual([[""]]);
    expect(screen.getByText("Choose date")).toBeInTheDocument();
  });

  it("keeps Escape from reaching dialogs behind it", () => {
    const outer = vi.fn();
    window.addEventListener("keydown", outer);
    render(<Field />);
    const box = open();
    click("Open calendar");
    fireEvent.keyDown(screen.getByRole("button", { name: "Next month" }), { key: "Escape" });
    expect(screen.getByRole("button", { name: "Open calendar" })).toHaveAttribute("aria-expanded", "false");
    fireEvent.keyDown(box, { key: "Escape" });
    expect(outer).not.toHaveBeenCalled();
    window.removeEventListener("keydown", outer);
  });
});
