---
'@embedpdf/core': minor
---

Keep a document loading until its initial annotation changes have been applied. Return `{ ready, cleanup }` synchronously from a `clientSync` or `serverSync` callback. The viewer waits for `ready` before creating document plugins and announcing the open. Rejecting it fails the open. The callback also receives a `signal` that aborts when the connection ends.

Returning a cleanup function or a promise of one still lets the document open immediately.
