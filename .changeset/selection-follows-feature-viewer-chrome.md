---
'@embedpdf/viewer-chrome': patch
---

The annotation bar's Delete, Duplicate, quarter turns, Group and Ungroup follow the selected annotations' own features, not the `annotations` feature. With `features: { annotations: false, redaction: true }` a selected redaction mark has Delete in the bar, and the Delete and Backspace keys remove it; with `annotations: false` people still delete and duplicate the shapes and stamps they place, and with `'forms.building': true` they turn, copy and delete form fields. These buttons show only while every selected annotation's feature is on, so under `readOnly`, or for a square under `shapes: false`, the bar has no Delete rather than a greyed-out one; a lock or the user's scope still greys it out. On a touch screen the redaction panel shows each mark's remove button on every row, so one mark can be removed without hovering; with a mouse the button also shows while it has the keyboard focus.
