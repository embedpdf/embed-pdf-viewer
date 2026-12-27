---
'@embedpdf/svelte': minor
---

`<Viewer>` takes an `openUri`: every website, email address and phone number a document opens goes to it instead of a new tab, from a link, a button, a bookmark or a script. It gets the address, already checked, and `{ documentId }`, during the user's click:

```svelte
<Viewer {engine} {plugins} openUri={(uri) => (asking = uri)}>
```

Written inline is fine: each link calls the latest one. While there is one, links have no `href`, so a middle click can't go past your app. `openExternalUri()`, the viewer's own way, can be imported from `@embedpdf/svelte/runtime` for the links you leave to it.
