---
'@embedpdf/angular': patch
---

`[epdfDocumentScope]` works on `<epdf-stage>` and `<epdf-page-view>` themselves, not only on an element around them. There, the Stage drew the active document's pages while its zoom, its scrolling and the services inside it acted on the document you named, and `inject(EpdfStageRef)` inside it wasn't that Stage. A Stage's `[document]` and a page view's `[documentId]` still win over the scope.

A Stage with its own `[document]` no longer shows a scope's document while its own opens, or after a failed open that `documents.retry()` opens again.

Inside a Stage or a page view, read which document you're on with `injectDocumentScope()`: `inject(EpdfDocumentScope)` doesn't find a scope that's on the Stage or the page view itself.
