---
'@embedpdf/react': minor
---

`<Viewer>` takes an `alert`: a message that a script in a PDF shows goes to it instead of the browser's alert. It gets the message and `{ documentId, title }`:

```tsx
<Viewer engine={engine} plugins={plugins} alert={(message) => setMessage(message)}>
```

Written inline is fine: each message calls the latest one, and nothing renders again.

- **You no longer need `useActionsUiAdapter()`.** With the actions plugin alone, websites open in a new tab, messages show in the browser's alert, and a PDF opens on the page it names. An app that left it out on purpose turns each off with `openUri` or `alert` as `() => {}`, or the actions plugin's `openSequence: 'off'`.
- `useActionsUiAdapter()` is deprecated. The handlers you pass to it work until 4.0.
- `useFormEvent((form) => form.onSubmitted, …)` gives you the answers when the user submits a PDF form.
