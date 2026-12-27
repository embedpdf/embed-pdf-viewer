---
'@embedpdf/core': minor
---

The viewer has a setting for how links open, `openUri`: a function that gets the address and `{ documentId }` in place of opening a new tab. `fetch` is a setting beside it, so `kernel.updateSettings()` can change both while the viewer runs, and `null` is the viewer's own way again.

`PlatformToken` is there in every kernel, for plugins, commands and components of your own: `openUri(uri)` checks an address and opens it the app's way or the browser's, and `addressOf(uri)` says what would open. If you create a kernel yourself, pass `platform: browserPlatform()` from `@embedpdf/web`: without a `platform`, no address opens through it.
