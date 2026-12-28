import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The scales in DESIGN.md. Read from disk because Vitest blanks CSS imports.
// quick-date.js is not covered: index.css overrides its base styles.
const files = Object.fromEntries(readdirSync("src", { recursive: true, encoding: "utf8" })
  .filter(f => /\.(css|tsx)$/.test(f) && !f.includes(".test."))
  .map(f => [f, readFileSync(`src/${f}`, "utf8")]));
const rules: [string, RegExp, string[]][] = [
  ["font size", /(?:font-size|fontSize): ?([\d.]+)/g, ["12", "13", "14.5", "16", "22", "28"]],
  ["font weight", /(?:font-weight|fontWeight): ?(\d+)/g, ["400", "600", "700"]],
  ["icon size", /<(?:[\w.]*[Ii]con\w*)\s+size=\{([\d.]+)\}/g, ["14", "16", "18"]],
];

describe("design scale", () => {
  it.each(rules)("uses only the allowed values for %s", (_, pattern, allowed) => {
    const found = Object.entries(files).flatMap(([file, text]) => [...text.matchAll(pattern)].map(m => ({ file, value: m[1] })));
    expect(found.length).toBeGreaterThan(20);
    expect(found.filter(f => !allowed.includes(f.value))).toEqual([]);
  });
});
