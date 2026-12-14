---
'@embedpdf/engine-services': patch
---

Restore server-ordered annotations and pending submissions on an authorized opening PDF or layer. The worker checks access after password unlock, validates saved rows and attachment bytes, and preserves submission IDs for retries. Each committed edit or answer returns its checkpoint changes. A rollback sends nothing.
