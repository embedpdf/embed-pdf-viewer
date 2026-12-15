---
'@embedpdf/engine-services': patch
---

Keep attachments available when a thread is deleted and restored, even if its replies span several transfers. Hidden replies and confirmed files no longer fill the queue for pending edits.

Checked replies count shared files once per writer. A writer who fills their file allowance can still receive another writer's replies.

After an offline restart, a refused delete restores the thread and its replies together in the page stack. Deleting overlapping annotations in reverse order also preserves their stacking when the server refuses the deletion.
