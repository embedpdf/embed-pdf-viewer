---
'@embedpdf/core': minor
---

The viewer now waits for promises returned by `clientSync` and `serverSync` before opening a document, and a thrown or rejected setup error fails the open with the option to retry.

**Upgrading from 3.8.0** — The callback return type is unchanged, but the viewer previously opened immediately and reported connection failures separately. Await only initial setup and history. Waiting for `documents.onOpened`, document plugins or a continuous message loop will leave the tab loading. To open immediately, register outgoing handlers synchronously and handle background errors in your app.

Each callback receives a `signal` that aborts on setup failure or cancellation. On normal close, the viewer waits for outstanding sends up to the shared close deadline, then aborts the signal and runs any returned cleanup. A cleanup that arrives after cancellation still runs once.
