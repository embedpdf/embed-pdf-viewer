---
'@embedpdf/plugin-actions': minor
---

A website that a button, a bookmark or a script in a PDF opens goes to the `openUri` you give the viewer, also without `useActionsUiAdapter()`. An `openUri` in your own UI adapter still goes first, for its document; it is marked as deprecated in favor of the viewer's.

- Your handlers win over the browser's, whichever was installed last. In the ready-made viewer, an `alert` you set with `setUiAdapter()` was gone after a switch to another tab and back.
- A handler your adapter leaves out keeps the browser's way, so `setUiAdapter({ alert })` no longer turns websites off.
- An adapter you install with `setUiAdapter()` gets only addresses that are safe to open: `http`, `https`, `mailto` and `tel`.
- An action with an address that may not open has the status `'blocked'` in its result, with a `blocked` diagnostic. It was `'executed'`.
