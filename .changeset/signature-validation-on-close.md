---
'@embedpdf/plugin-signature': patch
---

A document closed while its signatures are being checked no longer reports an error. Before, closing a document moments after `sign()`, or after an edit to a signed document, made the kernel report `a state update after the instance closed … dropped`, and a close while the engine was still reading the signatures logged `[signature] validation failed`. A check that ends after the close now publishes nothing: no verdicts and no `onValidated`.

- **`validate()` and `validateField()` reject `instance-closed`** when the document closes before their check ends. Before, they resolved and wrote their verdicts into the closed document.
- **The newer of two overlapping checks wins.** The plugin checks again by itself after the signatures load and after an edit; when a new check starts while one is running, the older one is cancelled. Before, whichever ended last was kept, which could be the older one.
- **Calls of `validate()` and `validateField()` run one at a time, in call order.** Each resolves with its own verdicts, publishes them and fires `onValidated`, and only its caller's `signal` cancels it: a check the plugin starts by itself never does.
