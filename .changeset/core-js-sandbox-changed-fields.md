---
'@embedpdf/core-js-sandbox': patch
---

Run a form's scripts much faster in large forms.

The form is sent to the scripts once, and after that only the fields that changed. A change in a form of 1,000 fields with 200 totals takes its scripts about 70 milliseconds. It took over 13 seconds, and went past the time limit long before that.
