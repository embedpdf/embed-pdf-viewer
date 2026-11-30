---
'@embedpdf/angular': patch
---

The annotation layer shows the ghost of a tool with fixed stamp bytes (`source: { kind: 'bytes', source }`): the stamp's image at the pointer, as for an armed stamp. Before, nothing showed. The layer now loads the ghost's image from the ghost itself (`getImageGhost(page).preview`).
