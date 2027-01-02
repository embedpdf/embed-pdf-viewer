---
'@embedpdf/viewer-chrome': patch
---

The outline panel reads right to left when the document's titles do, whatever the viewer's language. In an English viewer, a Hebrew or Arabic table of contents was laid out left to right: its titles started at the wrong edge, with their arrows and indents on the wrong side. When most titles read right to left, the whole tree now starts at the right, and the left arrow key opens a row and the right one closes it. An outline of left-to-right titles stays the way the viewer reads.

Each title also reads in its own direction, so a title in another language than the rest is cut short at its end, not at its start. In a right-to-left viewer, the arrow keys in the outline now follow its direction too.
