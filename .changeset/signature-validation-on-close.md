---
'@embedpdf/plugin-signature': patch
---

A document closed while its signatures are being checked no longer reports an error. Before, closing a document moments after `sign()`, or after an edit to a signed document, made the kernel report `a state update after the instance closed … dropped`, and a close while the engine was still reading the signatures logged `[signature] validation failed`. A check that ends after the close now publishes nothing: no verdicts and no `onValidated`.

- **`validate()` and `validateField()` reject `instance-closed` the moment the document closes**, without waiting for what their check is waiting for, such as the trust anchors. Before, they waited for it, then resolved and wrote their verdicts into the closed document. Once a call has published its verdicts it resolves, even when an `onValidated` listener closes the document.
- **No `onValidated` after the close starts.** A store subscriber that closes the document as the verdicts land no longer hears an `onValidated` for them.
- **The newer of two overlapping checks wins.** The plugin checks again by itself after the signatures load and after an edit; when a new check starts while one is running, the older one is cancelled. Before, whichever ended last was kept, which could be the older one.
- **`validateField()` resolves its own check's verdict.** Before, it read the field's verdict from the last published verdicts, so a check the plugin started by itself, ending at the same moment, could answer in its place: with the working copy's verdict when `until: 'persisted'` was asked for.
