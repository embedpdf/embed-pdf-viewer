---
'@embedpdf/engine': minor
---

Use `splitSyncSnapshot` to split large annotation snapshots before encoding or applying them. Each part preserves record order and includes the files and images it needs. Trusted client snapshot objects passed directly to `sync.apply` now have a limit of 2,000 distinct resources and 50 MiB of resource bytes per call.
