---
'@embedpdf/web': minor
---

`saveFile(file)` downloads a `File` under its own name; `saveFile(bytes, name, type)` works as before. `browserPlatform()` saves files too, for a kernel you create yourself.

A new `browserPrinter()` frees the last PDF another one printed, so you can make one at every render.
