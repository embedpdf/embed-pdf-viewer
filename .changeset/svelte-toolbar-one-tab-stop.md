---
'@embedpdf/svelte': patch
---

Fix `<Toolbar>` giving every button its own tab stop on Svelte 5.58.1 and newer. The toolbar is one tab stop again, so Tab and Shift+Tab enter it at the control that had focus last, or at its first one, also after items appear or move into the "More" menu.
