# @embedpdf/viewer-svelte

## 3.12.0

## 3.11.0

### Minor Changes

- [#1317](https://github.com/embedpdf/embed-pdf-viewer/pull/1317) by [@bobsingor](https://github.com/bobsingor) – `<PDFViewer>` takes an `alert`: a message that a script in a document shows goes to it instead of the browser's alert, with `{ documentId, title }`. It can change while the viewer runs.

  ```svelte
  <PDFViewer src="/order-form.pdf" alert={(message) => show(message)} />
  ```

- [#1307](https://github.com/embedpdf/embed-pdf-viewer/pull/1307) by [@bobsingor](https://github.com/bobsingor) – A new `openUri` option opens the links in a document your way instead of in a new tab: every website, email address and phone number, from a link, a button or the outline.

  ```svelte
  <PDFViewer src="/contract.pdf" openUri={(uri) => (asking = uri)} />
  ```

  It gets the address, already checked, and `{ documentId }`, during the user's click, so it may open a window. It follows its prop, and written inline is fine. `openExternalUri()`, exported next to the viewer, is the viewer's own way, for the links you leave to it.

- [#1329](https://github.com/embedpdf/embed-pdf-viewer/pull/1329) by [@bobsingor](https://github.com/bobsingor) – `<PDFViewer>` takes a `pickFile`: when the viewer needs a file, it's asked for one instead of the browser's file dialog.

  ```svelte
  <PDFViewer src="/contract.pdf" pickFile={pick} />
  ```

  It gets what the file is for (`kind`: a document to open, pages to insert, an attachment, a stamp, a stamp library or a signature), which files make sense, the document it goes into, and the spot on the page for a tool. It returns a `File`, or `null` when the user picks none. It can change while the viewer runs, and written inline is fine. `pickFile()`, exported next to the viewer, is the viewer's own way, for what you leave to it.

- [#1309](https://github.com/embedpdf/embed-pdf-viewer/pull/1309) by [@bobsingor](https://github.com/bobsingor) – A new `saveFile` option saves the viewer's files your way instead of as a browser download: to your server, to a folder, or through a native app.

  ```svelte
  <PDFViewer src="/contract.pdf" saveFile={save} />
  ```

  It gets a `File`, the document it comes from, and what it is: only `kind` `'document'` is the document itself, and an attachment, a snapshot or extracted pages come from a document too. The viewer waits for the promise you return, and the document's changes stay unsaved until it resolves. `viewer.documents.save()` saves from code. A save that fails also makes its command fail, `document:download` and `snapshot:save` included, so `onExecutionFailed` of `viewer.commands` hears it.

  A new `printer` option gets every print instead of the browser's print dialog, for an app with a print path of its own.

  Both follow their props, and written inline is fine. `saveFile()` and `browserPrinter()`, exported next to the viewer, are the viewer's own ways, for what you leave to them.

## 3.10.0

### Patch Changes

- [#1288](https://github.com/embedpdf/embed-pdf-viewer/pull/1288) by [@bobsingor](https://github.com/bobsingor) – Your own toolbar items, panels and regions keep their layout under a Content-Security-Policy without `'unsafe-inline'`: the elements around them set their style through the browser's style objects, not as a `style` attribute.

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

### Minor Changes

- [#948](https://github.com/embedpdf/embed-pdf-viewer/pull/948) by [@bobsingor](https://github.com/bobsingor) – `<PDFViewer>` takes `appState`, your app's state, which your commands read; it follows its prop, and the commands' buttons with it.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `@embedpdf/viewer-svelte/component` is the wrapper's door-blind parts (`<PDFViewer>` at the widest config, the slots, components and hooks), so a door in another package, such as `@cloudpdf/viewer-svelte`, narrows the same component to its own config.

- [#923](https://github.com/embedpdf/embed-pdf-viewer/pull/923) by [@bobsingor](https://github.com/bobsingor) – `<PDFViewer fetch>`: your own `fetch` for documents at a URL, to add headers or cookies. It follows its prop, like `src`.

- [#949](https://github.com/embedpdf/embed-pdf-viewer/pull/949) by [@bobsingor](https://github.com/bobsingor) – `Button` and `MenuItem` take `active`: shown pressed, or checked, as a command's button or row is while its command is active, for a toggle of your own (a theme switch). `Icon` draws one of the viewer's icons, or one of yours (`icons`), in the color of the text around it: `name`, `size` (default 20) and `label` for screen readers.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – Introduces the Svelte wrapper for the full viewer. `<PDFViewer>` renders the `<embedpdf-viewer>` element with every config key as a prop (or a whole config with `{...config}`), and the callbacks as props under their Svelte names: `onready`, `ondocumentchange` and `onpanelresize`, which call the handler you give at the time. `src`, `theme`, `locale`, `disable` and `readOnly` follow their props on the running viewer, compared by value; any other key is read once, and a change warns once in development (a `{#key}` block mounts a new viewer). `bind:element` gives the element; `class` and `style` go on it.

  `ToolbarItem`, `Panel` and `Region` put your Svelte components in the viewer, where they stay in your app: their context, their state and your CSS. `useToolbarItem()` gives a component in a `ToolbarItem` a reactive `orientation`, `edge`, `variant` and `size`, following the bar it sits in. `Button`, `Menu` and `MenuItem` (`onselect`) are the viewer's own components. Inside the viewer, `usePDFViewer()` gives the `viewer`, `useCommand(id)` a command as a button needs it, and every headless function of `@embedpdf/svelte` reads the viewer's own kernel. The main entry brings the built-in engine; `@embedpdf/viewer-svelte/core` takes your own and leaves PDFium out of the build. Both are safe to import and render on the server (SvelteKit), where the component renders the empty element.

### Patch Changes

- [#938](https://github.com/embedpdf/embed-pdf-viewer/pull/938) by [@bobsingor](https://github.com/bobsingor) – `<PDFViewer appState>` follows its prop: a new value reaches the running viewer, and its commands
  read it. Before, only the first one did: Svelte spread it onto the element as an `appstate`
  attribute.

## 3.0.0-next.23

## 3.0.0-next.22

## 3.0.0-next.21

## 3.0.0-next.20

### Minor Changes

- [#948](https://github.com/embedpdf/embed-pdf-viewer/pull/948) by [@bobsingor](https://github.com/bobsingor) – `<PDFViewer>` takes `appState`, your app's state, which your commands read; it follows its prop, and the commands' buttons with it.

- [#949](https://github.com/embedpdf/embed-pdf-viewer/pull/949) by [@bobsingor](https://github.com/bobsingor) – `Button` and `MenuItem` take `active`: shown pressed, or checked, as a command's button or row is while its command is active, for a toggle of your own (a theme switch). `Icon` draws one of the viewer's icons, or one of yours (`icons`), in the color of the text around it: `name`, `size` (default 20) and `label` for screen readers.

### Patch Changes

- [#938](https://github.com/embedpdf/embed-pdf-viewer/pull/938) by [@bobsingor](https://github.com/bobsingor) – `<PDFViewer appState>` follows its prop: a new value reaches the running viewer, and its commands
  read it. Before, only the first one did: Svelte spread it onto the element as an `appstate`
  attribute.

## 3.0.0-next.19

### Minor Changes

- [#923](https://github.com/embedpdf/embed-pdf-viewer/pull/923) by [@bobsingor](https://github.com/bobsingor) – `<PDFViewer fetch>`: your own `fetch` for documents at a URL, to add headers or cookies. It follows its prop, like `src`.

## 3.0.0-next.18

## 3.0.0-next.17

## 3.0.0-next.16

## 3.0.0-next.15

### Minor Changes

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `@embedpdf/viewer-svelte/component` is the wrapper's door-blind parts (`<PDFViewer>` at the widest config, the slots, components and hooks), so a door in another package, such as `@cloudpdf/viewer-svelte`, narrows the same component to its own config.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – Introduces the Svelte wrapper for the full viewer. `<PDFViewer>` renders the `<embedpdf-viewer>` element with every config key as a prop (or a whole config with `{...config}`), and the callbacks as props under their Svelte names: `onready`, `ondocumentchange` and `onpanelresize`, which call the handler you give at the time. `src`, `theme`, `locale`, `disable` and `readOnly` follow their props on the running viewer, compared by value; any other key is read once, and a change warns once in development (a `{#key}` block mounts a new viewer). `bind:element` gives the element; `class` and `style` go on it.

  `ToolbarItem`, `Panel` and `Region` put your Svelte components in the viewer, where they stay in your app: their context, their state and your CSS. `useToolbarItem()` gives a component in a `ToolbarItem` a reactive `orientation`, `edge`, `variant` and `size`, following the bar it sits in. `Button`, `Menu` and `MenuItem` (`onselect`) are the viewer's own components. Inside the viewer, `usePDFViewer()` gives the `viewer`, `useCommand(id)` a command as a button needs it, and every headless function of `@embedpdf/svelte` reads the viewer's own kernel. The main entry brings the built-in engine; `@embedpdf/viewer-svelte/core` takes your own and leaves PDFium out of the build. Both are safe to import and render on the server (SvelteKit), where the component renders the empty element.
