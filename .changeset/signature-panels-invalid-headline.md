---
'@embedpdf/viewer-chrome': patch
---

Fix the signature panels calling an invalid signature "Valid, invalid once saved" after any unsaved edit. That headline now shows only when the signature holds in the opened file and an unsaved edit would invalidate it.

A signature with changed signed bytes, a forbidden change saved in the file or a withdrawn certificate reads as invalid, in red, with or without unsaved edits. The panels never read better than the opened file: a signature that is invalid in it reads as invalid also when an unsaved edit takes back what made it invalid.

The signature details popover now shows "Valid, invalid once saved" in amber, as the side panel does.
