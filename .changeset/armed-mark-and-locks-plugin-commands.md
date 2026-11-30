---
'@embedpdf/plugin-commands': patch
---

`createStandardCommands()` keeps the commands it had: the annotation plugin's new `annotation:disarm-stamp` is not in it. Your framework package's `standardCommands` has it.
