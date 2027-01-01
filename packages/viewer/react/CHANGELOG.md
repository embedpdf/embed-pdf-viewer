# @embedpdf/viewer-react

## 3.12.0

## 3.11.0

### Minor Changes

- [#1317](https://github.com/embedpdf/embed-pdf-viewer/pull/1317) by [@bobsingor](https://github.com/bobsingor) – `<PDFViewer>` takes an `alert`: a message that a script in a document shows goes to it instead of the browser's alert, with `{ documentId, title }`. It can change while the viewer runs.

  ```tsx
  <PDFViewer src="/order-form.pdf" alert={(message) => setMessage(message)} />
  ```

- [#1307](https://github.com/embedpdf/embed-pdf-viewer/pull/1307) by [@bobsingor](https://github.com/bobsingor) – A new `openUri` option opens the links in a document your way instead of in a new tab: every website, email address and phone number, from a link, a button or the outline.

  ```tsx
  <PDFViewer src="/contract.pdf" openUri={(uri) => setAsking(uri)} />
  ```

  It gets the address, already checked, and `{ documentId }`, during the user's click, so it may open a window. It follows its prop, and written inline is fine. `openExternalUri()`, exported next to the viewer, is the viewer's own way, for the links you leave to it.

- [#1329](https://github.com/embedpdf/embed-pdf-viewer/pull/1329) by [@bobsingor](https://github.com/bobsingor) – `<PDFViewer>` takes a `pickFile`: when the viewer needs a file, it's asked for one instead of the browser's file dialog.

  ```tsx
  <PDFViewer
    src="/contract.pdf"
    pickFile={(request) =>
      request.kind === 'document' ? pickContract() : pickFile(request)
    }
  />
  ```

  It gets what the file is for (`kind`: a document to open, pages to insert, an attachment, a stamp, a stamp library or a signature), which files make sense, the document it goes into, and the spot on the page for a tool. It returns a `File`, or `null` when the user picks none. It can change while the viewer runs, and written inline is fine. `pickFile()`, exported next to the viewer, is the viewer's own way, for what you leave to it.

- [#1309](https://github.com/embedpdf/embed-pdf-viewer/pull/1309) by [@bobsingor](https://github.com/bobsingor) – A new `saveFile` option saves the viewer's files your way instead of as a browser download: to your server, to a folder, or through a native app.

  ```tsx
  <PDFViewer
    src="/contract.pdf"
    saveFile={(file, { kind, documentId }) =>
      kind === 'document' ? upload(documentId, file) : saveFile(file)
    }
  />
  ```

  It gets a `File`, the document it comes from, and what it is: only `kind` `'document'` is the document itself, and an attachment, a snapshot or extracted pages come from a document too. The viewer waits for the promise you return, and the document's changes stay unsaved until it resolves. `viewer.documents.save()` saves from code. A save that fails also makes its command fail, `document:download` and `snapshot:save` included, so `onExecutionFailed` of `viewer.commands` hears it.

  A new `printer` option gets every print instead of the browser's print dialog, for an app with a print path of its own.

  Both follow their props, and written inline is fine. `saveFile()` and `browserPrinter()`, exported next to the viewer, are the viewer's own ways, for what you leave to them.

## 3.10.0

## 3.9.0

## 3.8.0

### Minor Changes

- [#1254](https://github.com/embedpdf/embed-pdf-viewer/pull/1254) by [@bobsingor](https://github.com/bobsingor) – `<PDFViewer>` takes `sync` and `annotationNamePrefix`, to connect annotation sync for every document it opens.

  `sync` takes an order (`'client'` or `'server'`) or a connection, `clientSync(connect)` or `serverSync(connect)`, and `connect` is called for each document as it opens. It follows its prop: a connection written inline is fine, since each document is connected by the `connect` given as it started to open, in the same viewer. `annotationNamePrefix` is what the names of new annotations start with, one prefix per author, read once.

## 3.7.0

## 3.6.0

## 3.5.0

## 3.4.0

## 3.3.0

## 3.2.0

## 3.1.0

### Minor Changes

- [#1027](https://github.com/embedpdf/embed-pdf-viewer/pull/1027) by [@bobsingor](https://github.com/bobsingor) – The viewer takes a `features` prop, which it follows while it runs: what people can do, a feature or a
  part on or off (`features={{ measurement: true }}`). Measuring, redaction, building forms and snapshots now start off until
  `features` turns them on. `disable` is deprecated and goes in 4.0.

## 3.0.0

### Major Changes

- [#711](https://github.com/embedpdf/embed-pdf-viewer/pull/711) by [@bobsingor](https://github.com/bobsingor) – Introduces the React wrapper for the complete EmbedPDF viewer. `<PDFViewer>` configures the custom element while React children remain in the application's React tree and project into named viewer slots.

### Minor Changes

- [#948](https://github.com/embedpdf/embed-pdf-viewer/pull/948) by [@bobsingor](https://github.com/bobsingor) – `<PDFViewer>` takes `appState`, your app's state, which your commands read; it follows its prop, and the commands' buttons with it.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – `<PDFViewer>` takes `onDocumentChange(documentId)` (the React face of the element's `epdf:documentchange` event) and warns once in development when a config prop changes after mount — config is init-only, like `<Viewer>`.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `@embedpdf/viewer-react/component` is the wrapper's door-blind parts (`<PDFViewer>` at the widest config, the slots, components and hooks), so a door in another package, such as `@cloudpdf/viewer-react`, narrows the same component to its own config. The `.` door's `<PDFViewer>` is narrowed to its `ViewerConfig` too, as the `./core` door's was: its props were the kernel's widest config.

- [#923](https://github.com/embedpdf/embed-pdf-viewer/pull/923) by [@bobsingor](https://github.com/bobsingor) – `<PDFViewer fetch>`: your own `fetch` for documents at a URL, to add headers or cookies. It follows its prop, like `src`.

- [#949](https://github.com/embedpdf/embed-pdf-viewer/pull/949) by [@bobsingor](https://github.com/bobsingor) – `Button` and `MenuItem` take `active`: shown pressed, or checked, as a command's button or row is while its command is active, for a toggle of your own (a theme switch). `Icon` draws one of the viewer's icons, or one of yours (`icons`), in the color of the text around it: `name`, `size` (default 20) and `label` for screen readers.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The children of `<PDFViewer>` mount once the viewer is ready, inside its kernel, so the headless hooks of `@embedpdf/react` (`useSearch()`, `useSearchState()`, …) work in your own components in the viewer. Install `@embedpdf/react` at the same version as the viewer.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `<PDFViewer>` hands changes of `src`, `theme`, `locale`, `disable` and `readOnly` to the running viewer, which changes them in place: `src={file}` from a file input opens the picked file in place of the last one. Every other prop is still read once; the development warning now names only those. `onReady` gets the `Viewer` (`viewer.get('search')`, `viewer.documents`, `viewer.commands`), and the package exports the `Viewer` and `ViewerConfig` types.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `ToolbarItem`, `Panel` and `Region` put your React component in the viewer (`<ToolbarItem id="versions">` fills `{ custom: 'versions' }`), where it stays in your React tree. `useToolbarItem()` tells a component in a `ToolbarItem` where it sits: `orientation`, `edge`, `variant` and `size`, live. `Button`, `Menu` and `MenuItem` are the viewer's own components (`<Button command="zoom:in" />`, `<MenuItem onSelect>`). All of them come from both entries.

  `usePDFViewer()` gives a component inside `<PDFViewer>` the `viewer`, and `useCommand(id)`, `@embedpdf/react`'s own, a command as a button needs it (`label`, `icon`, `shortcut`, `enabled`, `active`, `visible`, `run()`), following it live; an id the viewer doesn't have is neither visible nor enabled. When the viewer goes, the children unmount with it and mount again inside the next one. `onPanelResize`, like `onReady` and `onDocumentChange`, calls the latest prop. Both entries are marked `'use client'` and are safe to import on the server, where `<PDFViewer>` renders the empty element. `className` now reaches the element as its `class`.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `<PDFViewer>` marks the element it renders `data-epdf-wrapped`, so after server rendering the viewer starts once, with the props, when hydration sets them, never first from the element's attributes.

### Patch Changes

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Align the React viewer component and exports with the updated viewer kernel
  and plugin configuration.

- [#1003](https://github.com/embedpdf/embed-pdf-viewer/pull/1003) by [@bobsingor](https://github.com/bobsingor) – Follows the plugins' names.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `onReady` and `onDocumentChange` are config keys of `ViewerConfig`, which `<PDFViewer>` passes to the viewer. They keep calling the latest prop, so an inline callback is no change.

## 3.0.0-next.23

### Patch Changes

- [#1003](https://github.com/embedpdf/embed-pdf-viewer/pull/1003) by [@bobsingor](https://github.com/bobsingor) – Follows the plugins' names.

## 3.0.0-next.22

## 3.0.0-next.21

## 3.0.0-next.20

### Minor Changes

- [#948](https://github.com/embedpdf/embed-pdf-viewer/pull/948) by [@bobsingor](https://github.com/bobsingor) – `<PDFViewer>` takes `appState`, your app's state, which your commands read; it follows its prop, and the commands' buttons with it.

- [#949](https://github.com/embedpdf/embed-pdf-viewer/pull/949) by [@bobsingor](https://github.com/bobsingor) – `Button` and `MenuItem` take `active`: shown pressed, or checked, as a command's button or row is while its command is active, for a toggle of your own (a theme switch). `Icon` draws one of the viewer's icons, or one of yours (`icons`), in the color of the text around it: `name`, `size` (default 20) and `label` for screen readers.

## 3.0.0-next.19

### Minor Changes

- [#923](https://github.com/embedpdf/embed-pdf-viewer/pull/923) by [@bobsingor](https://github.com/bobsingor) – `<PDFViewer fetch>`: your own `fetch` for documents at a URL, to add headers or cookies. It follows its prop, like `src`.

## 3.0.0-next.18

## 3.0.0-next.17

## 3.0.0-next.16

## 3.0.0-next.15

### Minor Changes

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – `<PDFViewer>` takes `onDocumentChange(documentId)` (the React face of the element's `epdf:documentchange` event) and warns once in development when a config prop changes after mount — config is init-only, like `<Viewer>`.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `@embedpdf/viewer-react/component` is the wrapper's door-blind parts (`<PDFViewer>` at the widest config, the slots, components and hooks), so a door in another package, such as `@cloudpdf/viewer-react`, narrows the same component to its own config. The `.` door's `<PDFViewer>` is narrowed to its `ViewerConfig` too, as the `./core` door's was: its props were the kernel's widest config.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The children of `<PDFViewer>` mount once the viewer is ready, inside its kernel, so the headless hooks of `@embedpdf/react` (`useSearch()`, `useSearchState()`, …) work in your own components in the viewer. Install `@embedpdf/react` at the same version as the viewer.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `<PDFViewer>` hands changes of `src`, `theme`, `locale`, `disable` and `readOnly` to the running viewer, which changes them in place: `src={file}` from a file input opens the picked file in place of the last one. Every other prop is still read once; the development warning now names only those. `onReady` gets the `Viewer` (`viewer.get('search')`, `viewer.documents`, `viewer.commands`), and the package exports the `Viewer` and `ViewerConfig` types.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `ToolbarItem`, `Panel` and `Region` put your React component in the viewer (`<ToolbarItem id="versions">` fills `{ custom: 'versions' }`), where it stays in your React tree. `useToolbarItem()` tells a component in a `ToolbarItem` where it sits: `orientation`, `edge`, `variant` and `size`, live. `Button`, `Menu` and `MenuItem` are the viewer's own components (`<Button command="zoom:in" />`, `<MenuItem onSelect>`). All of them come from both entries.

  `usePDFViewer()` gives a component inside `<PDFViewer>` the `viewer`, and `useCommand(id)`, `@embedpdf/react`'s own, a command as a button needs it (`label`, `icon`, `shortcut`, `enabled`, `active`, `visible`, `run()`), following it live; an id the viewer doesn't have is neither visible nor enabled. When the viewer goes, the children unmount with it and mount again inside the next one. `onPanelResize`, like `onReady` and `onDocumentChange`, calls the latest prop. Both entries are marked `'use client'` and are safe to import on the server, where `<PDFViewer>` renders the empty element. `className` now reaches the element as its `class`.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `<PDFViewer>` marks the element it renders `data-epdf-wrapped`, so after server rendering the viewer starts once, with the props, when hydration sets them, never first from the element's attributes.

### Patch Changes

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Align the React viewer component and exports with the updated viewer kernel
  and plugin configuration.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `onReady` and `onDocumentChange` are config keys of `ViewerConfig`, which `<PDFViewer>` passes to the viewer. They keep calling the latest prop, so an inline callback is no change.

## 3.0.0-next.14

## 3.0.0-next.13

## 3.0.0-next.12

## 3.0.0-next.11

## 3.0.0-next.10

## 3.0.0-next.9

## 3.0.0-next.8

## 3.0.0-next.7

## 3.0.0-next.6

## 3.0.0-next.5

## 3.0.0-next.4

## 3.0.0-next.3

## 3.0.0-next.2

## 3.0.0-next.1

## 3.0.0-next.0

### Major Changes

- [#711](https://github.com/embedpdf/embed-pdf-viewer/pull/711) by [@bobsingor](https://github.com/bobsingor) – Introduces the React wrapper for the complete EmbedPDF viewer. `<PDFViewer>` configures the custom element while React children remain in the application's React tree and project into named viewer slots.
