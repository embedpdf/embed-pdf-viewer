---
'@embedpdf/engine-services': patch
---

Keep attachments available when a thread is deleted and restored, even if its replies span several transfers. Hidden replies and confirmed files no longer fill the queue for pending edits.

Checked replies count shared files once per writer. A writer who fills their file allowance can still receive another writer's replies.
