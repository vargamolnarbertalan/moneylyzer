# Visual upgrades mock (2026-12-06)

Open `index.html` with `file://`. It's a decision mock: it carries its own copy of the tokens (from
`frontend/src/styles.css`, 1.7.0) and imports nothing from `src/`.

## Scope

**In:** the five requests of 2026-12-06:
1. The full-detail warning moves into a popover.
2. The starters are separated from the action buttons.
3. One "Conversation starters" button with a popover replaces "More questions".
4. Spacing under the gold price note.
5. iPhone status-bar and toolbar colours.

**Out:** the light theme (the same tokens swap; to be checked once the variant is chosen), the AI answer
rendering (the markdown table in the screenshot shows as plain text, which is a separate issue worth its own
ticket), and the other AI analyst controls.

## Where the mock departs from the app

- The icons are inline SVG copies of the lucide paths the app already uses.
- The popovers are plain show/hide boxes. The app version reuses Radix Popover, as `Explain.tsx` does, so it
  gets focus handling, Esc and outside-tap for free.

## Open questions

These are the same as the table at the end of `index.html`:
- A or B for #3.
- If B, which three starters stay inline.
- Whether the green "relative figures" pill also opens a popover.
- A or B for #5. It can only be judged on a real iPhone, because Safari's bars don't exist in a desktop or
  headless browser.
