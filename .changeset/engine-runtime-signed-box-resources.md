---
'@embedpdf/engine-runtime': patch
---

A signature field signed without a picture now verifies in Acrobat. Acrobat 26 stopped the whole check with "Expected a dict object", because the field's empty box had no `/Resources`. The runtime now writes one in every form field appearance it draws, and signing adds one to a box an earlier release drew.
