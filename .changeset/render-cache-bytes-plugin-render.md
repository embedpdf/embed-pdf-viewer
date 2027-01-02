---
'@embedpdf/plugin-render': minor
---

Add `cacheBytes` to `RenderSettings` (`renderPlugin({ cacheBytes })`) to configure the shared raster cache budget in bytes. The default remains 128 MB, and updating it via `updateSettings({ cacheBytes })` trims the cache to the new budget.
