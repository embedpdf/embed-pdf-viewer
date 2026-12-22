---
'@embedpdf/core': minor
---

A page mirror can bound what stays loaded: `PageMirrorSpec.keep` is how many loaded pages stay while nothing holds them (the ones used longest ago go back to `idle` and are read again on the next `ensureLoaded`), and `PageMirror.hold(page)` keeps a page loaded until its release function runs. Without `keep`, every loaded page stays, as before.
