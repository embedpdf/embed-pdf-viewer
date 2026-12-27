---
'@embedpdf/vue': minor
---

`<Viewer>` takes an `openUri`: every website, email address and phone number a document opens goes to it instead of a new tab, from a link, a button, a bookmark or a script. It gets the address, already checked, and `{ documentId }`, during the user's click:

```vue
<Viewer :engine="engine" :plugins="plugins" :open-uri="askFirst">
```

Each link calls the latest one. While there is one, links have no `href`, so a middle click can't go past your app. `openExternalUri()`, the viewer's own way, can be imported from `@embedpdf/vue/runtime` for the links you leave to it.
