---
'@embedpdf/plugin-commands': patch
---

A document closed while another one is on screen, such as a tab in the background, no longer stays in memory. The commands kept its plugins, and all they held, until the whole viewer was destroyed, so an app that opens many documents in one session used more memory with each one. The same goes for a command removed after a button or a list showed it: it's let go, with everything its functions captured. A resolved command is still the same object while nothing about it changed, also for a document that isn't open.
