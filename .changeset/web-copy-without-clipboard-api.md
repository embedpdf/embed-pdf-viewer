---
'@embedpdf/web': patch
---

Copying the selected text works where the browser's Clipboard API is missing or refuses: on a page over plain `http://`, such as an intranet, and in a frame without the `clipboard-write` permission. The Copy button did nothing there. This goes for `copySelection()`, the `selection:copy` command and the viewer's own Copy button.

A picture has no such second way: `copyImage()` still rejects there.
