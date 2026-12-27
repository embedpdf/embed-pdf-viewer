---
'@embedpdf/viewer-svelte': minor
---

A new `openUri` option opens the links in a document your way instead of in a new tab: every website, email address and phone number, from a link, a button, the outline or a script.

```svelte
<PDFViewer src="/contract.pdf" openUri={(uri) => (asking = uri)} />
```

It gets the address, already checked, and `{ documentId }`, during the user's click, so it may open a window. It follows its prop, and written inline is fine. `openExternalUri()`, exported next to the viewer, is the viewer's own way, for the links you leave to it.
