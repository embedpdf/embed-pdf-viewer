---
'@embedpdf/plugin-history': patch
---

Keep an edit its own step to undo when the edit it would have joined was refused.

Typing on after the engine refused a change joined the step before the refused one, so one undo took back both.
