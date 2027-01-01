# @embedpdf/angular

## 3.12.0

### Patch Changes

- [#1341](https://github.com/embedpdf/embed-pdf-viewer/pull/1341) by [@bobsingor](https://github.com/bobsingor) – Keep the text of the text box the cursor is in all selected when its field takes a new value
  before anyone types, so typing replaces that value.

## 3.11.0

### Minor Changes

- [#1317](https://github.com/embedpdf/embed-pdf-viewer/pull/1317) by [@bobsingor](https://github.com/bobsingor) – `provideEmbedPdf()` takes an `alert`: a message that a script in a PDF shows goes to it instead of the browser's alert. It gets the message and `{ documentId, title }`:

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

- [#1307](https://github.com/embedpdf/embed-pdf-viewer/pull/1307) by [@bobsingor](https://github.com/bobsingor) – `provideEmbedPdf()` takes an `openUri`: every website, email address and phone number a document opens goes to it instead of a new tab, from a link, a button or a bookmark. It gets the address, already checked, and `{ documentId }`, during the user's click:

  ```ts
  provideEmbedPdf(
    { engine, openUri: (uri) => inject(LinkDialog).ask(uri) },
    withStage(),
    withLink(),
  );
  ```

  It is called in an injection context, so it can use `inject()`, and so is the config's `fetch` now. `EpdfViewer.updateSettings({ openUri, fetch })` changes both while the viewer runs.

  While there is one, links have no `href`, so a middle click can't go past your app. `openExternalUri()`, the viewer's own way, can be imported from `@embedpdf/angular/runtime` for the links you leave to it.

- [#1329](https://github.com/embedpdf/embed-pdf-viewer/pull/1329) by [@bobsingor](https://github.com/bobsingor) – `provideEmbedPdf()` takes a `pickFile`: when a tool needs a file, it's asked for one instead of the browser's file dialog.

  ```ts
  provideEmbedPdf(
    {
      engine,
      pickFile: (request) =>
        request.kind === 'stamp'
          ? inject(StampPicker).pick()
          : pickFile(request),
    },
    withAnnotation(),
  );
  ```

  It gets `{ kind, accept, documentId, tool }`: what the file is for, which files make sense, the document it goes into, and the tool with the spot the user clicked. It returns a `File`, or `null` when the user picks none. It's called in an injection context, so it can use your services, and `EpdfViewer.updateSettings({ pickFile })` changes it while the viewer runs.
  - **You no longer need `withFilePicker()`.** The stamp and attachment tools open the browser's file dialog by themselves. An app that left it out on purpose turns that off with `pickFile` as `() => null`.
  - `withFilePicker()` is deprecated. A function you pass to it works until 4.0.
  - `pickFile()`, the viewer's own way, can be imported from `@embedpdf/angular/runtime`, for what you leave to it.

- [#1309](https://github.com/embedpdf/embed-pdf-viewer/pull/1309) by [@bobsingor](https://github.com/bobsingor) – `provideEmbedPdf()` takes a `saveFile` and a `printer`: every file the viewer saves, and every print, goes to them instead of a browser download and the print dialog.

  ```ts
  provideEmbedPdf(
    {
      engine,
      saveFile: (file, { kind, documentId }) =>
        kind === 'document'
          ? inject(Uploads).put(documentId, file)
          : saveFile(file),
    },
    withStage(),
  );
  ```

  `saveFile` gets the `File`, what it is (`kind`) and `{ documentId }`. Look at `kind`: a snapshot comes from a document too, and only `'document'` is the document itself. `EpdfDocuments` has a new `save()`: it saves the document with it, waits for it, and keeps the changes unsaved when it fails.

  `saveFile` and the printer's methods are called in an injection context, so they can use `inject()`. `EpdfViewer.updateSettings({ saveFile, printer })` changes both while the viewer runs. `saveFile()` and `browserPrinter()`, the viewer's own ways, can be imported from `@embedpdf/angular/runtime`; `saveFile()` now also takes a `File`.

- [#1330](https://github.com/embedpdf/embed-pdf-viewer/pull/1330) by [@bobsingor](https://github.com/bobsingor) – `EpdfSignature` has `reveal(field)`: it scrolls to a signature field, signed or not, for a list of a document's signatures of your own.

- [#1326](https://github.com/embedpdf/embed-pdf-viewer/pull/1326) by [@bobsingor](https://github.com/bobsingor) – Make `<epdf-stage [document]>` show the document it opened and no other. It showed the active document while its own loaded, after it failed, and even after a retry opened it; now it has no pages until its own document is there. It also closes that document when the source changes or the Stage goes, whatever id the document got by then, and it no longer closes a document it didn't open. `EpdfDocuments` has the new event `idChanged$`.

### Patch Changes

- [#1296](https://github.com/embedpdf/embed-pdf-viewer/pull/1296) by [@bobsingor](https://github.com/bobsingor) – `[epdfDocumentScope]` works on `<epdf-stage>` and `<epdf-page-view>` themselves, not only on an element around them. There, the Stage drew the active document's pages while its zoom, its scrolling and the services inside it acted on the document you named, and `inject(EpdfStageRef)` inside it wasn't that Stage. A Stage's `[document]` and a page view's `[documentId]` still win over the scope.

  Inside a Stage or a page view, read which document you're on with `injectDocumentScope()`: `inject(EpdfDocumentScope)` doesn't find a scope that's on the Stage or the page view itself.

- [#1328](https://github.com/embedpdf/embed-pdf-viewer/pull/1328) by [@bobsingor](https://github.com/bobsingor) – `<epdf-stage [document]>` closes only the document it opened. When that document had been closed and another one was opened under the same id, the Stage closed the other one as its source changed or it went.

## 3.10.0

### Patch Changes

- [#1288](https://github.com/embedpdf/embed-pdf-viewer/pull/1288) by [@bobsingor](https://github.com/bobsingor) – Pages, layers and toolbars draw under a Content-Security-Policy without `'unsafe-inline'`. The components set their own fixed styles through the browser's style objects; Angular wrote them as `style` attributes, which such a policy refuses, so the Stage had no layout and showed no pages. A `style` you put on a component still wins over the component's own.

## 3.9.0

### Minor Changes

- [#1281](https://github.com/embedpdf/embed-pdf-viewer/pull/1281) by [@bobsingor](https://github.com/bobsingor) – Read the document's signature verdict with `EpdfSignature.getDocumentVerdict()` or the
  `documentVerdict()` signal. Both return `null` before validation and for unsigned files.

- [#1273](https://github.com/embedpdf/embed-pdf-viewer/pull/1273) by [@bobsingor](https://github.com/bobsingor) – Use `EpdfSignature.hasPendingVerdicts()` and `hasValidationFailed()` to check whether signature results are pending or validation failed. Templates can read the same values from the `verdictsPending()` and `validationFailed()` signals.

## 3.8.0

### Minor Changes

- [#1254](https://github.com/embedpdf/embed-pdf-viewer/pull/1254) by [@bobsingor](https://github.com/bobsingor) – `provideEmbedPdf()` takes `sync` and `annotationNamePrefix`: every document opens with them unless it gives its own.

  `sync` takes an order (`'client'` or `'server'`) or a connection, `clientSync(connect)` or `serverSync(connect)`, and `connect` is called for each document as it opens. `annotationNamePrefix` is what the names of new annotations start with, one prefix per author. Change either later with `inject(EpdfViewer).updateSettings()`: the documents opened after it use the new one.

## 3.7.0

## 3.6.0

## 3.5.0

### Minor Changes

- [#1175](https://github.com/embedpdf/embed-pdf-viewer/pull/1175) by [@bobsingor](https://github.com/bobsingor) – Every method a docs page's Methods table lists is on its Angular service. Twenty were missing, though React, Vue and Svelte had them:
  - `EpdfForm`: `getFieldSettings()`, `addWidget()`, `updateWidget()`, `setButtonImage()`.
  - `EpdfCommands`: `getRefusal()`, `disableCommand()`, `enableCommand()`, `setDisabledCommands()`, `getDisabledCommands()`, `isCommandDisabled()`.
  - `EpdfRender`: `canRenderThumbnail()`, `handOverPictures()`, `getPicturePainter()`.
  - `EpdfDocuments`: `identify()`, `declineIdentity()`.
  - `EpdfAnnotation`: `isEditable()`.
  - `EpdfInteraction`: `canUseTool()`.
  - The Stage (`EpdfStage`, `EpdfStageRef`): `getCurrentDestination()`, `lockSettings()`, `getLock()`.

  Each has the plugin's own name and does what the plugin's method does. A read (`get*`, `is*`, `can*`) updates a template or a `computed()` that calls it, as the service's other reads do.

- [#1167](https://github.com/embedpdf/embed-pdf-viewer/pull/1167) by [@bobsingor](https://github.com/bobsingor) – `<epdf-form-layer>` shows what an empty field is for: the label of its purpose, in the `fields.placeholder` color, in a text box, a dropdown and a signature field, and on the field in design mode. A text box whose purpose is one of the web's names for a value (`name`, `email`, `organization`, `organization-title`) carries it as `autocomplete`. A field without a purpose is drawn as before. `EpdfForm` gains `prefill()` and `listPurposes()`, and `@embedpdf/angular/form` exports `formatDate()` and `parseDate()` for a date picker of your own.

  <epdf-form-layer> paints only the fields the user fills in: a box that isn't theirs (another person's field, a read-only one) gets no edge and no placeholder, and looks as the PDF has it. The day of signing gives the person whose date it is its hint as the box's tooltip and the control's `aria-description`. In design mode <epdf-annotation-layer> draws a lent field's outline, and a field tool's ghost carries the field's tint, outline and placeholder, see-through.

  <epdf-form-layer> paints a field anyone fills in in its own tint (`fields.anyoneTintColor`) and reads "Anyone" after its name; a box the `fillable` setting leaves out gets no tint. `EpdfForm` gains `designAssignment()` as a signal, and `setDesignAssignment()`, `getDesignAssignment()`, `assign()` and `canAssign()`.

- [#1181](https://github.com/embedpdf/embed-pdf-viewer/pull/1181) by [@bobsingor](https://github.com/bobsingor) – The form layer says which fields are required. The control of a required field has `aria-required`: a text box, a checkbox, a dropdown and a list. A radio button has none: the state is a radio group's, and a group's buttons stand apart on the page with no element around them. A signature field's and an image field's control is a button, whose role has no such state, so it has none either. Once the form's `fields.required` setting gives a color, a required field of the user's that is still empty has its edge in it, until it holds something; `--epdf-form-field-required` wins over the color. With no color given, a field looks as it did. `EpdfForm` has `validateValues()`.

- [#1183](https://github.com/embedpdf/embed-pdf-viewer/pull/1183) by [@bobsingor](https://github.com/bobsingor) – `EpdfForm` gains `isDesigning()` and the signal `designing()`: whether the form is being designed now.

- [#1190](https://github.com/embedpdf/embed-pdf-viewer/pull/1190) by [@bobsingor](https://github.com/bobsingor) – `EpdfForm` has `repeat()` and `canRepeat()`, the form plugin's new methods: a field shown at the same place on more pages as one step to undo, and whether a field can be repeated. `canRepeat()` is a read, so a template or a `computed()` that calls it updates.

- [#1169](https://github.com/embedpdf/embed-pdf-viewer/pull/1169) by [@bobsingor](https://github.com/bobsingor) – `<epdf-form-layer>` draws an image field's box (`control: 'image'`): with the signature plugin it is a button whose press makes the field the target, empty or filled, where the next mark goes in as its picture; it runs no script. Without the signature plugin the box is only its picture. An empty one shows its purpose, such as "Initials".

- [#1170](https://github.com/embedpdf/embed-pdf-viewer/pull/1170) by [@bobsingor](https://github.com/bobsingor) – `<epdf-form-layer>` shows its controls under any tool that neither fills nor designs the form, such as a stamp, a pen or zoom: the fields keep their tints, edges and placeholders, but the layer is `inert`, so they take no input and no pointer and the tool works over them. Before, the controls stood down under such a tool, so an empty field with no border of its own couldn't be seen while a mark was armed. Controls of the app's own do the same. The placeholder of a signature field and an image field is centred, where the mark and the picture go.

  `<epdf-annotation-layer>` draws a tool's preview, the armed stamp's preview and a drawing in progress above the form's fields, so a pen stroke or a mark over a field stays in sight, tint and all. Each `<epdf-stage>` and `<epdf-page-view>` page is its own stacking context now (`isolation: isolate`), so what a layer raises stays inside the page, under the next page and the Stage's overlays.

- [#1187](https://github.com/embedpdf/embed-pdf-viewer/pull/1187) by [@bobsingor](https://github.com/bobsingor) – `EpdfSignature` has `finish()` and `canFinish()`, the signature plugin's own: `finish()` seals a signer's part as their last step, and `canFinish()` says whether there is a field for them to sign. `canFinish()` updates a template or a `computed()` that calls it, as the service's other reads do.

### Patch Changes

- [#1188](https://github.com/embedpdf/embed-pdf-viewer/pull/1188) by [@bobsingor](https://github.com/bobsingor) – Show the form's focus ring on a push button, an image field and a signature field while they hold the cursor. `<epdf-form-layer>` drew the ring, in the form's `focus.color`, for a text box, a checkbox, a radio button, a dropdown and a list only: after `form.focus()`, `form.focusNext()` or a press these three showed nothing, and after Tab they showed the browser's own outline. They now show the same ring as the other fields, however the cursor got there, and the browser's outline no longer shows on them. A control of your own is drawn as before: the layer adds no ring to it.

  A press on one of the three now puts the cursor in it in Safari too, which gives a pressed button no focus of its own: the field is then the form's focused field, it shows the ring, and `form.focusNext()` goes on from it, as in every other browser. That holds for a signed signature field a session may only inspect, and for the layer's own control inside a control of yours (`native`).

- [#1189](https://github.com/embedpdf/embed-pdf-viewer/pull/1189) by [@bobsingor](https://github.com/bobsingor) – The annotation layer shows the ghost of a tool with fixed stamp bytes (`source: { kind: 'bytes', source }`): the stamp's image at the pointer, as for an armed stamp. Before, nothing showed. The layer now loads the ghost's image from the ghost itself (`getImageGhost(page).preview`).

## 3.4.0

### Minor Changes

- [#1138](https://github.com/embedpdf/embed-pdf-viewer/pull/1138) by [@bobsingor](https://github.com/bobsingor) – Draw a form field with your own template, and attach UI to a field.
  - `<epdf-form-layer>` takes controls as templates: `<ng-template [epdfFieldControl]="match" let-widget>` draws the boxes `match` says yes to, the first template that matches wins, and a box none matches is drawn as before. The template gets `widget` (the box, as `listWidgets()` gives it), `frame` (the box to draw into: the layer places, turns and scales it like the field), `native` (the layer's own control with the field's picture, to keep and add to, drawn with `[ngTemplateOutlet]="native"`), `setValue` (fills the field in, as typing does) and `focused`. Tab, `focus()` and `focusNext()` put the cursor in the first element inside your control that takes focus, and a click runs the field's own action after the value you wrote. Without a control template the layer draws what it drew.
  - `EpdfForm.widgetAnchorOf(widget)` gives the anchor of one box of a field for `<epdf-anchored>`, as a signal, and follows the box while the field is moved in design mode: a tag pinned to a field, or a card next to it. `widget` may be a function. `null` for `null`, or a box that isn't there.

- [#1141](https://github.com/embedpdf/embed-pdf-viewer/pull/1141) by [@bobsingor](https://github.com/bobsingor) – `<epdf-form-layer>` shows the fields a user may fill in in their group's color, and `<epdf-annotation-layer>` shows every field in its group's color in design mode. `EpdfForm` gains `setGroups()`, `listGroups()`, `getDesignGroup()`, `setDesignGroup()`, `moveToGroup()`, `listSelectedFields()`, `canSetGroup()`, the signals `groups()`, `designGroup()` and `selectedFields()`, and the streams `groupsChanged$` and `designGroupChanged$`. A document whose fields are in no group draws as before; set the form's `fields.tint` to `0` to show no group's color.

### Patch Changes

- [#1144](https://github.com/embedpdf/embed-pdf-viewer/pull/1144) by [@bobsingor](https://github.com/bobsingor) – `<epdf-scrollbar>` binds its track with `attachScrollbar` from `@embedpdf/web`, the one call every framework's bar makes. A press on the bar with any button now stays on the bar; a press with a button other than the main one used to reach the Stage below it.

- [#1136](https://github.com/embedpdf/embed-pdf-viewer/pull/1136) by [@bobsingor](https://github.com/bobsingor) – Announce each radio button of `<epdf-form-layer>` by its own option. Every button of a group was announced by the group's name alone ("Plan, radio button"), so a screen reader user couldn't tell them apart. Each button now has its option in its name ("Plan: monthly") and says where it comes in its group ("1 of 2") with `aria-posinset` and `aria-setsize`, since a group's buttons stand apart on the page with no group element around them.

- [#1146](https://github.com/embedpdf/embed-pdf-viewer/pull/1146) by [@bobsingor](https://github.com/bobsingor) – Let Tab get past a signature field in `<epdf-form-layer>` when the signature plugin isn't registered. The field is only its picture then, with nothing to focus, but Tab still went for it: the press was taken, the cursor stayed in the field before it, and the fields after it could not be reached with the keyboard. Tab and Shift+Tab now pass over it, and so do `focus()` and `focusNext()`. The same holds for a box drawn by a control of your own that has no element Tab stops at. With the signature plugin the field is a stop, as before.

## 3.3.0

### Minor Changes

- [#1091](https://github.com/embedpdf/embed-pdf-viewer/pull/1091) by [@bobsingor](https://github.com/bobsingor) – Each feature entry exports its plugin's commands as a list: `stageCommands` from `/stage`, `interactionCommands` from `/interaction`, `selectionCommands` from `/selection`, `annotationCommands` from `/annotation`, `historyCommands` from `/history`, `renderCommands` from `/render` and `documentCommands` from `/runtime`. `standardCommands` is these lists joined. To leave some commands out, spread the lists you want in place of `standardCommands`. `/interaction` also exports `toolCommand(id)`, the command behind `tool:<id>`, to give a tool of your own a shortcut.

  `standardCommands` gains `history:undo` (`Mod+Z`) and `history:redo` (`Mod+Shift+Z`, `Mod+Y`), from the history plugin's list. They run the history plugin's undo and redo, and stay disabled without `withHistory()` or while there is nothing to undo or redo. A command of your own with one of these ids still replaces the standard one when it comes after `...standardCommands` in the `commands` setting of `withCommands()`. With the standard commands in use, `registerCommand()` with one of these ids now needs `{ replace: true }`.

- [#1088](https://github.com/embedpdf/embed-pdf-viewer/pull/1088) by [@bobsingor](https://github.com/bobsingor) – `EpdfSignature` has `addValidationInfo()` and `canAddValidationInfo()`, as the signature plugin does.

### Patch Changes

- [#1092](https://github.com/embedpdf/embed-pdf-viewer/pull/1092) by [@bobsingor](https://github.com/bobsingor) – A production build no longer warns that `pvtsutils` is not ESM. The signature package moved to `pkijs` 4 and `asn1js` 4, which no longer use it. An `allowedCommonJsDependencies` entry for `pvtsutils` can go.

## 3.2.0

### Minor Changes

- [#1071](https://github.com/embedpdf/embed-pdf-viewer/pull/1071) by [@bobsingor](https://github.com/bobsingor) – `EpdfAnnotation` has `duplicate(refs, options)`, `canDuplicate(refs)`, `isMovable(ref)`, `selection.duplicate(options)` and `selection.canDuplicate()`.

- [#1075](https://github.com/embedpdf/embed-pdf-viewer/pull/1075) by [@bobsingor](https://github.com/bobsingor) – `EpdfForm` has `duplicate(fields, options)` and `duplicateWidgets(widgets, options)`.

### Patch Changes

- [#1074](https://github.com/embedpdf/embed-pdf-viewer/pull/1074) by [@bobsingor](https://github.com/bobsingor) – `<epdf-form-layer>` draws a field's picture where the field is now. A field that was moved, in Form design or with `updateWidget()`, kept its picture at the old place until the page's pictures were loaded again: the field showed in one place and took clicks in another.

## 3.1.0

## 3.0.0

### Major Changes

- [#711](https://github.com/embedpdf/embed-pdf-viewer/pull/711) by [@bobsingor](https://github.com/bobsingor) – Introduces the rebuilt Angular adapter for EmbedPDF v3. It provides reactive bindings, structural viewer and stage components, injectable capabilities, and headless feature layers through focused secondary entry points.

### Minor Changes

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Annotations in Angular: `@embedpdf/angular/annotation`.
  - `withAnnotation(options)` and `inject(EpdfAnnotation)`: the plugin's methods (`create()`,
    `update()`, `delete()`, `move()`, `export()`, `import()`, …), the State table as signals
    (`status()`, `selected()`, `hovered()`, `editing()`), the parts as namespaces
    (`selection`, `draft`, `text`, `tools`, `stamps`, `links`), every event as a stream
    (`created$`, `writeFailed$`, `selectionChanged$`, `tools.defaultsChanged$`, …) and the
    settings. The reads a template follows are members that take a value or a function:
    `watch(filter)`, `anchorOf(ref)`, `selection.properties()`, `tools.defaultsOf(id)` and
    `tools.propertiesOf(id)`. The checks (`canCreate()`, `canDelete(ref)`,
    `selection.canGroup()`, `stamps.isArmed()`) follow the document in a template.
  - `inject(EpdfComments)`: every thread with its page label as `threads()`, one as
    `threadOf(ref)`, the verbs (`reply()`, `setText()`, `setStatus()`, `setMarked()`, `delete()`,
    `deleteThread()`), the checks and `threadChanged$`.
  - `<epdf-annotation-layer>` draws a page's annotations, the selection's outline and handles, the
    tool's preview and the text boxes being typed in. Your own look for some annotations is an
    `<ng-template [epdfAnnotation]="predicate" let-annotation let-frame="frame">` inside it (a
    subtype works too: `epdfAnnotation="stamp"`); it draws into a frame placed, turned and scaled
    like the annotation, gets the layer's own drawing as `native`, and with
    `epdfAnnotationInteractive` (or a function of the active tool) takes the pointer.
    `<ng-template epdfHandle>` and `<ng-template epdfRotationHandle>` draw the handles your way.
  - `[epdfRichTextEditor]="annotation"` makes your element a text box's editor in a look, with the
    box's body style and `editing()` (`#editor="epdfRichTextEditor"`).
  - `<epdf-annotation-menu>`, `<epdf-annotation-draft-menu #menu>` (with `draft()`) and
    `<epdf-annotation-rotation-badge>` float your UI next to the selection, a polygon being drawn
    and a turn in progress, inside `<epdf-stage>`.
  - `withFilePicker(provider?)` gives the stamp and attachment tools their file: the browser's
    file dialog, your own function, or `null`, for every document the viewer opens.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add the Angular services for working with documents. `@embedpdf/angular/view-manager` has `withViewManager()` and `EpdfViewManager`, with `panes()` and `focusedPaneId()` as signals, the calls that split, close and move panes and their tabs, and `paneCreated$`, `paneRemoved$`, `focusChanged$` and `documentMoved$`. `@embedpdf/angular/page-edit` has `withPageEdit()` and `EpdfPageEdit`, to rotate, move, insert, delete and extract pages. `@embedpdf/angular/metadata` has `withMetadata()` and `EpdfMetadata`: the standard fields as `fields()` and their load state as `status()`, `update()`, `refresh()`, `canUpdate()`, `updated$` and `resynced$`, and your own fields as the `custom` namespace (`custom.fields()`, `custom.status()`, `custom.update()`, `custom.refresh()`, `custom.updated$`), which is never itself a signal. `@embedpdf/angular/actions` is now `withActions(config)`, `EpdfActions` (the calls, the checks, the settings and the streams such as `diagnosticReported$`) and `withActionsUi(handlers)`, which installs the browser's defaults for websites, printing and alerts on the active document's actions, in the same change that makes it ready; `handlers` replace any of them, and can be a function that runs once in an injection context, so they can use your services. `injectActionsUiAdapter()` is gone. Each entry re-exports its plugin, so registration travels with the UI.

  Every plugin service now has `getSettings()` next to `settings()`, working with or without a document. A check (`canUpdate()`, `canCopy()`, `isScriptingEnabled()`) read in a template, a `computed()` or an `effect()` is read again after each change of the viewer and wakes its reader only when its answer changes, so a button it disables follows the document, the selection and the permissions. A namespace's calls are built with `CapabilityBinding.namespaceMethod()`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Forms and signatures in Angular: `@embedpdf/angular/form` and `@embedpdf/angular/signature`.
  - `withForm(config)` and `inject(EpdfForm)`: the plugin's methods for reading, filling, form
    data and building (`setValue()`, `importValues()`, `export()`, `validate()`, `create()`,
    `update()`, `delete()`, …), the State table as signals (`fields()`, `status()`, `formKind()`,
    `selectedField()`), every event as a stream (`valueChanged$`, `validationRejected$`,
    `fieldCreated$`, …) and the settings. The checks (`canFill()`, `canDesign()`) follow the
    document in a template.
  - `form.valueOf(ref)` is one field's value as a signal, which wakes only when that field
    changes. `form.controlOf(ref)` is a field as a Reactive Forms `FormControl` for an input of
    your own (`<input [formControl]="name" />`): it holds the field's value, takes every change
    of it, fills in the field with the form's checks and scripts when it changes, and is disabled
    while the field can't be filled in. It needs `@angular/forms`, now an optional peer
    dependency.
  - `<epdf-form-layer>` puts a real HTML control over each field on its page: a text box that
    edits in the field's font, checkboxes and radio buttons, a dropdown, a list that keeps its own
    scroll position, push buttons that run their action, and "sign here" on a signature field
    with the signature plugin. A press on a field stays out of the page below and still reaches
    the field's PDF actions; the colors follow the form settings and the `--epdf-form-*` CSS
    variables.
  - `withSignature(config)` and `inject(EpdfSignature)`: signing, filling and checking signature
    fields (`sign()`, `placeMark()`, `fillField()`, `validate()`, …), `signatures()`,
    `protection()`, `target()`, `busy()`, `pending()` and `status()` as signals, the events as
    streams (`signed$`, `invalidationPredicted$`, `targetChanged$`, `signRequested$`, …), the
    settings, and `signerRows()`: the people whose marks the stamp plugin holds, each with their
    signatures and initials. The signers (`webCryptoSigner`, `remoteSigner`, `personalSigner` with
    `indexedDbKeyStore`, `createTestSigner`) come with the entry.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The adapter is set up and used the Angular way.
  - `provideEmbedPdf(config, ...features)` replaces `<epdf-viewer>`. It works in a component's
    `providers` (and that component can inject the viewer's services), a route's, or the app
    config. Plugins are features: `withStage()`, `withRender()`, `withInteraction()`,
    `withFeedback()`, in place of `stagePlugin()` arrays. `engine` may be a function that returns
    a promise (`() => import('@embedpdf/engine').then((m) => m.localEngine())`); the config also
    takes `identity`, `scope`, `accent` and `page`.
  - One service per plugin, in place of the `inject*()` functions: `inject(EpdfDocuments)`,
    `inject(EpdfDocument)` (with `pages()`), `inject(EpdfRender)`, `inject(EpdfInteraction)` (with
    `overrideCursor()`), `inject(EpdfViewer)` (`settings()`, `updateSettings()`, `status()`). Each
    has the plugin's methods, its State values as signals, its events as RxJS streams
    (`openFailed$`), and its settings. Under `[epdfDocumentScope]` they act on that document.
    `pluginService()` builds a plugin's service.
  - `<epdf-stage #stage="epdfStage">` is the Stage's API: every method, its State as signals
    (`zoomLevel()`, `currentPageIndex()`, `activeRules()`), `settings()`, `scrollMetrics()`, and
    streams (`pageChanged$`, `cameraChanged$`). New: `[(page)]`, `[(zoom)]`, and `[document]`,
    which opens a document for the Stage and follows the value. `injectZoom()`, `injectPages()`,
    `injectLayout()`, `injectStageSettings()` and `[epdfStageScope]` are removed.
  - `*epdfDocumentGate="let document; fallback: opening; locked: locked; error: failed"`: the
    ready document as context, and templates for a document waiting for its password and one that
    failed to open.
  - New: `<epdf-scrollbar>`, `<epdf-anchored>`, the render layer's sharp tiles when zoomed in,
    `epdfTheme()` and `saveFile()`.
  - Setup mistakes are numbered errors with the fix and a link: `EPDF-101` to `EPDF-105`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Stamps, measurements and redaction in Angular: `@embedpdf/angular/stamp`, `/measurement` and
  `/redaction`. Each entry re-exports its plugin, so registration travels with the UI.
  - `withStamp(options)` and `inject(EpdfStamp)`: the Stamps page's methods (`importLibrary()`,
    `createAsset()`, `armAsset()`, `placeAsset()`, …), the armed stamp as `armedAsset()`, the events
    as streams (`libraryChanged$`, `armChanged$`, …) and the settings. The libraries are
    `libraries()`, one library's stamps `assetsOf({ libraryId })`, and a stamp's picture
    `previewUrlOf(id)`, an image URL that follows the stamp and a picture that arrives later, and is
    released with the component that asked for it. `assetsOf()` and `previewUrlOf()` take a value
    or a function that reads signals. `persistStampLibraries(stamp, store)` and
    `restoreStampLibraries(stamp, store)` take the service, and `indexedDbByteStore()` is the
    browser's store for them.
  - `withMeasurement(options)` and `inject(EpdfMeasurement)`: the scales, calibration and
    measuring, `busy()`, `calibrationRequest()` and `lastReports()` as signals, a page's scale as
    `scaleOf(page)` and a measurement's `{ kind, value, label }` as `readoutOf(ref)`, the events
    as streams (`scaleChanged$`, `calibrationRequested$`, …) and the settings.
  - `withRedaction(options)` and `inject(EpdfRedaction)`: marking, applying, `pendingCount()`,
    `applying()` and `lastResult()` as signals, the marks waiting as `pending()` and one page's as
    `pendingOn(page)`, the checks (`canApply()`, `canUnmark(ref)`, …), which follow the document
    in a template, `applied$` and `pendingChanged$`, and the settings.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Your app's UI in Angular: commands, the toolbar, panels and translations.
  - `@embedpdf/angular/commands`: `withCommands({ commands })`, `standardCommands`, and
    `inject(EpdfCommands)` with the plugin's methods, `executed$`, the settings, and
    `commandOf(id)`, one command as a signal. `<button [epdfCommand]="'zoom:in'">` runs a command
    on click and keeps the button's `disabled`, `aria-pressed`, `title` and `hidden` in step; its
    template reference (`#zoomIn="epdfCommand"`) has `label()`, `icon()`, `shortcut()`, `enabled()`
    and `active()`. Keyboard shortcuts: `withCommandShortcuts()` for the whole page, or
    `epdfCommandShortcuts` on the element around one viewer. `formatShortcut()` shows a shortcut
    for the platform.
  - `@embedpdf/angular/toolbar`: `<epdf-toolbar [bar]>` fits itself to its width (items get
    smaller, groups fold, the rest goes into a "More" menu) and takes every part as a template:
    `epdfToolbarCommand`, `epdfToolbarCustom="name"`, `epdfToolbarCollapsed`,
    `epdfToolbarGroupTrigger`, `epdfToolbarSeparator`, `epdfToolbarOverflowTrigger` and
    `epdfToolbarOverflowMenu`, each with a plain default. The bar's vocabulary (`group()`,
    `item()`, `custom()`, `addItem()`, …) is exported with it.
  - `@embedpdf/angular/shell`: `withShell()` and `inject(EpdfShell)`, with `openSurfaces()` and
    `openMenus()` as signals, the events as streams, and `shell.surface('comments')`: `isOpen()`,
    `props()`, `open()`, `close()` and `toggle()`, closed and doing nothing until a document is
    open. `<button epdfPanelToggle="comments" epdfPanelToggleExclusive="right">` toggles a panel
    and sets `aria-expanded`.
  - `@embedpdf/angular/i18n`: `withI18n(options)`, `inject(EpdfI18n)` with `locale()`,
    `direction()`, `locales()`, `loading()` and `translator()` as signals, and the `epdfT` pipe:
    `{{ 'toolbar.save' | epdfT }}`, `{{ 'search.results' | epdfT: { params: { count } } }}`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Pages on their own, text selection, search and links in Angular, each a secondary entry point.
  - `@embedpdf/angular/page-view`: `<epdf-page-view [page] [width]>` shows one page without a
    Stage, with the layers between its tags; `[documentId]` (the document `[epdfDocumentScope]`
    names, else the active one, without it), `[pageFrame]`, and the `epdfFallback` and
    `epdfPageChrome` templates. It takes pointer input for the tools when the interaction plugin
    is registered, and anchored UI inside it is placed on screen so nothing around it clips it.
  - `@embedpdf/angular/selection`: `withSelection()`, `inject(EpdfSelection)` (the selection's
    methods, `hasSelection()`, `isSelecting()`, `range()` and `pages()` as signals, `changed$`,
    `committed$`, `cleared$`, the settings), `<epdf-selection-layer>`, `<epdf-selection-menu>` and
    `<epdf-selection-handles>` inside `<epdf-stage>`, `<epdf-selection-clipboard>` and
    `copySelection()`.
  - `@embedpdf/angular/search`: `withSearch()`, `inject(EpdfSearch)` (the search's methods, its
    state as signals, `hits()` and `hitsOn(page)`, `completed$` and the other events, the
    settings) and `<epdf-search-layer (hitClick)>`, whose matches take clicks only while
    `(hitClick)` is listened to.
  - `@embedpdf/angular/link`: `withLink()`, `inject(EpdfLink)` (with `activated$`), and
    `<epdf-link-layer>` with the `<ng-template epdfLink let-link let-native="native">` template.
    While either is there, a website link opens in a new tab.
  - `@embedpdf/angular/interaction` adds `<epdf-page-pointer-source>`, a page's pointer input for
    a page surface of your own.
  - `@embedpdf/angular/testing`: `EpdfStageHarness` and `EpdfSearchLayerHarness`, test harnesses
    built on `@angular/cdk/testing` (an optional peer dependency).

- [#788](https://github.com/embedpdf/embed-pdf-viewer/pull/788) by [@bobsingor](https://github.com/bobsingor) – Rename `EpdfPageContext.toPagePoint()` to `toContentPoint()` and align the
  Angular page context with the content-space page transform API.

- [#891](https://github.com/embedpdf/embed-pdf-viewer/pull/891) by [@bobsingor](https://github.com/bobsingor) – New entry `@embedpdf/angular/attachment`: `withAttachment()` and the `EpdfAttachment` service, with the files, the selected files, the load state, `canAdd()` and `canDownload()` as signals, the calls that select, add, remove, save and go to files, and `changed$` and `resynced$`. Reading it reads the document's attachments.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The stage pages facade names its backward step `previous` instead of `prev`, matching the stage's `previousPage`.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – Follows the documents, interaction and stage contracts: `injectDocuments` exposes the renamed document operations and a readonly `docs` signal; the stage facades read through `getSettings` and the page registry (`injectPages().pageCount`, `injectPageList().pages` come from `documents.listPages`); `<epdf-stage>` binds the host lens; the actions adapter navigates with `goToPageIndex`. `<epdf-render-layer>` binds the render host lens (`renderSource`, `getSourceKey`). Phase 4: `injectCapabilityEvent`, `injectDocumentEvent` and `injectStageEvent` subscribe a hook for the injector's lifetime; `[epdfStageScope]` binds a subtree to a stage lens and `<epdf-stage>` provides its own lens to projected content, so the stage facades take an optional token (`token` on `<epdf-stage>` is optional too).

- [#793](https://github.com/embedpdf/embed-pdf-viewer/pull/793) by [@bobsingor](https://github.com/bobsingor) – NEW `@embedpdf/angular/actions` entry: `injectActionsUiAdapter(handlers?)` — Angular's spelling of React's `useActionsUiAdapter` (the `inject*` law), installing the SHARED default policy from `@embedpdf/web` so the two bindings can never drift; re-exports the `@embedpdf/plugin-actions` contract. The parity gate goes green (`actions` ported; `anchored` consciously added to PENDING).

- [#885](https://github.com/embedpdf/embed-pdf-viewer/pull/885) by [@bobsingor](https://github.com/bobsingor) – `@embedpdf/angular/outline`: `withOutline()` and the `EpdfOutline` service for the document's outline (its bookmarks): its State table as signals (`rows()`, `current()`, `canEdit()`, …), its calls, and the streams `changed$` and `resynced$`. Reading the service reads the outline.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The page's layers say what they paint:
  - **`<epdf-render-layer>`** leaves out of the page picture what a layer on the page paints: the annotations while `<epdf-annotation-layer>` is there, the form fields while `<epdf-form-layer>` is. Its `annotations` and `formFields` inputs decide for themselves when set; left out, a part no layer paints is drawn when the user may read it. Setting `annotations` to `false` next to an annotation layer is no longer needed.
  - **`<epdf-form-layer>`** paints each field at rest as the engine draws it, in the state it shows, with the controls above while the tool fills forms. Hidden widgets get neither.
  - `canFill` and the signature checks take the field.
  - **Runtime:** `paintsPagePart()` and `injectPaintedParts()` replace `publishPageLayerFact()` and `PageLayerFacts`.

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – `injectFontCss(font)` from `/fonts`: a signal of the CSS to draw text in a font as the engine draws it, with its programs mounted while the injector lives. `EpdfFonts.fontCss(font)` is the same signal without the mounting.

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – A `fonts` entry: `withFonts()` and the `EpdfFonts` service (the list and its status as signals), and `injectFontMounts(programs)` in `/runtime`. A free text box mounts the programs its text is drawn in, a text field's editor is laid out again once its fonts are found, and a list box draws its rows in the widget's font. `mountWebFont` is no longer exported from `/runtime`.

- [#942](https://github.com/embedpdf/embed-pdf-viewer/pull/942) by [@bobsingor](https://github.com/bobsingor) – `EpdfForm` has `focus()`, `focusNext()`, `getFocusedField()`, the `focusedField()` signal and `focusChanged$`, and `<epdf-form-layer>` fields take the form's cursor: Tab and Shift+Tab move through the fields in the document's order across pages that aren't on screen, and the arrow keys move between a radio group's buttons.

- [#775](https://github.com/embedpdf/embed-pdf-viewer/pull/775) by [@bobsingor](https://github.com/bobsingor) – Move Angular Stage input handling to the shared web surface controller, with lens-scoped interaction and native touch pan, pinch, fling, double-tap, and long-press gestures. Interaction now defaults on when the hub is present and can be disabled for secondary lenses.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `@embedpdf/angular/history`: undo and redo, `withHistory()` and `inject(EpdfHistory)` (`undo()`, `redo()`, the signals `canUndo()`, `canRedo()`, `undoLabel()`, `redoLabel()`, and `undone$`, `undoFailed$`).

  An annotation or a field that shows again before the page's next pictures arrive, such as one an undo brings back, shows its picture at once.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `epdfSelectionClipboard` on an element of yours (`<div tabindex="0" epdfSelectionClipboard>`), the same shape as `epdfCommandShortcuts`, copies only while focus is inside it, for a page with more than one viewer, as that directive does for the other keys. `<epdf-selection-clipboard />` still copies anywhere on the page. `EpdfSelectionClipboard` is now a directive serving both; import it as before.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The `epdfSurfaceFocus` directive (`<input epdfSurfaceFocus="search" epdfSurfaceFocusSelect>`) puts the cursor in its element when the panel it names asks for it (`open(id, { focus: true })`, or a command whose `panel` says `focus`), also when the element appears while the request is up; `epdfSurfaceFocusSelect` selects an input's text, so typing replaces it.

- [#876](https://github.com/embedpdf/embed-pdf-viewer/pull/876) by [@bobsingor](https://github.com/bobsingor) – Tapping a form field or editing a free text box on iOS no longer zooms the page in: their editors lay their text out at 16 px or more and draw it back at the page's size. `[epdfRichTextEditor]` now also makes your element fill its parent at that legible size, so draw the box's fill, border and padding on the parent: anything on the element itself scales with its text.

- [#920](https://github.com/embedpdf/embed-pdf-viewer/pull/920) by [@bobsingor](https://github.com/bobsingor) – The Stage draws the `zoom` tool's box while you drag, dashed in the accent color (the stage's `zoomBox` setting, or the `--epdf-zoom-box-*` variables). With interaction on, it registers the tool's handler for its own view only.

- [#999](https://github.com/embedpdf/embed-pdf-viewer/pull/999) by [@bobsingor](https://github.com/bobsingor) – The viewer takes `null` for `identity` and `scope`, as its settings read them: `identity: null` is nobody, and `scope: null` lets the user do everything.

- [#939](https://github.com/embedpdf/embed-pdf-viewer/pull/939) by [@bobsingor](https://github.com/bobsingor) – `injectPictureState()` from `@embedpdf/angular/render` gives a component drawn on a page whether that page's picture is on screen in its view, as a signal of `{ status, slow }`, from the render plugin's `getPictureState`. Show a loading indicator while `status` is `'loading'` and `slow` is true. `<epdf-render-layer>` reports its page `loading` until its whole-page picture is on screen, and a render that fails; the box it lends a plugin that paints the pictures hands that plugin the page's report.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – The page context, page surfaces and stage facades expose `ref: PageRef` instead of a bare page object number.

- [#890](https://github.com/embedpdf/embed-pdf-viewer/pull/890) by [@bobsingor](https://github.com/bobsingor) – `EpdfPageEdit` has `selected()`, the selected pages as a signal, and `select(pages)`. Page-edit positions are `position` now, in place of `placement`.

- [#957](https://github.com/embedpdf/embed-pdf-viewer/pull/957) by [@bobsingor](https://github.com/bobsingor) – The Stage ref from `@embedpdf/angular/stage` has `listCurrentPages()`: the pages you're on, the current spread while it fits across the view, else the current page.

- [#936](https://github.com/embedpdf/embed-pdf-viewer/pull/936) by [@bobsingor](https://github.com/bobsingor) – `<epdf-render-layer>` lends its box to the plugin that paints its view's pictures (`handOverPictures` in the render plugin): it calls the painter's `paint` once per page, `update` as the page moves, and `destroy` when the page goes or the pictures are given back, and fetches no picture of its own meanwhile.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The form layer draws a widget with the painter (SVG text in the engine's own faces) while its look is pending or its picture is of an older version, and the engine's picture otherwise, taken from the form plugin: a typed value, a calculation or a restyle shows at once. The annotation layer applies the same rule, and takes its appearance scale from the render plugin: in design mode a form field being resized, or one restyled or newly placed, shows at once, drawn by the same painter. A scene's text is drawn in the faces its glyphs name, mounted while it shows. `@embedpdf/angular/runtime` has `<svg:g [epdfSvgShapes]>`, a scene's shapes as SVG elements. A text field's editor shows the text being typed where the engine will draw it, in the same face and size.

- [#931](https://github.com/embedpdf/embed-pdf-viewer/pull/931) by [@bobsingor](https://github.com/bobsingor) – `<epdf-render-layer thumbnail />` draws the page's thumbnail instead of its full picture: one small picture of the whole page, without tiles, which needs only `doc.render.thumbnail`. Use it in a strip of thumbnails or a page picker, so they show for sessions that may have thumbnails but not render pages.

- [#980](https://github.com/embedpdf/embed-pdf-viewer/pull/980) by [@bobsingor](https://github.com/bobsingor) – New `<epdf-snapshot-layer>` in `/render`: the snapshot tool's box on each page, in the `snapshot.box` colors. New `<epdf-snapshot-menu>`: your UI by the snapshot, once it's taken. `EpdfRender` has `canSnapshot()`, `getSnapshot()`, `clearSnapshot()` and `snapshotChanged$`. `copyImage` comes from `/runtime`, beside `saveFile`.

- [#1003](https://github.com/embedpdf/embed-pdf-viewer/pull/1003) by [@bobsingor](https://github.com/bobsingor) – Follows the plugins: `CommandDefinition`, `FormField`, `selectionHandleGeometry`, `CustomSlotContext`, and an actions adapter's `goToPage(pageIndex)`.

- [#923](https://github.com/embedpdf/embed-pdf-viewer/pull/923) by [@bobsingor](https://github.com/bobsingor) – `provideEmbedPdf({ fetch })`: your own `fetch` for documents at a URL, to add headers or cookies.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `withCommandShortcuts({ onRefused })` and the `epdfCommandShortcuts` directive's `(refused)` output report a key whose command is turned off or not allowed, with why (`RefusedShortcut`); the key no longer reaches the browser. `<epdf-selection-clipboard>` fires `(refused)` when Ctrl/Cmd+C or the browser's Copy meets a selection the user may not copy.

  The toolbar entry exports the bar vocabulary only: `ChromeSchema`, `FrameSchema`, `MenuSchema`, `MenuSection`, `chromeHelpers`, `defineChrome`, `validateChrome`, `addItem`, `removeItems` and `replaceItem` are gone with the chrome schema they edited. `custom(name)` without a command makes an item that never leaves the bar.

- [#949](https://github.com/embedpdf/embed-pdf-viewer/pull/949) by [@bobsingor](https://github.com/bobsingor) – The headless toolbar draws an item that grows (`grow: true`) in a box that takes the room the bar has left, and its section with it, measuring the item at its own length (`ownLengthOf`). Each section is spaced as the layout says (`spacing`): centered between the others, after the toolbar's gap, or neither.

- [#1000](https://github.com/embedpdf/embed-pdf-viewer/pull/1000) by [@bobsingor](https://github.com/bobsingor) – Follows the plugins: `EpdfAttachment` has `create`, `delete`, `canCreate` and `canDelete`; `EpdfViewManager` has `deletePane` and `paneDeleted$`; `EpdfLink.readAllLinks`, `EpdfStamp.getAssetBytes`, `EpdfFonts.readProgram`, `EpdfActions.readActionTree`; a command's `shortcutLabel`.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `EpdfDocuments` has `canOpenFiles()`, the documents capability's: whether the engine opens a file from the user's computer.

  `commandOf(id)` always gives a command, and so does the `epdfCommand` directive's `command`: an id no plugin registered comes back labelled with its id, neither visible nor enabled (so its button is hidden), and warns once in development with the closest id there is. `run()` on the directive always returns its promise.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `<epdf-toolbar orientation="vertical">` stands a toolbar on its side: it measures heights and fits the height it's given, stacks its sections top, middle and bottom, and draws every command at `'icon'`, with the default menus opening beside it. `<epdf-toolbar>` is now a `role="toolbar"` with `aria-orientation`, so an `aria-label` on it names it, and one tab stop: the arrow keys along it move between its items (the first focusable element of your own item is its stop), past disabled ones, with Home and End to the ends and Left and Right swapped in right-to-left text. The default "More", folded-group and group-trigger menus open on their first row and take the arrow keys, typeahead, Enter, and Escape, which closes the menu and puts focus back on its button; the toolbar drawing again while one is open leaves focus where it is. The measuring copies are `inert`. `[separatorWidth]` is the separator's thickness across the toolbar, and `EpdfToolbarCustomContext.measure` takes a length: the item's height in a vertical toolbar.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `provideEmbedPdf({ kernel })` gives an injector a kernel someone else created and owns: every service, component and directive under it works against that kernel, and the injector neither starts nor destroys it. Its plugins are the kernel's, so a feature's services, providers and setup work while its plugins aren't registered again. The full viewer's Angular wrapper gives the templates you put in the viewer one of these.

  `EpdfStageRef` in `@embedpdf/angular/stage` is the Stage's API to inject: every method of the Stage, its state as signals (`zoomLevel()`, `currentPageIndex()`, `pageCount()`, …), `settings()` and its events as streams (`pageChanged$`, …). Inside `<epdf-stage>`, `inject(EpdfStageRef)` is that Stage, with its `[token]` view and its `[document]`; anywhere else under a viewer it drives the main view of the document in scope, or of the active document, and with no document its signals read empty and its methods refuse with `not-ready`. `<epdf-stage>` extends it, so the two have the same members; from around a Stage, `#stage="epdfStage"` and `viewChild(EpdfStage)` still reach it. `withStage()` provides it.

  `<epdf-toolbar>`: a custom item whose `epdfToolbarCustom` template draws nothing in the `'measure'` layer, but draws in the `'live'` one, is measured where it renders, by the length it reports with `measure`; its empty copy in the hidden measurement layer no longer reports a length that competes with it.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `EpdfMetadata` loads the metadata of the document it reads, once that document is ready, and has `ensureLoaded()`; `pluginService()` takes an `ensure` for any plugin that loads its state on demand (its state declaration's, by default).

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `<epdf-stage>` loses its `interaction`, `panFallback` and `zoomGestures` inputs: they are the view's settings now (`stagePlugin({ token, interaction: false })`, or `updateSettings()` while the app runs). `injectLayout()`'s setters change the settings through `updateSettings()`.

- [#923](https://github.com/embedpdf/embed-pdf-viewer/pull/923) by [@bobsingor](https://github.com/bobsingor) – `EpdfStageRef` (and so the `<epdf-stage>` component) has `canZoomIn()` and `canZoomOut()`, whether the zoom is below the Stage's `maxZoom` or above its `minZoom`.

### Patch Changes

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The type declarations are complete for an app that compiles against the built package.
  - Every service built with `pluginService()` (`EpdfDocuments`, `EpdfSearch`, `EpdfForm`, …) has
    its methods, signals and streams in the declarations. A service's base class is now named,
    `PluginServiceClass<SearchCapability, …>`, and the app's compiler works out each member from
    the plugin's types, so the declarations no longer import packages `@embedpdf/angular` doesn't
    depend on (`@embedpdf/engine-core`, `@embedpdf/core-acrojs`).
  - No entry point's declarations import the entry point itself by its public name
    (`@embedpdf/angular/runtime` inside the runtime entry point, `@embedpdf/angular/stage` inside
    the stage one).
  - New type: `PluginServiceClass`, what `pluginService()` returns.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `<epdf-render-layer>` fixes, found in the docs' browser pass:
  - The page picture's URL is set on the image the moment it exists, like the other adapters, instead of through a binding. A binding applied it at the next change detection, and a page redrawn before that had already revoked it: the image lost its picture until the next one came (a failed `blob:` load in the console).
  - A sharp tile tells the render plugin it's gone as its element is destroyed. It used an output, which Angular drops once the directive is destroyed (NG0953), so the plugin kept counting the tile as painted.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `<epdf-render-layer>` in an `<epdf-page-view>` given another page releases the old page's tile demand (it was kept until the layer went, and then the new page was released instead), and plans the new page even when its size is the same.

- [#1013](https://github.com/embedpdf/embed-pdf-viewer/pull/1013) by [@bobsingor](https://github.com/bobsingor) – `[epdfCommand]` and `<epdf-toolbar>`'s default command button say `aria-pressed` only for a toggle, and say `false` while the toggle is off; an action button no longer says it at all. A button whose command opens a menu says `aria-expanded` while its menu is open.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The annotation, form, measurement, signature and stamp entry points use the shared implementations in `@embedpdf/web` and the plugins; nothing they do changes. `SignerRow` is the signature plugin's own type now (the same fields, read-only), and `restoreStampLibraries` from `@embedpdf/angular/stamp` is the plugin's own, which takes `EpdfStamp` as it is.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A service method named `get*` or `list*` is now a read too, like `can*`, `is*` and `has*`: called in a template, a `computed()` or an `effect()`, it follows its answer, as in every adapter.

  Without a document, a service method that returns a promise (`form.setValue`, `signature.placeMark`) now returns a rejected promise with `not-ready`, so `.catch()` sees it; other methods still throw.

  The page context's conversions, the Stage's page layout and projector, the page view's transform and projector, the page pointer listener, the scrollbar's geometry and presses, the tool cursors, anchored UI's measuring and the settings merge now come from `@embedpdf/web` and `@embedpdf/core`, shared with every framework.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The toolbar, commands, search, selection and link bindings use the shared implementations in `@embedpdf/core-ui`, `@embedpdf/web` and the plugins; nothing they do changes. `BoundCommand` comes from `@embedpdf/plugin-commands` (the same fields), the toolbar's view types are aliases of core-ui's, and `copySelection` is `@embedpdf/web`'s, re-exported.

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – A text field's editor mounts every program its layout names: with the fonts plugin, its own font's program, the fallbacks and the last resort.

  Scene shapes apply their whole `style`, not only a blend mode, so form text draws as runs.

  The viewer's kernel measures text with the browser (`browserTextMeasurer()`), so a form field's text draws in the fonts the engine writes it in before the engine's picture arrives.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `injectDocuments()` follows the documents capability: `download` and `downloadLayer` (were `save` and `saveLayer`), `retry(id, options)`, and `docs` as `DocumentInfo[]`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `EpdfForm.canRestoreAttribution()` and `EpdfForm.canWriteScripts()`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `EpdfForm.reorderCalculations()`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `EpdfForm.getWidget()`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `EpdfForm.deleteWidget()`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) –
  - `controlOf()` follows its field at once: the form shows a write as soon as it's made, so the control takes the field's value, a refused or rewritten one included, without waiting for the engine.

- [#793](https://github.com/embedpdf/embed-pdf-viewer/pull/793) by [@bobsingor](https://github.com/bobsingor) – Route the Stage adapter's interaction dependency through the bundle-safe plugin contract entry instead of the interaction implementation root.

- [#883](https://github.com/embedpdf/embed-pdf-viewer/pull/883) by [@bobsingor](https://github.com/bobsingor) – The runtime hands the kernel the browser's printer (`browserPrinter()` from `@embedpdf/web`), and the documents service has `preparePrint()`, `print()` and `getPrintQuality()`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `EpdfPageEdit.reorder()` and `EpdfAnnotation.reorder()` with `reordered$`, in place of `move()` and `moved$`.

- [#895](https://github.com/embedpdf/embed-pdf-viewer/pull/895) by [@bobsingor](https://github.com/bobsingor) – A renderer that draws free text itself with `[epdfRichTextEditor]` shows the text of every text box, including the ones saved in the PDF. Before, a saved box that wasn't being edited drew empty until it was double-clicked. Typing in such a box works too: the element takes focus when editing starts, where before the keys went to the page.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The toolbar's default "More" menu no longer lays an invisible backdrop over the whole page: it closes on a press anywhere outside it and its button.

  The render layer no longer adds a `<style>` element to the page (the tile fade's keyframes are gone with `tiles.fadeMs`), so it needs no nonce under a `style-src` without `'unsafe-inline'`.

## 3.0.0-next.23

### Minor Changes

- [#999](https://github.com/embedpdf/embed-pdf-viewer/pull/999) by [@bobsingor](https://github.com/bobsingor) – The viewer takes `null` for `identity` and `scope`, as its settings read them: `identity: null` is nobody, and `scope: null` lets the user do everything.

- [#1003](https://github.com/embedpdf/embed-pdf-viewer/pull/1003) by [@bobsingor](https://github.com/bobsingor) – Follows the plugins: `CommandDefinition`, `FormField`, `selectionHandleGeometry`, `CustomSlotContext`, and an actions adapter's `goToPage(pageIndex)`.

- [#1000](https://github.com/embedpdf/embed-pdf-viewer/pull/1000) by [@bobsingor](https://github.com/bobsingor) – Follows the plugins: `EpdfAttachment` has `create`, `delete`, `canCreate` and `canDelete`; `EpdfViewManager` has `deletePane` and `paneDeleted$`; `EpdfLink.readAllLinks`, `EpdfStamp.getAssetBytes`, `EpdfFonts.readProgram`, `EpdfActions.readActionTree`; a command's `shortcutLabel`.

## 3.0.0-next.22

### Minor Changes

- [#980](https://github.com/embedpdf/embed-pdf-viewer/pull/980) by [@bobsingor](https://github.com/bobsingor) – New `<epdf-snapshot-layer>` in `/render`: the snapshot tool's box on each page, in the `snapshot.box` colors. New `<epdf-snapshot-menu>`: your UI by the snapshot, once it's taken. `EpdfRender` has `canSnapshot()`, `getSnapshot()`, `clearSnapshot()` and `snapshotChanged$`. `copyImage` comes from `/runtime`, beside `saveFile`.

## 3.0.0-next.21

### Minor Changes

- [#957](https://github.com/embedpdf/embed-pdf-viewer/pull/957) by [@bobsingor](https://github.com/bobsingor) – The Stage ref from `@embedpdf/angular/stage` has `listCurrentPages()`: the pages you're on, the current spread while it fits across the view, else the current page.

## 3.0.0-next.20

### Minor Changes

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – `injectFontCss(font)` from `/fonts`: a signal of the CSS to draw text in a font as the engine draws it, with its programs mounted while the injector lives. `EpdfFonts.fontCss(font)` is the same signal without the mounting.

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – A `fonts` entry: `withFonts()` and the `EpdfFonts` service (the list and its status as signals), and `injectFontMounts(programs)` in `/runtime`. A free text box mounts the programs its text is drawn in, a text field's editor is laid out again once its fonts are found, and a list box draws its rows in the widget's font. `mountWebFont` is no longer exported from `/runtime`.

- [#942](https://github.com/embedpdf/embed-pdf-viewer/pull/942) by [@bobsingor](https://github.com/bobsingor) – `EpdfForm` has `focus()`, `focusNext()`, `getFocusedField()`, the `focusedField()` signal and `focusChanged$`, and `<epdf-form-layer>` fields take the form's cursor: Tab and Shift+Tab move through the fields in the document's order across pages that aren't on screen, and the arrow keys move between a radio group's buttons.

- [#939](https://github.com/embedpdf/embed-pdf-viewer/pull/939) by [@bobsingor](https://github.com/bobsingor) – `injectPictureState()` from `@embedpdf/angular/render` gives a component drawn on a page whether that page's picture is on screen in its view, as a signal of `{ status, slow }`, from the render plugin's `getPictureState`. Show a loading indicator while `status` is `'loading'` and `slow` is true. `<epdf-render-layer>` reports its page `loading` until its whole-page picture is on screen, and a render that fails; the box it lends a plugin that paints the pictures hands that plugin the page's report.

- [#936](https://github.com/embedpdf/embed-pdf-viewer/pull/936) by [@bobsingor](https://github.com/bobsingor) – `<epdf-render-layer>` lends its box to the plugin that paints its view's pictures (`handOverPictures` in the render plugin): it calls the painter's `paint` once per page, `update` as the page moves, and `destroy` when the page goes or the pictures are given back, and fetches no picture of its own meanwhile.

- [#931](https://github.com/embedpdf/embed-pdf-viewer/pull/931) by [@bobsingor](https://github.com/bobsingor) – `<epdf-render-layer thumbnail />` draws the page's thumbnail instead of its full picture: one small picture of the whole page, without tiles, which needs only `doc.render.thumbnail`. Use it in a strip of thumbnails or a page picker, so they show for sessions that may have thumbnails but not render pages.

- [#949](https://github.com/embedpdf/embed-pdf-viewer/pull/949) by [@bobsingor](https://github.com/bobsingor) – The headless toolbar draws an item that grows (`grow: true`) in a box that takes the room the bar has left, and its section with it, measuring the item at its own length (`ownLengthOf`). Each section is spaced as the layout says (`spacing`): centered between the others, after the toolbar's gap, or neither.

### Patch Changes

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – A text field's editor mounts every program its layout names: with the fonts plugin, its own font's program, the fallbacks and the last resort.

  Scene shapes apply their whole `style`, not only a blend mode, so form text draws as runs.

  The viewer's kernel measures text with the browser (`browserTextMeasurer()`), so a form field's text draws in the fonts the engine writes it in before the engine's picture arrives.

## 3.0.0-next.19

### Minor Changes

- [#920](https://github.com/embedpdf/embed-pdf-viewer/pull/920) by [@bobsingor](https://github.com/bobsingor) – The Stage draws the `zoom` tool's box while you drag, dashed in the accent color (the stage's `zoomBox` setting, or the `--epdf-zoom-box-*` variables). With interaction on, it registers the tool's handler for its own view only.

- [#923](https://github.com/embedpdf/embed-pdf-viewer/pull/923) by [@bobsingor](https://github.com/bobsingor) – `provideEmbedPdf({ fetch })`: your own `fetch` for documents at a URL, to add headers or cookies.

- [#923](https://github.com/embedpdf/embed-pdf-viewer/pull/923) by [@bobsingor](https://github.com/bobsingor) – `EpdfStageRef` (and so the `<epdf-stage>` component) has `canZoomIn()` and `canZoomOut()`, whether the zoom is below the Stage's `maxZoom` or above its `minZoom`.

## 3.0.0-next.18

## 3.0.0-next.17

## 3.0.0-next.16

### Minor Changes

- [#891](https://github.com/embedpdf/embed-pdf-viewer/pull/891) by [@bobsingor](https://github.com/bobsingor) – New entry `@embedpdf/angular/attachment`: `withAttachment()` and the `EpdfAttachment` service, with the files, the selected files, the load state, `canAdd()` and `canDownload()` as signals, the calls that select, add, remove, save and go to files, and `changed$` and `resynced$`. Reading it reads the document's attachments.

- [#885](https://github.com/embedpdf/embed-pdf-viewer/pull/885) by [@bobsingor](https://github.com/bobsingor) – `@embedpdf/angular/outline`: `withOutline()` and the `EpdfOutline` service for the document's outline (its bookmarks): its State table as signals (`rows()`, `current()`, `canEdit()`, …), its calls, and the streams `changed$` and `resynced$`. Reading the service reads the outline.

- [#876](https://github.com/embedpdf/embed-pdf-viewer/pull/876) by [@bobsingor](https://github.com/bobsingor) – Tapping a form field or editing a free text box on iOS no longer zooms the page in: their editors lay their text out at 16 px or more and draw it back at the page's size. `[epdfRichTextEditor]` now also makes your element fill its parent at that legible size, so draw the box's fill, border and padding on the parent: anything on the element itself scales with its text.

- [#890](https://github.com/embedpdf/embed-pdf-viewer/pull/890) by [@bobsingor](https://github.com/bobsingor) – `EpdfPageEdit` has `selected()`, the selected pages as a signal, and `select(pages)`. Page-edit positions are `position` now, in place of `placement`.

### Patch Changes

- [#883](https://github.com/embedpdf/embed-pdf-viewer/pull/883) by [@bobsingor](https://github.com/bobsingor) – The runtime hands the kernel the browser's printer (`browserPrinter()` from `@embedpdf/web`), and the documents service has `preparePrint()`, `print()` and `getPrintQuality()`.

- [#895](https://github.com/embedpdf/embed-pdf-viewer/pull/895) by [@bobsingor](https://github.com/bobsingor) – A renderer that draws free text itself with `[epdfRichTextEditor]` shows the text of every text box, including the ones saved in the PDF. Before, a saved box that wasn't being edited drew empty until it was double-clicked. Typing in such a box works too: the element takes focus when editing starts, where before the keys went to the page.

## 3.0.0-next.15

### Minor Changes

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Annotations in Angular: `@embedpdf/angular/annotation`.
  - `withAnnotation(options)` and `inject(EpdfAnnotation)`: the plugin's methods (`create()`,
    `update()`, `delete()`, `move()`, `export()`, `import()`, …), the State table as signals
    (`status()`, `selected()`, `hovered()`, `editing()`), the parts as namespaces
    (`selection`, `draft`, `text`, `tools`, `stamps`, `links`), every event as a stream
    (`created$`, `writeFailed$`, `selectionChanged$`, `tools.defaultsChanged$`, …) and the
    settings. The reads a template follows are members that take a value or a function:
    `watch(filter)`, `anchorOf(ref)`, `selection.properties()`, `tools.defaultsOf(id)` and
    `tools.propertiesOf(id)`. The checks (`canCreate()`, `canDelete(ref)`,
    `selection.canGroup()`, `stamps.isArmed()`) follow the document in a template.
  - `inject(EpdfComments)`: every thread with its page label as `threads()`, one as
    `threadOf(ref)`, the verbs (`reply()`, `setText()`, `setStatus()`, `setMarked()`, `delete()`,
    `deleteThread()`), the checks and `threadChanged$`.
  - `<epdf-annotation-layer>` draws a page's annotations, the selection's outline and handles, the
    tool's preview and the text boxes being typed in. Your own look for some annotations is an
    `<ng-template [epdfAnnotation]="predicate" let-annotation let-frame="frame">` inside it (a
    subtype works too: `epdfAnnotation="stamp"`); it draws into a frame placed, turned and scaled
    like the annotation, gets the layer's own drawing as `native`, and with
    `epdfAnnotationInteractive` (or a function of the active tool) takes the pointer.
    `<ng-template epdfHandle>` and `<ng-template epdfRotationHandle>` draw the handles your way.
  - `[epdfRichTextEditor]="annotation"` makes your element a text box's editor in a look, with the
    box's body style and `editing()` (`#editor="epdfRichTextEditor"`).
  - `<epdf-annotation-menu>`, `<epdf-annotation-draft-menu #menu>` (with `draft()`) and
    `<epdf-annotation-rotation-badge>` float your UI next to the selection, a polygon being drawn
    and a turn in progress, inside `<epdf-stage>`.
  - `withFilePicker(provider?)` gives the stamp and attachment tools their file: the browser's
    file dialog, your own function, or `null`, for every document the viewer opens.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add the Angular services for working with documents. `@embedpdf/angular/view-manager` has `withViewManager()` and `EpdfViewManager`, with `panes()` and `focusedPaneId()` as signals, the calls that split, close and move panes and their tabs, and `paneCreated$`, `paneRemoved$`, `focusChanged$` and `documentMoved$`. `@embedpdf/angular/page-edit` has `withPageEdit()` and `EpdfPageEdit`, to rotate, move, insert, delete and extract pages. `@embedpdf/angular/metadata` has `withMetadata()` and `EpdfMetadata`: the standard fields as `fields()` and their load state as `status()`, `update()`, `refresh()`, `canUpdate()`, `updated$` and `resynced$`, and your own fields as the `custom` namespace (`custom.fields()`, `custom.status()`, `custom.update()`, `custom.refresh()`, `custom.updated$`), which is never itself a signal. `@embedpdf/angular/actions` is now `withActions(config)`, `EpdfActions` (the calls, the checks, the settings and the streams such as `diagnosticReported$`) and `withActionsUi(handlers)`, which installs the browser's defaults for websites, printing and alerts on the active document's actions, in the same change that makes it ready; `handlers` replace any of them, and can be a function that runs once in an injection context, so they can use your services. `injectActionsUiAdapter()` is gone. Each entry re-exports its plugin, so registration travels with the UI.

  Every plugin service now has `getSettings()` next to `settings()`, working with or without a document. A check (`canUpdate()`, `canCopy()`, `isScriptingEnabled()`) read in a template, a `computed()` or an `effect()` is read again after each change of the viewer and wakes its reader only when its answer changes, so a button it disables follows the document, the selection and the permissions. A namespace's calls are built with `CapabilityBinding.namespaceMethod()`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Forms and signatures in Angular: `@embedpdf/angular/form` and `@embedpdf/angular/signature`.
  - `withForm(config)` and `inject(EpdfForm)`: the plugin's methods for reading, filling, form
    data and building (`setValue()`, `importValues()`, `export()`, `validate()`, `create()`,
    `update()`, `delete()`, …), the State table as signals (`fields()`, `status()`, `formKind()`,
    `selectedField()`), every event as a stream (`valueChanged$`, `validationRejected$`,
    `fieldCreated$`, …) and the settings. The checks (`canFill()`, `canDesign()`) follow the
    document in a template.
  - `form.valueOf(ref)` is one field's value as a signal, which wakes only when that field
    changes. `form.controlOf(ref)` is a field as a Reactive Forms `FormControl` for an input of
    your own (`<input [formControl]="name" />`): it holds the field's value, takes every change
    of it, fills in the field with the form's checks and scripts when it changes, and is disabled
    while the field can't be filled in. It needs `@angular/forms`, now an optional peer
    dependency.
  - `<epdf-form-layer>` puts a real HTML control over each field on its page: a text box that
    edits in the field's font, checkboxes and radio buttons, a dropdown, a list that keeps its own
    scroll position, push buttons that run their action, and "sign here" on a signature field
    with the signature plugin. A press on a field stays out of the page below and still reaches
    the field's PDF actions; the colors follow the form settings and the `--epdf-form-*` CSS
    variables.
  - `withSignature(config)` and `inject(EpdfSignature)`: signing, filling and checking signature
    fields (`sign()`, `placeMark()`, `fillField()`, `validate()`, …), `signatures()`,
    `protection()`, `target()`, `busy()`, `pending()` and `status()` as signals, the events as
    streams (`signed$`, `invalidationPredicted$`, `targetChanged$`, `signRequested$`, …), the
    settings, and `signerRows()`: the people whose marks the stamp plugin holds, each with their
    signatures and initials. The signers (`webCryptoSigner`, `remoteSigner`, `personalSigner` with
    `indexedDbKeyStore`, `createTestSigner`) come with the entry.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The adapter is set up and used the Angular way.
  - `provideEmbedPdf(config, ...features)` replaces `<epdf-viewer>`. It works in a component's
    `providers` (and that component can inject the viewer's services), a route's, or the app
    config. Plugins are features: `withStage()`, `withRender()`, `withInteraction()`,
    `withFeedback()`, in place of `stagePlugin()` arrays. `engine` may be a function that returns
    a promise (`() => import('@embedpdf/engine').then((m) => m.localEngine())`); the config also
    takes `identity`, `scope`, `accent` and `page`.
  - One service per plugin, in place of the `inject*()` functions: `inject(EpdfDocuments)`,
    `inject(EpdfDocument)` (with `pages()`), `inject(EpdfRender)`, `inject(EpdfInteraction)` (with
    `overrideCursor()`), `inject(EpdfViewer)` (`settings()`, `updateSettings()`, `status()`). Each
    has the plugin's methods, its State values as signals, its events as RxJS streams
    (`openFailed$`), and its settings. Under `[epdfDocumentScope]` they act on that document.
    `pluginService()` builds a plugin's service.
  - `<epdf-stage #stage="epdfStage">` is the Stage's API: every method, its State as signals
    (`zoomLevel()`, `currentPageIndex()`, `activeRules()`), `settings()`, `scrollMetrics()`, and
    streams (`pageChanged$`, `cameraChanged$`). New: `[(page)]`, `[(zoom)]`, and `[document]`,
    which opens a document for the Stage and follows the value. `injectZoom()`, `injectPages()`,
    `injectLayout()`, `injectStageSettings()` and `[epdfStageScope]` are removed.
  - `*epdfDocumentGate="let document; fallback: opening; locked: locked; error: failed"`: the
    ready document as context, and templates for a document waiting for its password and one that
    failed to open.
  - New: `<epdf-scrollbar>`, `<epdf-anchored>`, the render layer's sharp tiles when zoomed in,
    `epdfTheme()`, `saveFile()` and `mountWebFont()`.
  - Setup mistakes are numbered errors with the fix and a link: `EPDF-101` to `EPDF-105`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Stamps, measurements and redaction in Angular: `@embedpdf/angular/stamp`, `/measurement` and
  `/redaction`. Each entry re-exports its plugin, so registration travels with the UI.
  - `withStamp(options)` and `inject(EpdfStamp)`: the Stamps page's methods (`importLibrary()`,
    `createAsset()`, `armAsset()`, `placeAsset()`, …), the armed stamp as `armedAsset()`, the events
    as streams (`libraryChanged$`, `armChanged$`, …) and the settings. The libraries are
    `libraries()`, one library's stamps `assetsOf({ libraryId })`, and a stamp's picture
    `previewUrlOf(id)`, an image URL that follows the stamp and a picture that arrives later, and is
    released with the component that asked for it. `assetsOf()` and `previewUrlOf()` take a value
    or a function that reads signals. `persistStampLibraries(stamp, store)` and
    `restoreStampLibraries(stamp, store)` take the service, and `indexedDbByteStore()` is the
    browser's store for them.
  - `withMeasurement(options)` and `inject(EpdfMeasurement)`: the scales, calibration and
    measuring, `busy()`, `calibrationRequest()` and `lastReports()` as signals, a page's scale as
    `scaleOf(page)` and a measurement's `{ kind, value, label }` as `readoutOf(ref)`, the events
    as streams (`scaleChanged$`, `calibrationRequested$`, …) and the settings.
  - `withRedaction(options)` and `inject(EpdfRedaction)`: marking, applying, `pendingCount()`,
    `applying()` and `lastResult()` as signals, the marks waiting as `pending()` and one page's as
    `pendingOn(page)`, the checks (`canApply()`, `canUnmark(ref)`, …), which follow the document
    in a template, `applied$` and `pendingChanged$`, and the settings.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Your app's UI in Angular: commands, the toolbar, panels and translations.
  - `@embedpdf/angular/commands`: `withCommands({ commands })`, `standardCommands`, and
    `inject(EpdfCommands)` with the plugin's methods, `executed$`, the settings, and
    `commandOf(id)`, one command as a signal. `<button [epdfCommand]="'zoom:in'">` runs a command
    on click and keeps the button's `disabled`, `aria-pressed`, `title` and `hidden` in step; its
    template reference (`#zoomIn="epdfCommand"`) has `label()`, `icon()`, `shortcut()`, `enabled()`
    and `active()`. Keyboard shortcuts: `withCommandShortcuts()` for the whole page, or
    `epdfCommandShortcuts` on the element around one viewer. `formatShortcut()` shows a shortcut
    for the platform.
  - `@embedpdf/angular/toolbar`: `<epdf-toolbar [bar]>` fits itself to its width (items get
    smaller, groups fold, the rest goes into a "More" menu) and takes every part as a template:
    `epdfToolbarCommand`, `epdfToolbarCustom="name"`, `epdfToolbarCollapsed`,
    `epdfToolbarGroupTrigger`, `epdfToolbarSeparator`, `epdfToolbarOverflowTrigger` and
    `epdfToolbarOverflowMenu`, each with a plain default. The bar's vocabulary (`group()`,
    `item()`, `custom()`, `addItem()`, …) is exported with it.
  - `@embedpdf/angular/shell`: `withShell()` and `inject(EpdfShell)`, with `openSurfaces()` and
    `openMenus()` as signals, the events as streams, and `shell.surface('comments')`: `isOpen()`,
    `props()`, `open()`, `close()` and `toggle()`, closed and doing nothing until a document is
    open. `<button epdfPanelToggle="comments" epdfPanelToggleExclusive="right">` toggles a panel
    and sets `aria-expanded`.
  - `@embedpdf/angular/i18n`: `withI18n(options)`, `inject(EpdfI18n)` with `locale()`,
    `direction()`, `locales()`, `loading()` and `translator()` as signals, and the `epdfT` pipe:
    `{{ 'toolbar.save' | epdfT }}`, `{{ 'search.results' | epdfT: { params: { count } } }}`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Pages on their own, text selection, search and links in Angular, each a secondary entry point.
  - `@embedpdf/angular/page-view`: `<epdf-page-view [page] [width]>` shows one page without a
    Stage, with the layers between its tags; `[documentId]` (the document `[epdfDocumentScope]`
    names, else the active one, without it), `[pageFrame]`, and the `epdfFallback` and
    `epdfPageChrome` templates. It takes pointer input for the tools when the interaction plugin
    is registered, and anchored UI inside it is placed on screen so nothing around it clips it.
  - `@embedpdf/angular/selection`: `withSelection()`, `inject(EpdfSelection)` (the selection's
    methods, `hasSelection()`, `isSelecting()`, `range()` and `pages()` as signals, `changed$`,
    `committed$`, `cleared$`, the settings), `<epdf-selection-layer>`, `<epdf-selection-menu>` and
    `<epdf-selection-handles>` inside `<epdf-stage>`, `<epdf-selection-clipboard>` and
    `copySelection()`.
  - `@embedpdf/angular/search`: `withSearch()`, `inject(EpdfSearch)` (the search's methods, its
    state as signals, `hits()` and `hitsOn(page)`, `completed$` and the other events, the
    settings) and `<epdf-search-layer (hitClick)>`, whose matches take clicks only while
    `(hitClick)` is listened to.
  - `@embedpdf/angular/link`: `withLink()`, `inject(EpdfLink)` (with `activated$`), and
    `<epdf-link-layer>` with the `<ng-template epdfLink let-link let-native="native">` template.
    While either is there, a website link opens in a new tab.
  - `@embedpdf/angular/interaction` adds `<epdf-page-pointer-source>`, a page's pointer input for
    a page surface of your own.
  - `@embedpdf/angular/testing`: `EpdfStageHarness` and `EpdfSearchLayerHarness`, test harnesses
    built on `@angular/cdk/testing` (an optional peer dependency).

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The stage pages facade names its backward step `previous` instead of `prev`, matching the stage's `previousPage`.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – Follows the documents, interaction and stage contracts: `injectDocuments` exposes the renamed document operations and a readonly `docs` signal; the stage facades read through `getSettings` and the page registry (`injectPages().pageCount`, `injectPageList().pages` come from `documents.listPages`); `<epdf-stage>` binds the host lens; the actions adapter navigates with `goToPageIndex`. `<epdf-render-layer>` binds the render host lens (`renderSource`, `getSourceKey`). Phase 4: `injectCapabilityEvent`, `injectDocumentEvent` and `injectStageEvent` subscribe a hook for the injector's lifetime; `[epdfStageScope]` binds a subtree to a stage lens and `<epdf-stage>` provides its own lens to projected content, so the stage facades take an optional token (`token` on `<epdf-stage>` is optional too).

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The page's layers say what they paint:
  - **`<epdf-render-layer>`** leaves out of the page picture what a layer on the page paints: the annotations while `<epdf-annotation-layer>` is there, the form fields while `<epdf-form-layer>` is. Its `annotations` and `formFields` inputs decide for themselves when set; left out, a part no layer paints is drawn when the user may read it. Setting `annotations` to `false` next to an annotation layer is no longer needed.
  - **`<epdf-form-layer>`** paints each field at rest as the engine draws it, in the state it shows, with the controls above while the tool fills forms. Hidden widgets get neither.
  - `canFill` and the signature checks take the field.
  - **Runtime:** `paintsPagePart()` and `injectPaintedParts()` replace `publishPageLayerFact()` and `PageLayerFacts`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `@embedpdf/angular/history`: undo and redo, `withHistory()` and `inject(EpdfHistory)` (`undo()`, `redo()`, the signals `canUndo()`, `canRedo()`, `undoLabel()`, `redoLabel()`, and `undone$`, `undoFailed$`).

  An annotation or a field that shows again before the page's next pictures arrive, such as one an undo brings back, shows its picture at once.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `epdfSelectionClipboard` on an element of yours (`<div tabindex="0" epdfSelectionClipboard>`), the same shape as `epdfCommandShortcuts`, copies only while focus is inside it, for a page with more than one viewer, as that directive does for the other keys. `<epdf-selection-clipboard />` still copies anywhere on the page. `EpdfSelectionClipboard` is now a directive serving both; import it as before.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The `epdfSurfaceFocus` directive (`<input epdfSurfaceFocus="search" epdfSurfaceFocusSelect>`) puts the cursor in its element when the panel it names asks for it (`open(id, { focus: true })`, or a command whose `panel` says `focus`), also when the element appears while the request is up; `epdfSurfaceFocusSelect` selects an input's text, so typing replaces it.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – The page context, page surfaces and stage facades expose `ref: PageRef` instead of a bare page object number.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The form layer draws a widget with the painter (SVG text in the engine's own faces) while its look is pending or its picture is of an older version, and the engine's picture otherwise, taken from the form plugin: a typed value, a calculation or a restyle shows at once. The annotation layer applies the same rule, and takes its appearance scale from the render plugin: in design mode a form field being resized, or one restyled or newly placed, shows at once, drawn by the same painter. A scene's text is drawn in the faces its glyphs name, mounted while it shows. `@embedpdf/angular/runtime` has `<svg:g [epdfSvgShapes]>`, a scene's shapes as SVG elements. A text field's editor shows the text being typed where the engine will draw it, in the same face and size.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `withCommandShortcuts({ onRefused })` and the `epdfCommandShortcuts` directive's `(refused)` output report a key whose command is turned off or not allowed, with why (`RefusedShortcut`); the key no longer reaches the browser. `<epdf-selection-clipboard>` fires `(refused)` when Ctrl/Cmd+C or the browser's Copy meets a selection the user may not copy.

  The toolbar entry exports the bar vocabulary only: `ChromeSchema`, `FrameSchema`, `MenuSchema`, `MenuSection`, `chromeHelpers`, `defineChrome`, `validateChrome`, `addItem`, `removeItems` and `replaceItem` are gone with the chrome schema they edited. `custom(name)` without a command makes an item that never leaves the bar.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `EpdfDocuments` has `canOpenFiles()`, the documents capability's: whether the engine opens a file from the user's computer.

  `commandOf(id)` always gives a command, and so does the `epdfCommand` directive's `command`: an id no plugin registered comes back labelled with its id, neither visible nor enabled (so its button is hidden), and warns once in development with the closest id there is. `run()` on the directive always returns its promise.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `<epdf-toolbar orientation="vertical">` stands a toolbar on its side: it measures heights and fits the height it's given, stacks its sections top, middle and bottom, and draws every command at `'icon'`, with the default menus opening beside it. `<epdf-toolbar>` is now a `role="toolbar"` with `aria-orientation`, so an `aria-label` on it names it, and one tab stop: the arrow keys along it move between its items (the first focusable element of your own item is its stop), past disabled ones, with Home and End to the ends and Left and Right swapped in right-to-left text. The default "More", folded-group and group-trigger menus open on their first row and take the arrow keys, typeahead, Enter, and Escape, which closes the menu and puts focus back on its button; the toolbar drawing again while one is open leaves focus where it is. The measuring copies are `inert`. `[separatorWidth]` is the separator's thickness across the toolbar, and `EpdfToolbarCustomContext.measure` takes a length: the item's height in a vertical toolbar.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `provideEmbedPdf({ kernel })` gives an injector a kernel someone else created and owns: every service, component and directive under it works against that kernel, and the injector neither starts nor destroys it. Its plugins are the kernel's, so a feature's services, providers and setup work while its plugins aren't registered again. The full viewer's Angular wrapper gives the templates you put in the viewer one of these.

  `EpdfStageRef` in `@embedpdf/angular/stage` is the Stage's API to inject: every method of the Stage, its state as signals (`zoomLevel()`, `currentPageIndex()`, `pageCount()`, …), `settings()` and its events as streams (`pageChanged$`, …). Inside `<epdf-stage>`, `inject(EpdfStageRef)` is that Stage, with its `[token]` view and its `[document]`; anywhere else under a viewer it drives the main view of the document in scope, or of the active document, and with no document its signals read empty and its methods refuse with `not-ready`. `<epdf-stage>` extends it, so the two have the same members; from around a Stage, `#stage="epdfStage"` and `viewChild(EpdfStage)` still reach it. `withStage()` provides it.

  `<epdf-toolbar>`: a custom item whose `epdfToolbarCustom` template draws nothing in the `'measure'` layer, but draws in the `'live'` one, is measured where it renders, by the length it reports with `measure`; its empty copy in the hidden measurement layer no longer reports a length that competes with it.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `EpdfMetadata` loads the metadata of the document it reads, once that document is ready, and has `ensureLoaded()`; `pluginService()` takes an `ensure` for any plugin that loads its state on demand (its state declaration's, by default).

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `<epdf-stage>` loses its `interaction`, `panFallback` and `zoomGestures` inputs: they are the view's settings now (`stagePlugin({ token, interaction: false })`, or `updateSettings()` while the app runs). `injectLayout()`'s setters change the settings through `updateSettings()`.

### Patch Changes

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The type declarations are complete for an app that compiles against the built package.
  - Every service built with `pluginService()` (`EpdfDocuments`, `EpdfSearch`, `EpdfForm`, …) has
    its methods, signals and streams in the declarations. A service's base class is now named,
    `PluginServiceClass<SearchCapability, …>`, and the app's compiler works out each member from
    the plugin's types, so the declarations no longer import packages `@embedpdf/angular` doesn't
    depend on (`@embedpdf/engine-core`, `@embedpdf/core-acrojs`).
  - No entry point's declarations import the entry point itself by its public name
    (`@embedpdf/angular/runtime` inside the runtime entry point, `@embedpdf/angular/stage` inside
    the stage one).
  - New type: `PluginServiceClass`, what `pluginService()` returns.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `<epdf-render-layer>` fixes, found in the docs' browser pass:
  - The page picture's URL is set on the image the moment it exists, like the other adapters, instead of through a binding. A binding applied it at the next change detection, and a page redrawn before that had already revoked it: the image lost its picture until the next one came (a failed `blob:` load in the console).
  - A sharp tile tells the render plugin it's gone as its element is destroyed. It used an output, which Angular drops once the directive is destroyed (NG0953), so the plugin kept counting the tile as painted.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `<epdf-render-layer>` in an `<epdf-page-view>` given another page releases the old page's tile demand (it was kept until the layer went, and then the new page was released instead), and plans the new page even when its size is the same.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The annotation, form, measurement, signature and stamp entry points use the shared implementations in `@embedpdf/web` and the plugins; nothing they do changes. `SignerRow` is the signature plugin's own type now (the same fields, read-only), and `restoreStampLibraries` from `@embedpdf/angular/stamp` is the plugin's own, which takes `EpdfStamp` as it is.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A service method named `get*` or `list*` is now a read too, like `can*`, `is*` and `has*`: called in a template, a `computed()` or an `effect()`, it follows its answer, as in every adapter.

  Without a document, a service method that returns a promise (`form.setValue`, `signature.placeMark`) now returns a rejected promise with `not-ready`, so `.catch()` sees it; other methods still throw.

  The page context's conversions, the Stage's page layout and projector, the page view's transform and projector, the page pointer listener, the scrollbar's geometry and presses, the tool cursors, anchored UI's measuring and the settings merge now come from `@embedpdf/web` and `@embedpdf/core`, shared with every framework.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The toolbar, commands, search, selection and link bindings use the shared implementations in `@embedpdf/core-ui`, `@embedpdf/web` and the plugins; nothing they do changes. `BoundCommand` comes from `@embedpdf/plugin-commands` (the same fields), the toolbar's view types are aliases of core-ui's, and `copySelection` is `@embedpdf/web`'s, re-exported.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `injectDocuments()` follows the documents capability: `download` and `downloadLayer` (were `save` and `saveLayer`), `retry(id, options)`, and `docs` as `DocumentInfo[]`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `EpdfForm.canRestoreAttribution()` and `EpdfForm.canWriteScripts()`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `EpdfForm.reorderCalculations()`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `EpdfForm.getWidget()`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `EpdfForm.deleteWidget()`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) –
  - `controlOf()` follows its field at once: the form shows a write as soon as it's made, so the control takes the field's value, a refused or rewritten one included, without waiting for the engine.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `EpdfPageEdit.reorder()` and `EpdfAnnotation.reorder()` with `reordered$`, in place of `move()` and `moved$`.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The toolbar's default "More" menu no longer lays an invisible backdrop over the whole page: it closes on a press anywhere outside it and its button.

  The render layer no longer adds a `<style>` element to the page (the tile fade's keyframes are gone with `tiles.fadeMs`), so it needs no nonce under a `style-src` without `'unsafe-inline'`.

## 3.0.0-next.14

## 3.0.0-next.13

## 3.0.0-next.12

## 3.0.0-next.11

### Minor Changes

- [#793](https://github.com/embedpdf/embed-pdf-viewer/pull/793) by [@bobsingor](https://github.com/bobsingor) – NEW `@embedpdf/angular/actions` entry: `injectActionsUiAdapter(handlers?)` — Angular's spelling of React's `useActionsUiAdapter` (the `inject*` law), installing the SHARED default policy from `@embedpdf/web` so the two bindings can never drift; re-exports the `@embedpdf/plugin-actions` contract. The parity gate goes green (`actions` ported; `anchored` consciously added to PENDING).

### Patch Changes

- [#793](https://github.com/embedpdf/embed-pdf-viewer/pull/793) by [@bobsingor](https://github.com/bobsingor) – Route the Stage adapter's interaction dependency through the bundle-safe plugin contract entry instead of the interaction implementation root.

## 3.0.0-next.10

### Minor Changes

- [#788](https://github.com/embedpdf/embed-pdf-viewer/pull/788) by [@bobsingor](https://github.com/bobsingor) – Rename `EpdfPageContext.toPagePoint()` to `toContentPoint()` and align the
  Angular page context with the content-space page transform API.

## 3.0.0-next.9

## 3.0.0-next.8

## 3.0.0-next.7

### Minor Changes

- [#775](https://github.com/embedpdf/embed-pdf-viewer/pull/775) by [@bobsingor](https://github.com/bobsingor) – Move Angular Stage input handling to the shared web surface controller, with lens-scoped interaction and native touch pan, pinch, fling, double-tap, and long-press gestures. Interaction now defaults on when the hub is present and can be disabled for secondary lenses.

## 3.0.0-next.6

## 3.0.0-next.5

## 3.0.0-next.4

## 3.0.0-next.3

## 3.0.0-next.2

## 3.0.0-next.1

## 3.0.0-next.0

### Major Changes

- [#711](https://github.com/embedpdf/embed-pdf-viewer/pull/711) by [@bobsingor](https://github.com/bobsingor) – Introduces the rebuilt Angular adapter for EmbedPDF v3. It provides reactive bindings, structural viewer and stage components, injectable capabilities, and headless feature layers through focused secondary entry points.
