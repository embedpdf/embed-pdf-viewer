---
'@embedpdf/web': patch
---

Print pictures in every browser when the page's Content-Security-Policy refuses the PDF's print frame. Under a policy whose `frame-src` leaves out `blob:`, Safari printed an empty page instead, and Chrome, on a busy page, prepared the PDF it couldn't print and only then made the pictures. `browserPrinter()` now checks that the frame it loaded holds the PDF.
