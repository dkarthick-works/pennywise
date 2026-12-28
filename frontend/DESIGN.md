# Pennywise design rules

Tokens live in `src/index.css`. Type, icons and colour apply everywhere. `/events` is the reference
page for space and borders; older pages should move over when they are next edited.

## Space
- Use `--s-1` to `--s-5` (4, 8, 12, 16, 24px) for gaps and margins. No other values.
- 4–8 joins things that belong together, 12–16 separates parts, 24 separates sections.
- Surfaces pad sideways by `--pad-x`, so every surface shares one left edge.

## Borders
- A border is a surface edge, a control edge, or the hairline between two rows. Nothing else.
- Never put a bordered box inside a bordered box to group text. Use space.
- Repeating items are rows in one `.card`, split by one hairline, not a card each.

## Shape
- `--r-lg` surfaces, `--r-md` buttons, inputs and segmented controls. Chips and bars are pills.
- Controls that share a line are `--control-h` tall.

## Type
- Sizes: 12 captions, 13 supporting text, 14.5 body and controls, 16 titles inside a page, 22 and 28 page titles and headline amounts.
- Weights: 400, 600, 700. No others are loaded.
- One typeface (Hanken Grotesk); Sora is only for the wordmark. Amounts use `.num` for aligned digits, never monospace.

## Icons
- Sizes: 14 in chips and beside captions, 16 in buttons, 18 in navigation and on their own.
- Use `components/ui/Icons.tsx`, not typed "+" or "←".

`src/designScale.test.ts` fails on any other font size, weight or icon size.

## Colour
- White text or icons sit on `--accent-strong` (5.6:1), not `--accent` (4.0:1). `--accent` is for bars, focus and selection.

## Don't make me think
- Say each thing once. A row shows its status only when the filter doesn't already.
- Rows open; buttons act. The whole row is the link, and its one button sits above it.
- Show quantity as quantity: a `.bar` next to "₹33,700 of ₹2,03,500", not three labelled stats.
- One filled button per page.
- Never show a partial estimate as a full budget.

## Reuse first
`.seg` (choose one view; mark the choice with `aria-pressed`), `.bar`, `.chip`, `.btn`, `.card`.
