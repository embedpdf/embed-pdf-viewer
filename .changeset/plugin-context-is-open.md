---
'@embedpdf/core': minor
---

`PluginContext` has `isOpen()` and `whileOpen(task)`, for a verb whose work its document can close under it.

- **`isOpen()`** says whether the plugin instance is still open. It turns false the moment its document starts closing, or for a workspace plugin the moment the kernel starts being destroyed, and it already says false inside the store subscribers the close's own steps call. That is also when a state write starts being dropped and reported. A verb asks it right before it writes state or fires an event where the close can have come since its last check: a store subscriber can close the document while a state write runs, before the event that follows it.
- **`whileOpen(task)`** waits for `task` while the instance is open. When it closes, the task is aborted if it can be, and the returned promise rejects `instance-closed` at once. It is for work a verb waits for that isn't the engine's, such as an app's callback or a network check; an engine call through `ctx.doc` ends at the close already. In `ctx.cancellable(signal, ctx.whileOpen(task))`, the caller's cancel reaches the task too: the promises both return carry `abort()`, as a call through `ctx.doc` does.

The context from `createTestContext()` in `@embedpdf/core/testing` has both: closed once `destroy()` has started.
