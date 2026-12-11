---
'@embedpdf/web': patch
---

Ctrl/Cmd+C on selected text no longer logs `NotAllowedError: Clipboard write is not allowed` in Firefox. With no DOM selection on the page, `wireSelectionClipboard()` copies on the key through the async Clipboard API. Firefox also dispatches a `copy` event for that key, which the wiring answers with the text, and then refuses the async write. The text was copied, but the refusal surfaced as an unhandled rejection on every copy. A refused write is now ignored when the `copy` event delivered the text; any other failure surfaces as before. `<SelectionClipboard>` in React, Vue, Svelte and Angular gets the fix through this package.
