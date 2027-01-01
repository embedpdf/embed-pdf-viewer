---
'@embedpdf/web': patch
---

A text box on a page that several views show opens for typing only in the view the user clicked, with the cursor there. Before, it opened in every view and the last one took the cursor, which could scroll the window away from the click. The other views still show the text as it is typed. When your code starts the edit, the box opens in the view that was pressed last.
