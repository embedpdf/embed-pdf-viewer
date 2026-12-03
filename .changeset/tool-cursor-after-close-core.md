---
'@embedpdf/core': minor
---

`PluginContext.isLive()` says whether the plugin instance is still open: false once its document closed or the kernel was destroyed. For what something outside the kernel calls late, such as a layer that gives something back as it unmounts.
