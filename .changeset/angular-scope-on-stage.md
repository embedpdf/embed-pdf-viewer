---
'@embedpdf/angular': patch
---

`[epdfDocumentScope]` works on `<epdf-stage>` and `<epdf-page-view>` themselves, not only on an element around them. There, the Stage drew the active document's pages while its zoom, its scrolling and the services inside it acted on the document you named, and `inject(EpdfStageRef)` inside it wasn't that Stage. A Stage's `[document]` and a page view's `[documentId]` still win over the scope.

Inside a Stage or a page view, read which document you're on with `injectDocumentScope()`: `inject(EpdfDocumentScope)` doesn't find a scope that's on the Stage or the page view itself.
