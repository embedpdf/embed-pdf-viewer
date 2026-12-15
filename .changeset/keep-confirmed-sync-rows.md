---
'@embedpdf/engine-core': minor
---

Keep confirmed and trusted annotation replies when the waiting area fills. A server answer, a restored checkpoint or a delete can hide accepted replies until their parent returns.

Each authenticated writer now has a separate allowance for replies that need to wait. The engine resolves links across the batch first. When a checked revision exceeds its writer's allowance, `sync.apply` keeps the revision held before the call and reports `waiting-full` for the eligible revisions of that key in the batch.

The engine bounds the work it spends resolving dependent refusals. If it reaches that limit, `sync.apply` rejects the entire call with `PayloadTooLarge` and reason `sync-too-complex`. Send the original changes separately or send smaller groups of snapshot records.

Use `splitSyncSnapshot` to divide a large snapshot into ordered transfers. Each part includes the resources its rows use. Trusted client snapshots passed directly to `apply` can still exceed the JSON manifest limit. Each call now checks the entire snapshot for a maximum of 2,000 distinct resources and 50 MiB of resource bytes. Split larger snapshots before applying them.

Client and server transfers and offline recovery now place early replies as soon as their parent appears. Sending the same rows in smaller batches keeps consecutive threads together in the page stack.
