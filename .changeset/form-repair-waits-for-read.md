---
'@embedpdf/plugin-form': minor
---

`repair()` waits for the form read. On success `list()` shows the repaired fields and `onResynced` has fired. The host lens gains `whenSynced()` to wait for reads already in progress. A failed read preserves the repair counts. Check `getStatus()` for `'error'` and retry with `refresh()`.
