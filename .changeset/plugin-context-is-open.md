---
'@embedpdf/core': minor
---

`PluginContext` has `isOpen()`, which says whether the plugin instance is still open. It turns false the moment its document starts closing, or for a workspace plugin the moment the kernel starts being destroyed. That is also when a state write starts being dropped and reported. A verb that finishes work the close doesn't cancel, such as cryptography or a network check, asks it right before it writes state or fires an event, and rejects `instance-closed` instead. The context from `createTestContext()` in `@embedpdf/core/testing` has it too: false once `destroy()` has started.
