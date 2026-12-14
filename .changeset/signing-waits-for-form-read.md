---
'@embedpdf/plugin-signature': patch
---

`sign()`, `finish()`, `completeSignature()` and `addValidationInfo()` stay busy through the signature and form reads of a signed version. Successful reads show the new locks and timestamps. Closing or cancelling from `onSigned` preserves the confirmed result. A failed read preserves it too. Check the affected plugin’s `getStatus()` for `'error'` and retry with `refresh()`.
