# @embedpdf/svelte

## 3.12.0

## 3.11.0

### Minor Changes

- [#1317](https://github.com/embedpdf/embed-pdf-viewer/pull/1317) by [@bobsingor](https://github.com/bobsingor) – `<Viewer>` takes an `alert`: a message that a script in a PDF shows goes to it instead of the browser's alert. It gets the message and `{ documentId, title }`:

  ```svelte
  <Viewer {engine} {plugins} alert={(message) => show(message)}>
  ```

  - **You no longer need `useActionsUiAdapter()`.** With the actions plugin alone, websites open in a new tab, messages show in the browser's alert, and a PDF opens on the page it names. An app that left it out on purpose turns each off with `openUri` or `alert` as `() => {}`, or the actions plugin's `openSequence: 'off'`.
  - `useActionsUiAdapter()` is deprecated. The handlers you pass to it work until 4.0.
  - `useFormEvent((form) => form.onSubmitted, …)` gives you the answers when the user submits a PDF form.

- [#1307](https://github.com/embedpdf/embed-pdf-viewer/pull/1307) by [@bobsingor](https://github.com/bobsingor) – `<Viewer>` takes an `openUri`: every website, email address and phone number a document opens goes to it instead of a new tab, from a link, a button or a bookmark. It gets the address, already checked, and `{ documentId }`, during the user's click:

  ```svelte
  <Viewer {engine} {plugins} openUri={(uri) => (asking = uri)}>
  ```

  Written inline is fine: each link calls the latest one. While there is one, links have no `href`, so a middle click can't go past your app. `openExternalUri()`, the viewer's own way, can be imported from `@embedpdf/svelte/runtime` for the links you leave to it.

- [#1329](https://github.com/embedpdf/embed-pdf-viewer/pull/1329) by [@bobsingor](https://github.com/bobsingor) – `<Viewer>` takes a `pickFile`: when a tool needs a file, it's asked for one instead of the browser's file dialog.

  ```svelte
  <Viewer {engine} {plugins} pickFile={pick}>
  ```

  It gets `{ kind, accept, documentId, tool }`: what the file is for, which files make sense, the document it goes into, and the tool with the spot the user clicked. It returns a `File`, or `null` when the user picks none. Written inline is fine: each time calls the latest one, and nothing renders again.
  - **You no longer need `useFilePickerProvider()`.** The stamp and attachment tools open the browser's file dialog by themselves. An app that left it out on purpose turns that off with `pickFile` as `() => null`.
  - `useFilePickerProvider()` is deprecated. A function you pass to it works until 4.0.
  - `pickFile()`, the viewer's own way, can be imported from `@embedpdf/svelte/runtime`, for what you leave to it.

- [#1309](https://github.com/embedpdf/embed-pdf-viewer/pull/1309) by [@bobsingor](https://github.com/bobsingor) – `<Viewer>` takes a `saveFile` and a `printer`: every file the viewer saves, and every print, goes to them instead of a browser download and the print dialog.

  ```svelte
  <Viewer {engine} {plugins} saveFile={save} {printer}>
  ```

  `saveFile` gets the `File`, what it is (`kind`) and `{ documentId }`. Look at `kind`: a snapshot comes from a document too, and only `'document'` is the document itself. The new `documents.save()` saves the document with it, waits for it, and keeps the changes unsaved when it fails.

  Written inline is fine: each save calls the latest one, and nothing renders again. `saveFile()` and `browserPrinter()`, the viewer's own ways, can be imported from `@embedpdf/svelte/runtime`; `saveFile()` now also takes a `File`.

## 3.10.0

### Patch Changes

- [#1288](https://github.com/embedpdf/embed-pdf-viewer/pull/1288) by [@bobsingor](https://github.com/bobsingor) – Pages, layers and toolbars draw under a Content-Security-Policy without `'unsafe-inline'`. The components set their own fixed styles through the browser's style objects; Svelte wrote them into an HTML string, whose `style` attributes such a policy refuses.

- [#1290](https://github.com/embedpdf/embed-pdf-viewer/pull/1290) by [@bobsingor](https://github.com/bobsingor) – Fix `<Toolbar>` giving every button its own tab stop on Svelte 5.58.1 and newer. The toolbar is one tab stop again, so Tab and Shift+Tab enter it at the control that had focus last, or at its first one, also after items appear or move into the "More" menu.

## 3.9.0

## 3.8.0

### Minor Changes

- [#1254](https://github.com/embedpdf/embed-pdf-viewer/pull/1254) by [@bobsingor](https://github.com/bobsingor) – Give `<Viewer>` a `sync` and an `annotationNamePrefix`: every document opens with them unless it gives its own.

  `sync` takes an order (`'client'` or `'server'`) or a connection, `clientSync(connect)` or `serverSync(connect)`, and `connect` is called for each document as it opens. A connection written inline is fine: the viewer's setting stays the same when what it reads changes, each document is connected by the `connect` given as it started to open, and open documents keep their connection. `annotationNamePrefix` is what the names of new annotations start with, one prefix per author.

  The props that are the viewer's settings (`identity`, `scope`, `sync`, `annotationNamePrefix`, `accent`, `page`) now reach the kernel before the effects of the update that brought them, so a document a child opens in an effect opens with them.

## 3.7.0

## 3.6.0

## 3.5.0

### Minor Changes

- [#1167](https://github.com/embedpdf/embed-pdf-viewer/pull/1167) by [@bobsingor](https://github.com/bobsingor) – `<FormLayer>` shows what an empty field is for: the label of its purpose, in the `fields.placeholder` color, in a text box, a dropdown and a signature field, and on the field in design mode. A text box whose purpose is one of the web's names for a value (`name`, `email`, `organization`, `organization-title`) carries it as `autocomplete`. A field without a purpose is drawn as before. `@embedpdf/svelte/form` also exports `formatDate()` and `parseDate()` for a date picker of your own.

  <FormLayer> paints only the fields the user fills in: a box that isn't theirs (another person's field, a read-only one) gets no edge and no placeholder, and looks as the PDF has it. The day of signing gives the person whose date it is its hint as the box's tooltip and the control's `aria-description`. In design mode <AnnotationLayer> draws a lent field's outline, and a field tool's ghost carries the field's tint, outline and placeholder, see-through.

  <FormLayer> paints a field anyone fills in in its own tint (`fields.anyoneTintColor`) and reads "Anyone" after its name; a box the `fillable` setting leaves out gets no tint. The form's state has `designAssignment`, who the next fields placed with a tool are for.

- [#1181](https://github.com/embedpdf/embed-pdf-viewer/pull/1181) by [@bobsingor](https://github.com/bobsingor) – The form layer says which fields are required. The control of a required field has `aria-required`: a text box, a checkbox, a dropdown and a list. A radio button has none: the state is a radio group's, and a group's buttons stand apart on the page with no element around them. A signature field's and an image field's control is a button, whose role has no such state, so it has none either. Once the form's `fields.required` setting gives a color, a required field of the user's that is still empty has its edge in it, until it holds something; `--epdf-form-field-required` wins over the color. With no color given, a field looks as it did.

- [#1169](https://github.com/embedpdf/embed-pdf-viewer/pull/1169) by [@bobsingor](https://github.com/bobsingor) – `<FormLayer>` draws an image field's box (`control: 'image'`): with the signature plugin it is a button whose press makes the field the target, empty or filled, where the next mark goes in as its picture; it runs no script. Without the signature plugin the box is only its picture. An empty one shows its purpose, such as "Initials".

- [#1170](https://github.com/embedpdf/embed-pdf-viewer/pull/1170) by [@bobsingor](https://github.com/bobsingor) – `<FormLayer>` shows its controls under any tool that neither fills nor designs the form, such as a stamp, a pen or zoom: the fields keep their tints, edges and placeholders, but the layer is `inert`, so they take no input and no pointer and the tool works over them. Before, the controls stood down under such a tool, so an empty field with no border of its own couldn't be seen while a mark was armed. Controls of the app's own do the same. The placeholder of a signature field and an image field is centred, where the mark and the picture go.

  `<AnnotationLayer>` draws a tool's preview, the armed stamp's preview and a drawing in progress above the form's fields, so a pen stroke or a mark over a field stays in sight, tint and all. Each `<Stage>` and `<PageView>` page is its own stacking context now (`isolation: isolate`), so what a layer raises stays inside the page, under the next page and the Stage's overlays.

### Patch Changes

- [#1188](https://github.com/embedpdf/embed-pdf-viewer/pull/1188) by [@bobsingor](https://github.com/bobsingor) – Show the form's focus ring on a push button, an image field and a signature field while they hold the cursor. `<FormLayer>` drew the ring, in the form's `focus.color`, for a text box, a checkbox, a radio button, a dropdown and a list only: after `form.focus()`, `form.focusNext()` or a press these three showed nothing, and after Tab they showed the browser's own outline. They now show the same ring as the other fields, however the cursor got there, and the browser's outline no longer shows on them. A control of your own is drawn as before: the layer adds no ring to it.

  A press on one of the three now puts the cursor in it in Safari too, which gives a pressed button no focus of its own: the field is then the form's focused field, it shows the ring, and `form.focusNext()` goes on from it, as in every other browser. That holds for a signed signature field a session may only inspect, and for the layer's own control inside a control of yours (`native`).

- [#1189](https://github.com/embedpdf/embed-pdf-viewer/pull/1189) by [@bobsingor](https://github.com/bobsingor) – The annotation layer shows the ghost of a tool with fixed stamp bytes (`source: { kind: 'bytes', source }`): the stamp's image at the pointer, as for an armed stamp. Before, nothing showed. The layer now loads the ghost's image from the ghost itself (`getImageGhost(page).preview`).

## 3.4.0

### Minor Changes

- [#1138](https://github.com/embedpdf/embed-pdf-viewer/pull/1138) by [@bobsingor](https://github.com/bobsingor) – Draw a form field with your own component, and attach UI to a field.
  - `<FormLayer {controls}>` takes a list of `FieldControl`, `{ for, component }`: the first one whose `for` matches a box draws it, and a box none matches is drawn as before. The component gets `widget` (the box, as `listWidgets()` gives it), `frame` (the box to draw into: the layer places, turns and scales it like the field), `native` (the layer's own control with the field's picture, to keep and add to, drawn with `{@render native()}`), `setValue` (fills the field in, as typing does) and `focused`. Tab, `focus()` and `focusNext()` put the cursor in the first element inside your control that takes focus, and a click runs the field's own action after the value you wrote. Without `controls` the layer draws what it drew.
  - `useFormWidgetAnchor(widget)` gives the anchor of one box of a field for `<Anchored>`, as `{ current }`, and follows the box while the field is moved in design mode: a tag pinned to a field, or a card next to it. `widget` may be a function. `null` for `null`, or a box that isn't there.

- [#1141](https://github.com/embedpdf/embed-pdf-viewer/pull/1141) by [@bobsingor](https://github.com/bobsingor) – `<FormLayer>` shows the fields a user may fill in in their group's color, and `<AnnotationLayer>` shows every field in its group's color in design mode. Name a document's groups with `form.setGroups()`. `useFormState()` gains `groups`, `designGroup` and `selectedFields`, and `useFormEvent()` takes `onGroupsChanged` and `onDesignGroupChanged`. A document whose fields are in no group draws as before; set the form's `fields.tint` to `0` to show no group's color.

### Patch Changes

- [#1144](https://github.com/embedpdf/embed-pdf-viewer/pull/1144) by [@bobsingor](https://github.com/bobsingor) – `<Scrollbar>` binds its track with `attachScrollbar` from `@embedpdf/web`, the one call every framework's bar makes. The bar behaves as before.

- [#1136](https://github.com/embedpdf/embed-pdf-viewer/pull/1136) by [@bobsingor](https://github.com/bobsingor) – Announce each radio button of `<FormLayer>` by its own option. Every button of a group was announced by the group's name alone ("Plan, radio button"), so a screen reader user couldn't tell them apart. Each button now has its option in its name ("Plan: monthly") and says where it comes in its group ("1 of 2") with `aria-posinset` and `aria-setsize`, since a group's buttons stand apart on the page with no group element around them.

- [#1144](https://github.com/embedpdf/embed-pdf-viewer/pull/1144) by [@bobsingor](https://github.com/bobsingor) – Stop a press on `<Scrollbar>` from also panning the page. The Stage listens for presses on an ancestor of the bar, and Svelte ran the bar's own handler after the Stage had already seen the press, so a thumb drag moved the page the other way too: the view scrolled a little less than the thumb asked for, and went backwards once the thumb reached the end of its track. The bar now takes its presses on the track itself, so the Stage never sees them.

- [#1146](https://github.com/embedpdf/embed-pdf-viewer/pull/1146) by [@bobsingor](https://github.com/bobsingor) – Let Tab get past a signature field in `<FormLayer>` when the signature plugin isn't registered. The field is only its picture then, with nothing to focus, but Tab still went for it: the press was taken, the cursor stayed in the field before it, and the fields after it could not be reached with the keyboard. Tab and Shift+Tab now pass over it, and so do `focus()` and `focusNext()`. The same holds for a box drawn by a control of your own that has no element Tab stops at. With the signature plugin the field is a stop, as before.

## 3.3.0

### Minor Changes

- [#1091](https://github.com/embedpdf/embed-pdf-viewer/pull/1091) by [@bobsingor](https://github.com/bobsingor) – Each feature entry exports its plugin's commands as a list: `stageCommands` from `/stage`, `interactionCommands` from `/interaction`, `selectionCommands` from `/selection`, `annotationCommands` from `/annotation`, `historyCommands` from `/history`, `renderCommands` from `/render` and `documentCommands` from `/runtime`. `standardCommands` is these lists joined. To leave some commands out, spread the lists you want in place of `standardCommands`. `/interaction` also exports `toolCommand(id)`, the command behind `tool:<id>`, to give a tool of your own a shortcut.

  `standardCommands` gains `history:undo` (`Mod+Z`) and `history:redo` (`Mod+Shift+Z`, `Mod+Y`), from the history plugin's list. They run the history plugin's undo and redo, and stay disabled without `historyPlugin()` or while there is nothing to undo or redo. A command of your own with one of these ids still replaces the standard one when it comes after `...standardCommands` in the `commands` setting of `commandsPlugin()`. With the standard commands in use, `registerCommand()` with one of these ids now needs `{ replace: true }`.

## 3.2.0

### Patch Changes

- [#1074](https://github.com/embedpdf/embed-pdf-viewer/pull/1074) by [@bobsingor](https://github.com/bobsingor) – `<FormLayer>` draws a field's picture where the field is now. A field that was moved, in Form design or with `updateWidget()`, kept its picture at the old place until the page's pictures were loaded again: the field showed in one place and took clicks in another.

- [#1073](https://github.com/embedpdf/embed-pdf-viewer/pull/1073) by [@bobsingor](https://github.com/bobsingor) – Opening another document while one is shown in a `<Stage>`, or closing the shown one, no longer throws `Cannot read properties of null (reading 'getLensId')` (in Safari, `null is not an object (evaluating '$$props.stage.getLensId')`) and leaves the Stage blank. A page stays readable until its layers are gone: a layer that reads `usePage()` in a cleanup gets the page as it last was.

## 3.1.0

### Patch Changes

- [#1034](https://github.com/embedpdf/embed-pdf-viewer/pull/1034) by [@bobsingor](https://github.com/bobsingor) – `<RenderLayer>` no longer shows Chrome's broken-image icon in the page's corner while the first
  picture renders: the page's base image stays hidden until it has a source.

## 3.0.0

### Minor Changes

- [#891](https://github.com/embedpdf/embed-pdf-viewer/pull/891) by [@bobsingor](https://github.com/bobsingor) – New entry `@embedpdf/svelte/attachment`: `useAttachment()`, `useAttachmentState()` (the files, the load state, `canAdd`, `canDownload`) and `useAttachmentEvent()` for `@embedpdf/plugin-attachment`. Reading the state reads the document's attachments.

- [#885](https://github.com/embedpdf/embed-pdf-viewer/pull/885) by [@bobsingor](https://github.com/bobsingor) – `@embedpdf/svelte/outline`: `useOutline()`, `useOutlineState()` and `useOutlineEvent()` for the document's outline (its bookmarks), with the plugin and its types. Reading the state reads the outline.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The page's layers say what they paint:
  - **`<RenderLayer>`** leaves out of the page picture what a layer on the page paints: the annotations while `<AnnotationLayer>` is there, the form fields while `<FormLayer>` is. Its `annotations` and `formFields` inputs decide for themselves when set; left out, a part no layer paints is drawn when the user may read it. Setting `annotations` to `false` next to an annotation layer is no longer needed.
  - **`<FormLayer>`** paints each field at rest as the engine draws it, in the state it shows, with the controls above while the tool fills forms. Hidden widgets get neither.
  - `canFill` and the signature checks take the field.

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – `useFontCss(font)` from `/fonts`, as React's: the CSS to draw text in a font as the engine draws it (`.current`), with its programs mounted while the component lives. `font` can be a getter.

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – A `fonts` entry, as React's: the fonts plugin, `useFonts()`, `useFontsState()`, `useFontsEvent()` and `useFontMounts(programs)`. A free text box mounts the programs its text is drawn in and draws with `font-synthesis: none`, a text field's editor is laid out again once its fonts are found, and a list box draws its rows in the widget's font. `mountWebFont` is no longer exported from `/runtime`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `@embedpdf/svelte/history`: undo and redo (`useHistory`, `useHistoryState`, `useHistoryEvent`), with `historyPlugin` from `@embedpdf/plugin-history`.

  An annotation or a field that shows again before the page's next pictures arrive, such as one an undo brings back, shows its picture at once.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `<SelectionClipboard target={() => area}>` copies only while focus is inside that element, for a page with more than one viewer, as `useCommandShortcuts({ target })` does for the other keys. Without `target` it copies anywhere on the page, as before.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The `surfaceFocus(id, { select? })` attachment (`<input {@attach surfaceFocus('search')} />`) puts the cursor in its element when the surface `id` asks for it (`open(id, { focus: true })`, or a command whose `panel` says `focus`), also when the element mounts while the request is up; `select` selects an input's text, so typing replaces it.

- [#876](https://github.com/embedpdf/embed-pdf-viewer/pull/876) by [@bobsingor](https://github.com/bobsingor) – Tapping a form field or editing a free text box on iOS no longer zooms the page in: their editors lay their text out at 16 px or more and draw it back at the page's size. `useRichTextEditor()`'s `style` now also makes your element fill its parent at that legible size, so draw the box's fill, border and padding on the parent: anything on the element itself scales with its text.

- [#920](https://github.com/embedpdf/embed-pdf-viewer/pull/920) by [@bobsingor](https://github.com/bobsingor) – The Stage draws the `zoom` tool's box while you drag, dashed in the accent color (the stage's `zoomBox` setting, or the `--epdf-zoom-box-*` variables). With interaction on, it registers the tool's handler for its own view only.

- [#999](https://github.com/embedpdf/embed-pdf-viewer/pull/999) by [@bobsingor](https://github.com/bobsingor) – The viewer takes `null` for `identity` and `scope`, as its settings read them: `identity: null` is nobody, and `scope: null` lets the user do everything.

- [#939](https://github.com/embedpdf/embed-pdf-viewer/pull/939) by [@bobsingor](https://github.com/bobsingor) – `usePictureState()` gives a layer of a page whether that page's picture is on screen in its view: `{ current: { status, slow } }`, from the render plugin's `getPictureState`. Show a loading indicator while `status` is `'loading'` and `slow` is true. `<RenderLayer>` reports its page `loading` until its whole-page picture is on screen, and a render that fails; the box it lends a plugin that paints the pictures hands that plugin the page's report.

- [#890](https://github.com/embedpdf/embed-pdf-viewer/pull/890) by [@bobsingor](https://github.com/bobsingor) – `usePageEditState()` returns the page edits' state as a reactive object: `selected`, `canEdit` and `canExtract`. It takes a selector. Page-edit positions are `position` now, in place of `placement`.

- [#936](https://github.com/embedpdf/embed-pdf-viewer/pull/936) by [@bobsingor](https://github.com/bobsingor) – `<RenderLayer>` lends its box to the plugin that paints its view's pictures (`handOverPictures` in the render plugin): it calls the painter's `paint` once per page, `update` as the page moves, and `destroy` when the page goes or the pictures are given back, and fetches no picture of its own meanwhile.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The form layer draws a widget with the painter (SVG text in the engine's own faces) while its look is pending or its picture is of an older version, and the engine's picture otherwise, taken from the form plugin: a typed value, a calculation or a restyle shows at once. The annotation layer applies the same rule, and takes its appearance scale from the render plugin: in design mode a form field being resized, or one restyled or newly placed, shows at once, drawn by the same painter. A scene's text is drawn in the faces its glyphs name, mounted while it shows. A text field's editor shows the text being typed where the engine will draw it, in the same face and size.

- [#931](https://github.com/embedpdf/embed-pdf-viewer/pull/931) by [@bobsingor](https://github.com/bobsingor) – `<RenderLayer thumbnail />` draws the page's thumbnail instead of its full picture: one small picture of the whole page, without tiles, which needs only `doc.render.thumbnail`. Use it in a strip of thumbnails or a page picker, so they show for sessions that may have thumbnails but not render pages.

- [#980](https://github.com/embedpdf/embed-pdf-viewer/pull/980) by [@bobsingor](https://github.com/bobsingor) – New `<SnapshotLayer>` in `/render`: the snapshot tool's box on each page, in the `snapshot.box` colors. New `<SnapshotMenu>`: your UI by the snapshot, once it's taken. New `useSnapshot()`: the snapshot the tool holds, or `null`. `copyImage` comes from `/runtime`, beside `saveFile`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add the Svelte bindings for annotations, `@embedpdf/svelte/annotation`. `<AnnotationLayer>` draws a page's annotations, the selection's outline and handles, the tool's preview and the text boxes being typed in; `renderers` draw some annotations with your own component (it gets the annotation, the `frame` it draws into and the layer's own drawing as a `native` snippet, `{@render native()}`; an `interactive` renderer takes the pointer, so its buttons can be clicked), and the `handle` and `rotationHandle` snippets draw the handles your way. `<AnnotationMenu>` floats your menu next to the selection, `<AnnotationDraftMenu>` next to a shape being drawn click by click (its `children` snippet gets the shape), and `<AnnotationRotationBadge>` follows a turn in progress. The readers are `useAnnotation()`, `useAnnotationState()` (a reactive object: `status`, `selected`, `hovered`, `editing`), `useAnnotationSettings()` and `useAnnotationEvent()`; `useAnnotationList(filter?)`, `useAnnotationDefaults(toolId)`, `useAnnotationProperties(toolId?)`, `useAnnotationAnchor(ref)`, `useCommentThreads()` and `useCommentThread(ref)` are `{ current }` (pass an argument as a function to follow a prop), and `useComments()` is the comments API. `useRichTextEditor(annotation)` makes your own element a text box's editor: put `{@attach editor.attach}` and `style={editor.style}` on it, and read `editor.editing`. `useFilePickerProvider(provider?)` gives click-then-pick tools (a stamp from a file, a file attachment) the browser's file dialog, or your own picker, while the component lives. The entry re-exports the annotation plugin, so registration travels with the UI.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add the Svelte bindings for working with documents. `@embedpdf/svelte/view-manager` has `useViewManager()`, `useViewManagerState()` (the panes and the focused one, as a reactive object) and `useViewManagerEvent()`, for panes that each show their own tabs. `@embedpdf/svelte/page-edit` has `usePageEdit()`, to rotate, move, insert, delete and extract pages. `@embedpdf/svelte/metadata` has `useMetadata()`, `useMetadataState()` (the standard fields, your own fields and their load state) and `useMetadataEvent()`. `@embedpdf/svelte/actions` has `useActions()`, `useActionsSettings()`, `useActionsEvent()` and `useActionsUiAdapter(handlers?)`, which installs the browser's defaults for websites, printing and alerts for as long as the component lives; `handlers` replace any of them, and can be passed as a function to swap them without installing the adapter again. Each entry re-exports its plugin, so registration travels with the UI.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add the form and signature entry points to `@embedpdf/svelte`.
  - `@embedpdf/svelte/form`: `<FormLayer>` goes between the `<Stage>` tags and puts a real HTML control over each field of its page while the active tool fills forms: an editor in the field's own font for a text box (Enter or leaving the field commits, Escape puts the value back), the field's picture as a checkbox or radio button, an invisible native dropdown, a visible native list box that keeps its scroll position while a choice is written, a click target for a push button, and "sign here" for a signature field with the signature plugin. A press on a field stays out of the page below it and still runs the field's PDF actions, and the focus ring and the edge of a field without a border take their colors from the form settings (`--epdf-form-*` CSS variables win). `useForm()`, `useFormState()` (a reactive object: `fields`, `status`, `formKind`, `selectedField`), `useFormSettings()` and `useFormEvent()`; `useFormValue(ref)` is one field's value as `{ current }` that changes only when that field changes, and takes a function to follow a prop.
  - `@embedpdf/svelte/signature`: `useSignature()`, `useSignatureState()` (a reactive object: `signatures`, `target`, `busy` and the rest), `useSignatureSettings()` and `useSignatureEvent()`. `useSignerRows()` is the people whose marks the stamp plugin holds, each with their signatures and initials, as `{ current }`. The signers (`personalSigner` with `indexedDbKeyStore`, `webCryptoSigner`, `remoteSigner`, `createTestSigner`) come from the same import.

  Each entry re-exports its plugin, so `formPlugin()` comes from the same import as `<FormLayer>`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add the Svelte 5 adapter's foundation, one entry point per feature. `@embedpdf/svelte/runtime` has `<Viewer>` (with `fallback` and `error` snippets and `onReady`), `<DocumentGate>` (with `fallback`, `locked` and `error` snippets), `<DocumentScope>`, the documents readers (`useDocuments()`, `useDocument()`, `useDocumentsState()`, `useDocumentsEvent()`, `usePageList()`, `useViewerSettings()`), the generic readers (`useCapability()`, `useSelector()`, `useKernelValue()`, `stateReader()`, `settingsReader()`) and the page context (`usePage()`). `@embedpdf/svelte/stage` has `<Stage>` (its content is drawn on each page, `{#snippet children(page)}` when it needs the page, plus `pageChrome` and `overlay` snippets) with `bind:page`, `bind:zoom` and `bind:tool`, `<StageScope>`, `<Scrollbar>` and `useStage()`, `useStageState()`, `useStageSettings()`, `useStageEvent()`, `useScrollMetrics()`. `@embedpdf/svelte/render` has `<RenderLayer>` and the render readers, `@embedpdf/svelte/interaction` has `<PagePointerSource>`, the interaction readers and `useToolCursor()`, and `@embedpdf/svelte/anchored` has `<Anchored>`. A plugin's state is a reactive object (`state.zoomLevel`) with one derived value per field, one value is `{ current }`, and `use<Plugin>()` returns a handle that always talks to the document in scope, whose reads (`canGoNext()`) update a template.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add the Svelte bindings for stamps, measurements and redaction. `@embedpdf/svelte/stamp` has `useStamp()`, `useStampState()` (the armed stamp), `useStampSettings()` and `useStampEvent()`; `useStampLibraries(filter?)` and `useStampAssets(filter?)` are the libraries and their stamps as `{ current }` (pass the filter as a function to follow a prop: `useStampAssets(() => ({ libraryId }))`), and `useStampAssetPreviewUrl(assetId)` is an image URL for a stamp's preview, revoked when the preview changes or the component goes away. `indexedDbByteStore` keeps libraries in the browser between visits, with `persistStampLibraries` and `restoreStampLibraries`. `@embedpdf/svelte/measurement` has `useMeasurement()`, `useMeasurementState()`, `useMeasurementSettings()`, `useMeasurementEvent()`, `usePageScale(page)` (a page's scale, `null` for a `null` page) and `useMeasurementReadout(ref)` (a measurement's `{ kind, value, label }`), both `{ current }`. `@embedpdf/svelte/redaction` has `useRedaction()`, `useRedactionState()` (`pendingCount`, `applying`, `lastResult`), `useRedactionSettings()`, `useRedactionEvent()` and `usePendingRedactions(filter?)`, the marks waiting to be applied, or one page's. Each entry re-exports its plugin, so registration travels with the UI, and every reader works before a document opens.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add the Svelte bindings for your app's UI. `@embedpdf/svelte/commands` has `standardCommands`, `useCommands()`, `useCommandsSettings()`, `useCommandsEvent()`, `formatShortcut()`, `useCommand(id)` (a command with its label, state, `run` and formatted `shortcut`, as `{ current }`; pass the id as a function to follow a prop) and `useCommandShortcuts({ isMac?, target? })`, which turns every shortcut into a key while the component lives, only inside `target` (a function returning the element from `bind:this`) when given. `@embedpdf/svelte/toolbar` has `<Toolbar>`, which fits a bar into the width it has (labels become icons, groups fold, the rest goes into a "More" menu) and draws every part through a snippet with a plain default (`command`, `custom`, `collapsed`, `groupTrigger`, `separator`, `overflowTrigger`, `overflowMenu`), `useStripView()`, and the schema helpers (`group`, `item`, `custom`, …). `@embedpdf/svelte/shell` has `useShell()`, `useShellState()`, `useShellEvent()` and `useSurface(id)`, one panel's `isOpen` and `props` read live with `open`, `close` and `toggle` that work as plain handlers. `@embedpdf/svelte/i18n` has `useI18n()`, `useI18nState()`, `useI18nSettings()`, `useI18nEvent()` and `useT()`, a translate function that reads the current language each time it's called, so a template that calls it follows a language switch. Each entry re-exports its plugin, so registration travels with the UI.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add the Svelte bindings for viewing and text. `@embedpdf/svelte/page-view` has `<PageView>`, one page on its own with no Stage: give it a page (its `ref` or its index) and a `width`, and write its layers between the tags (`{#snippet children(page)}` when they need the page), with `fallback` and `pageChrome` snippets and `class` and `style` on the outer box; a menu anchored inside it is placed on the body, where no card clips it. `@embedpdf/svelte/selection` has `<SelectionLayer>`, `<SelectionMenu>` (shown over a settled selection), `<SelectionHandles>` (the touch handles, in a Stage's overlay), `<SelectionClipboard>`, `copySelection()` and `useSelection()`, `useSelectionState()`, `useSelectionSettings()`, `useSelectionEvent()`. `@embedpdf/svelte/search` has `<SearchLayer>` (clickable matches with `onHitClick`), `useSearch()`, `useSearchState()`, `useSearchSettings()`, `useSearchEvent()` and `useSearchHits(page?)`, every match or one page's as `{ current }` (pass the page as a function to follow a prop). `@embedpdf/svelte/link` has `<LinkLayer>`, a real anchor over each link that you can draw around with its `link` snippet (`{@render native()}`), `useLink()`, which opens websites while it's in use, and `useLinkEvent()`. A press on a link or a selection handle never reaches the Stage. Each entry re-exports its plugin, so registration travels with the UI.

  A `<PageView>` shows the document its `<DocumentScope>` names (else the active one), and with the interaction plugin registered it is the page's pointer surface by itself, below its layers.

- [#1003](https://github.com/embedpdf/embed-pdf-viewer/pull/1003) by [@bobsingor](https://github.com/bobsingor) – Follows the plugins: `CommandDefinition`, `FormField`, `selectionHandleGeometry`, `CustomSlotContext`, and an actions adapter's `goToPage(pageIndex)`.

- [#923](https://github.com/embedpdf/embed-pdf-viewer/pull/923) by [@bobsingor](https://github.com/bobsingor) – `<Viewer fetch>`: your own `fetch` for documents at a URL, to add headers or cookies. Each download calls the latest prop.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `useCommand(id)` always gives a command in `current`: an id no plugin registered comes back labelled with its id, neither visible nor enabled, the way a turned-off command does, and warns once in development with the closest id there is. A button checks `visible`, never `null`.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `useCommandShortcuts({ onRefused })` reports a key whose command is turned off or not allowed, with why; the key no longer reaches the browser. `<SelectionClipboard onRefused>` is called when Ctrl/Cmd+C or the browser's Copy meets a selection the user may not copy.

  The toolbar entry exports the bar vocabulary only: `ChromeSchema`, `FrameSchema`, `MenuSchema`, `MenuSection`, `chromeHelpers`, `defineChrome`, `validateChrome`, `addItem`, `removeItems` and `replaceItem` are gone with the chrome schema they edited. `custom(name)` without a command makes an item that never leaves the bar.

- [#949](https://github.com/embedpdf/embed-pdf-viewer/pull/949) by [@bobsingor](https://github.com/bobsingor) – The headless toolbar draws an item that grows (`grow: true`) in a box that takes the room the bar has left, and its section with it, measuring the item at its own length (`ownLengthOf`). Each section is spaced as the layout says (`spacing`): centered between the others, after the toolbar's gap, or neither.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `<Toolbar orientation="vertical">` stands a toolbar on its side: it measures heights and fits the height it's given, stacks its sections top, middle and bottom, and draws every command at `'icon'`, with the default menus opening beside it. The toolbar is now a `role="toolbar"` with `aria-orientation` and an optional `aria-label` prop, and one tab stop: the arrow keys along it move between its items (the first focusable element of your own item is its stop), past disabled ones, with Home and End to the ends and Left and Right swapped in right-to-left text. The default "More", folded-group and group-trigger menus open on their first row and take the arrow keys, typeahead, Enter, and Escape, which closes the menu and puts focus back on its button; the toolbar drawing again while one is open leaves focus where it is. The measuring copies are `inert`. `separatorWidth` is the separator's thickness across the toolbar, and the `custom` snippet's `ctx.measure` takes a length: the item's height in a vertical toolbar.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `<KernelProvider {kernel}>` in `@embedpdf/svelte/runtime` gives its content a kernel someone else created and owns, so every function inside works against it; it never starts or destroys the kernel, and reads it once. The full viewer's Svelte wrapper uses it for the components you put in the viewer.

  `<Toolbar>`: a custom item your `custom` snippet draws nothing for in the measurement layer (`ctx.layer === 'measure'`), but draws in the live row, is measured where it renders, by the length it reports with `ctx.measure`, instead of counting as 0 px wide.

  The development warnings stay out of a production build: they follow `DEV` from `esm-env`, as Svelte and SvelteKit do, which the app's bundler picks by its `development` or `production` condition. The check read `typeof process` before, which a browser doesn't have, so a production build counted as development and showed the warnings to its users.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – A state reader whose plugin loads its state on demand (`useMetadataState()`) loads it once a ready document is in scope, for every document it reads, and shows `'loading'` until it's there.

### Patch Changes

- [#1013](https://github.com/embedpdf/embed-pdf-viewer/pull/1013) by [@bobsingor](https://github.com/bobsingor) – `<Toolbar>`'s default command button says `aria-pressed` only for a toggle, and says `false` while the toggle is off; an action button no longer says it at all. A button that opens a menu says `aria-expanded` while its menu is open.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The annotation, form, measurement and signature readers use the shared implementations in `@embedpdf/web` and the plugins; nothing they do changes. `SignerRow` is the signature plugin's own type now (the same fields, read-only).

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Without a document, a method that returns a promise (`form.setValue`, `redaction.markPage`) now returns a rejected promise with `not-ready`, so `.catch()` sees it; other methods still throw.

  The page context, the Stage's page layout and projector, the page view's transform, the page pointer listener, the scrollbar's geometry and presses, the tool cursors, anchored UI's measuring and the no-document stand-in now come from `@embedpdf/web` and `@embedpdf/core`, shared with every framework.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The toolbar, commands, search, selection and link bindings use the shared implementations in `@embedpdf/core-ui`, `@embedpdf/web` and the plugins; nothing they do changes. `BoundCommand` comes from `@embedpdf/plugin-commands` (the same fields), and the toolbar's view types are aliases of core-ui's.

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – A text field's editor mounts every program its layout names: with the fonts plugin, its own font's program, the fallbacks and the last resort.

  Scene shapes apply their whole `style`, not only a blend mode, so form text draws as runs.

  The viewer's kernel measures text with the browser (`browserTextMeasurer()`), so a form field's text draws in the fonts the engine writes it in before the engine's picture arrives.

- [#942](https://github.com/embedpdf/embed-pdf-viewer/pull/942) by [@bobsingor](https://github.com/bobsingor) – `<FormLayer>` fields take the form's cursor: `focus()` and `focusNext()` put it in them, Tab and Shift+Tab move through the fields in the document's order across pages that aren't on screen, and the arrow keys move between a radio group's buttons.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The toolbar's default "More" menu no longer lays an invisible backdrop over the whole page: it closes on a press anywhere outside it and its button.

- [#883](https://github.com/embedpdf/embed-pdf-viewer/pull/883) by [@bobsingor](https://github.com/bobsingor) – The runtime hands the kernel the browser's printer (`browserPrinter()` from `@embedpdf/web`), so `documents.print()` and `preparePrint()` print.

- [#895](https://github.com/embedpdf/embed-pdf-viewer/pull/895) by [@bobsingor](https://github.com/bobsingor) – A renderer that draws free text itself with `useRichTextEditor()` shows the text of every text box, including the ones saved in the PDF. Before, a saved box that wasn't being edited drew empty until it was double-clicked.

- [#902](https://github.com/embedpdf/embed-pdf-viewer/pull/902) by [@bobsingor](https://github.com/bobsingor) – `useRedactionState()` and `useSignatureState()` are typed like every other state reader, through the plugins' named state types (`StateReader<RedactionState>`).

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Fix what `@embedpdf/svelte` gives an app that installs it from npm. Every relative import in the package names its file (`./search/readers.svelte.js`), so webpack, which doesn't guess extensions in an ES module package, and TypeScript's `node16` and `nodenext` resolution can follow them; before, only Vite-like bundlers could. The manifest no longer has a `svelte` field pointing at a source file that isn't published (the `svelte` export condition says it). `useRedactionState()` and `useSignatureState()` no longer name a package `@embedpdf/svelte` doesn't depend on in their types (the engine's), which a strict installer like pnpm doesn't link.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `<RenderLayer>`'s tiles follow zooms and scrolls again:
  - The tile plane's effects read the page and the view through the whole page context, so every camera change released the page right after its new demand (and disposed and re-acquired the view's handle), and the tiles went. They now follow the page and the view only, and a `<PageView>` given another page still releases the old one.
  - A tile bound its picture again whenever a re-plan handed it a new `source` object, so every scroll step re-created its URL and hid it until it reloaded. It now binds again only for a new picture.

- [#1000](https://github.com/embedpdf/embed-pdf-viewer/pull/1000) by [@bobsingor](https://github.com/bobsingor) – Follows the plugins: the attachment state's `canCreate`, `OverflowRow.kind`, `destroy()`.

## 3.0.0-next.23

### Minor Changes

- [#999](https://github.com/embedpdf/embed-pdf-viewer/pull/999) by [@bobsingor](https://github.com/bobsingor) – The viewer takes `null` for `identity` and `scope`, as its settings read them: `identity: null` is nobody, and `scope: null` lets the user do everything.

- [#1003](https://github.com/embedpdf/embed-pdf-viewer/pull/1003) by [@bobsingor](https://github.com/bobsingor) – Follows the plugins: `CommandDefinition`, `FormField`, `selectionHandleGeometry`, `CustomSlotContext`, and an actions adapter's `goToPage(pageIndex)`.

### Patch Changes

- [#1000](https://github.com/embedpdf/embed-pdf-viewer/pull/1000) by [@bobsingor](https://github.com/bobsingor) – Follows the plugins: the attachment state's `canCreate`, `OverflowRow.kind`, `destroy()`.

## 3.0.0-next.22

### Minor Changes

- [#980](https://github.com/embedpdf/embed-pdf-viewer/pull/980) by [@bobsingor](https://github.com/bobsingor) – New `<SnapshotLayer>` in `/render`: the snapshot tool's box on each page, in the `snapshot.box` colors. New `<SnapshotMenu>`: your UI by the snapshot, once it's taken. New `useSnapshot()`: the snapshot the tool holds, or `null`. `copyImage` comes from `/runtime`, beside `saveFile`.

## 3.0.0-next.21

## 3.0.0-next.20

### Minor Changes

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – `useFontCss(font)` from `/fonts`, as React's: the CSS to draw text in a font as the engine draws it (`.current`), with its programs mounted while the component lives. `font` can be a getter.

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – A `fonts` entry, as React's: the fonts plugin, `useFonts()`, `useFontsState()`, `useFontsEvent()` and `useFontMounts(programs)`. A free text box mounts the programs its text is drawn in and draws with `font-synthesis: none`, a text field's editor is laid out again once its fonts are found, and a list box draws its rows in the widget's font. `mountWebFont` is no longer exported from `/runtime`.

- [#939](https://github.com/embedpdf/embed-pdf-viewer/pull/939) by [@bobsingor](https://github.com/bobsingor) – `usePictureState()` gives a layer of a page whether that page's picture is on screen in its view: `{ current: { status, slow } }`, from the render plugin's `getPictureState`. Show a loading indicator while `status` is `'loading'` and `slow` is true. `<RenderLayer>` reports its page `loading` until its whole-page picture is on screen, and a render that fails; the box it lends a plugin that paints the pictures hands that plugin the page's report.

- [#936](https://github.com/embedpdf/embed-pdf-viewer/pull/936) by [@bobsingor](https://github.com/bobsingor) – `<RenderLayer>` lends its box to the plugin that paints its view's pictures (`handOverPictures` in the render plugin): it calls the painter's `paint` once per page, `update` as the page moves, and `destroy` when the page goes or the pictures are given back, and fetches no picture of its own meanwhile.

- [#931](https://github.com/embedpdf/embed-pdf-viewer/pull/931) by [@bobsingor](https://github.com/bobsingor) – `<RenderLayer thumbnail />` draws the page's thumbnail instead of its full picture: one small picture of the whole page, without tiles, which needs only `doc.render.thumbnail`. Use it in a strip of thumbnails or a page picker, so they show for sessions that may have thumbnails but not render pages.

- [#949](https://github.com/embedpdf/embed-pdf-viewer/pull/949) by [@bobsingor](https://github.com/bobsingor) – The headless toolbar draws an item that grows (`grow: true`) in a box that takes the room the bar has left, and its section with it, measuring the item at its own length (`ownLengthOf`). Each section is spaced as the layout says (`spacing`): centered between the others, after the toolbar's gap, or neither.

### Patch Changes

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – A text field's editor mounts every program its layout names: with the fonts plugin, its own font's program, the fallbacks and the last resort.

  Scene shapes apply their whole `style`, not only a blend mode, so form text draws as runs.

  The viewer's kernel measures text with the browser (`browserTextMeasurer()`), so a form field's text draws in the fonts the engine writes it in before the engine's picture arrives.

- [#942](https://github.com/embedpdf/embed-pdf-viewer/pull/942) by [@bobsingor](https://github.com/bobsingor) – `<FormLayer>` fields take the form's cursor: `focus()` and `focusNext()` put it in them, Tab and Shift+Tab move through the fields in the document's order across pages that aren't on screen, and the arrow keys move between a radio group's buttons.

## 3.0.0-next.19

### Minor Changes

- [#920](https://github.com/embedpdf/embed-pdf-viewer/pull/920) by [@bobsingor](https://github.com/bobsingor) – The Stage draws the `zoom` tool's box while you drag, dashed in the accent color (the stage's `zoomBox` setting, or the `--epdf-zoom-box-*` variables). With interaction on, it registers the tool's handler for its own view only.

- [#923](https://github.com/embedpdf/embed-pdf-viewer/pull/923) by [@bobsingor](https://github.com/bobsingor) – `<Viewer fetch>`: your own `fetch` for documents at a URL, to add headers or cookies. Each download calls the latest prop.

## 3.0.0-next.18

## 3.0.0-next.17

### Patch Changes

- [#902](https://github.com/embedpdf/embed-pdf-viewer/pull/902) by [@bobsingor](https://github.com/bobsingor) – `useRedactionState()` and `useSignatureState()` are typed like every other state reader, through the plugins' named state types (`StateReader<RedactionState>`).

## 3.0.0-next.16

### Minor Changes

- [#891](https://github.com/embedpdf/embed-pdf-viewer/pull/891) by [@bobsingor](https://github.com/bobsingor) – New entry `@embedpdf/svelte/attachment`: `useAttachment()`, `useAttachmentState()` (the files, the load state, `canAdd`, `canDownload`) and `useAttachmentEvent()` for `@embedpdf/plugin-attachment`. Reading the state reads the document's attachments.

- [#885](https://github.com/embedpdf/embed-pdf-viewer/pull/885) by [@bobsingor](https://github.com/bobsingor) – `@embedpdf/svelte/outline`: `useOutline()`, `useOutlineState()` and `useOutlineEvent()` for the document's outline (its bookmarks), with the plugin and its types. Reading the state reads the outline.

- [#876](https://github.com/embedpdf/embed-pdf-viewer/pull/876) by [@bobsingor](https://github.com/bobsingor) – Tapping a form field or editing a free text box on iOS no longer zooms the page in: their editors lay their text out at 16 px or more and draw it back at the page's size. `useRichTextEditor()`'s `style` now also makes your element fill its parent at that legible size, so draw the box's fill, border and padding on the parent: anything on the element itself scales with its text.

- [#890](https://github.com/embedpdf/embed-pdf-viewer/pull/890) by [@bobsingor](https://github.com/bobsingor) – `usePageEditState()` returns the page edits' state as a reactive object: `selected`, `canEdit` and `canExtract`. It takes a selector. Page-edit positions are `position` now, in place of `placement`.

### Patch Changes

- [#883](https://github.com/embedpdf/embed-pdf-viewer/pull/883) by [@bobsingor](https://github.com/bobsingor) – The runtime hands the kernel the browser's printer (`browserPrinter()` from `@embedpdf/web`), so `documents.print()` and `preparePrint()` print.

- [#895](https://github.com/embedpdf/embed-pdf-viewer/pull/895) by [@bobsingor](https://github.com/bobsingor) – A renderer that draws free text itself with `useRichTextEditor()` shows the text of every text box, including the ones saved in the PDF. Before, a saved box that wasn't being edited drew empty until it was double-clicked.

## 3.0.0-next.15

### Minor Changes

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The page's layers say what they paint:
  - **`<RenderLayer>`** leaves out of the page picture what a layer on the page paints: the annotations while `<AnnotationLayer>` is there, the form fields while `<FormLayer>` is. Its `annotations` and `formFields` inputs decide for themselves when set; left out, a part no layer paints is drawn when the user may read it. Setting `annotations` to `false` next to an annotation layer is no longer needed.
  - **`<FormLayer>`** paints each field at rest as the engine draws it, in the state it shows, with the controls above while the tool fills forms. Hidden widgets get neither.
  - `canFill` and the signature checks take the field.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `@embedpdf/svelte/history`: undo and redo (`useHistory`, `useHistoryState`, `useHistoryEvent`), with `historyPlugin` from `@embedpdf/plugin-history`.

  An annotation or a field that shows again before the page's next pictures arrive, such as one an undo brings back, shows its picture at once.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `<SelectionClipboard target={() => area}>` copies only while focus is inside that element, for a page with more than one viewer, as `useCommandShortcuts({ target })` does for the other keys. Without `target` it copies anywhere on the page, as before.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The `surfaceFocus(id, { select? })` attachment (`<input {@attach surfaceFocus('search')} />`) puts the cursor in its element when the surface `id` asks for it (`open(id, { focus: true })`, or a command whose `panel` says `focus`), also when the element mounts while the request is up; `select` selects an input's text, so typing replaces it.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The form layer draws a widget with the painter (SVG text in the engine's own faces) while its look is pending or its picture is of an older version, and the engine's picture otherwise, taken from the form plugin: a typed value, a calculation or a restyle shows at once. The annotation layer applies the same rule, and takes its appearance scale from the render plugin: in design mode a form field being resized, or one restyled or newly placed, shows at once, drawn by the same painter. A scene's text is drawn in the faces its glyphs name, mounted while it shows. A text field's editor shows the text being typed where the engine will draw it, in the same face and size.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add the Svelte bindings for annotations, `@embedpdf/svelte/annotation`. `<AnnotationLayer>` draws a page's annotations, the selection's outline and handles, the tool's preview and the text boxes being typed in; `renderers` draw some annotations with your own component (it gets the annotation, the `frame` it draws into and the layer's own drawing as a `native` snippet, `{@render native()}`; an `interactive` renderer takes the pointer, so its buttons can be clicked), and the `handle` and `rotationHandle` snippets draw the handles your way. `<AnnotationMenu>` floats your menu next to the selection, `<AnnotationDraftMenu>` next to a shape being drawn click by click (its `children` snippet gets the shape), and `<AnnotationRotationBadge>` follows a turn in progress. The readers are `useAnnotation()`, `useAnnotationState()` (a reactive object: `status`, `selected`, `hovered`, `editing`), `useAnnotationSettings()` and `useAnnotationEvent()`; `useAnnotationList(filter?)`, `useAnnotationDefaults(toolId)`, `useAnnotationProperties(toolId?)`, `useAnnotationAnchor(ref)`, `useCommentThreads()` and `useCommentThread(ref)` are `{ current }` (pass an argument as a function to follow a prop), and `useComments()` is the comments API. `useRichTextEditor(annotation)` makes your own element a text box's editor: put `{@attach editor.attach}` and `style={editor.style}` on it, and read `editor.editing`. `useFilePickerProvider(provider?)` gives click-then-pick tools (a stamp from a file, a file attachment) the browser's file dialog, or your own picker, while the component lives. The entry re-exports the annotation plugin, so registration travels with the UI.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add the Svelte bindings for working with documents. `@embedpdf/svelte/view-manager` has `useViewManager()`, `useViewManagerState()` (the panes and the focused one, as a reactive object) and `useViewManagerEvent()`, for panes that each show their own tabs. `@embedpdf/svelte/page-edit` has `usePageEdit()`, to rotate, move, insert, delete and extract pages. `@embedpdf/svelte/metadata` has `useMetadata()`, `useMetadataState()` (the standard fields, your own fields and their load state) and `useMetadataEvent()`. `@embedpdf/svelte/actions` has `useActions()`, `useActionsSettings()`, `useActionsEvent()` and `useActionsUiAdapter(handlers?)`, which installs the browser's defaults for websites, printing and alerts for as long as the component lives; `handlers` replace any of them, and can be passed as a function to swap them without installing the adapter again. Each entry re-exports its plugin, so registration travels with the UI.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add the form and signature entry points to `@embedpdf/svelte`.
  - `@embedpdf/svelte/form`: `<FormLayer>` goes between the `<Stage>` tags and puts a real HTML control over each field of its page while the active tool fills forms: an editor in the field's own font for a text box (Enter or leaving the field commits, Escape puts the value back), the field's picture as a checkbox or radio button, an invisible native dropdown, a visible native list box that keeps its scroll position while a choice is written, a click target for a push button, and "sign here" for a signature field with the signature plugin. A press on a field stays out of the page below it and still runs the field's PDF actions, and the focus ring and the edge of a field without a border take their colors from the form settings (`--epdf-form-*` CSS variables win). `useForm()`, `useFormState()` (a reactive object: `fields`, `status`, `formKind`, `selectedField`), `useFormSettings()` and `useFormEvent()`; `useFormValue(ref)` is one field's value as `{ current }` that changes only when that field changes, and takes a function to follow a prop.
  - `@embedpdf/svelte/signature`: `useSignature()`, `useSignatureState()` (a reactive object: `signatures`, `target`, `busy` and the rest), `useSignatureSettings()` and `useSignatureEvent()`. `useSignerRows()` is the people whose marks the stamp plugin holds, each with their signatures and initials, as `{ current }`. The signers (`personalSigner` with `indexedDbKeyStore`, `webCryptoSigner`, `remoteSigner`, `createTestSigner`) come from the same import.

  Each entry re-exports its plugin, so `formPlugin()` comes from the same import as `<FormLayer>`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add the Svelte 5 adapter's foundation, one entry point per feature. `@embedpdf/svelte/runtime` has `<Viewer>` (with `fallback` and `error` snippets and `onReady`), `<DocumentGate>` (with `fallback`, `locked` and `error` snippets), `<DocumentScope>`, the documents readers (`useDocuments()`, `useDocument()`, `useDocumentsState()`, `useDocumentsEvent()`, `usePageList()`, `useViewerSettings()`), the generic readers (`useCapability()`, `useSelector()`, `useKernelValue()`, `stateReader()`, `settingsReader()`) and the page context (`usePage()`). `@embedpdf/svelte/stage` has `<Stage>` (its content is drawn on each page, `{#snippet children(page)}` when it needs the page, plus `pageChrome` and `overlay` snippets) with `bind:page`, `bind:zoom` and `bind:tool`, `<StageScope>`, `<Scrollbar>` and `useStage()`, `useStageState()`, `useStageSettings()`, `useStageEvent()`, `useScrollMetrics()`. `@embedpdf/svelte/render` has `<RenderLayer>` and the render readers, `@embedpdf/svelte/interaction` has `<PagePointerSource>`, the interaction readers and `useToolCursor()`, and `@embedpdf/svelte/anchored` has `<Anchored>`. A plugin's state is a reactive object (`state.zoomLevel`) with one derived value per field, one value is `{ current }`, and `use<Plugin>()` returns a handle that always talks to the document in scope, whose reads (`canGoNext()`) update a template.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add the Svelte bindings for stamps, measurements and redaction. `@embedpdf/svelte/stamp` has `useStamp()`, `useStampState()` (the armed stamp), `useStampSettings()` and `useStampEvent()`; `useStampLibraries(filter?)` and `useStampAssets(filter?)` are the libraries and their stamps as `{ current }` (pass the filter as a function to follow a prop: `useStampAssets(() => ({ libraryId }))`), and `useStampAssetPreviewUrl(assetId)` is an image URL for a stamp's preview, revoked when the preview changes or the component goes away. `indexedDbByteStore` keeps libraries in the browser between visits, with `persistStampLibraries` and `restoreStampLibraries`. `@embedpdf/svelte/measurement` has `useMeasurement()`, `useMeasurementState()`, `useMeasurementSettings()`, `useMeasurementEvent()`, `usePageScale(page)` (a page's scale, `null` for a `null` page) and `useMeasurementReadout(ref)` (a measurement's `{ kind, value, label }`), both `{ current }`. `@embedpdf/svelte/redaction` has `useRedaction()`, `useRedactionState()` (`pendingCount`, `applying`, `lastResult`), `useRedactionSettings()`, `useRedactionEvent()` and `usePendingRedactions(filter?)`, the marks waiting to be applied, or one page's. Each entry re-exports its plugin, so registration travels with the UI, and every reader works before a document opens.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add the Svelte bindings for your app's UI. `@embedpdf/svelte/commands` has `standardCommands`, `useCommands()`, `useCommandsSettings()`, `useCommandsEvent()`, `formatShortcut()`, `useCommand(id)` (a command with its label, state, `run` and formatted `shortcut`, as `{ current }`; pass the id as a function to follow a prop) and `useCommandShortcuts({ isMac?, target? })`, which turns every shortcut into a key while the component lives, only inside `target` (a function returning the element from `bind:this`) when given. `@embedpdf/svelte/toolbar` has `<Toolbar>`, which fits a bar into the width it has (labels become icons, groups fold, the rest goes into a "More" menu) and draws every part through a snippet with a plain default (`command`, `custom`, `collapsed`, `groupTrigger`, `separator`, `overflowTrigger`, `overflowMenu`), `useStripView()`, and the schema helpers (`group`, `item`, `custom`, …). `@embedpdf/svelte/shell` has `useShell()`, `useShellState()`, `useShellEvent()` and `useSurface(id)`, one panel's `isOpen` and `props` read live with `open`, `close` and `toggle` that work as plain handlers. `@embedpdf/svelte/i18n` has `useI18n()`, `useI18nState()`, `useI18nSettings()`, `useI18nEvent()` and `useT()`, a translate function that reads the current language each time it's called, so a template that calls it follows a language switch. Each entry re-exports its plugin, so registration travels with the UI.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add the Svelte bindings for viewing and text. `@embedpdf/svelte/page-view` has `<PageView>`, one page on its own with no Stage: give it a page (its `ref` or its index) and a `width`, and write its layers between the tags (`{#snippet children(page)}` when they need the page), with `fallback` and `pageChrome` snippets and `class` and `style` on the outer box; a menu anchored inside it is placed on the body, where no card clips it. `@embedpdf/svelte/selection` has `<SelectionLayer>`, `<SelectionMenu>` (shown over a settled selection), `<SelectionHandles>` (the touch handles, in a Stage's overlay), `<SelectionClipboard>`, `copySelection()` and `useSelection()`, `useSelectionState()`, `useSelectionSettings()`, `useSelectionEvent()`. `@embedpdf/svelte/search` has `<SearchLayer>` (clickable matches with `onHitClick`), `useSearch()`, `useSearchState()`, `useSearchSettings()`, `useSearchEvent()` and `useSearchHits(page?)`, every match or one page's as `{ current }` (pass the page as a function to follow a prop). `@embedpdf/svelte/link` has `<LinkLayer>`, a real anchor over each link that you can draw around with its `link` snippet (`{@render native()}`), `useLink()`, which opens websites while it's in use, and `useLinkEvent()`. A press on a link or a selection handle never reaches the Stage. Each entry re-exports its plugin, so registration travels with the UI.

  A `<PageView>` shows the document its `<DocumentScope>` names (else the active one), and with the interaction plugin registered it is the page's pointer surface by itself, below its layers.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `useCommand(id)` always gives a command in `current`: an id no plugin registered comes back labelled with its id, neither visible nor enabled, the way a turned-off command does, and warns once in development with the closest id there is. A button checks `visible`, never `null`.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `useCommandShortcuts({ onRefused })` reports a key whose command is turned off or not allowed, with why; the key no longer reaches the browser. `<SelectionClipboard onRefused>` is called when Ctrl/Cmd+C or the browser's Copy meets a selection the user may not copy.

  The toolbar entry exports the bar vocabulary only: `ChromeSchema`, `FrameSchema`, `MenuSchema`, `MenuSection`, `chromeHelpers`, `defineChrome`, `validateChrome`, `addItem`, `removeItems` and `replaceItem` are gone with the chrome schema they edited. `custom(name)` without a command makes an item that never leaves the bar.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `<Toolbar orientation="vertical">` stands a toolbar on its side: it measures heights and fits the height it's given, stacks its sections top, middle and bottom, and draws every command at `'icon'`, with the default menus opening beside it. The toolbar is now a `role="toolbar"` with `aria-orientation` and an optional `aria-label` prop, and one tab stop: the arrow keys along it move between its items (the first focusable element of your own item is its stop), past disabled ones, with Home and End to the ends and Left and Right swapped in right-to-left text. The default "More", folded-group and group-trigger menus open on their first row and take the arrow keys, typeahead, Enter, and Escape, which closes the menu and puts focus back on its button; the toolbar drawing again while one is open leaves focus where it is. The measuring copies are `inert`. `separatorWidth` is the separator's thickness across the toolbar, and the `custom` snippet's `ctx.measure` takes a length: the item's height in a vertical toolbar.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `<KernelProvider {kernel}>` in `@embedpdf/svelte/runtime` gives its content a kernel someone else created and owns, so every function inside works against it; it never starts or destroys the kernel, and reads it once. The full viewer's Svelte wrapper uses it for the components you put in the viewer.

  `<Toolbar>`: a custom item your `custom` snippet draws nothing for in the measurement layer (`ctx.layer === 'measure'`), but draws in the live row, is measured where it renders, by the length it reports with `ctx.measure`, instead of counting as 0 px wide.

  The development warnings stay out of a production build: they follow `DEV` from `esm-env`, as Svelte and SvelteKit do, which the app's bundler picks by its `development` or `production` condition. The check read `typeof process` before, which a browser doesn't have, so a production build counted as development and showed the warnings to its users.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – A state reader whose plugin loads its state on demand (`useMetadataState()`) loads it once a ready document is in scope, for every document it reads, and shows `'loading'` until it's there.

### Patch Changes

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The annotation, form, measurement and signature readers use the shared implementations in `@embedpdf/web` and the plugins; nothing they do changes. `SignerRow` is the signature plugin's own type now (the same fields, read-only).

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Without a document, a method that returns a promise (`form.setValue`, `redaction.markPage`) now returns a rejected promise with `not-ready`, so `.catch()` sees it; other methods still throw.

  The page context, the Stage's page layout and projector, the page view's transform, the page pointer listener, the scrollbar's geometry and presses, the tool cursors, anchored UI's measuring and the no-document stand-in now come from `@embedpdf/web` and `@embedpdf/core`, shared with every framework.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The toolbar, commands, search, selection and link bindings use the shared implementations in `@embedpdf/core-ui`, `@embedpdf/web` and the plugins; nothing they do changes. `BoundCommand` comes from `@embedpdf/plugin-commands` (the same fields), and the toolbar's view types are aliases of core-ui's.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The toolbar's default "More" menu no longer lays an invisible backdrop over the whole page: it closes on a press anywhere outside it and its button.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Fix what `@embedpdf/svelte` gives an app that installs it from npm. Every relative import in the package names its file (`./search/readers.svelte.js`), so webpack, which doesn't guess extensions in an ES module package, and TypeScript's `node16` and `nodenext` resolution can follow them; before, only Vite-like bundlers could. The manifest no longer has a `svelte` field pointing at a source file that isn't published (the `svelte` export condition says it). `useRedactionState()` and `useSignatureState()` no longer name a package `@embedpdf/svelte` doesn't depend on in their types (the engine's), which a strict installer like pnpm doesn't link.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `<RenderLayer>`'s tiles follow zooms and scrolls again:
  - The tile plane's effects read the page and the view through the whole page context, so every camera change released the page right after its new demand (and disposed and re-acquired the view's handle), and the tiles went. They now follow the page and the view only, and a `<PageView>` given another page still releases the old one.
  - A tile bound its picture again whenever a re-plan handed it a new `source` object, so every scroll step re-created its URL and hid it until it reloaded. It now binds again only for a new picture.
