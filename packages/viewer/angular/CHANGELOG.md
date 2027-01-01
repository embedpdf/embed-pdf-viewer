# @embedpdf/viewer-angular

## 3.12.0

## 3.11.0

### Minor Changes

- [#1317](https://github.com/embedpdf/embed-pdf-viewer/pull/1317) by [@bobsingor](https://github.com/bobsingor) – `<PDFViewer>` takes an `alert`: a message that a script in a document shows goes to it instead of the browser's alert, with `{ documentId, title }`. It can change while the viewer runs.

  ```html
  <epdf-pdf-viewer src="/order-form.pdf" [alert]="showMessage" />
  ```

- [#1307](https://github.com/embedpdf/embed-pdf-viewer/pull/1307) by [@bobsingor](https://github.com/bobsingor) – A new `openUri` option opens the links in a document your way instead of in a new tab: every website, email address and phone number, from a link, a button or the outline.

  ```html
  <epdf-pdf-viewer src="/contract.pdf" [openUri]="askFirst" />
  ```

  It gets the address, already checked, and `{ documentId }`, during the user's click, so it may open a window. It follows its input. `openExternalUri()`, exported next to the viewer, is the viewer's own way, for the links you leave to it.

- [#1329](https://github.com/embedpdf/embed-pdf-viewer/pull/1329) by [@bobsingor](https://github.com/bobsingor) – `<PDFViewer>` takes a `pickFile`: when the viewer needs a file, it's asked for one instead of the browser's file dialog.

  ```html
  <epdf-pdf-viewer src="/contract.pdf" [pickFile]="pick" />
  ```

  It gets what the file is for (`kind`: a document to open, pages to insert, an attachment, a stamp, a stamp library or a signature), which files make sense, the document it goes into, and the spot on the page for a tool. It returns a `File`, or `null` when the user picks none. It can change while the viewer runs. `pickFile()`, exported next to the viewer, is the viewer's own way, for what you leave to it.

- [#1309](https://github.com/embedpdf/embed-pdf-viewer/pull/1309) by [@bobsingor](https://github.com/bobsingor) – A new `saveFile` option saves the viewer's files your way instead of as a browser download: to your server, to a folder, or through a native app.

  ```html
  <epdf-pdf-viewer src="/contract.pdf" [saveFile]="save" />
  ```

  It gets a `File`, the document it comes from, and what it is: only `kind` `'document'` is the document itself, and an attachment, a snapshot or extracted pages come from a document too. The viewer waits for the promise you return, and the document's changes stay unsaved until it resolves. `viewer.documents.save()` saves from code. A save that fails also makes its command fail, `document:download` and `snapshot:save` included, so `onExecutionFailed` of `viewer.commands` hears it.

  A new `printer` option gets every print instead of the browser's print dialog, for an app with a print path of its own.

  Both follow their inputs. `saveFile()` and `browserPrinter()`, exported next to the viewer, are the viewer's own ways, for what you leave to them.

## 3.10.0

### Patch Changes

- [#1288](https://github.com/embedpdf/embed-pdf-viewer/pull/1288) by [@bobsingor](https://github.com/bobsingor) – `<epdf-pdf-viewer>` and the templates you put in it keep their layout under a Content-Security-Policy without `'unsafe-inline'`: the component sets its own style through the browser's style objects, not as a `style` attribute. A `style` you put on it still wins over its own.

## 3.9.0

## 3.8.0

### Minor Changes

- [#1254](https://github.com/embedpdf/embed-pdf-viewer/pull/1254) by [@bobsingor](https://github.com/bobsingor) – `<epdf-pdf-viewer>` takes `[sync]` and `[annotationNamePrefix]`, to connect annotation sync for every document it opens.

  `sync` takes an order (`'client'` or `'server'`) or a connection, `clientSync(connect)` or `serverSync(connect)`, and `connect` is called for each document as it opens. It follows its input: the next document that opens is connected by the new one, in the same viewer, and open documents keep their connection. `annotationNamePrefix` is what the names of new annotations start with, one prefix per author, read once.

## 3.7.0

## 3.6.0

## 3.5.0

## 3.4.0

## 3.3.0

## 3.2.0

## 3.1.0

### Minor Changes

- [#1027](https://github.com/embedpdf/embed-pdf-viewer/pull/1027) by [@bobsingor](https://github.com/bobsingor) – The viewer takes a `features` input, which it follows while it runs: what people can do, a feature or a
  part on or off (`[features]="{ measurement: true }"`). Measuring, redaction, building forms and snapshots now start off until
  `features` turns them on. `disable` is deprecated and goes in 4.0.

## 3.0.0

### Minor Changes

- [#948](https://github.com/embedpdf/embed-pdf-viewer/pull/948) by [@bobsingor](https://github.com/bobsingor) – `<epdf-pdf-viewer>` has an `appState` input, your app's state, which your commands read; it follows its input, and the commands' buttons with it.

- [#923](https://github.com/embedpdf/embed-pdf-viewer/pull/923) by [@bobsingor](https://github.com/bobsingor) – `<epdf-pdf-viewer [fetch]>`: your own `fetch` for documents at a URL, to add headers or cookies. It follows its input, like `src`.

- [#949](https://github.com/embedpdf/embed-pdf-viewer/pull/949) by [@bobsingor](https://github.com/bobsingor) – `EpdfButton` and `EpdfMenuItem` take `active`: shown pressed, or checked, as a command's button or row is while its command is active, for a toggle of your own (a theme switch). `EpdfIcon` draws one of the viewer's icons, or one of yours (`icons`), in the color of the text around it: `name`, `size` (default 20) and `label` for screen readers. `size`, `touch` and `warnBeforeLeaving` are inputs (read once). Inside the viewer, `inject()` finds every plugin's service, now with `EpdfMetadata`, `EpdfOutline`, `EpdfAttachment` and `EpdfFonts`: the list is keyed by the viewer's plugin names, so the compiler catches one left out.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – Introduces the Angular wrapper for the full viewer. `<epdf-pdf-viewer>` (`EpdfPdfViewer`, a standalone component) renders the `<embedpdf-viewer>` element with every config key as an input, or the whole config with `[config]` (an input given wins over its key there), and the callbacks as outputs: `(ready)`, `(documentChange)` and `(panelResize)`. `src`, `theme`, `locale`, `disable` and `readOnly` follow their inputs on the running viewer, compared by value; any other key is read once, and a change warns once in development (a new `@if` branch mounts a new viewer). `class` and `style` go on `<epdf-pdf-viewer>`, a block the viewer fills.

  `<ng-template epdfToolbarItem="id">`, `epdfPanel` and `epdfRegion` put your components in the viewer once it's ready, where they stay in your app: your injectors, your state and your CSS. Inside a toolbar item, `inject(EpdfToolbarItemContext)` gives `orientation()`, `edge()`, `variant()` and `size()` as signals, following the bar it sits in. `EpdfButton`, `EpdfMenu` and `EpdfMenuItem` let your templates use the viewer's `<epdf-button>`, `<epdf-menu>` and `<epdf-menu-item>` (`(select)`) without `CUSTOM_ELEMENTS_SCHEMA`. Inside the viewer, `inject(EpdfPdfViewerRef)` gives the `viewer` and the element as signals, the `epdfCommand` directive and `inject(EpdfCommands).commandOf(id)` give a command, and every service of `@embedpdf/angular` (`inject(EpdfSearch)`, …) works against the viewer's own kernel, `inject(EpdfStageRef)` against its pages' Stage; around it, `viewChild(EpdfPdfViewerRef)` gives the same. The main entry brings the built-in engine; `@embedpdf/viewer-angular/core` takes your own (`[engine]` is required there) and leaves PDFium out of the build. Both are safe to import and render on the server (Angular SSR), where the component renders the empty element.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `documents` is an input of each door's `<epdf-pdf-viewer>`, typed by that door like `src`: entries of `{ src, name, password, active }`. `EpdfPdfViewerBase` no longer declares it, so a door of its own (such as CloudPDF's) names its documents in its own words.

### Patch Changes

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – `fonts` as an input of `<epdf-pdf-viewer>`.

## 3.0.0-next.23

## 3.0.0-next.22

## 3.0.0-next.21

## 3.0.0-next.20

### Minor Changes

- [#948](https://github.com/embedpdf/embed-pdf-viewer/pull/948) by [@bobsingor](https://github.com/bobsingor) – `<epdf-pdf-viewer>` has an `appState` input, your app's state, which your commands read; it follows its input, and the commands' buttons with it.

- [#949](https://github.com/embedpdf/embed-pdf-viewer/pull/949) by [@bobsingor](https://github.com/bobsingor) – `EpdfButton` and `EpdfMenuItem` take `active`: shown pressed, or checked, as a command's button or row is while its command is active, for a toggle of your own (a theme switch). `EpdfIcon` draws one of the viewer's icons, or one of yours (`icons`), in the color of the text around it: `name`, `size` (default 20) and `label` for screen readers. `size`, `touch` and `warnBeforeLeaving` are inputs (read once). Inside the viewer, `inject()` finds every plugin's service, now with `EpdfMetadata`, `EpdfOutline`, `EpdfAttachment` and `EpdfFonts`: the list is keyed by the viewer's plugin names, so the compiler catches one left out.

### Patch Changes

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – `fonts` as an input of `<epdf-pdf-viewer>`.

## 3.0.0-next.19

### Minor Changes

- [#923](https://github.com/embedpdf/embed-pdf-viewer/pull/923) by [@bobsingor](https://github.com/bobsingor) – `<epdf-pdf-viewer [fetch]>`: your own `fetch` for documents at a URL, to add headers or cookies. It follows its input, like `src`.

## 3.0.0-next.18

## 3.0.0-next.17

## 3.0.0-next.16

## 3.0.0-next.15

### Minor Changes

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – Introduces the Angular wrapper for the full viewer. `<epdf-pdf-viewer>` (`EpdfPdfViewer`, a standalone component) renders the `<embedpdf-viewer>` element with every config key as an input, or the whole config with `[config]` (an input given wins over its key there), and the callbacks as outputs: `(ready)`, `(documentChange)` and `(panelResize)`. `src`, `theme`, `locale`, `disable` and `readOnly` follow their inputs on the running viewer, compared by value; any other key is read once, and a change warns once in development (a new `@if` branch mounts a new viewer). `class` and `style` go on `<epdf-pdf-viewer>`, a block the viewer fills.

  `<ng-template epdfToolbarItem="id">`, `epdfPanel` and `epdfRegion` put your components in the viewer once it's ready, where they stay in your app: your injectors, your state and your CSS. Inside a toolbar item, `inject(EpdfToolbarItemContext)` gives `orientation()`, `edge()`, `variant()` and `size()` as signals, following the bar it sits in. `EpdfButton`, `EpdfMenu` and `EpdfMenuItem` let your templates use the viewer's `<epdf-button>`, `<epdf-menu>` and `<epdf-menu-item>` (`(select)`) without `CUSTOM_ELEMENTS_SCHEMA`. Inside the viewer, `inject(EpdfPdfViewerRef)` gives the `viewer` and the element as signals, the `epdfCommand` directive and `inject(EpdfCommands).commandOf(id)` give a command, and every service of `@embedpdf/angular` (`inject(EpdfSearch)`, …) works against the viewer's own kernel, `inject(EpdfStageRef)` against its pages' Stage; around it, `viewChild(EpdfPdfViewerRef)` gives the same. The main entry brings the built-in engine; `@embedpdf/viewer-angular/core` takes your own (`[engine]` is required there) and leaves PDFium out of the build. Both are safe to import and render on the server (Angular SSR), where the component renders the empty element.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `documents` is an input of each door's `<epdf-pdf-viewer>`, typed by that door like `src`: entries of `{ src, name, password, active }`. `EpdfPdfViewerBase` no longer declares it, so a door of its own (such as CloudPDF's) names its documents in its own words.
