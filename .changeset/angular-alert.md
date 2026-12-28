---
'@embedpdf/angular': minor
---

`provideEmbedPdf()` takes an `alert`: a message that a script in a PDF shows goes to it instead of the browser's alert. It gets the message and `{ documentId, title }`:

```ts
provideEmbedPdf(
  { engine, alert: (message) => inject(Messages).add(message) },
  withActions(),
);
```

It's called in an injection context, so it can use your services.

- **You no longer need `withActionsUi()`.** With the actions plugin alone, websites open in a new tab, messages show in the browser's alert, and a PDF opens on the page it names. An app that left it out on purpose turns each off with `openUri` or `alert` as `() => {}`, or the actions plugin's `openSequence: 'off'`.
- `withActionsUi()` is deprecated. The handlers you pass to it work until 4.0.
- `inject(EpdfForm).submitted$` gives you the answers when the user submits a PDF form.
