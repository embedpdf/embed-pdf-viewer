---
'@embedpdf/angular': minor
---

`provideEmbedPdf()` takes an `openUri`: every website, email address and phone number a document opens goes to it instead of a new tab, from a link, a button, a bookmark or a script. It gets the address, already checked, and `{ documentId }`, during the user's click:

```ts
provideEmbedPdf(
  { engine, openUri: (uri) => inject(LinkDialog).ask(uri) },
  withStage(),
  withLink(),
);
```

It is called in an injection context, so it can use `inject()`, and so is the config's `fetch` now. `EpdfViewer.updateSettings({ openUri, fetch })` changes both while the viewer runs.

While there is one, links have no `href`, so a middle click can't go past your app. `openExternalUri()`, the viewer's own way, can be imported from `@embedpdf/angular/runtime` for the links you leave to it.
