---
'@embedpdf/engine-core': minor
---

Keep confirmed and trusted annotation replies when the waiting area fills. A server answer, a restored checkpoint or a delete can hide accepted replies until their parent returns.

Each authenticated writer now has a separate allowance for replies that need to wait. The engine resolves links across the batch first. When a checked row exceeds its writer's allowance, `sync.apply` reports that row as `waiting-full` and keeps its previous revision.

Use `splitSyncSnapshot` to divide a large snapshot into ordered transfers. Each part includes the resources its rows use. Trusted client snapshots passed directly to `apply` can still exceed the JSON manifest limit.

Client and server transfers and offline recovery now place early replies as soon as their parent appears. Sending the same rows in smaller batches keeps consecutive threads together in the page stack.
