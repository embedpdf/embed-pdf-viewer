---
'@embedpdf/core': minor
---

The viewer now waits for promises returned by `clientSync` and `serverSync` before opening a document, and a thrown or rejected setup error fails the open with the option to retry.

Each callback receives a `signal` that aborts on setup failure or cancellation. On normal close, the viewer waits for outstanding sends up to the shared close deadline, then aborts the signal and runs any returned cleanup. A cleanup that arrives after cancellation still runs once.
