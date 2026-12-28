---
'@embedpdf/react': minor
---

`<Viewer>` takes a `pickFile`: when a tool needs a file, it's asked for one instead of the browser's file dialog.

```tsx
<Viewer
  engine={engine}
  plugins={plugins}
  pickFile={(request) => (request.kind === 'stamp' ? pickStamp() : pickFile(request))}
>
```

It gets `{ kind, accept, documentId, tool }`: what the file is for, which files make sense, the document it goes into, and the tool with the spot the user clicked. It returns a `File`, or `null` when the user picks none. Written inline is fine: each time calls the latest one, and nothing renders again.

- **You no longer need `useFilePickerProvider()`.** The stamp and attachment tools open the browser's file dialog by themselves. An app that left it out on purpose turns that off with `pickFile` as `() => null`.
- `useFilePickerProvider()` is deprecated. A function you pass to it works until 4.0.
- `pickFile()`, the viewer's own way, can be imported from `@embedpdf/react/runtime`, for what you leave to it.
