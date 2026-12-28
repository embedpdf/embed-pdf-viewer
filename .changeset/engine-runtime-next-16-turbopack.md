---
'@embedpdf/engine-runtime': patch
---

Next.js 16 apps build and run with Turbopack without any configuration. `next build` and `next dev` stopped with "non-ecmascript placeable asset" in every app that imports the engine or a viewer, because Turbopack tried to bundle the engine's native library for Node.

If you added `serverExternalPackages: ['@embedpdf/engine']` to `next.config` for this, you can remove it.
