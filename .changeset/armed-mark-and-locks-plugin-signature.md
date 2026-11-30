---
'@embedpdf/plugin-signature': patch
---

An armed mark's preview in a field names the box it sits in (`into` on the annotation plugin's `hoverGhostIn()`), so the form plugin shows no placeholder under it. Before, the field's "Signature" or "Initials" showed through the preview.

`canSign(field)` and `canFill(field)` are `false` for a signature field an earlier signature locked, `sign()` and `fillField()` reject `permission-denied` for it before anything starts, and an armed mark over it does nothing and stays armed.
