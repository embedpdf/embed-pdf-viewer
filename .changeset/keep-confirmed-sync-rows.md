---
'@embedpdf/engine-core': patch
---

Keep confirmed and trusted annotation replies when the waiting area fills. A server answer, a restored checkpoint or a delete can hide accepted replies until their parent returns.

Each authenticated writer now has a separate allowance for replies that need to wait. The engine resolves links across the batch first. When a checked row exceeds its writer's allowance, `sync.apply` reports that row as `waiting-full` and keeps its previous revision.

Each trusted import now checks the size of the whole incoming transfer. Split large snapshots into batches within the transfer limits and include the resources each batch uses.

Server broadcasts and offline reopen now place early replies as soon as their parent appears. Sending the same rows in smaller batches keeps consecutive threads together in the page stack.
