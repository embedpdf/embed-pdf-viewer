# @embedpdf/vue

## 3.12.0

## 3.11.0

### Minor Changes

- [#1317](https://github.com/embedpdf/embed-pdf-viewer/pull/1317) by [@bobsingor](https://github.com/bobsingor) – `<Viewer>` takes an `alert`: a message that a script in a PDF shows goes to it instead of the browser's alert. It gets the message and `{ documentId, title }`:

  ```vue
  <Viewer :engine="engine" :plugins="plugins" :alert="showMessage">
  ```

  - **You no longer need `useActionsUiAdapter()`.** With the actions plugin alone, websites open in a new tab, messages show in the browser's alert, and a PDF opens on the page it names. An app that left it out on purpose turns each off with `openUri` or `alert` as `() => {}`, or the actions plugin's `openSequence: 'off'`.
  - `useActionsUiAdapter()` is deprecated. The handlers you pass to it work until 4.0.
  - `useFormEvent((form) => form.onSubmitted, …)` gives you the answers when the user submits a PDF form.

- [#1307](https://github.com/embedpdf/embed-pdf-viewer/pull/1307) by [@bobsingor](https://github.com/bobsingor) – `<Viewer>` takes an `openUri`: every website, email address and phone number a document opens goes to it instead of a new tab, from a link, a button or a bookmark. It gets the address, already checked, and `{ documentId }`, during the user's click:

  ```vue
  <Viewer :engine="engine" :plugins="plugins" :open-uri="askFirst">
  ```

  Each link calls the latest one. While there is one, links have no `href`, so a middle click can't go past your app. `openExternalUri()`, the viewer's own way, can be imported from `@embedpdf/vue/runtime` for the links you leave to it.

- [#1329](https://github.com/embedpdf/embed-pdf-viewer/pull/1329) by [@bobsingor](https://github.com/bobsingor) – `<Viewer>` takes a `pickFile`: when a tool needs a file, it's asked for one instead of the browser's file dialog.

  ```vue
  <Viewer :engine="engine" :plugins="plugins" :pick-file="pick">
  ```

  It gets `{ kind, accept, documentId, tool }`: what the file is for, which files make sense, the document it goes into, and the tool with the spot the user clicked. It returns a `File`, or `null` when the user picks none. Written inline is fine: each time calls the latest one, and nothing renders again.
  - **You no longer need `useFilePickerProvider()`.** The stamp and attachment tools open the browser's file dialog by themselves. An app that left it out on purpose turns that off with `pickFile` as `() => null`.
  - `useFilePickerProvider()` is deprecated. A function you pass to it works until 4.0.
  - `pickFile()`, the viewer's own way, can be imported from `@embedpdf/vue/runtime`, for what you leave to it.

- [#1309](https://github.com/embedpdf/embed-pdf-viewer/pull/1309) by [@bobsingor](https://github.com/bobsingor) – `<Viewer>` takes a `saveFile` and a `printer`: every file the viewer saves, and every print, goes to them instead of a browser download and the print dialog.

  ```vue
  <Viewer :engine="engine" :plugins="plugins" :save-file="save" :printer="printer">
  ```

  `saveFile` gets the `File`, what it is (`kind`) and `{ documentId }`. Look at `kind`: a snapshot comes from a document too, and only `'document'` is the document itself. The new `documents.save()` saves the document with it, waits for it, and keeps the changes unsaved when it fails.

  Written inline is fine: each save calls the latest one, and nothing renders again. `saveFile()` and `browserPrinter()`, the viewer's own ways, can be imported from `@embedpdf/vue/runtime`; `saveFile()` now also takes a `File`.

## 3.10.0

## 3.9.0

## 3.8.0

### Minor Changes

- [#1254](https://github.com/embedpdf/embed-pdf-viewer/pull/1254) by [@bobsingor](https://github.com/bobsingor) – Give `<Viewer>` a `sync` and an `annotationNamePrefix`: every document opens with them unless it gives its own.

  `sync` takes an order (`'client'` or `'server'`) or a connection, `clientSync(connect)` or `serverSync(connect)`, and `connect` is called for each document as it opens. A new connection at every render is fine: the viewer's setting stays the same, each document is connected by the `connect` given as it started to open, and open documents keep their connection. `annotationNamePrefix` is what the names of new annotations start with, one prefix per author.

## 3.7.0

## 3.6.0

## 3.5.0

### Minor Changes

- [#1167](https://github.com/embedpdf/embed-pdf-viewer/pull/1167) by [@bobsingor](https://github.com/bobsingor) – `<FormLayer>` shows what an empty field is for: the label of its purpose, in the `fields.placeholder` color, in a text box, a dropdown and a signature field, and on the field in design mode. A text box whose purpose is one of the web's names for a value (`name`, `email`, `organization`, `organization-title`) carries it as `autocomplete`. A field without a purpose is drawn as before. `@embedpdf/vue/form` also exports `formatDate()` and `parseDate()` for a date picker of your own.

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
  - `<FormLayer :controls>` takes a list of `FieldControl`, `{ for, component }`: the first one whose `for` matches a box draws it, and a box none matches is drawn as before. The component gets `widget` (the box, as `listWidgets()` gives it), `frame` (the box to draw into: the layer places, turns and scales it like the field), `native` (the layer's own control with the field's picture, to keep and add to, drawn with `<component :is="native" />`), `setValue` (fills the field in, as typing does) and `focused`. Tab, `focus()` and `focusNext()` put the cursor in the first element inside your control that takes focus, and a click runs the field's own action after the value you wrote. Without `controls` the layer draws what it drew.
  - `useFormWidgetAnchor(widget)` gives the anchor of one box of a field for `<Anchored>`, as a ref, and follows the box while the field is moved in design mode: a tag pinned to a field, or a card next to it. `widget` may be a ref or a getter. `null` for `null`, or a box that isn't there.

- [#1141](https://github.com/embedpdf/embed-pdf-viewer/pull/1141) by [@bobsingor](https://github.com/bobsingor) – `<FormLayer>` shows the fields a user may fill in in their group's color, and `<AnnotationLayer>` shows every field in its group's color in design mode. Name a document's groups with `form.setGroups()`. `useFormState()` gains `groups`, `designGroup` and `selectedFields`, and `useFormEvent()` takes `onGroupsChanged` and `onDesignGroupChanged`. A document whose fields are in no group draws as before; set the form's `fields.tint` to `0` to show no group's color.

### Patch Changes

- [#1144](https://github.com/embedpdf/embed-pdf-viewer/pull/1144) by [@bobsingor](https://github.com/bobsingor) – `<Scrollbar>` binds its track with `attachScrollbar` from `@embedpdf/web`, the one call every framework's bar makes. A press on the bar with any button now stays on the bar; a press with a button other than the main one used to reach the Stage below it.

- [#1135](https://github.com/embedpdf/embed-pdf-viewer/pull/1135) by [@bobsingor](https://github.com/bobsingor) – Keep the focus on a form dropdown after you pick a value. `<FormLayer>` replaced the dropdown's control on every change, so the focus fell to the page. The dropdown is now one control for as long as its field shows, so the focus stays on it.

- [#1136](https://github.com/embedpdf/embed-pdf-viewer/pull/1136) by [@bobsingor](https://github.com/bobsingor) – Announce each radio button of `<FormLayer>` by its own option. Every button of a group was announced by the group's name alone ("Plan, radio button"), so a screen reader user couldn't tell them apart. Each button now has its option in its name ("Plan: monthly") and says where it comes in its group ("1 of 2") with `aria-posinset` and `aria-setsize`, since a group's buttons stand apart on the page with no group element around them.

- [#1146](https://github.com/embedpdf/embed-pdf-viewer/pull/1146) by [@bobsingor](https://github.com/bobsingor) – Let Tab get past a signature field in `<FormLayer>` when the signature plugin isn't registered. The field is only its picture then, with nothing to focus, but Tab still went for it: the press was taken, the cursor stayed in the field before it, and the fields after it could not be reached with the keyboard. Tab and Shift+Tab now pass over it, and so do `focus()` and `focusNext()`. The same holds for a box drawn by a control of your own that has no element Tab stops at. With the signature plugin the field is a stop, as before.

## 3.3.0

### Minor Changes

- [#1091](https://github.com/embedpdf/embed-pdf-viewer/pull/1091) by [@bobsingor](https://github.com/bobsingor) – Each feature entry exports its plugin's commands as a list: `stageCommands` from `/stage`, `interactionCommands` from `/interaction`, `selectionCommands` from `/selection`, `annotationCommands` from `/annotation`, `historyCommands` from `/history`, `renderCommands` from `/render` and `documentCommands` from `/runtime`. `standardCommands` is these lists joined. To leave some commands out, spread the lists you want in place of `standardCommands`. `/interaction` also exports `toolCommand(id)`, the command behind `tool:<id>`, to give a tool of your own a shortcut.

  `standardCommands` gains `history:undo` (`Mod+Z`) and `history:redo` (`Mod+Shift+Z`, `Mod+Y`), from the history plugin's list. They run the history plugin's undo and redo, and stay disabled without `historyPlugin()` or while there is nothing to undo or redo. A command of your own with one of these ids still replaces the standard one when it comes after `...standardCommands` in the `commands` setting of `commandsPlugin()`. With the standard commands in use, `registerCommand()` with one of these ids now needs `{ replace: true }`.

## 3.2.0

### Patch Changes

- [#1074](https://github.com/embedpdf/embed-pdf-viewer/pull/1074) by [@bobsingor](https://github.com/bobsingor) – `<FormLayer>` draws a field's picture where the field is now. A field that was moved, in Form design or with `updateWidget()`, kept its picture at the old place until the page's pictures were loaded again: the field showed in one place and took clicks in another.

## 3.1.0

## 3.0.0

### Minor Changes

- [#891](https://github.com/embedpdf/embed-pdf-viewer/pull/891) by [@bobsingor](https://github.com/bobsingor) – New entry `@embedpdf/vue/attachment`: `useAttachment()`, `useAttachmentState()` (the files, the load state, `canAdd`, `canDownload`, as refs) and `useAttachmentEvent()` for `@embedpdf/plugin-attachment`. Reading the state reads the document's attachments.

- [#885](https://github.com/embedpdf/embed-pdf-viewer/pull/885) by [@bobsingor](https://github.com/bobsingor) – `@embedpdf/vue/outline`: `useOutline()`, `useOutlineState()` and `useOutlineEvent()` for the document's outline (its bookmarks), with the plugin and its types. Reading the state reads the outline.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The page's layers say what they paint:
  - **`<RenderLayer>`** leaves out of the page picture what a layer on the page paints: the annotations while `<AnnotationLayer>` is there, the form fields while `<FormLayer>` is. Its `annotations` and `formFields` inputs decide for themselves when set; left out, a part no layer paints is drawn when the user may read it. Setting `annotations` to `false` next to an annotation layer is no longer needed.
  - **`<FormLayer>`** paints each field at rest as the engine draws it, in the state it shows, with the controls above while the tool fills forms. Hidden widgets get neither.
  - `canFill` and the signature checks take the field.

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – `useFontCss(font)` from `/fonts`, as React's: a ref of the CSS to draw text in a font as the engine draws it, with its programs mounted while the component lives. `font` can be a ref or a getter.

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – A `fonts` entry, as React's: the fonts plugin, `useFonts()`, `useFontsState()`, `useFontsEvent()` and `useFontMounts(programs)`. A free text box mounts the programs its text is drawn in, a text field's editor is laid out again once its fonts are found, and a list box draws its rows in the widget's font. `mountWebFont` is no longer exported from `/runtime`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `@embedpdf/vue/history`: undo and redo (`useHistory`, `useHistoryState`, `useHistoryEvent`), with `historyPlugin` from `@embedpdf/plugin-history`.

  An annotation or a field that shows again before the page's next pictures arrive, such as one an undo brings back, shows its picture at once.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `<SelectionClipboard :target="area">` copies only while focus is inside that element (a template ref), for a page with more than one viewer, as `useCommandShortcuts({ target })` does for the other keys. Without `target` it copies anywhere on the page, as before.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `useSurfaceFocus(id, element, { select? })` puts the cursor in an element (a template ref) when the surface `id` asks for it (`open(id, { focus: true })`, or a command whose `panel` says `focus`), also when the element mounts while the request is up; `select` selects an input's text, so typing replaces it.

- [#876](https://github.com/embedpdf/embed-pdf-viewer/pull/876) by [@bobsingor](https://github.com/bobsingor) – Tapping a form field or editing a free text box on iOS no longer zooms the page in: their editors lay their text out at 16 px or more and draw it back at the page's size. `useRichTextEditor()`'s `style` now also makes your element fill its parent at that legible size, so draw the box's fill, border and padding on the parent: anything on the element itself scales with its text.

- [#920](https://github.com/embedpdf/embed-pdf-viewer/pull/920) by [@bobsingor](https://github.com/bobsingor) – The Stage draws the `zoom` tool's box while you drag, dashed in the accent color (the stage's `zoomBox` setting, or the `--epdf-zoom-box-*` variables). With interaction on, it registers the tool's handler for its own view only.

- [#999](https://github.com/embedpdf/embed-pdf-viewer/pull/999) by [@bobsingor](https://github.com/bobsingor) – The viewer takes `null` for `identity` and `scope`, as its settings read them: `identity: null` is nobody, and `scope: null` lets the user do everything.

- [#939](https://github.com/embedpdf/embed-pdf-viewer/pull/939) by [@bobsingor](https://github.com/bobsingor) – `usePictureState()` gives a layer of a page whether that page's picture is on screen in its view: a ref of `{ status, slow }`, from the render plugin's `getPictureState`. Show a loading indicator while `status` is `'loading'` and `slow` is true. `<RenderLayer>` reports its page `loading` until its whole-page picture is on screen, and a render that fails; the box it lends a plugin that paints the pictures hands that plugin the page's report.

- [#890](https://github.com/embedpdf/embed-pdf-viewer/pull/890) by [@bobsingor](https://github.com/bobsingor) – `usePageEditState()` returns the page edits' state as refs: `selected`, `canEdit` and `canExtract`. It takes a selector. Page-edit positions are `position` now, in place of `placement`.

- [#936](https://github.com/embedpdf/embed-pdf-viewer/pull/936) by [@bobsingor](https://github.com/bobsingor) – `<RenderLayer>` lends its box to the plugin that paints its view's pictures (`handOverPictures` in the render plugin): it calls the painter's `paint` once per page, `update` as the page moves, and `destroy` when the page goes or the pictures are given back, and fetches no picture of its own meanwhile.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The form layer draws a widget with the painter (SVG text in the engine's own faces) while its look is pending or its picture is of an older version, and the engine's picture otherwise, taken from the form plugin: a typed value, a calculation or a restyle shows at once. The annotation layer applies the same rule, and takes its appearance scale from the render plugin: in design mode a form field being resized, or one restyled or newly placed, shows at once, drawn by the same painter. A scene's text is drawn in the faces its glyphs name, mounted while it shows. A text field's editor shows the text being typed where the engine will draw it, in the same face and size.

- [#931](https://github.com/embedpdf/embed-pdf-viewer/pull/931) by [@bobsingor](https://github.com/bobsingor) – `<RenderLayer thumbnail />` draws the page's thumbnail instead of its full picture: one small picture of the whole page, without tiles, which needs only `doc.render.thumbnail`. Use it in a strip of thumbnails or a page picker, so they show for sessions that may have thumbnails but not render pages.

- [#980](https://github.com/embedpdf/embed-pdf-viewer/pull/980) by [@bobsingor](https://github.com/bobsingor) – New `<SnapshotLayer>` in `/render`: the snapshot tool's box on each page, in the `snapshot.box` colors. New `<SnapshotMenu>`: your UI by the snapshot, once it's taken. New `useSnapshot()`: the snapshot the tool holds, or `null`. `copyImage` comes from `/runtime`, beside `saveFile`.

- [#1003](https://github.com/embedpdf/embed-pdf-viewer/pull/1003) by [@bobsingor](https://github.com/bobsingor) – Follows the plugins: `CommandDefinition`, `FormField`, `selectionHandleGeometry`, `CustomSlotContext`, and an actions adapter's `goToPage(pageIndex)`.

- [#923](https://github.com/embedpdf/embed-pdf-viewer/pull/923) by [@bobsingor](https://github.com/bobsingor) – `<Viewer :fetch>`: your own `fetch` for documents at a URL, to add headers or cookies. Each download calls the latest prop.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `useCommand(id)` always gives a command: an id no plugin registered comes back labelled with its id, neither visible nor enabled, the way a turned-off command does, and warns once in development with the closest id there is. A button checks `visible`, never `null`.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `useCommandShortcuts({ onRefused })` reports a key whose command is turned off or not allowed, with why; the key no longer reaches the browser. `<SelectionClipboard>` emits `refused` when Ctrl/Cmd+C or the browser's Copy meets a selection the user may not copy.

  The toolbar entry exports the bar vocabulary only: `ChromeSchema`, `FrameSchema`, `MenuSchema`, `MenuSection`, `chromeHelpers`, `defineChrome`, `validateChrome`, `addItem`, `removeItems` and `replaceItem` are gone with the chrome schema they edited. `custom(name)` without a command makes an item that never leaves the bar.

- [#949](https://github.com/embedpdf/embed-pdf-viewer/pull/949) by [@bobsingor](https://github.com/bobsingor) – The headless toolbar draws an item that grows (`grow: true`) in a box that takes the room the bar has left, and its section with it, measuring the item at its own length (`ownLengthOf`). Each section is spaced as the layout says (`spacing`): centered between the others, after the toolbar's gap, or neither.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `<Toolbar orientation="vertical">` stands a toolbar on its side: it measures heights and fits the height it's given, stacks its sections top, middle and bottom, and draws every command at `'icon'`, with the default menus opening beside it. The toolbar is now a `role="toolbar"` with `aria-orientation` and an optional `aria-label` prop, and one tab stop: the arrow keys along it move between its items (the first focusable element of your own item is its stop), past disabled ones, with Home and End to the ends and Left and Right swapped in right-to-left text. The default "More", folded-group and group-trigger menus open on their first row and take the arrow keys, typeahead, Enter, and Escape, which closes the menu and puts focus back on its button; the toolbar drawing again while one is open leaves focus where it is. The measuring copies are `inert`. `separator-width` is the separator's thickness across the toolbar, and the `#custom` slot's `measure` takes a length: the item's height in a vertical toolbar.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `<KernelProvider :kernel>` in `@embedpdf/vue/runtime` gives its content a kernel someone else created and owns, so every composable inside works against it; it never starts or destroys the kernel, and reads it once. The full viewer's Vue wrapper uses it for the components you put in the viewer.

  `<Toolbar>`: a custom item your `#custom` slot draws nothing for in the `'measure'` layer, but draws in the `'live'` one, is measured where it renders, by the length it reports with `measure`. The hidden measurement layer no longer holds the item's command for it, so the two lengths no longer compete.

  The development warnings stay out of a production build. The check read `typeof process` first, which no bundler replaces and a browser doesn't have, so a production build of an app (with Vite, say) counted as development and showed the warnings to its users. It now reads `process.env.NODE_ENV`, which the bundler replaces, and counts as development only on a page with no bundler at all.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – A state composable whose plugin loads its state on demand (`useMetadataState()`) loads it once a ready document is in scope, for every document it reads, and shows `'loading'` until it's there.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add `@embedpdf/vue/annotation`, the Vue view of the annotation plugin.
  - `<AnnotationLayer>` draws a page's annotations, the selection's outline and handles, the tool's preview and the text boxes being typed in. `:renderers` draws some annotations with your own components: each gets `annotation`, `frame`, `native` (the layer's own drawing, drawn with `<component :is="native" />`), `appearance`, `hovered`, `selected` and `interactive` as props. An `interactive` renderer takes the pointer, so its buttons can be clicked; one that only draws stays out of the pointer's way. The `#handle` and `#rotation-handle` slots draw the handles your way, while the viewer still decides where they can be grabbed.
  - `<AnnotationMenu>`, `<AnnotationDraftMenu>` (its slot gets the shape being drawn as `draft`) and `<AnnotationRotationBadge>` float your UI over the selection, a polygon in progress and a turn, in the Stage's `#overlay` slot.
  - `useAnnotation()`, `useAnnotationState()`, `useAnnotationSettings()` and `useAnnotationEvent()`; `useAnnotationList(filter?)`, `useAnnotationDefaults(toolId)`, `useAnnotationProperties(toolId?)` and `useAnnotationAnchor(ref)` are refs that take a getter for an argument that changes.
  - `useComments()`, `useCommentThreads()` and `useCommentThread(ref)`: the comments API and the threads with their page's index and label, as refs.
  - `useRichTextEditor(annotation)` makes your own element a text box's editor, inside a renderer: `ref` goes on the element as `:ref`, and `style` and `editing` are refs. It can be focused and typed in while the text box is being edited.
  - `useFilePickerProvider(provider?)` installs the file dialog behind the stamp and file attachment tools while the component lives.

  The entry re-exports the plugin, so `annotationPlugin()` comes from the same import as `<AnnotationLayer>`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add the document entry points to `@embedpdf/vue`: `view-manager`, `page-edit`, `metadata` and `actions`.
  - `@embedpdf/vue/view-manager`: `useViewManager()`, `useViewManagerState()` (`panes` and `focusedPaneId` as refs) and `useViewManagerEvent()`, for panes that each hold their own tabs; wrap a pane's body in `<DocumentScope :id="pane.activeDocumentId">`.
  - `@embedpdf/vue/page-edit`: `usePageEdit()`, to rotate, move, insert, duplicate, delete and extract pages of the document in scope.
  - `@embedpdf/vue/metadata`: `useMetadata()`, `useMetadataState()` (`metadata`, `custom` and `status` as refs) and `useMetadataEvent()`.
  - `@embedpdf/vue/actions`: `useActions()`, `useActionsSettings()`, `useActionsEvent()` and `useActionsUiAdapter()`, which installs the browser's defaults for opening websites, printing and alerts for as long as the component lives. Its handlers can be a plain object, a ref or a getter; they are read each time an action needs one, so changing them never installs the adapter again.

  Each entry re-exports its plugin, so `metadataPlugin()` comes from the same import as `useMetadata()`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add the form and signature entry points to `@embedpdf/vue`.
  - `@embedpdf/vue/form`: `<FormLayer>` goes in the Stage's `#page` slot and puts a real HTML control over each field of its page while the active tool fills forms: an editor in the field's own font for a text box (Enter or leaving the field commits, Escape puts the value back), the field's picture as a checkbox or radio button, an invisible native dropdown, a visible native list box that keeps its scroll position while a choice is written, a click target for a push button, and "sign here" for a signature field with the signature plugin. A press on a field stays out of the page below it and still runs the field's PDF actions, and the focus ring and the edge of a field without a border take their colors from the form settings (`--epdf-form-*` CSS variables win). `useForm()`, `useFormState()` (`fields`, `status`, `formKind` and `selectedField` as refs), `useFormSettings()` and `useFormEvent()`; `useFormValue(ref)` is one field's value as a ref that updates only when that field changes, and takes a getter to follow a prop.
  - `@embedpdf/vue/signature`: `useSignature()`, `useSignatureState()` (`signatures`, `target`, `busy` and the rest as refs), `useSignatureSettings()` and `useSignatureEvent()`. `useSignerRows()` is the people whose marks the stamp plugin holds, each with their signatures and initials, as a ref. The signers (`personalSigner` with `indexedDbKeyStore`, `webCryptoSigner`, `remoteSigner`, `createTestSigner`) come from the same import.

  Each entry re-exports its plugin, so `formPlugin()` comes from the same import as `<FormLayer>`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add `@embedpdf/vue`, the Vue 3 adapter, with one entry point per feature: `runtime`, `stage`, `render`, `interaction` and `anchored`.
  - `@embedpdf/vue/runtime`: `<Viewer>` creates the kernel when it mounts and destroys it when it unmounts (`:engine`, `:plugins`, `:initial-documents`, the `:identity`, `:scope`, `:accent` and `:page` settings, `@ready`, and `#fallback` and `#error` slots). `<DocumentGate>` renders its content while the document is ready, with `#fallback`, `#locked` and `#error` slots, and `<DocumentScope :id>` binds a subtree to one document. `useDocuments()`, `useDocument()`, `useDocumentsState()`, `useDocumentsEvent()`, `usePageList()` and `useViewerSettings()` read the documents as refs, and `usePage()` gives a layer its page.
  - `@embedpdf/vue/stage`: `<Stage>` with `#page`, `#page-chrome` and `#overlay` slots, `v-model:page`, `v-model:zoom` and `v-model:tool`, a second view through `:token` or `<StageScope>`, `<Scrollbar>`, and `useStage()`, `useStageState()`, `useStageSettings()`, `useStageEvent()` and `useScrollMetrics()`.
  - `@embedpdf/vue/render`: `<RenderLayer>` (`:annotations`, `:tiles`), `useRender()`, `useRenderSettings()` and `useRenderEvent()`.
  - `@embedpdf/vue/interaction`: `<PagePointerSource>`, `useInteraction()`, `useInteractionState()`, `useInteractionSettings()`, `useInteractionEvent()` and `useToolCursor()`.
  - `@embedpdf/vue/anchored`: `<Anchored>` places UI next to a box on a page, in the Stage's `#overlay` slot.

  A plugin's composable returns an object that always calls the capability of the document in scope, so it is safe to keep in a closure; before a document opens its methods throw `not-ready`, and its settings calls work. State composables return one ref per field, or one ref for the value a selector picks, and update only when that value changes. An argument that can change takes a ref or a getter.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add the stamp, measurement and redaction entry points to `@embedpdf/vue`.
  - `@embedpdf/vue/stamp`: `useStamp()`, `useStampState()` (`armedAsset` as a ref), `useStampSettings()` and `useStampEvent()`. `useStampLibraries(filter?)` and `useStampAssets(filter?)` are the libraries and their stamps as refs, and take a getter for a filter that changes (`useStampAssets(() => ({ libraryId: props.libraryId }))`). `useStampAssetPreviewUrl(assetId)` is an image URL for a stamp's preview, as a ref, revoked when the asset changes or the component unmounts. `indexedDbByteStore` keeps libraries in the browser between visits, with `persistStampLibraries` and `restoreStampLibraries`.
  - `@embedpdf/vue/measurement`: `useMeasurement()`, `useMeasurementState()`, `useMeasurementSettings()` and `useMeasurementEvent()`. `usePageScale(page)` is a page's scale as a ref (`null` for a `null` page), and `useMeasurementReadout(ref)` a measurement's `{ kind, value, label }`; both take a getter to follow a prop.
  - `@embedpdf/vue/redaction`: `useRedaction()`, `useRedactionState()` (`pendingCount`, `applying` and `lastResult` as refs), `useRedactionSettings()` and `useRedactionEvent()`. `usePendingRedactions(filter?)` is the marks waiting to be applied, or one page's, as a ref.

  Each entry re-exports its plugin, so `stampPlugin()` comes from the same import as `useStamp()`. Every composable works before a document opens.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add the entry points for your app's own UI: `commands`, `toolbar`, `shell` and `i18n`.
  - `@embedpdf/vue/commands`: `standardCommands`, `useCommands()`, `useCommandsEvent()`, `useCommandsSettings()` and `formatShortcut()`. `useCommand(id)` is a command as a button needs it, as a ref (its label, icon, state, `run` for the component's document and its formatted `shortcut`), and takes a getter for an id that changes. `useCommandShortcuts()` turns every shortcut into a working key while the component lives, or only while focus is inside `target`, a template ref.
  - `@embedpdf/vue/toolbar`: `<Toolbar :bar>` fits a bar into the width it has (labels become icons, groups fold, the rest goes into a "More" menu) and you draw every part through its slots: `#command`, `#custom` (your own items, by `name`), `#collapsed`, `#group-trigger`, `#separator`, `#overflow-trigger` and `#overflow-menu`, each with a plain default. A slot that draws nothing for a part leaves it to the default. `useStripView(bar)` is a bar's visible commands as a ref, for a strip that doesn't fit itself; the schema helpers (`group`, `item`, `custom`, …) come from the same import.
  - `@embedpdf/vue/shell`: `useShell()`, `useShellState()`, `useShellEvent()`, and `useSurface(id)`, one panel's `isOpen` and `props` as refs with its `open`, `close` and `toggle`; closed, with verbs that do nothing, while no document is open.
  - `@embedpdf/vue/i18n`: `useI18n()`, `useI18nState()`, `useI18nSettings()`, `useI18nEvent()`, and `useT()`, a translate function that reads the language reactively, so a template or a computed that calls it updates when the language changes.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add the viewing and text entry points to `@embedpdf/vue`: `page-view`, `selection`, `search` and `link`.
  - `@embedpdf/vue/page-view`: `<PageView :page :width>` shows one page without a Stage, by its ref or its index, with every layer working as it does on the Stage (`:document-id`, `:page-frame`, a `#fallback` slot until the page exists, a `#page-chrome` slot for the reserved frame; `class` and `style` go on the outer box). A menu anchored to the page is placed on the window, so a card or a scrolling list can't cut it off.
  - `@embedpdf/vue/selection`: `<SelectionLayer>` paints the selected text, `<SelectionMenu>` floats your content over it once it settles (`placement`, `:gap`), `<SelectionHandles>` draws the grips touch screens need in the Stage's `#overlay` slot, and `<SelectionClipboard>` wires Ctrl+C / Cmd+C (`:prefetch`). `useSelection()`, `useSelectionState()`, `useSelectionSettings()`, `useSelectionEvent()` and `copySelection` come from the same import.
  - `@embedpdf/vue/search`: `<SearchLayer>` paints the matches on a page; with `@hit-click` they take clicks, told apart from a drag that starts on one. `useSearch()`, `useSearchState()`, `useSearchSettings()`, `useSearchEvent()` and `useSearchHits()`, which takes a page (or a getter of one) for one page's matches.
  - `@embedpdf/vue/link`: `<LinkLayer>` makes a page's links clickable while a navigation tool is active, with a `#link="{ link, native }"` slot to draw them yourself (`<component :is="native" />` keeps what a click does). `useLink()` follows links from code and opens websites while a component uses it; `useLinkEvent()` follows the plugin's events.

  Each entry re-exports its plugin, so `searchPlugin()` comes from the same import as `<SearchLayer>`.

  A `<PageView>` shows the document its `<DocumentScope>` names (else the active one), and with the interaction plugin registered it is the page's pointer surface by itself, below its layers.

### Patch Changes

- [#1013](https://github.com/embedpdf/embed-pdf-viewer/pull/1013) by [@bobsingor](https://github.com/bobsingor) – `<Toolbar>`'s default command button says `aria-pressed` only for a toggle, and says `false` while the toggle is off; an action button no longer says it at all. A button that opens a menu says `aria-expanded` while its menu is open.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The annotation, form, measurement and signature composables use the shared implementations in `@embedpdf/web` and the plugins; nothing they do changes. `SignerRow` is the signature plugin's own type now (the same fields, read-only).

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A read on a plugin's API now updates where it's called: a method named `get*`, `list*`, `is*`, `has*` or `can*` called in a template, a `computed` or a `watchEffect` follows its answer (`v-if="annotation.canCreate()"`), and every other method tracks nothing, as in every adapter.

  Without a document, a method that returns a promise (`form.setValue`, `redaction.markPage`) now returns a rejected promise with `not-ready`, so `.catch()` sees it; other methods still throw.

  The page context, the Stage's page layout and projector, the page view's transform, the page pointer listener, the scrollbar's geometry and presses, the tool cursors, anchored UI's measuring and the tile demand comparison now come from `@embedpdf/web`, `@embedpdf/core` and the plugins, shared with every framework.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The toolbar, commands, search, selection and link bindings use the shared implementations in `@embedpdf/core-ui`, `@embedpdf/web` and the plugins; nothing they do changes. `BoundCommand` comes from `@embedpdf/plugin-commands` (the same fields), and the toolbar's view types are aliases of core-ui's.

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – A text field's editor mounts every program its layout names: with the fonts plugin, its own font's program, the fallbacks and the last resort.

  Scene shapes apply their whole `style`, not only a blend mode, so form text draws as runs.

  The viewer's kernel measures text with the browser (`browserTextMeasurer()`), so a form field's text draws in the fonts the engine writes it in before the engine's picture arrives.

- [#942](https://github.com/embedpdf/embed-pdf-viewer/pull/942) by [@bobsingor](https://github.com/bobsingor) – `<FormLayer>` fields take the form's cursor: `focus()` and `focusNext()` put it in them, Tab and Shift+Tab move through the fields in the document's order across pages that aren't on screen, and the arrow keys move between a radio group's buttons.

- [#883](https://github.com/embedpdf/embed-pdf-viewer/pull/883) by [@bobsingor](https://github.com/bobsingor) – The runtime hands the kernel the browser's printer (`browserPrinter()` from `@embedpdf/web`), so `documents.print()` and `preparePrint()` print.

- [#895](https://github.com/embedpdf/embed-pdf-viewer/pull/895) by [@bobsingor](https://github.com/bobsingor) – A renderer that draws free text itself with `useRichTextEditor()` shows the text of every text box, including the ones saved in the PDF. Before, a saved box that wasn't being edited drew empty until it was double-clicked.

- [#902](https://github.com/embedpdf/embed-pdf-viewer/pull/902) by [@bobsingor](https://github.com/bobsingor) – `useRedactionState()` and `useSignatureState()` are typed like every other state composable, through the plugins' named state types (`StateComposable<RedactionState>`).

- [#1000](https://github.com/embedpdf/embed-pdf-viewer/pull/1000) by [@bobsingor](https://github.com/bobsingor) – Follows the plugins: the attachment state's `canCreate`, `OverflowRow.kind`, `destroy()`.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The toolbar's default "More" menu no longer lays an invisible backdrop over the whole page: it closes on a press anywhere outside it and its button.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Fix what `@embedpdf/vue` gives an app that installs it from npm. A `require` now finds CommonJS types (a `.d.cts` next to each `.cjs`); before, its types were read as ES modules, so a CommonJS project's imports were typed wrong. The declarations' own imports name their files (`./stage/scope.js`), so TypeScript's `node16` and `nodenext` resolution can follow them; before, every entry but `page-edit` failed there. `useRedactionState()` and `useSignatureState()` no longer name a package `@embedpdf/vue` doesn't depend on in their types (the engine's), which a strict installer like pnpm doesn't link.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `<RenderLayer>`'s tiles follow zooms and scrolls again. The tile plane released its page whenever the page context changed (every zoom), right after sending the new demand, so the render plugin forgot the page and its tiles went. The page's claim and the view's handle now follow the page and the view only; a camera move just sends a new demand.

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

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – `useFontCss(font)` from `/fonts`, as React's: a ref of the CSS to draw text in a font as the engine draws it, with its programs mounted while the component lives. `font` can be a ref or a getter.

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – A `fonts` entry, as React's: the fonts plugin, `useFonts()`, `useFontsState()`, `useFontsEvent()` and `useFontMounts(programs)`. A free text box mounts the programs its text is drawn in, a text field's editor is laid out again once its fonts are found, and a list box draws its rows in the widget's font. `mountWebFont` is no longer exported from `/runtime`.

- [#939](https://github.com/embedpdf/embed-pdf-viewer/pull/939) by [@bobsingor](https://github.com/bobsingor) – `usePictureState()` gives a layer of a page whether that page's picture is on screen in its view: a ref of `{ status, slow }`, from the render plugin's `getPictureState`. Show a loading indicator while `status` is `'loading'` and `slow` is true. `<RenderLayer>` reports its page `loading` until its whole-page picture is on screen, and a render that fails; the box it lends a plugin that paints the pictures hands that plugin the page's report.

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

- [#923](https://github.com/embedpdf/embed-pdf-viewer/pull/923) by [@bobsingor](https://github.com/bobsingor) – `<Viewer :fetch>`: your own `fetch` for documents at a URL, to add headers or cookies. Each download calls the latest prop.

## 3.0.0-next.18

## 3.0.0-next.17

### Patch Changes

- [#902](https://github.com/embedpdf/embed-pdf-viewer/pull/902) by [@bobsingor](https://github.com/bobsingor) – `useRedactionState()` and `useSignatureState()` are typed like every other state composable, through the plugins' named state types (`StateComposable<RedactionState>`).

## 3.0.0-next.16

### Minor Changes

- [#891](https://github.com/embedpdf/embed-pdf-viewer/pull/891) by [@bobsingor](https://github.com/bobsingor) – New entry `@embedpdf/vue/attachment`: `useAttachment()`, `useAttachmentState()` (the files, the load state, `canAdd`, `canDownload`, as refs) and `useAttachmentEvent()` for `@embedpdf/plugin-attachment`. Reading the state reads the document's attachments.

- [#885](https://github.com/embedpdf/embed-pdf-viewer/pull/885) by [@bobsingor](https://github.com/bobsingor) – `@embedpdf/vue/outline`: `useOutline()`, `useOutlineState()` and `useOutlineEvent()` for the document's outline (its bookmarks), with the plugin and its types. Reading the state reads the outline.

- [#876](https://github.com/embedpdf/embed-pdf-viewer/pull/876) by [@bobsingor](https://github.com/bobsingor) – Tapping a form field or editing a free text box on iOS no longer zooms the page in: their editors lay their text out at 16 px or more and draw it back at the page's size. `useRichTextEditor()`'s `style` now also makes your element fill its parent at that legible size, so draw the box's fill, border and padding on the parent: anything on the element itself scales with its text.

- [#890](https://github.com/embedpdf/embed-pdf-viewer/pull/890) by [@bobsingor](https://github.com/bobsingor) – `usePageEditState()` returns the page edits' state as refs: `selected`, `canEdit` and `canExtract`. It takes a selector. Page-edit positions are `position` now, in place of `placement`.

### Patch Changes

- [#883](https://github.com/embedpdf/embed-pdf-viewer/pull/883) by [@bobsingor](https://github.com/bobsingor) – The runtime hands the kernel the browser's printer (`browserPrinter()` from `@embedpdf/web`), so `documents.print()` and `preparePrint()` print.

- [#895](https://github.com/embedpdf/embed-pdf-viewer/pull/895) by [@bobsingor](https://github.com/bobsingor) – A renderer that draws free text itself with `useRichTextEditor()` shows the text of every text box, including the ones saved in the PDF. Before, a saved box that wasn't being edited drew empty until it was double-clicked.

## 3.0.0-next.15

### Minor Changes

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The page's layers say what they paint:
  - **`<RenderLayer>`** leaves out of the page picture what a layer on the page paints: the annotations while `<AnnotationLayer>` is there, the form fields while `<FormLayer>` is. Its `annotations` and `formFields` inputs decide for themselves when set; left out, a part no layer paints is drawn when the user may read it. Setting `annotations` to `false` next to an annotation layer is no longer needed.
  - **`<FormLayer>`** paints each field at rest as the engine draws it, in the state it shows, with the controls above while the tool fills forms. Hidden widgets get neither.
  - `canFill` and the signature checks take the field.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `@embedpdf/vue/history`: undo and redo (`useHistory`, `useHistoryState`, `useHistoryEvent`), with `historyPlugin` from `@embedpdf/plugin-history`.

  An annotation or a field that shows again before the page's next pictures arrive, such as one an undo brings back, shows its picture at once.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `<SelectionClipboard :target="area">` copies only while focus is inside that element (a template ref), for a page with more than one viewer, as `useCommandShortcuts({ target })` does for the other keys. Without `target` it copies anywhere on the page, as before.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `useSurfaceFocus(id, element, { select? })` puts the cursor in an element (a template ref) when the surface `id` asks for it (`open(id, { focus: true })`, or a command whose `panel` says `focus`), also when the element mounts while the request is up; `select` selects an input's text, so typing replaces it.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The form layer draws a widget with the painter (SVG text in the engine's own faces) while its look is pending or its picture is of an older version, and the engine's picture otherwise, taken from the form plugin: a typed value, a calculation or a restyle shows at once. The annotation layer applies the same rule, and takes its appearance scale from the render plugin: in design mode a form field being resized, or one restyled or newly placed, shows at once, drawn by the same painter. A scene's text is drawn in the faces its glyphs name, mounted while it shows. A text field's editor shows the text being typed where the engine will draw it, in the same face and size.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `useCommand(id)` always gives a command: an id no plugin registered comes back labelled with its id, neither visible nor enabled, the way a turned-off command does, and warns once in development with the closest id there is. A button checks `visible`, never `null`.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `useCommandShortcuts({ onRefused })` reports a key whose command is turned off or not allowed, with why; the key no longer reaches the browser. `<SelectionClipboard>` emits `refused` when Ctrl/Cmd+C or the browser's Copy meets a selection the user may not copy.

  The toolbar entry exports the bar vocabulary only: `ChromeSchema`, `FrameSchema`, `MenuSchema`, `MenuSection`, `chromeHelpers`, `defineChrome`, `validateChrome`, `addItem`, `removeItems` and `replaceItem` are gone with the chrome schema they edited. `custom(name)` without a command makes an item that never leaves the bar.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `<Toolbar orientation="vertical">` stands a toolbar on its side: it measures heights and fits the height it's given, stacks its sections top, middle and bottom, and draws every command at `'icon'`, with the default menus opening beside it. The toolbar is now a `role="toolbar"` with `aria-orientation` and an optional `aria-label` prop, and one tab stop: the arrow keys along it move between its items (the first focusable element of your own item is its stop), past disabled ones, with Home and End to the ends and Left and Right swapped in right-to-left text. The default "More", folded-group and group-trigger menus open on their first row and take the arrow keys, typeahead, Enter, and Escape, which closes the menu and puts focus back on its button; the toolbar drawing again while one is open leaves focus where it is. The measuring copies are `inert`. `separator-width` is the separator's thickness across the toolbar, and the `#custom` slot's `measure` takes a length: the item's height in a vertical toolbar.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `<KernelProvider :kernel>` in `@embedpdf/vue/runtime` gives its content a kernel someone else created and owns, so every composable inside works against it; it never starts or destroys the kernel, and reads it once. The full viewer's Vue wrapper uses it for the components you put in the viewer.

  `<Toolbar>`: a custom item your `#custom` slot draws nothing for in the `'measure'` layer, but draws in the `'live'` one, is measured where it renders, by the length it reports with `measure`. The hidden measurement layer no longer holds the item's command for it, so the two lengths no longer compete.

  The development warnings stay out of a production build. The check read `typeof process` first, which no bundler replaces and a browser doesn't have, so a production build of an app (with Vite, say) counted as development and showed the warnings to its users. It now reads `process.env.NODE_ENV`, which the bundler replaces, and counts as development only on a page with no bundler at all.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – A state composable whose plugin loads its state on demand (`useMetadataState()`) loads it once a ready document is in scope, for every document it reads, and shows `'loading'` until it's there.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add `@embedpdf/vue/annotation`, the Vue view of the annotation plugin.
  - `<AnnotationLayer>` draws a page's annotations, the selection's outline and handles, the tool's preview and the text boxes being typed in. `:renderers` draws some annotations with your own components: each gets `annotation`, `frame`, `native` (the layer's own drawing, drawn with `<component :is="native" />`), `appearance`, `hovered`, `selected` and `interactive` as props. An `interactive` renderer takes the pointer, so its buttons can be clicked; one that only draws stays out of the pointer's way. The `#handle` and `#rotation-handle` slots draw the handles your way, while the viewer still decides where they can be grabbed.
  - `<AnnotationMenu>`, `<AnnotationDraftMenu>` (its slot gets the shape being drawn as `draft`) and `<AnnotationRotationBadge>` float your UI over the selection, a polygon in progress and a turn, in the Stage's `#overlay` slot.
  - `useAnnotation()`, `useAnnotationState()`, `useAnnotationSettings()` and `useAnnotationEvent()`; `useAnnotationList(filter?)`, `useAnnotationDefaults(toolId)`, `useAnnotationProperties(toolId?)` and `useAnnotationAnchor(ref)` are refs that take a getter for an argument that changes.
  - `useComments()`, `useCommentThreads()` and `useCommentThread(ref)`: the comments API and the threads with their page's index and label, as refs.
  - `useRichTextEditor(annotation)` makes your own element a text box's editor, inside a renderer: `ref` goes on the element as `:ref`, and `style` and `editing` are refs. It can be focused and typed in while the text box is being edited.
  - `useFilePickerProvider(provider?)` installs the file dialog behind the stamp and file attachment tools while the component lives.

  The entry re-exports the plugin, so `annotationPlugin()` comes from the same import as `<AnnotationLayer>`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add the document entry points to `@embedpdf/vue`: `view-manager`, `page-edit`, `metadata` and `actions`.
  - `@embedpdf/vue/view-manager`: `useViewManager()`, `useViewManagerState()` (`panes` and `focusedPaneId` as refs) and `useViewManagerEvent()`, for panes that each hold their own tabs; wrap a pane's body in `<DocumentScope :id="pane.activeDocumentId">`.
  - `@embedpdf/vue/page-edit`: `usePageEdit()`, to rotate, move, insert, duplicate, delete and extract pages of the document in scope.
  - `@embedpdf/vue/metadata`: `useMetadata()`, `useMetadataState()` (`metadata`, `custom` and `status` as refs) and `useMetadataEvent()`.
  - `@embedpdf/vue/actions`: `useActions()`, `useActionsSettings()`, `useActionsEvent()` and `useActionsUiAdapter()`, which installs the browser's defaults for opening websites, printing and alerts for as long as the component lives. Its handlers can be a plain object, a ref or a getter; they are read each time an action needs one, so changing them never installs the adapter again.

  Each entry re-exports its plugin, so `metadataPlugin()` comes from the same import as `useMetadata()`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add the form and signature entry points to `@embedpdf/vue`.
  - `@embedpdf/vue/form`: `<FormLayer>` goes in the Stage's `#page` slot and puts a real HTML control over each field of its page while the active tool fills forms: an editor in the field's own font for a text box (Enter or leaving the field commits, Escape puts the value back), the field's picture as a checkbox or radio button, an invisible native dropdown, a visible native list box that keeps its scroll position while a choice is written, a click target for a push button, and "sign here" for a signature field with the signature plugin. A press on a field stays out of the page below it and still runs the field's PDF actions, and the focus ring and the edge of a field without a border take their colors from the form settings (`--epdf-form-*` CSS variables win). `useForm()`, `useFormState()` (`fields`, `status`, `formKind` and `selectedField` as refs), `useFormSettings()` and `useFormEvent()`; `useFormValue(ref)` is one field's value as a ref that updates only when that field changes, and takes a getter to follow a prop.
  - `@embedpdf/vue/signature`: `useSignature()`, `useSignatureState()` (`signatures`, `target`, `busy` and the rest as refs), `useSignatureSettings()` and `useSignatureEvent()`. `useSignerRows()` is the people whose marks the stamp plugin holds, each with their signatures and initials, as a ref. The signers (`personalSigner` with `indexedDbKeyStore`, `webCryptoSigner`, `remoteSigner`, `createTestSigner`) come from the same import.

  Each entry re-exports its plugin, so `formPlugin()` comes from the same import as `<FormLayer>`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add `@embedpdf/vue`, the Vue 3 adapter, with one entry point per feature: `runtime`, `stage`, `render`, `interaction` and `anchored`.
  - `@embedpdf/vue/runtime`: `<Viewer>` creates the kernel when it mounts and destroys it when it unmounts (`:engine`, `:plugins`, `:initial-documents`, the `:identity`, `:scope`, `:accent` and `:page` settings, `@ready`, and `#fallback` and `#error` slots). `<DocumentGate>` renders its content while the document is ready, with `#fallback`, `#locked` and `#error` slots, and `<DocumentScope :id>` binds a subtree to one document. `useDocuments()`, `useDocument()`, `useDocumentsState()`, `useDocumentsEvent()`, `usePageList()` and `useViewerSettings()` read the documents as refs, and `usePage()` gives a layer its page.
  - `@embedpdf/vue/stage`: `<Stage>` with `#page`, `#page-chrome` and `#overlay` slots, `v-model:page`, `v-model:zoom` and `v-model:tool`, a second view through `:token` or `<StageScope>`, `<Scrollbar>`, and `useStage()`, `useStageState()`, `useStageSettings()`, `useStageEvent()` and `useScrollMetrics()`.
  - `@embedpdf/vue/render`: `<RenderLayer>` (`:annotations`, `:tiles`), `useRender()`, `useRenderSettings()` and `useRenderEvent()`.
  - `@embedpdf/vue/interaction`: `<PagePointerSource>`, `useInteraction()`, `useInteractionState()`, `useInteractionSettings()`, `useInteractionEvent()` and `useToolCursor()`.
  - `@embedpdf/vue/anchored`: `<Anchored>` places UI next to a box on a page, in the Stage's `#overlay` slot.

  A plugin's composable returns an object that always calls the capability of the document in scope, so it is safe to keep in a closure; before a document opens its methods throw `not-ready`, and its settings calls work. State composables return one ref per field, or one ref for the value a selector picks, and update only when that value changes. An argument that can change takes a ref or a getter.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add the stamp, measurement and redaction entry points to `@embedpdf/vue`.
  - `@embedpdf/vue/stamp`: `useStamp()`, `useStampState()` (`armedAsset` as a ref), `useStampSettings()` and `useStampEvent()`. `useStampLibraries(filter?)` and `useStampAssets(filter?)` are the libraries and their stamps as refs, and take a getter for a filter that changes (`useStampAssets(() => ({ libraryId: props.libraryId }))`). `useStampAssetPreviewUrl(assetId)` is an image URL for a stamp's preview, as a ref, revoked when the asset changes or the component unmounts. `indexedDbByteStore` keeps libraries in the browser between visits, with `persistStampLibraries` and `restoreStampLibraries`.
  - `@embedpdf/vue/measurement`: `useMeasurement()`, `useMeasurementState()`, `useMeasurementSettings()` and `useMeasurementEvent()`. `usePageScale(page)` is a page's scale as a ref (`null` for a `null` page), and `useMeasurementReadout(ref)` a measurement's `{ kind, value, label }`; both take a getter to follow a prop.
  - `@embedpdf/vue/redaction`: `useRedaction()`, `useRedactionState()` (`pendingCount`, `applying` and `lastResult` as refs), `useRedactionSettings()` and `useRedactionEvent()`. `usePendingRedactions(filter?)` is the marks waiting to be applied, or one page's, as a ref.

  Each entry re-exports its plugin, so `stampPlugin()` comes from the same import as `useStamp()`. Every composable works before a document opens.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add the entry points for your app's own UI: `commands`, `toolbar`, `shell` and `i18n`.
  - `@embedpdf/vue/commands`: `standardCommands`, `useCommands()`, `useCommandsEvent()`, `useCommandsSettings()` and `formatShortcut()`. `useCommand(id)` is a command as a button needs it, as a ref (its label, icon, state, `run` for the component's document and its formatted `shortcut`), and takes a getter for an id that changes. `useCommandShortcuts()` turns every shortcut into a working key while the component lives, or only while focus is inside `target`, a template ref.
  - `@embedpdf/vue/toolbar`: `<Toolbar :bar>` fits a bar into the width it has (labels become icons, groups fold, the rest goes into a "More" menu) and you draw every part through its slots: `#command`, `#custom` (your own items, by `name`), `#collapsed`, `#group-trigger`, `#separator`, `#overflow-trigger` and `#overflow-menu`, each with a plain default. A slot that draws nothing for a part leaves it to the default. `useStripView(bar)` is a bar's visible commands as a ref, for a strip that doesn't fit itself; the schema helpers (`group`, `item`, `custom`, …) come from the same import.
  - `@embedpdf/vue/shell`: `useShell()`, `useShellState()`, `useShellEvent()`, and `useSurface(id)`, one panel's `isOpen` and `props` as refs with its `open`, `close` and `toggle`; closed, with verbs that do nothing, while no document is open.
  - `@embedpdf/vue/i18n`: `useI18n()`, `useI18nState()`, `useI18nSettings()`, `useI18nEvent()`, and `useT()`, a translate function that reads the language reactively, so a template or a computed that calls it updates when the language changes.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add the viewing and text entry points to `@embedpdf/vue`: `page-view`, `selection`, `search` and `link`.
  - `@embedpdf/vue/page-view`: `<PageView :page :width>` shows one page without a Stage, by its ref or its index, with every layer working as it does on the Stage (`:document-id`, `:page-frame`, a `#fallback` slot until the page exists, a `#page-chrome` slot for the reserved frame; `class` and `style` go on the outer box). A menu anchored to the page is placed on the window, so a card or a scrolling list can't cut it off.
  - `@embedpdf/vue/selection`: `<SelectionLayer>` paints the selected text, `<SelectionMenu>` floats your content over it once it settles (`placement`, `:gap`), `<SelectionHandles>` draws the grips touch screens need in the Stage's `#overlay` slot, and `<SelectionClipboard>` wires Ctrl+C / Cmd+C (`:prefetch`). `useSelection()`, `useSelectionState()`, `useSelectionSettings()`, `useSelectionEvent()` and `copySelection` come from the same import.
  - `@embedpdf/vue/search`: `<SearchLayer>` paints the matches on a page; with `@hit-click` they take clicks, told apart from a drag that starts on one. `useSearch()`, `useSearchState()`, `useSearchSettings()`, `useSearchEvent()` and `useSearchHits()`, which takes a page (or a getter of one) for one page's matches.
  - `@embedpdf/vue/link`: `<LinkLayer>` makes a page's links clickable while a navigation tool is active, with a `#link="{ link, native }"` slot to draw them yourself (`<component :is="native" />` keeps what a click does). `useLink()` follows links from code and opens websites while a component uses it; `useLinkEvent()` follows the plugin's events.

  Each entry re-exports its plugin, so `searchPlugin()` comes from the same import as `<SearchLayer>`.

  A `<PageView>` shows the document its `<DocumentScope>` names (else the active one), and with the interaction plugin registered it is the page's pointer surface by itself, below its layers.

### Patch Changes

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The annotation, form, measurement and signature composables use the shared implementations in `@embedpdf/web` and the plugins; nothing they do changes. `SignerRow` is the signature plugin's own type now (the same fields, read-only).

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A read on a plugin's API now updates where it's called: a method named `get*`, `list*`, `is*`, `has*` or `can*` called in a template, a `computed` or a `watchEffect` follows its answer (`v-if="annotation.canCreate()"`), and every other method tracks nothing, as in every adapter.

  Without a document, a method that returns a promise (`form.setValue`, `redaction.markPage`) now returns a rejected promise with `not-ready`, so `.catch()` sees it; other methods still throw.

  The page context, the Stage's page layout and projector, the page view's transform, the page pointer listener, the scrollbar's geometry and presses, the tool cursors, anchored UI's measuring and the tile demand comparison now come from `@embedpdf/web`, `@embedpdf/core` and the plugins, shared with every framework.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The toolbar, commands, search, selection and link bindings use the shared implementations in `@embedpdf/core-ui`, `@embedpdf/web` and the plugins; nothing they do changes. `BoundCommand` comes from `@embedpdf/plugin-commands` (the same fields), and the toolbar's view types are aliases of core-ui's.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The toolbar's default "More" menu no longer lays an invisible backdrop over the whole page: it closes on a press anywhere outside it and its button.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Fix what `@embedpdf/vue` gives an app that installs it from npm. A `require` now finds CommonJS types (a `.d.cts` next to each `.cjs`); before, its types were read as ES modules, so a CommonJS project's imports were typed wrong. The declarations' own imports name their files (`./stage/scope.js`), so TypeScript's `node16` and `nodenext` resolution can follow them; before, every entry but `page-edit` failed there. `useRedactionState()` and `useSignatureState()` no longer name a package `@embedpdf/vue` doesn't depend on in their types (the engine's), which a strict installer like pnpm doesn't link.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `<RenderLayer>`'s tiles follow zooms and scrolls again. The tile plane released its page whenever the page context changed (every zoom), right after sending the new demand, so the render plugin forgot the page and its tiles went. The page's claim and the view's handle now follow the page and the view only; a camera move just sends a new demand.
