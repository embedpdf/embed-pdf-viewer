---
'@embedpdf/engine-runtime': minor
---

A PDF that ends at `%%EOF` with no line ending is now saved and signed correctly. An update appended to such a file starts on a line of its own. Before, its first object followed the marker directly (`%%EOF12 0 obj`), the saved file read as having no revisions, and signing failed with "the sealed bytes do not carry a whole-revision signature on the field".

Files saved that way by an earlier release read with their revisions again and can be signed. A signature whose byte range stops at `%%EOF`, before the line ending that follows it, reads as covering its whole revision.

`PdfFunctions` gains `FPDF_SetEntropySource`, upstream PDFium's call that sets where a save takes its random bytes (keys, salts, IVs and `/ID`). With none set they come from the system's secure random source, as before.
