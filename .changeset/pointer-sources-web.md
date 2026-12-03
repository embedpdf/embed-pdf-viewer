---
'@embedpdf/web': minor
---

A pointer that leaves a Stage or a `<PageView>` ends its hover, and a press on a `<PageView>` belongs to the pointer that started it. Before, a hover ended only on a move over the gap beside a page. A fast move off the page, a page that fills the Stage or a drag released outside left the tool's ghost (an armed stamp, a shape's outline) on the page, and `onHoverChanged` kept naming the annotation the pointer had left. Both pointer sources now listen to `pointerleave` and send the hub a move over no page, as the gap does: when the pointer leaves with no press in progress, or right after a press that ended outside.

`attachPagePointer()`, the pointer source of `<PageView>` in React, Vue, Svelte and Angular, follows the Stage's rules for several pointers. Only the pointer that started a press moves and ends it, so a finger elsewhere on the screen no longer redirects or ends a pen's drag. A second finger on a finger's press cancels it, so a pinch on the page no longer draws. A mouse or pen press ignores other pointers, and a `pointercancel` cancels the press instead of leaving it open. Fixes #1130.

For code that uses these helpers directly: `StageGestureSink` has an optional `leave(event)`, which `createStageSurface()` gives. `PagePointerSample` has a `'cancel'` phase, and its `page` is absent on the move that says the pointer left the page.
