---
'@embedpdf/web': patch
---

Show a form field's new value in the text box the cursor is in, until someone types. Pressing Tab
into a total that was still being calculated showed the old total until the cursor left, and a
field whose focus script clears a hint kept the hint, so typing added to it. Text that was all
selected stays all selected, so typing replaces the new value. In React, text the browser filled
in for a field the cursor wasn't in now reaches the form at once. It used to wait for a visit to
the field or a download, and could then replace a newer value.
