---
'@embedpdf/engine': minor
---

`localEngine({ memory: { parsedPagesBytes, decodedImagesBytes } })` sets what the engine keeps in its memory between jobs: parsed pages (384 MB by default) and decoded images (128 MB). A worker's WebAssembly memory grows to hold them and is never given back, so an app that reads documents of thousands of pages can set them lower.
