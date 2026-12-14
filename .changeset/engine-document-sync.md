---
'@embedpdf/engine': minor
---

Add local annotation synchronization with `sync: 'client'` for peers and save-and-load apps or `sync: 'server'` for edits confirmed by a server. An edit and its sync records commit together even before the first listener subscribes. Omit `sync` or pass `null` to skip tracking and reopen to change the order. JavaScript calls made with tracking disabled or with the wrong order report `sync-disabled` or `wrong-sync-order` respectively.

In client order, `onChange` delivers local writes requested after subscription. In server order, use `onPending`, `pending()` and `answer()` to deliver and settle submissions. The confirmed snapshot excludes pending edits. Persist outstanding submissions before closing to retry them after a restart. Both orders support `apply`, `snapshot`, `keyOf` and `refOf`. Remote changes create no local undo entry.

Server writers need annotation read, modify, import and download rights. A full queue refuses new edits with reason `pending-full`. Page layout changes, flattening and applied redactions pause exchange until save and reopen. A completed signature starts over on the signed file. Settle pending submissions before any of these operations.
