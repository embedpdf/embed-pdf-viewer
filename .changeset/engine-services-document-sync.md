---
'@embedpdf/engine-services': minor
---

Track annotation synchronization in the worker only for documents opened with sync enabled. The worker keeps one committed record per changed key and rolls back an edit if collecting its records fails. Untracked documents skip sync key scans. Tracked documents read original keys lazily, reuse simple write results and build snapshots without listing the page again.

In server order the worker queues local submissions in the same transaction as the PDF edit. It restores refused deletions at their original object numbers and positions so earlier edits remain undoable. Restoring a refused attachment replacement preserves the confirmed file’s creation and modification dates. It retains resources by hash and rejects structural writes and signing while submissions are outstanding. Reading or confirming a single ordinary annotation avoids scanning unrelated annotations on the page.

The worker reads visible resources from the PDF on demand and retains shared bytes for waiting replies across transfers. It skips outgoing record transfers when no listener is present. Structural edits retire the old records on commit. While exchange is paused, the worker maintains key lookups from edit results without reading the full page for sync. Completing a signature starts over on the signed bytes.

Undo and redo skip an annotation already recreated by sync and preserve the link between a popup and its note. Editing a note's open flag through its popup attributes the edit to the opener. Undo reports the restored note.
