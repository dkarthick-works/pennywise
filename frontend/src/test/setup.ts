import "@testing-library/jest-dom/vitest";
import { afterEach } from "vitest";
import { cleanup } from "@testing-library/react";

// jsdom has no modal dialogs or form-associated custom element values.
HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
HTMLDialogElement.prototype.close ??= function () { this.open = false; };
ElementInternals.prototype.setFormValue ??= () => {};

afterEach(() => {
  cleanup();
});
