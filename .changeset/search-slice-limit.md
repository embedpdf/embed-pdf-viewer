---
'@embedpdf/plugin-search': minor
---

Add `slice` to `search()`'s options, a limit on how much one slice of the scan does before its matches are published. A search shows its matches, and fires `onProgressChanged`, a slice at a time, and the engine's own slice covers up to 64 pages, so on a shorter document every match arrived together once the last page was searched. `search(query, { slice: { matches: 1 } })` ends a slice at the first page with a match and `{ slice: { pages: 8 } }` after 8 pages, so the first match can be shown, or moved to with `goToHit(0)`, while the rest of the document is still being searched. A re-run of the query (`refresh()`, or the plugin's own after a document mutation) keeps the limit. Without the option nothing changes. `SearchLimit` is exported.
