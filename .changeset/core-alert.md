---
'@embedpdf/core': minor
---

The viewer has a setting for the messages of a document, `alert`: a function that gets the message and `{ documentId, title }` in place of the browser's alert. `kernel.updateSettings({ alert })` changes it while the viewer runs, and `null` is the viewer's own way again.

`PlatformToken` has `alert(message, { title })`, for a plugin that shows a message of the document's. A kernel you create yourself shows messages with `platform: browserPlatform()` from `@embedpdf/web`: without a `platform` and without an `alert`, none shows. An event has `hasListeners()`, for a plugin that does something only when someone listens.
