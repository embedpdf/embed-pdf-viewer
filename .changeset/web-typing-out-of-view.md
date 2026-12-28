---
'@embedpdf/web': patch
---

Typing in a form field or a comment that is out of view brings it back into view, as on any web page, whichever way the reader scrolled away from it. Before, only a field below or to the right of the view came back. For one above or to the left, the text went in unseen, and a website with the viewer in it scrolled up instead, away from the viewer.

The pages move to the caret, so a text area larger than the view shows the line you type on, also after a jump to its first or last line or a long text put in at once. The arrow keys, Home, End, Page Up and Page Down do the same. While the caret shows, the pages stay where they are.

Pasting in a comment brings its caret into view too. Before, Chrome and Safari left the comment where it was, in every direction.
