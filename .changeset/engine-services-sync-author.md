---
'@embedpdf/engine-services': minor
---

Apply annotation sync records inside the worker transaction with the supplied author’s scope and the document’s restrictions. Checked imports verify resource hashes before writing. Both trusted and checked imports reject malformed replies before they can wait for a parent and block its arrival. Generated annotation names and sync keys honor the session’s optional prefix.

Undo and redo now ignore the last editor when comparing annotation values and PDF dictionaries. Restoring an annotation keeps its saved metadata, including the original date and editor. Undoing a popup deletion or move restores the relationship without overwriting the parent’s last editor.

Creating a popup that opens or closes an existing note checks permission to edit that note and credits the change to the popup’s creator. The note keeps its original owner and group.
