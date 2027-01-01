# @embedpdf/viewer-chrome

## 3.12.0

## 3.11.0

### Minor Changes

- [#1317](https://github.com/embedpdf/embed-pdf-viewer/pull/1317) by [@bobsingor](https://github.com/bobsingor) – `<FullViewer>` takes an `alert`: a message that a script in a document shows goes to it instead of the browser's alert, with `{ documentId, title }`.

- [#1307](https://github.com/embedpdf/embed-pdf-viewer/pull/1307) by [@bobsingor](https://github.com/bobsingor) – `<FullViewer>` takes an `openUri`: every website, email address and phone number a document opens goes to it instead of a new tab, and so does the privacy link of a form a grant asks the visitor to fill in. Your own handlers for a document's actions, such as an `alert`, stay when the user switches tabs.

- [#1329](https://github.com/embedpdf/embed-pdf-viewer/pull/1329) by [@bobsingor](https://github.com/bobsingor) – `<FullViewer>` takes a `pickFile`: every file it needs is asked for with it instead of the browser's file dialog. That is a document to open, pages to insert, an attachment, a stamp, a stamp library or a signature: its `kind` says which.

  In the signature maker, the area to upload a picture can be reached with the keyboard.

- [#1309](https://github.com/embedpdf/embed-pdf-viewer/pull/1309) by [@bobsingor](https://github.com/bobsingor) – `<FullViewer>` takes a `saveFile` and a `printer`: every file it saves goes to `saveFile` instead of a browser download (the document, extracted pages, attachments, snapshots, the signed version of a document, and exported stamps and signatures), and every print goes to `printer`.

  A save that fails makes its command fail, `document:download` and `snapshot:save` included: `commands.execute()` rejects and `onExecutionFailed` hears it.

### Patch Changes

- [#1327](https://github.com/embedpdf/embed-pdf-viewer/pull/1327) by [@bobsingor](https://github.com/bobsingor) – Download and Print are enabled only while their document is open. They were enabled for one that was still loading, waiting for its password or closed, when neither can run.

- [#1330](https://github.com/embedpdf/embed-pdf-viewer/pull/1330) by [@bobsingor](https://github.com/bobsingor) – A click on a signature in the signatures panel scrolls to it and opens its details beside it, and a click on an unsigned field scrolls to that field. With the field on a page out of view, a click seemed to do nothing. On a phone, a tap on a signature also closes the panel, so its details show.

- [#1311](https://github.com/embedpdf/embed-pdf-viewer/pull/1311) by [@bobsingor](https://github.com/bobsingor) – The standard stamps and your own stamp libraries (`plugins.stamp.libraries`) load when the browser refuses the page its storage: for a person who blocks site data or cookies, and in a sandboxed frame. The stamps panel said the built-in stamps could not be loaded, and your own libraries never came in. Stamps and signatures people make there last until the page closes.

  A read of the stored libraries that fails once is tried again when the stamps or signatures panel opens and before anything is saved, so the stored ones still come in. A new "My stamps" library could replace the stored one.

## 3.10.0

## 3.9.0

### Minor Changes

- [#1281](https://github.com/embedpdf/embed-pdf-viewer/pull/1281) by [@bobsingor](https://github.com/bobsingor) – Enable the optional signature status bar with `features: { 'signatures.statusBar': true }`.
  It shows the document verdict and warns when saving would invalidate a signature.
  Existing viewers keep their layout, including those with `signatures: true`.

- [#1270](https://github.com/embedpdf/embed-pdf-viewer/pull/1270) by [@bobsingor](https://github.com/bobsingor) – The signature panel's "Signed by" row now shows the name in the signer's certificate, and only when the signature is valid: you trust the signer, the document has no change the signature forbids, and the certificate wasn't withdrawn. Before, it showed the name the PDF states, for every signature.

  In every other case the row reads "Certificate holder": a signer you don't trust or that couldn't be checked, a document changed after signing, a withdrawn certificate. The name the PDF states has a row of its own, "Name stated in PDF", shown when it differs from the certificate's name or when the certificate can't be read. A document timestamp follows the same rule: its row reads "Timestamp authority" when the timestamp is valid, and "Certificate holder" in every other case. The authority's name under a signature's own "Timestamp" row follows it too: it shows only when that timestamp is valid, and the time shows in every case. The new rows add three keys to `strings`, in all 15 languages: `demo.inspectCertificateHolder`, `demo.inspectStatedName` and `demo.inspectTimestampAuthority`.

- [#1273](https://github.com/embedpdf/embed-pdf-viewer/pull/1273) by [@bobsingor](https://github.com/bobsingor) – The signature panels now say "Valid, signer not checked" for a valid signature whose signer couldn't be checked, where they said "Valid, signer not trusted". That is a signature with no `trust`, or one a source of it couldn't answer for. "Valid, signer not trusted" stays for a signer your sources answered for and none vouches for.

  The signature details popover translates the document, signature and signer results. It names the source that vouches for a trusted signer, lists sources that could not answer and offers "Show certificates". "Not revoked" appears only when a revocation answer contributed to the result. Self-signed and exempt certificates can require no answer.

  Both panels show "Validating…" after an edit or a change to `trust`, even if the first check failed. If validation fails, they keep earlier results hidden and offer "Try again".

  `trustedCertificates()` and `combineTrust()` are exported with the signers, with the `TrustedCertificate` type. The new `strings` keys in all 15 languages are `demo.signaturesValidationFailed`, `demo.signaturesRetry`, `demo.verdictValidUnchecked`, `demo.integrityValid`, `demo.integrityInvalid`, `demo.integrityIndeterminate`, `demo.cryptographyValid`, `demo.cryptographyInvalid`, `demo.cryptographyUnsupported`, `demo.trustTrusted`, `demo.trustUntrusted`, `demo.trustUnknown`, `demo.trustGap`, `demo.inspectShowCertificates` and `demo.inspectHideCertificates`.

- [#1282](https://github.com/embedpdf/embed-pdf-viewer/pull/1282) by [@bobsingor](https://github.com/bobsingor) – The signature panel now labels qualified electronic signatures, seals and timestamps when a configured trust source confirms qualification and the required evidence is available. Other signatures keep their existing display.

### Patch Changes

- [#1271](https://github.com/embedpdf/embed-pdf-viewer/pull/1271) by [@bobsingor](https://github.com/bobsingor) – Fix the signature panels calling an invalid signature "Valid, invalid once saved" after any unsaved edit. That headline now shows only when the signature holds in the opened file and an unsaved edit would invalidate it.

  A signature with changed signed bytes, a forbidden change saved in the file or a withdrawn certificate reads as invalid, in red, with or without unsaved edits. The panels never read better than the opened file: a signature that is invalid in it reads as invalid also when an unsaved edit takes back what made it invalid.

  The "Signed by" row follows both answers too. It reads "Signed by" only when the signature is valid in the opened file and in the file a save would write, and "Certificate holder" in every other case: while an unsaved edit would invalidate the signature, and while one takes back what made the opened file invalid. A document timestamp's "Timestamp authority" row follows the same rule.

  The signature details popover now shows "Valid, invalid once saved" in amber, as the side panel does.

## 3.8.0

### Minor Changes

- [#1254](https://github.com/embedpdf/embed-pdf-viewer/pull/1254) by [@bobsingor](https://github.com/bobsingor) – `ViewerCustomization` gains `sync` and `annotationNamePrefix`, which `FullViewer` gives every document it opens, and the package exports `clientSync`, `serverSync` and the types of a sync connection.

## 3.7.0

## 3.6.0

## 3.5.0

### Minor Changes

- [#1180](https://github.com/embedpdf/embed-pdf-viewer/pull/1180) by [@bobsingor](https://github.com/bobsingor) – Escape puts an armed stamp or signature away, and the tool goes back to the one from before. The viewer has a new command for it, `annotation:disarm-stamp` (label `commands.annotate.disarmStamp`, "Cancel stamp", in all fifteen languages), enabled only while a stamp is armed, and the shortcuts sheet lists it under Editing. Before, Escape did nothing while a stamp was armed.

- [#1174](https://github.com/embedpdf/embed-pdf-viewer/pull/1174) by [@bobsingor](https://github.com/bobsingor) – The form designer's sidebar has a Placeholder setting, next to the tooltip, for a text field, a dropdown, a signature field and an image field: the text the field shows while it is empty, in place of its purpose's label. What is typed is written without the white space at its ends, and an emptied input takes the placeholder away. The input stops at the most characters a placeholder takes, 256: typing stops there, and a longer paste is cut to it. Its label, `form.settings.placeholder`, is translated in all fifteen languages.

- [#1190](https://github.com/embedpdf/embed-pdf-viewer/pull/1190) by [@bobsingor](https://github.com/bobsingor) – The form designer's sidebar repeats the selected field on more pages. Under **On more pages** it has **From page** and **To page**, which start at the whole document, and **Repeat on these pages**: a field with a value gets one more box on each page, all of the same field, and an image field such as initials becomes a new field on each page. Each copy stands at the same place on its page, and all of them are one step to undo. A line under the button says which pages the field is on now, or that it couldn't be done. The section doesn't show for a signature field, for a document of one page, or without the right to design the form. Its seven labels, `formDesign.repeatTitle`, `repeatFrom`, `repeatTo`, `repeat`, `repeated`, `repeatTooMany` and `repeatFailed`, are translated in all fifteen languages.

### Patch Changes

- [#1167](https://github.com/embedpdf/embed-pdf-viewer/pull/1167) by [@bobsingor](https://github.com/bobsingor) – The form designer's sidebar shows the settings it showed: a field's new `purpose` and `format` settings are left out of it for now. Their labels, `form.settings.purpose` and `form.settings.format`, are translated in all fifteen languages.

  The day of signing's hint, `form.hints.date-signed` ("Filled in when you sign"), is in every language the viewer has.

  The sidebar leaves a field's new `assignment` setting out too, and keeps showing its group; the setting's label, `form.settings.assignment`, and what a field anyone fills in reads as after its name, `form.anyone`, are in every language the viewer has.

  What an empty field shows for its purpose (`form.purposes.name` and the six others) is in every language the viewer has too, and so are the labels of the eight field tools the viewer has no command of its own for (`commands.tool.signer-signature`, `signer-initials`, `signer-date-signed`, `signer-name`, `signer-email`, `signer-organization`, `signer-organization-title`, `form-image`): what a button an app adds for one is called.

- [#1183](https://github.com/embedpdf/embed-pdf-viewer/pull/1183) by [@bobsingor](https://github.com/bobsingor) – The Form design switch follows the form plugin's `isDesigning()`, where it knew seven tool ids. Under any other field tool, such as `form-image` or a tool of your own, it read off while the form was being designed, a press on it switched design on again where it should end it, and picking a field in the design sidebar dropped the tool for `form-edit`. A user who may not design no longer sees the switch on under `form-edit`.

  `isFormDesignTool()` of `@embedpdf/viewer-chrome/commands` is deprecated: it knows those ids only. Ask `form.isDesigning()`, or `isDesigningForm()` in a command.

## 3.4.0

### Minor Changes

- [#1141](https://github.com/embedpdf/embed-pdf-viewer/pull/1141) by [@bobsingor](https://github.com/bobsingor) – The form designer's sidebar shows who fills a field in, as a choice among the document's groups, while the document has groups. Its label, `form.settings.group`, is translated in all fifteen languages.

- [#1118](https://github.com/embedpdf/embed-pdf-viewer/pull/1118) by [@bobsingor](https://github.com/bobsingor) – Turn form fields in the form designer. Two new commands, `annotation:rotate-clockwise` and `annotation:rotate-counterclockwise`, turn the selected fields a quarter turn. A selected field's menu shows the clockwise one, and the other is there for your own menu or shortcut. The Style sidebar has an Orientation control, which turns what's in the field and leaves its box where it stands. A field placed on a page that is shown turned reads upright there. The new labels are translated in all fifteen languages.

### Patch Changes

- [#1102](https://github.com/embedpdf/embed-pdf-viewer/pull/1102) by [@bobsingor](https://github.com/bobsingor) – Tell the signer when a signature is sealed without the verification information the settings ask for because the session may not add it. Storing it takes `doc.sign`, which the right to sign a group's fields doesn't give; the viewer then said nothing. It now shows the same notice as when adding it fails.

## 3.3.0

### Minor Changes

- [#1039](https://github.com/embedpdf/embed-pdf-viewer/pull/1039) by [@bobsingor](https://github.com/bobsingor) – `plugins.stamp.libraries` gives the viewer your own stamp libraries, each `{ id, url }` or `{ id, data }`: loaded when the viewer starts, never stored in the browser, listed in the stamps panel without a way to remove them, and named in `quick` as `<id>:<name>`. Quick stamps in the Insert toolbar now show at the button's full height, so a wide stamp no longer shrinks to a few pixels. A stamp library of your own as the standard stamps (`plugins.stamp.standard: '/my-stamps.pdf'`) is no longer stored in the browser: it went in under the id its file names, or a fresh one for a file that names none (an Acrobat stamp file), so it was stored and imported again beside the stored copy on every visit. It now goes in under the standard id, like the copy that ships, so `standard:<name>` in `quick` finds its stamps. Copies already stored stay in the stamps panel, where each can be removed. Fixes #1084.

- [#1088](https://github.com/embedpdf/embed-pdf-viewer/pull/1088) by [@bobsingor](https://github.com/bobsingor) – The signature inspector says how a signature will hold up. A **Revocation** line shows when the file holds an answer about the signer's certificate: not revoked, or revoked. A **Long-term validation** line says whether the file holds everything a reader needs to check the signature with no network: enabled, with the day that proof runs out, or not enabled, with what is missing. For a signature that isn't enabled, **Add verification information** asks for the answers and stores them, when the `revocation` and `trust` settings are set and the person may sign.

  When a signature is sealed and its verification information can't be added, the sign dialog and the signatures panel say so: the document is signed, and the inspector offers to add it later.

  The details of a signature whose box has no size, such as a document timestamp's, open at the corner of the viewer and no longer at a point on the page.

  Seventeen new strings, in all fifteen languages. `httpRevocationSource` and `createTestCertificateAuthority` are exported beside the signers.

- [#1087](https://github.com/embedpdf/embed-pdf-viewer/pull/1087) by [@bobsingor](https://github.com/bobsingor) – The signature inspector shows a signature's timestamp: the time its timestamp authority vouches for and the authority's name, in the tone of the timestamp's verdict. When a signing fails at its timestamp, the sign dialog says so in the viewer's language: the timestamp service did not answer, or it refused. Three new strings, in all fifteen languages. `httpTimestampAuthority` and `createTestTimestampAuthority` are exported beside the signers.

## 3.2.0

### Minor Changes

- [#1071](https://github.com/embedpdf/embed-pdf-viewer/pull/1071) by [@bobsingor](https://github.com/bobsingor) – New command `annotation:duplicate`, with `Ctrl`/`Cmd`+`D` and a button in the bar over a selection. It copies the selected annotations beside the originals and selects the copies, as one step to undo. The button shows for annotations people move, so not for a highlight, and is greyed out while a locked annotation is selected. New icon `duplicate` and label `commands.annotate.duplicate`, in all 15 languages.

- [#1075](https://github.com/embedpdf/embed-pdf-viewer/pull/1075) by [@bobsingor](https://github.com/bobsingor) – Duplicate (`annotation:duplicate`, `Ctrl`/`Cmd`+`D`) now copies form fields in Form design: a radio button's copy joins its group as a new choice, and any other field's copy is a new field named after the original. The form design sidebar has **Duplicate group** for a radio group, which copies the whole group as a new one. New label `formDesign.duplicateGroup`, in all 15 languages.

### Patch Changes

- [#1069](https://github.com/embedpdf/embed-pdf-viewer/pull/1069) by [@TbhVishal](https://github.com/TbhVishal) – A comment and a reply show their time as well as their day, with the year once it isn't this year's, and the whole date and time in a tooltip. Dates, times and file sizes are written in the language the viewer shows, the way the reader's region writes them: an English viewer reads `14 Sept, 17:30` in a British browser and `Sep 14, 5:30 PM` in an American one, and a `locale` that names a region, such as `'en-GB'`, writes them that way for everyone. A language whose code the browser can't read is written in the browser's own formats.

## 3.1.0

### Minor Changes

- [#1031](https://github.com/embedpdf/embed-pdf-viewer/pull/1031) by [@bobsingor](https://github.com/bobsingor) – The View only label is no longer in the default layout: a read-only viewer just shows no tools, as a
  PDF reader does. To tell people why, add it where you want it:
  `layout: (layout) => layout.add({ custom: 'view-only' }, { to: 'main', before: 'panel:search' })`.
  It still shows only while nothing can change the document.

- [#1027](https://github.com/embedpdf/embed-pdf-viewer/pull/1027) by [@bobsingor](https://github.com/bobsingor) – A `features` prop says what people can do in the viewer, everywhere at once: a feature or a part
  by its name, `true` or `false` (`{ measurement: true, 'documents.download': false }`). A feature
  left out keeps its default, and a part wins over its feature, in any order, so
  `{ annotations: false, 'annotations.highlight': true }` is highlighting and nothing else.
  `readOnly` comes after it, so `features` never brings a tool back into a read-only viewer.
  `features` follows its prop, and a name that is no feature or part warns once in the console.

  Measuring, redaction, building forms and snapshots now start off: the Measure, Redact and Form tabs
  and Take a Snapshot show once `features` turns them on
  (`{ measurement: true, redaction: true, 'forms.building': true, snapshots: true }`). Until then,
  measurement and redaction marks already in a document show but can't be changed by hand, and
  people fill in forms but can't move their fields.

  `disable` is deprecated and goes in 4.0. It still works: a feature in it counts as `false` under
  `features`, and a command in it stays off. Turn a feature off with `features`, move or remove a
  button with the layout, and take one button out everywhere with the commands plugin's
  `disabledCommands`.

### Patch Changes

- [#1029](https://github.com/embedpdf/embed-pdf-viewer/pull/1029) by [@bobsingor](https://github.com/bobsingor) – The bars find which menu a button opens from its command's definition, so leaving out a button
  whose menu shows nothing no longer asks every command in every mode on each change.

- [#1030](https://github.com/embedpdf/embed-pdf-viewer/pull/1030) by [@bobsingor](https://github.com/bobsingor) – The scale panel no longer shows a viewport read error: a page's scale comes with the page.

## 3.0.0

### Major Changes

- [#711](https://github.com/embedpdf/embed-pdf-viewer/pull/711) by [@bobsingor](https://github.com/bobsingor) – Introduces the shared implementation package for the full viewer interface. It contains the measured toolbar, menus, panels, responsive layout, and default feature composition consumed by the distributable viewer packages.

### Minor Changes

- [#788](https://github.com/embedpdf/embed-pdf-viewer/pull/788) by [@bobsingor](https://github.com/bobsingor) – Add a comments and review sidebar with loading, retry, and navigation states,
  plus an anchored editor for annotation links. Commands and controls now
  reflect document and per-record permissions, with updated locale strings for
  the new states.

- [#973](https://github.com/embedpdf/embed-pdf-viewer/pull/973) by [@bobsingor](https://github.com/bobsingor) – The style panel has a **Type** row for a selected highlight, underline, squiggly line or strikethrough, and for a square or circle: one button per kind it can become, each with its tool's icon. Picking one changes the annotation's kind in place, with its comment and replies. The `annotation.style.kind` label is translated into every viewer language.

- [#948](https://github.com/embedpdf/embed-pdf-viewer/pull/948) by [@bobsingor](https://github.com/bobsingor) – `appState` in the viewer's config: your app's state, which your commands get as `appState`. It follows its prop, and the commands' buttons follow it. `CommandDef<AppState>` and `CommandContext<AppState>` type it.

- [#891](https://github.com/embedpdf/embed-pdf-viewer/pull/891) by [@bobsingor](https://github.com/bobsingor) – The attachments panel: the files the document carries, its attachments and then the files on its pages, each with its kind, its name (without the characters that can disguise one), its size, its page and its description. Clicking an attachment saves it, clicking a page's file goes to it, and a row's menu saves, goes to the page and deletes, each as one undoable step. Add file in its header, or files dropped on it, attach them, a name the document has already getting a number. The outline and attachments panels show while they have a job: their list holds entries, or the session may add some with the feature on. A selected file attachment annotation's strip has Save file (`annotation:save-file`). New commands `attachment:add`, `attachment:save`, `attachment:go-to`, `attachment:delete` and the `attachment-item` menu.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `stamps.assetEngine` names the local engine that stamp libraries and signature marks open in: an engine, or a function that makes one on first use. Left out, they open in the viewer's own engine, which only works when that engine is local.

- [#923](https://github.com/embedpdf/embed-pdf-viewer/pull/923) by [@bobsingor](https://github.com/bobsingor) – Comment cards show what their thread has and offer what comes next. A mark with nothing said yet shows one box to write the comment, which becomes the annotation's own text where it may change, and a reply where it may not. A thread shows its comment, its replies and a box to reply; the box shows on the selected card, and stays while it holds a draft. A thread's status shows as a chip by its date once one is set. A check on the card marks the thread completed, and the card's menu (its ⋯ button, or a right-click on the card) sets any review status and deletes the thread. A page's count says how many comments are written on it. New commands `comment:status-accepted`, `comment:status-rejected`, `comment:status-cancelled`, `comment:status-completed`, `comment:status-none`, `comment:delete-thread` and the `comment-item` menu, and the icons `circleCheck` and `send`.

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – The viewer installs the fonts plugin: text typed in a free text box or a text field shows in the font program the engine writes with, a document's own fonts included. `viewer.get('fonts')` returns it.

- [#885](https://github.com/embedpdf/embed-pdf-viewer/pull/885) by [@bobsingor](https://github.com/bobsingor) – The Outline panel shows the document's bookmarks as a tree, beside Thumbnails, for every document (one without an outline says so). A row goes where its item goes; the item for where you are reading is marked and scrolls into view; a filter finds items by their title, in their place; the keyboard works the tree as the ARIA tree pattern does. A session that may change the outline adds items (`Mod+B`, after the selected one, at the place in view, renaming at once), renames them in their row, drags them to another place and level, deletes them, and edits an item's title, colour, style, open state and destination in its Properties. Each edit is one step of the history. The new `outline:*` commands and the `outline-item` menu are in the layout, and `outline.editing` is a feature `readOnly` turns off. The page number field gives focus back to the number in the same frame it closes.

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – `fonts` is a setting of the viewer's own (`ViewerCustomization`, with `ViewerFont.label`): each font is read once and registered on a local engine, and the fonts plugin draws it by program; a cloud engine's fonts are its server's, so the setting is ignored there, with a warning. The style panel's font picker lists every font text can be written in, for text boxes, form fields and redaction labels alike: In this document, Your fonts (Server fonts on the cloud), then the standard fonts; a font that can't be chosen shows greyed with why, and a box's own font shows either way. A typed signature's font goes to the stamp plugin, which registers it where the mark is written, and the maker shows the typed name in it.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The form designer. The Form mode opens for filling in; its **Form design** button (`form:design`) switches design on: fields select, move, resize and delete, and the form design sidebar (`form-design`) opens. A field tool switches design on too, and pressing Form design again or leaving the Form mode ends it. The sidebar lists the document's fields by page, and a click selects one and scrolls to it; with a field selected it shows the field's settings and, for a radio group or a checkbox, its buttons with **Add a button** or **Add a box**, which adds one next in line and selects it. A field's look stays in the Style sidebar, now on the Form toolbar too, and its settings left it. Every word is in all 13 languages.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) –
  - The style panel shows a Field section for a selected form field: name, tooltip, required, read-only, and its type's own settings.
  - The Form tab places push buttons.
  - Deleting selected form fields is one change, as the form says: a field goes whole when every box of it is selected.

- [#775](https://github.com/embedpdf/embed-pdf-viewer/pull/775) by [@bobsingor](https://github.com/bobsingor) – Enable draggable touch selection handles and register vibration feedback by default when the platform supports it.

- [#918](https://github.com/embedpdf/embed-pdf-viewer/pull/918) by [@bobsingor](https://github.com/bobsingor) – The grant prompt (`grantPrompt` in every locale) asks for a grant's passphrase
  or its questions.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Undo and redo work: the toolbar buttons, `Mod+Z`, and `Shift+Mod+Z` or `Mod+Y` undo and redo what the user changed, even while it is still on its way. A text field keeps its own undo.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The style panel speaks the viewer's language: its property labels, the line endings, blend modes, fonts, alignments and border styles, the flags and what each does, a form field's settings, the link editor, the thumbnails' tooltips and the panel's own words read from the language packs, by the libraries' `labelKey`s (`annotation.style.*`, `annotation.flags.*`, `form.settings.*`). Every key is in all 13 packs; the new words are machine-written and marked for a native speaker's review, as the other packs' are. The line-ending and border pickers name their options for screen readers. Readers of Traditional Chinese see English rather than Simplified Chinese, and the Go to Page dialog reads "Page [3] of 8" again (it split the sentence at every character).

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – Ctrl/Cmd+F is Find (`search:find`, with a search panel in the layout): it opens search with the cursor in its field and the text selected, and never closes it. It works from any text field in the viewer, the search field among them, so pressing it again selects the search text instead of opening the browser's find. The Search button puts the cursor in the field too (`panel:search` opens asking for focus), and an overlay or a sheet no longer takes focus from a field that took it as the panel opened. "Find" is in every language pack.

- [#920](https://github.com/embedpdf/embed-pdf-viewer/pull/920) by [@bobsingor](https://github.com/bobsingor) – Marquee Zoom in the zoom menu: the `tool:zoom` command switches to the `zoom` tool. Drag a box to zoom to it, or click to zoom in (Alt-click: out). It has labels in every built-in language.

- [#827](https://github.com/embedpdf/embed-pdf-viewer/pull/827) by [@bobsingor](https://github.com/bobsingor) – Add a Measure toolbar with distance drawing, a scale sidebar, and known-length calibration controls. Support Escape to cancel an unfinished drawing, with English and Spanish labels.

  Use distinct calibration and scale-setting icons that inherit the viewer's theme and active-state colors.

  Add Perimeter and Area tools, dynamic stroke-colored measurement icons across toolbar and cursor, separate area-unit controls, selected area/perimeter readouts, and a reset-label-position action.

- [#971](https://github.com/embedpdf/embed-pdf-viewer/pull/971) by [@bobsingor](https://github.com/bobsingor) – The style panel offers no color for a shape's or line's stroke and for a form field's border, as it does for fills.

- [#999](https://github.com/embedpdf/embed-pdf-viewer/pull/999) by [@bobsingor](https://github.com/bobsingor) – The viewer takes `null` for `identity` and `scope`, as its settings read them: `identity: null` is nobody, and `scope: null` lets the user do everything.

- [#939](https://github.com/embedpdf/embed-pdf-viewer/pull/939) by [@bobsingor](https://github.com/bobsingor) – A page whose picture takes more than 400 milliseconds to arrive shows a spinner, in the main view and in the thumbnails, in the middle of the part of the page on screen; a page that can't load says so ("This page couldn't load.", or "You don't have access to this page." without `doc.render`), in all 15 languages. Restyle or hide them with the `page-loading` and `page-error` parts, and change the wait with `plugins.render.slowAfterMs`.

- [#958](https://github.com/embedpdf/embed-pdf-viewer/pull/958) by [@bobsingor](https://github.com/bobsingor) – The View menu's Scrolling group gains Page by page (`view:scroll-paged`, icon `pageByPage`), next to Vertical and Horizontal: one page or spread at a time, turned by scrolling or swiping past its edge. Vertical and Horizontal now also switch back to scrolling every page, and a lock on `flow` or `layout` greys them out. The label is in all 15 languages.

- [#890](https://github.com/embedpdf/embed-pdf-viewer/pull/890) by [@bobsingor](https://github.com/bobsingor) – Pages are organized in the thumbnails panel, where the user may change them (`pages` feature, `doc.pages.assemble`).
  - A click selects a page and goes to it; Ctrl/Cmd+click and Shift+click select more. Each page has a menu (its ⋯ button, a right-click or a long press) with rotate, insert a blank page or a PDF, duplicate, extract and delete. Dragging moves pages, with a line where they land; a PDF dropped between pages is inserted there instead of opening as a tab. The arrows, Shift, Space, Alt+arrows, Delete and Ctrl/Cmd+A work while the list has focus.
  - The panel's header inserts a blank page, rotates and deletes the selection, opens its menu, and has undo and redo: every page edit is a step of the history.
  - New commands: `page:rotate-clockwise`, `page:rotate-counterclockwise`, `page:delete`, `page:duplicate`, `page:insert-blank`, `page:insert-file` (`args: { position, files }`), `page:extract` (in `documents.download`, so `readOnly` keeps it), `page:select-all` and `menu:page`, with the `page` menu. New icons: `pageRotateClockwise`, `pageRotateCounterClockwise`, `filePlus`, `fileExport`. Their strings are in all 13 languages.
  - Downloads of the document, a stamp library, a signature and a signed revision share one way of saving a file.

- [#957](https://github.com/embedpdf/embed-pdf-viewer/pull/957) by [@bobsingor](https://github.com/bobsingor) – The page number:
  - The `pager` bar holds the previous and next page buttons around the page number, one group that never moves into "More". The number and the count are one button, "3 / 12", that turns the number into a field to type a page: `pageNumber.page` and `pageNumber.pages` say `{current} / {total}` and `{first}–{last} / {total}` in every language. It names the pages the buttons step past, the Stage's `listCurrentPages()`: "2–3 / 12" while a spread fits across the view, so Next goes to 4–5, and the one page once you zoom in past it. A document of one page has no page number, and `page:next`, `page:previous`, `page:first` and `page:last` don't show for it.
  - A floating bar whose place says `hideWhenIdle: true`, and by default the bar with the page number, at every size, fades out once the pages and the pointer have been still for two seconds, and comes back when the pages move, the pointer moves over them or presses them, or the keyboard reaches it. It stays while the pointer is on it, while you're using it from the keyboard or typing in it, and while a menu from it is open. Out of sight it takes no clicks and keeps its place in the keyboard's order. `hideWhileScrolling` is gone.
  - A floating bar's corners follow the theme's `radius`, like its buttons, instead of being round.
  - A command's chevron to the next or previous page points the other way in a right-to-left language, in a bar, a menu and a strip bar, where the row mirrors.

- [#923](https://github.com/embedpdf/embed-pdf-viewer/pull/923) by [@bobsingor](https://github.com/bobsingor) – The rows of buttons at the top of the thumbnails, outline and attachments panels are bars of the layout, named after their panel: `thumbnails` (groups `edit`, `more`, `history`), `outline` (`filter`, `items`) and `attachments` (`count`, `files`). They fit the panel's width like any bar, with what doesn't fit in a "More" menu, so a narrow panel no longer cuts off undo and redo, and `add`, `remove` and `replace` change them. The thumbnails bar also has insert from a file, duplicate and extract where there's room, in place of the page menu's button. The outline's filter and the attachments' count are `{ custom: 'outline-filter' }` and `{ custom: 'attachments-count' }`. Any panel, your own too, draws the bars placed in it with `place: { panel: id }`.

- [#931](https://github.com/embedpdf/embed-pdf-viewer/pull/931) by [@bobsingor](https://github.com/bobsingor) – The thumbnails panel follows its own permission: its rail draws each page's thumbnail, and the panel is there only when the session may have thumbnails (`doc.render.thumbnail`, which `doc.render` includes), like any command the session may not run. The reason it's missing is translated into every language the viewer ships.

- [#883](https://github.com/embedpdf/embed-pdf-viewer/pull/883) by [@bobsingor](https://github.com/bobsingor) – **Print** (`document:print`, `Ctrl`/`Cmd`+`P`) opens a Print dialog: every page, the current page or pages such as `1-3, 5`, and whether annotations print. Nothing is made while the user chooses: **Print** prepares the chosen pages, shows how far it is with a progress bar (Cancel stops it), and opens the browser's print dialog when they're ready. In Safari, which prints only from a tap, it says the pages are ready and prints from the next tap on **Print**. It says when the document allows only low-resolution printing. In every language the viewer ships.

- [#817](https://github.com/embedpdf/embed-pdf-viewer/pull/817) by [@bobsingor](https://github.com/bobsingor) – Add bold, italic, and underline controls to the FreeText style panel while preserving the active text selection.

  Support `annotations.fonts` for additional font choices. Fonts are fetched, registered with the engine, and mounted for the live editor before appearing in the picker, so editing and PDF output use the same font bytes.

- [#963](https://github.com/embedpdf/embed-pdf-viewer/pull/963) by [@bobsingor](https://github.com/bobsingor) – The strip over selected text sits below it, as the annotation strip does, and above it only when there's no room below. Its menus open on the strip's side, away from the text.

- [#759](https://github.com/embedpdf/embed-pdf-viewer/pull/759) by [@bobsingor](https://github.com/bobsingor) – Add a floating text-selection strip with permission-aware Copy, native keyboard clipboard wiring, localized labels, and shared contextual-strip rendering. A successful menu copy clears the unchanged selection so both its highlight and menu dismiss, while failed or superseded copies preserve the current selection.

- [#933](https://github.com/embedpdf/embed-pdf-viewer/pull/933) by [@bobsingor](https://github.com/bobsingor) – The facing-pages, scroll direction and view rotation commands follow setting locks: while a plugin or your app locks the setting one changes, its menu rows and buttons show greyed out, the current choice still checked, with the lock's reason as the tooltip. The general sentence, for a lock without a reason of its own, is translated into every language the viewer ships.

- [#812](https://github.com/embedpdf/embed-pdf-viewer/pull/812) by [@bobsingor](https://github.com/bobsingor) – Add signature and initials libraries with drawn, typed, and imported artwork, plus signature-field authoring, signing dialogs, and visual-only filling. Configure signers, trust anchors, certification options, and signing modes.

  Add signature inspection with validation details, signed revision downloads, and notices when pending edits would invalidate a signature. Support filtering the stamps sidebar by library kind and showing quick-access stamps in the toolbar.

- [#980](https://github.com/embedpdf/embed-pdf-viewer/pull/980) by [@bobsingor](https://github.com/bobsingor) – Take a Snapshot, in the document menu: drag a box over a page, or click a page for all of it, and a bar under the box copies the picture (`Ctrl`/`Cmd`+`C`) or saves it as a PNG; `Escape` lets it go. New commands `tool:snapshot`, `snapshot:copy`, `snapshot:save` and `snapshot:clear`, the `snapshot` bar, and the `snapshots` feature for `disable`. A PDF that forbids copying has no Take a Snapshot. In all fifteen languages.

- [#803](https://github.com/embedpdf/embed-pdf-viewer/pull/803) by [@bobsingor](https://github.com/bobsingor) – The Insert tab's Stamp action now opens the stamps sidebar instead of a click-then-pick file dialog; the Image action handles arbitrary PNG and JPEG insertion. The sidebar is now the classic picker over real libraries. Its built-in library comes from `@embedpdf/default-stamps` — the standard rubber stamps as one Acrobat-compatible PDF per locale — loaded on the panel's first open (never at boot), in the locale negotiated from the viewer's language and the browser's, and swapped when the viewer's locale changes; the canvas-drawn placeholder set is gone. The panel gets a library dropdown ("All stamps" plus one entry per library, shown once there are two), a two-column thumbnail grid with the label as tooltip, a hover `×` that removes a stamp from a user library, and per-library export as PDF and remove. Custom libraries persist in IndexedDB across reloads.

  "Make stamp" joins the annotation selection strip: with one or more annotations selected on a page, it turns their appearances into a vector stamp in a "My stamps" library and opens the panel on it. Widgets and pending redaction marks are excluded.

  New `stamps` option on the viewer customization: `stamps: { defaultLibrary: false }` ships no built-in library and makes no request (air-gapped); `stamps: { defaultLibrary: 'https://your.cdn/{locale}/stamps.pdf' }` self-hosts a copy of `@embedpdf/default-stamps`. The default is the copy that ships with the viewer, loaded as a lazy chunk of your own build; nothing is ever fetched from a third party. English and Spanish strings updated.

- [#963](https://github.com/embedpdf/embed-pdf-viewer/pull/963) by [@bobsingor](https://github.com/bobsingor) – The style panel shows only styles: the flags section (`/F`) is gone, with its title and hints (`annotationFlags.*`) in the language packs. A selection with nothing to style shows the panel's empty state.

- [#1003](https://github.com/embedpdf/embed-pdf-viewer/pull/1003) by [@bobsingor](https://github.com/bobsingor) – A viewer command is a `CommandDefinition` (was `CommandDef`).

- [#923](https://github.com/embedpdf/embed-pdf-viewer/pull/923) by [@bobsingor](https://github.com/bobsingor) – `FullViewer` takes a `fetch` prop, which every document at a URL downloads with.

- [#1006](https://github.com/embedpdf/embed-pdf-viewer/pull/1006) by [@bobsingor](https://github.com/bobsingor) – A command of yours can have `labelParams`, which gets the same context as `enabled`: plugins by name through `get`, your `appState`, the document and the viewer. Its values fill the `{name}` slots in the command's label, and a number `count` picks the plural form of translated words.

- [#1004](https://github.com/embedpdf/embed-pdf-viewer/pull/1004) by [@bobsingor](https://github.com/bobsingor) – `strings` takes a language's words as a function that loads them the first time the language shows, and `plugins.i18n.fallbackLocale` sets the fallback language, also shown when the browser asks for none of the viewer's languages. `plugins.i18n` takes only `fallbackLocale`. `document:download` saves the document under its name.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `layout` replaces `chrome`: a layout, or `(layout, env) => layout`, which gets the default layout and the viewer's env (`size`, `width`, `touch`, `dir`, measured on the viewer) and runs again when the env changes. `defaultLayout` replaces `defaultChrome`. A bar with a new `mode` adds its tab and its `mode:<id>` command; a bar with nothing visible draws nothing, a mode whose bars show nothing has no tab (an open one falls back to View), and a menu section, or a menu button, with nothing visible is gone. Menu sections show their titles. A layout that names an id the viewer doesn't have logs a warning with the closest id that exists.

  The built-in commands use the documented ids: `tool:<name>` for every tool (`tool:highlight`, `tool:square`, `tool:text-field`, `tool:redact`, `tool:distance`…), `view:rotate-clockwise`, `view:single-page`, `view:two-pages`, `view:cover-page`, `view:scroll-vertical`, `view:fullscreen`, `menu:document`, `menu:view`, `menu:zoom`, `panel:thumbnails`, `panel:comments` and `panel:style`. The view menu is `view`, the zoom field is the custom item `zoom`, and the groups and strip bars take the documented ids (`view`, `choices`, `signatures`, `actions`, `danger`, `selection`, `annotation`). Each command belongs to its feature (`annotations.highlight`, `shapes`, `forms.building`, `documents.print`…) and says what the scope must allow with `requires`, so a user without a permission doesn't see its tools; under `notAllowed: 'disable'` their tooltip says why. A shortcut whose command is turned off or not allowed, and Ctrl/Cmd+C on text the user may not copy, show a short notice instead of reaching the browser.

  `FullViewer` takes `disable` (features and single command ids in one list, replacing `disabledCategories`), `readOnly` (`true` or `{ except }`, on top of `disable`, only the interface), `scope` and `identity` (passed to the headless `<Viewer>`, so documents opened after a change use them) and `notAllowed`. `theme`, `locale`, `disable` and `readOnly` follow their props on a running viewer: the mode, the language and the commands' disabled settings change in place, and a `'system'` theme switches when the operating system's does. An explicit `locale` shows the closest language the viewer has (`'es-MX'` shows Spanish), else English.

  The viewer handle is now `Viewer`, made by `createViewer(kernel, plugins)`: `get(name)` and `tryGet(name)` take a plugin's name (`VIEWER_PLUGINS` lists them, `ViewerPlugins` types them) or its token, `documents` and `commands` are the two capabilities, and `watch` and `forDocument` stay. `on()`, `execute()`, `resolve()` and `watchCommand()` are removed, with `createViewerHandle`, `ViewerHandle` and `ScopedViewerHandle` (now `ScopedViewer`). `useTheme()` gives the mode only.

- [#949](https://github.com/embedpdf/embed-pdf-viewer/pull/949) by [@bobsingor](https://github.com/bobsingor) – The viewer's own tooltips replace the browser's `title` everywhere in the chrome (`useTooltip`, `WithTooltip`, `TooltipButton`). A tooltip shows once the pointer rests on its button (at once while another one shows or just went), at once on focus from the keyboard, and never for a touch; the pointer can move onto it, and it goes on a press, on Escape, or when the pointer and focus leave. One shows at a time. It opens in the top layer on the side its button's menu would open, or beside a menu's row, flipped when there's no room, in the theme's font and the `tooltip` and `tooltip-text` tokens. It says a command's label, its shortcut the way the platform writes it, and why it can't run, and names itself in the button's `aria-describedby` for what the button's name doesn't say already. Icon buttons in the panels and dialogs take their name (`aria-label`) from it. Text cut short (an attachment's file name, an outline item's title) shows whole in one, only while it's cut short. A menu is named after its button.

  Toolbars: a command's item takes `emphasis: 'primary'`, drawn filled in the accent, with the part `toolbar-button-primary` beside `toolbar-button`; every toolbar is the part `toolbar toolbar-<id>`; `{ custom, grow: true }` takes the room the bar has left, through the headless toolbar. Bars floating on one edge share it: the corner bars sit in the corners and the middle one stays centered, moving aside only as far as a corner bar needs; where it doesn't fit beside them, the corner bars move one row in, and two corner bars that don't fit side by side stack the same way. The bars on the two sides stay level until they'd meet, then sit one over the other. A floating bar's place takes `hideWhileScrolling`, on a phone by default for the bar with the page number. The page number reads a spread's first and last page ("Pages 1–2 of 8"), and opens its field at the first. `<epdf-button>` and `<epdf-menu-item>` take `active` (shown pressed or checked), and `<epdf-icon name size label>` draws an icon of the viewer's or of yours.

  Theme: `page-background` and `page-shadow` tokens beside `tooltip` and `tooltip-text`, and `light` beside `dark`: `light` or `dark` wins in its mode, then `tokens`, then `accent`.

  Panels: a built-in panel's id brings its title and icon in any layout, a whole layout of yours too. The panel's title is its button's label: a string for `panel:<id>` comes first, then the layout's `title` or `titleKey`. `open` opens a panel when each document opens, where it docks (the first in the layout of two on one side), and waits for its button where it would cover the pages; `closable: false` takes away its close button where it docks, and its button opens it without closing it. An overlay panel has a resize edge like a docked one, with Home and End, and a sheet on a viewer wider than a phone is as wide as the panel's `width`, centered.

  Config: `size` (`'auto'` or the size the layout is for at every width) and `touch` (`'auto'` or a boolean) set `env.size` and `env.touch`, and `warnBeforeLeaving: false` turns off the question on leaving the page; each is read once.

  `viewer.get()` of a document's plugin throws `PluginError('not-ready')` before its document has opened, and `watch()` waits while its read throws that, starting once the read works and waiting again after the document closes. `watch(read, onChange, options)` takes `{ immediate, isEqual }` (`WatchOptions`) in place of a third-argument `isEqual`; with `immediate`, `onChange` gets the first value too, with `previous` `undefined`.

  The words: `pageNumber.page`, `pageNumber.pages` and `pageNumber.goToPage`, and 23 `comments.*` keys, replace the `demo.*` ones in all 15 languages.

- [#1000](https://github.com/embedpdf/embed-pdf-viewer/pull/1000) by [@bobsingor](https://github.com/bobsingor) – `ViewerLifetime.destroy()` replaces `dispose()`. The signature setting's key is `signingKey`.

- [#1011](https://github.com/embedpdf/embed-pdf-viewer/pull/1011) by [@bobsingor](https://github.com/bobsingor) – Selected redaction marks can be applied from the `annotation` bar: its new `annotation:apply-redaction` command shows when every selected annotation is a redaction mark, and asks first in the same confirmation as `redaction:apply`, counting only those marks and the other annotations under them. The confirmation's title takes plural forms in `strings` now (`demo.redactConfirmTitle`), and the command's label is `commands.redact.apply`, such as `{ one: 'Apply Redaction', other: 'Apply {count} Redactions' }`.

- [#923](https://github.com/embedpdf/embed-pdf-viewer/pull/923) by [@bobsingor](https://github.com/bobsingor) – The viewer speaks Swedish (`sv`) and Traditional Chinese (`zh-TW`), for fifteen languages. Readers of Traditional Chinese (`zh-TW`, `zh-HK`, `zh-MO`, `zh-Hant`) now see it instead of English. Both are machine-translated in the terms Adobe Acrobat uses in each language, are waiting for a native speaker's review, and load the first time the viewer shows them. `strings` an app gives for `sv` or `zh-TW` now change the built-in language's words, and the words it leaves out show in that language instead of English.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The viewer draws a bar in every place the layout gives it. Bars at `start` and `end` are vertical toolbars along the left and right edges, several per edge stacked from the outside in, and they swap sides in a right-to-left language: the viewer's root now carries its language's `dir`, while the pages keep their own layout. A docked panel sits inside the edge bars, beside the pages, and the top and bottom bars run the full width. Bars placed `{ float: … }` float over the pages in any of the eight positions, as a pill with a shadow, 20 px in from the edges so they clear the scrollbars, under the bars over a selection and under menus and dialogs. Each bar tells the menus that open from it which edge it is on.

  The page number is the `pager` bar's `{ custom: 'page-number' }` item, floating at the bottom of the pages as before, and it now goes to a page: press the number, type a page and press Enter (Escape keeps the page). The `PageControls` overlay is gone. `{ custom: 'zoom' }` draws the zoom field unless its variant is `'button'`, and a vertical bar draws its button.

  The document tabs show only while more than one document is open, unless the layout says otherwise with `tabs('always')` or `tabs('never')`.

  Menus open the right way and work from the keyboard. A menu opens away from the edge its bar sits on (below a top bar, above a bottom bar, beside a side bar, toward the middle from a floating bar), on the other side when there's no room, and moves to stay on screen. Menus open in the browser's top layer, so no bar, panel or the viewer's own box clips them, and a press anywhere outside closes them. The "More" menu and a folded group's menu open the same way, and a group with `collapse: 'menu'` draws as a menu button. A menu named by buttons in two bars opens only at the one pressed (at the first one drawn when code opens it), and a menu command in the bar over a selection opens its menu below that bar, away from the selection.

  Arrow keys, Home and End move through a menu, typing jumps to the item that starts with it, Enter and Space pick, and Escape closes the menu and gives focus back to its button, which says it's expanded. Rows are menu items to a screen reader, section titles name their groups, and the current choice is marked like an active toolbar button, in the accent color, never like the row the keyboard is on (`menuitemradio` / `menuitemcheckbox` with `aria-checked`; an outline with forced colors). A row whose command opens a menu opens it beside it, with a click or the arrow key toward it, and the arrow back closes it. Each row shows its command's shortcut, and a row that can't run says why in its tooltip.

  The `style` and `history` groups of the default mode bars are dependent: a mode bar left with only style, undo and redo shows nothing, and its tab goes. A read-only viewer shows no mode tabs, and turning off stamps, attachments and signatures removes the Insert tab. `onReady` and `onDocumentChange` are part of the customization: `onReady` gets the `viewer` once it's live, and `onDocumentChange` gets the active document's id whenever it changes, the first document included, and `null` once the last one closes. They replace `FullViewer`'s `onViewer`.

  What a turned-off feature made stays in the document, frozen: under `readOnly`, or with a feature in `disable`, its annotations can be selected and read but not moved, resized, restyled or deleted, and form fields take no input while filling is off; both follow the props live. A View only label (`{ custom: 'view-only' }`, in the main bar) shows while nothing can change the document, or the scope allows no change. The comments panel only reads while comment writing is off: no reply box, status, edit or delete.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – Panels come from the layout. The default layout lists every built-in panel by its id (`thumbnails`, `outline`, `attachments`, `search`, `comments`, `style`, `stamps`, `signatures`, `redaction`, `measurement`) with its side, title (`titleKey`) and icon, and the viewer draws the open ones from it: `layout.panel('thumbnails', { side: 'end' })` moves a panel, `layout.addPanel(id, panel)` adds your own and `layout.removePanel(id)` takes one out with its button. Every panel gets a `panel:<id>` command that opens and closes it, labeled and drawn by the panel's title and icon, so a panel you add has its button without a command of your own; the built-in ones go with their feature (`disable: ['thumbnails']`), and `defaultCommands` no longer lists them. The panels' surfaces use the same ids (`thumbnails`, `comments`, `style`).

  One panel shows per side, both sides at once: opening a panel closes the one open on its side, however it was opened, and the header of an open panel switches between the panels on its side. A panel whose button goes while it's open (its feature turned off with `disable` or `readOnly`, live) closes. Each document keeps its own open panels, so switching tabs brings them back. Every panel opens in the viewer's panel frame, which names it after its title for assistive technology, and its body is the slot `panel:<id>`: the built-in content is the slot's fallback, and a panel of your own shows what you put in its slot, or nothing. In a sheet or an overlay, picking a page in the thumbnails closes it. The thumbnails wrap into as many columns as the panel's width fits (one at the default width); they're a second Stage, which `viewer.get('thumbnails')` finds and `plugins.thumbnails` gives its settings (`zoom: { pageWidth: 110 }`, `columns: 1`). The tools that open a panel (the stamp and signature tools, the comment and style buttons over a selected annotation) open it through its `panel:<id>` command.

  The outline and attachments panels have no button yet: there is nothing for them to show.

  Panels open in a frame (`PanelFrame`) that decides how: what the panel's `present` says for the viewer's size, else docked beside the pages when it's wide, over the pages' edge at medium widths and as a sheet from the bottom on a phone. The frame draws the panel's header (its title, or a switcher in its place, and a close button). A docked panel's inner edge drags it wider or narrower within the panel's `width` (288 px to start, from 200 px to 640 px, never more than half the viewer), and takes the arrow keys, Home and End when it has focus, unless the panel isn't `resizable`; the viewer keeps the width per panel while it runs, from one document to the next, and tells the app each width the user gives it (`onPanelResize` with `{ id, width }`, once a drag ends and on each key; `PanelResizeEvent`). An overlay dims only the pages and closes on a click on them: the bars around the pages keep working while it's open. A sheet slides up over the pages, its handle drags it between half the viewer and nearly all of it or down to close, a flick moves it a whole step, and a tap above it closes it. A panel that holds a list, the thumbnails or the search results, closes from a sheet or an overlay once something in it is picked (`useCloseOnPick`).

  On a phone every menu opens as a sheet from the bottom of the viewer instead of beside its button, and a submenu slides in over the menu it opened from, with a Back row; the arrow keys open and leave it as beside a row. The floating bar with the page number hides while the pages scroll on a phone and comes back once they stop. When the main pointer is a finger, every bar button, document tab, panel header button and menu row is at least 44 px tall, from the viewer's own env, not a media query. Where the viewer reaches the edge of the screen, as in full screen or as a phone app's whole page, it and its sheets keep clear of the notch, the rounded corners and the home bar.

  Sheets and dialogs hold the keyboard: they take focus when they open, keep Tab inside, close on Escape and give focus back to the button that opened them. An overlay takes focus, closes on Escape and gives focus back the same way, but Tab moves on from it to the rest of the viewer: it's a dialog that isn't modal. A docked panel is a region named by its title and never takes focus. The redaction, sign, signature and calibration dialogs open centered over the viewer in the browser's top layer, above a sheet or panel they open from, and Escape cancels them unless they're busy.

  Your own components get the viewer's places by name: a toolbar item is the slot `item:<id>` (it was the bare id), and the regions are `header`, `footer` (new, below everything), `tabs` and `empty` (new, over the pages while no document is open). A slotted toolbar item is measured where it renders, told where it sits as `data-orientation`, `data-edge` (`top`, `bottom`, `start`, `end`, `float` or `selection`), `data-variant` and `data-size`, kept live as its bar moves or the viewer resizes, and its first control is a stop of the toolbar's arrow keys. The viewer draws its own components placed in the page (`<epdf-button>`, `<epdf-menu>`) with its toolbar button and its menus. The zoom field is one Tab stop: its buttons are on the toolbar's arrow keys.

  `plugins` in the viewer's config: a built-in plugin's settings by its name (`stage: { spread: 'odd' }`), merged over the viewer's own, and a plugin of your own as its definition (`analytics: analyticsPlugin()`), which `viewer.get('analytics')` then finds. A name the viewer doesn't know is left out with a warning naming the closest plugin. Settings the viewer's own keys also set only take away: the annotation plugin's `editable` and the form plugin's `fillable` keep only what both they and `disable`/`readOnly` allow, and the commands plugin's `disabledCategories` and `disabledCommands` add to theirs. Your fonts come from the viewer's `fonts` (`annotations.fonts` is gone): each is read once, registered on a local engine and offered in the style panel.

  A `viewer` is done once the viewer it reaches unmounts or mounts again: `createViewer()` returns it with a `dispose()`, after which the listeners and registrations made through it stop, reads and `get()` throw `instance-closed`, and every other call rejects with it. `RenderToken`, `LinkToken`, `PageEditToken` and `ActionsToken` are exported with the other tokens.

  Opening a file is one command, `document:open` (the `documents.open` feature, `Ctrl`/`Cmd`+`O`): **Open** is the first row of the document menu and asks for a PDF, and a PDF dropped on the pages opens too, each as a new tab named after the file. A drop target shows while a PDF is dragged over the pages; other files, dragged text and annotations are left to the page. The command is there only while the engine opens files (`documents.canOpenFiles()`), so a viewer on the cloud engine never offers it and its `Ctrl`/`Cmd`+`O` stays the browser's, and `disable: ['documents.open']` turns off the row, the key and drops together. The tab strip's "+" button and `TabBar`'s `allowOpenFile` prop are gone.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – Commands and shortcuts, as Buttons & commands describes them:
  - A command in `commands` shows its own `label`, and its functions get `get`, which takes a plugin's name (`get('selection')`) or its token, the `viewer` (the one `onReady` gets) and the `documentId`. `CommandDef` and `CommandContext` are the viewer's own types for them.
  - A command with a built-in id merges over the built-in command: what it leaves out stays, so `{ id: 'document:download', run }` keeps Download's label, icon, shortcut and checks. That holds for the `panel:<id>` and `mode:<id>` commands the layout brings too.
  - A shortcut of yours takes its keys from every built-in command that has them, so the key runs your command and the built-in one's tooltip no longer shows it.
  - Keyboard shortcuts reach a viewer only while focus is inside it, or in one of your components slotted into it, so two viewers on a page never both take a key and the page keeps its own keys everywhere else. A press on the pages puts focus inside the viewer.
  - `?` opens a sheet with every shortcut, in groups, in the viewer's language (`help:shortcuts`). Ctrl/Cmd+F opens the search panel, Ctrl/Cmd+O opens a file, Ctrl/Cmd+S downloads, and Delete or Backspace removes the selected annotations.
  - New built-in commands: `page:next`, `page:previous`, `page:first`, `page:last` and `page:go-to` (with `args: { page }`, else a Go to Page dialog), `selection:highlight`, `selection:underline` and `selection:strikeout` (in the bar over selected text), and `redaction:apply` (which asks first). A tool of yours in `plugins.annotation.tools` gets its `tool:<id>` command, labelled and drawn from its `meta` or the tool it extends.
  - The built-in commands ask the plugins' `can*` checks whether the session may run them, instead of naming scope permissions.
  - An icon in `icons` is a path, a list of paths, or `{ paths, fill: true }` to fill them; one with a built-in icon's name replaces it everywhere, the armed tool's cursor included. `IconName` names the viewer's own icons.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – A document that couldn't be opened says why, on its pane and on its tab's warning sign: the file wasn't found, the user has no access, it isn't a PDF or is damaged, or this viewer can't open that kind of document. **Try again** next to Close opens it again in the same tab.

  Changes that would be lost are asked about first: closing a tab whose document has changes that weren't downloaded asks before it closes, and leaving the page asks while any document has them. What the app's own code closes doesn't ask.

  The tabs' labels (Close, Loading, an unnamed document) are translated.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – Features, as All features, Annotations and Forms & signatures describe them:
  - The settings only the viewer has sit next to their plugin's, in `plugins`: `plugins.stamp.standard` (`true`, the standard stamps from your own build; a URL with `{locale}`; or `false` for none), `plugins.stamp.quick` (stamps shown in the Insert toolbar as `library:name`, `standard` for the standard stamps: `['standard:Approved']`) and `plugins.stamp.sidebar`; `plugins.signature.kinds`, `plugins.signature.fonts` and `plugins.signature.libraries`. The `stamps` and `signatures` keys are gone: `key`, `mode`, `trust` and `allowCertify` are the signature plugin's own settings in `plugins.signature`, and `assetEngine` the stamp plugin's in `plugins.stamp`. `ViewerStampSettings`, `ViewerSignatureSettings` and `SignatureFont` replace `StampsCustomization` and `SignaturesCustomization`.
  - Typed signatures offer three handwriting fonts by default, Allura, Great Vibes and Caveat, each read the first time the signature maker's Type tab opens on it and embedded in the PDF a typed mark goes into. A `plugins.signature.fonts` list replaces them; a font there is a `url` or its `data`. Helvetica and Times are no longer offered for typed marks.
  - A feature's interface isn't part of the first load: the search, comments, style, stamps, signatures, redaction and measurement panels, the signature maker, sign dialog and inspector, the redaction confirmation, the calibration dialog and the link editor are chunks of their own. Once a document shows and the browser is idle, the viewer fetches them in the background, so they still open at once; one opened before that loads right then.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The viewer speaks thirteen languages: English, German, French, Spanish, Italian, Dutch, Portuguese (Brazil), Polish, Japanese, Chinese (Simplified, `zh-CN`), Korean, Arabic and Hebrew. English is in every build; each other language is a chunk of its own that loads the first time the viewer shows it. The eleven languages besides English and Spanish are machine-translated in the terms Adobe Acrobat uses in each language, and are waiting for a native speaker's review. Spanish now calls redaction "Censurar", as Acrobat does.

  In Arabic and Hebrew the viewer reads right to left: the bars mirror, `start` and `end` swap sides, and the zoom field, the search panel, menus and panels lay out from the right. A language you add through `strings` reads right to left when its code says so (`fa`, `ur`, `ku-Arab`), and is named in itself (`sv` is "svenska") where the browser knows the language. A `strings` code matches the viewer's own languages in any case (`zh-cn` is `zh-CN`).

  A built-in button's label has its command's id as its key in `strings`, per language: `strings: { de: { 'document:download': 'Kopie speichern' } }` relabels that one button in German, and a language with no string for the id keeps its own label. The zoom field's buttons take their commands' labels, and the search panel's previous and next buttons are translated.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The viewer's look is the public `--epdf-*` variables: `--epdf-accent`, `--epdf-background`, `--epdf-surface`, `--epdf-surface-raised`, `--epdf-text`, `--epdf-text-muted`, `--epdf-border`, `--epdf-hover`, `--epdf-canvas`, `--epdf-radius` and `--epdf-font`. The stylesheet declares each on the viewer's root with a default for light and for dark, and mixes every other shade from them, so the chrome's hover, pressed, tinted and secondary colors and its corners follow them. A value the page sets on the viewer or around it wins over the config and the defaults, and your own components in the viewer can use every one. The chrome's own `--ep-*` variables are gone.

  `theme` takes `accent` next to `preference`, `tokens` and `dark`, and `tokens` and `dark` take the token names above (`THEME_TOKENS`, typed as `ThemeTokens`); another name warns and is ignored. `themeTokenCss()` turns a theme into the CSS a delivery applies on the viewer's root, in place of `themeTokenProperty()`.

  Every bar is the `toolbar` part: the bars along the edges, a floating bar's pill and the bars over selected text and a selected annotation. Every button in a bar is `toolbar-button` (with `toolbar-button-active` while it's pressed or its menu is open): the zoom field's buttons, "More", a folded group's button and the bars over a selection's buttons too. The chevron the mode tabs fold behind is a `mode-tab`, `mode-tab-active` while the open mode is behind it.

  The bar over selected text and the bar over a selected annotation sit above it, and below it when there's no room above; on a touch screen the text's bar keeps clear of the selection handles. A menu from either opens on the side the bar sits, away from the selection.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The viewer has the metadata plugin: `viewer.get('metadata')` is the document's title, author and custom fields, read the first time something asks (`await viewer.get('metadata').ensureLoaded()`, or `useMetadataState()` in your components), never as a document opens.

- [#902](https://github.com/embedpdf/embed-pdf-viewer/pull/902) by [@bobsingor](https://github.com/bobsingor) – The viewer asks for what a share link waits for: its passphrase, or who the visitor is, in the document's tab before it opens, and in a dialog when a change waits for the visitor's answers. The questions show the link owner's purpose and privacy notice, say that the visitor's name shows on what they add, and that the answers can't be changed later. A tab waiting for a passphrase or answers shows a lock. Translated in every language the viewer ships.

### Patch Changes

- [#793](https://github.com/embedpdf/embed-pdf-viewer/pull/793) by [@bobsingor](https://github.com/bobsingor) – The viewer wires the action engine in: `actionsPlugin()` joins the plugin set and the Shell installs the default URI/Print UI adapter.

- [#923](https://github.com/embedpdf/embed-pdf-viewer/pull/923) by [@bobsingor](https://github.com/bobsingor) – The bar for selected annotations sits below them, and above them when there's no room below. Its menus and the link editor open on the same side.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The viewer uses the annotation plugin's nouns and hooks: the style panel and the flags read `useAnnotationProperties()`, the comments panel asks a check per verb, and the menus come from `@embedpdf/react/annotation`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The inert placeholder `signature` tool is removed; the signature button opens the signatures panel.

  Annotation editors, tool defaults, sidebars, and page controls use the engine's updated kind-specific annotation fields and page-space geometry. Forms, search, and signature controls follow the revised document API.

- [#1013](https://github.com/embedpdf/embed-pdf-viewer/pull/1013) by [@bobsingor](https://github.com/bobsingor) – Toggles tell screen readers when they're off, not only when they're on: a tool's or a panel's button, a quick stamp and the measurement scale say `aria-pressed="false"` while off. The style panel's alignment and bold, italic and underline buttons say whether they're pressed, where they said nothing. A button that opens a dialog, such as Print, no longer says it's pressed while the dialog is open.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The light and dark themes set EmbedPDF's theming variables (`--epdf-accent`, `--epdf-scrollbar-thumb`, `--epdf-toolbar-*`), and the chrome's accent is `--epdf-accent`, with its hover, pressed and tinted shades mixed from it: one variable themes the pages and the chrome. The theme token `accent` sets `--epdf-accent`.

- [#1009](https://github.com/embedpdf/embed-pdf-viewer/pull/1009) by [@bobsingor](https://github.com/bobsingor) – A comment without an author shows as "Guest" instead of "Unknown", in every language, as it did in v2.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – Follows the documents, interaction and stage contracts (`documents.save`, `getActiveToolId`, `getCurrentPage`, `revealIndex`, `rotateViewBy`, `getSettings`); page controls count pages from the page registry. Annotation UI reads the page-space records (`listSelected`, `raw` for engine-only fields), the comments panel uses the renamed comment verbs and `useAnnotationStatus`. Widget deletion resolves fields through `getFieldForWidget` and deletes by ref; the signature inspector reads the fill feed through `FormHostToken`. Stamp and signature panels use the renamed stamp verbs; library export is asynchronous. `ViewerHandle` gains `on(event, listener)` over the document lifecycle events (`opened`, `openFailed`, `locked`, `closed`, `activeChanged`, `pagesChanged`).

- [#793](https://github.com/embedpdf/embed-pdf-viewer/pull/793) by [@bobsingor](https://github.com/bobsingor) – The chrome save/print commands become the Phase-4 verb owners: `document:download` runs WS → serialize → DS as ONE queued operation (the WillSave mutations are IN the downloaded bytes; two rapid saves can never interleave) and `document:print` runs WP → `window.print()` → DP under the reentrancy latch — both degrading to today's behavior when the actions plugin is absent.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Follows the documents capability: the download command calls `documents.download()`, which runs the document's save actions itself, the download and print commands read `canDownload()` and `canPrint()`, and the tab bar and document panes read `useDocumentsState()`. `DocumentInfo` is exported (was `DocInfo`).

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The viewer paints form fields at rest again: the page picture leaves out only what the annotation and form layers paint. The sign dialog offers signing and drawing per field.

- [#1019](https://github.com/embedpdf/embed-pdf-viewer/pull/1019) by [@bobsingor](https://github.com/bobsingor) – The font picker no longer offers the Hebrew and Arabic fallback fonts the engine comes with: they fill in those characters whichever font a box is in. Your fonts (your server's, on the cloud) are still offered, and a box already in one of the fallback fonts still shows it.

- [#970](https://github.com/embedpdf/embed-pdf-viewer/pull/970) by [@bobsingor](https://github.com/bobsingor) – The style panel's font picker offers only the fonts new text can be written in. A document font that can't be chosen (one the PDF holds only the characters of, a Type 3 font, one licensed for viewing only) is no longer listed greyed; the box that has it still shows it as its font, with why it can't be chosen for another box.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The signature inspector anchors at the signature widget's row in the form.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The viewer fills forms through `<FormLayer>` above its `<AnnotationLayer>`, and its signature panel and inspector read `useSignatureState()`; the inspector anchors at the signed field's own box.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – Toolbar menus and the style panel's dropdowns also close on a press on the page around the viewer. The page's `--epdf-accent`, `--epdf-scrollbar-thumb` and `--epdf-toolbar-*` win over the chrome's defaults in light and in dark, whether set on the viewer or on an element around it; with none set, the chrome's defaults also reach the parts drawn on the pages, so both agree.

  The viewer handle carries the viewer's kernel for the framework wrappers, under a registered symbol. It is not part of the handle's API.

- [#923](https://github.com/embedpdf/embed-pdf-viewer/pull/923) by [@bobsingor](https://github.com/bobsingor) – The default bars make room in the order their groups say, now that a group's `importance` is its items' too. In a narrow main bar, pan and pointer are the first buttons to go into the "More" menu, then the View menu and zoom, and the document menu, thumbnails, search and comments never do. So a phone keeps the mode tabs, folded behind a chevron, beside search and comments. In the annotate, shapes and form bars, the text tools, polygons and the less common fields go before undo and redo. The measuring tools, and delete in the annotation bar, stay in their bars. An item you add with `layout.add(item, { group })` takes that group's importance unless you give it its own.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Reads the active tool with `useInteractionState()` and the open menus with `useShellState()`, replacing the removed `useTool()` and `useMenus()`.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – Ctrl/Cmd+C and Edit → Copy reach a viewer only while focus is inside it, like its other shortcuts: with two viewers on a page only the one focus is in copies its selected text, and the page keeps its own copying everywhere else.

- [#876](https://github.com/embedpdf/embed-pdf-viewer/pull/876) by [@bobsingor](https://github.com/bobsingor) – With a finger as the main way of pointing, the viewer's own fields (search, the page number, comments, signatures and the rest) write in 16 px text, so iOS Safari doesn't zoom the page in when one takes focus.

- [#908](https://github.com/embedpdf/embed-pdf-viewer/pull/908) by [@bobsingor](https://github.com/bobsingor) – Hide the Measure tab when the session can neither draw measurements nor set a page's scale: the measurement panel, and the Measure bar's scale button that opens it, now follow the same permission checks as the measurement tools. The scale button is drawn like every other bar button, so the Measure bar is as tall as the other mode bars, and it shows pressed while the panel is open; clicking it again closes the panel.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Fix the Measure scale panel freezing the viewer when opened.

- [#997](https://github.com/embedpdf/embed-pdf-viewer/pull/997) by [@bobsingor](https://github.com/bobsingor) – The attachments panel reads a file's `sizeBytes`.

- [#952](https://github.com/embedpdf/embed-pdf-viewer/pull/952) by [@bobsingor](https://github.com/bobsingor) – The spinner on a page whose picture is on its way turns in place. It slid across the page instead, because its placement and its spin shared one `transform`. The `page-loading` part is still the circle, so restyling it works as before.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – Commands, the link editor, the signature inspector and the measurement panel address pages by `PageRef`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A document's scripts ask who the user is and get the document's user, from the viewer's identity or the token, instead of a fixed name.

- [#768](https://github.com/embedpdf/embed-pdf-viewer/pull/768) by [@bobsingor](https://github.com/bobsingor) – Adopt the unified `RenderLayer` page composition so the full viewer gets policy-driven deep-zoom tiling without mounting a separate tile layer. Base and sharp tile pixels now follow one rendering lifecycle through zoom, pan, annotation, and page-view surfaces.

- [#793](https://github.com/embedpdf/embed-pdf-viewer/pull/793) by [@bobsingor](https://github.com/bobsingor) – Scripting migrates to `actionsPlugin({ javascript: { enabled: true } })` with a bare `formPlugin()`; the Shell's form scripting provider hook is gone — `useActionsUiAdapter` carries everything.

- [#907](https://github.com/embedpdf/embed-pdf-viewer/pull/907) by [@bobsingor](https://github.com/bobsingor) – Where a document allows searching but not copying text, search opens as a find bar over the top corner of the pages instead of a panel of empty result rows. It shows which match you're on and how many there are, `Enter` and `Shift`+`Enter` step through them, and its options sit behind a button. In the search panel, `Enter` and `Shift`+`Enter` step through the matches too, and a match the engine finds no text around reads "Result 3" instead of an empty row.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The search panel reads its matches with `useSearchHits()` and the active match from `useSearchState().activeHitIndex`.

- [#907](https://github.com/embedpdf/embed-pdf-viewer/pull/907) by [@bobsingor](https://github.com/bobsingor) – When a share link gets a passphrase or questions while its document is open, the viewer shows the same passphrase or questions form over the document, and the document goes on once they're given.

- [#872](https://github.com/embedpdf/embed-pdf-viewer/pull/872) by [@bobsingor](https://github.com/bobsingor) – Fix sheets on a phone: a menu or panel sheet slides straight up from the bottom of the viewer instead of landing too high and dropping into place, and the whole viewer stays dimmed behind it while it slides in or is dragged. Dragging a sheet's handle down fades the dimming with it, and the dimming returns when the sheet is let go at rest.

- [#1001](https://github.com/embedpdf/embed-pdf-viewer/pull/1001) by [@bobsingor](https://github.com/bobsingor) – On a phone, a submenu opened in a menu's sheet covers the menu under it completely. Before, once it finished sliding in, the rows of the menu under it that open submenus showed through its top rows.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The stamps, signatures, measurement and redaction panels read the plugins' state hooks (`useStampState`, `useMeasurementState`, `useRedactionState`) and arm stamps with `useStamp().armAsset()`.

- [#923](https://github.com/embedpdf/embed-pdf-viewer/pull/923) by [@bobsingor](https://github.com/bobsingor) – The thumbnails panel has a scrollbar like the pages', and room above the first thumbnail: 20 px around the thumbnails, where the panel's narrow width used to give them the 4 px phone gutter. `plugins.thumbnails` can still set `padding` and `responsive`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The square, circle, line and arrow tools show their ghost.

- [#1002](https://github.com/embedpdf/embed-pdf-viewer/pull/1002) by [@bobsingor](https://github.com/bobsingor) – Follows engine-core: form fields are tagged `kind`.

- [#938](https://github.com/embedpdf/embed-pdf-viewer/pull/938) by [@bobsingor](https://github.com/bobsingor) –
  - A click in a sheet or dialog that closes it and puts the cursor somewhere else, such as
    `form.focus()` from a panel of your own, leaves the cursor there instead of on the button that
    opened it.
  - A floating bar with `hideWhileScrolling` hides after a click on one of its buttons too: only a bar
    you're using from the keyboard, or typing in, stays while the pages scroll.

- [#923](https://github.com/embedpdf/embed-pdf-viewer/pull/923) by [@bobsingor](https://github.com/bobsingor) – Full Screen (`view:fullscreen`) fills the screen with the viewer's own box instead of the whole page, and leaves the page's own full screen alone. The viewer stays where the page put it, and nothing on the page moves or changes. In a frame without `allow="fullscreen"` the button isn't there, since the browser lets nothing in such a frame go full screen. Where the browser has no full screen for elements (Safari on iPhone) or refuses it, the viewer covers the whole window instead, until the button or Escape ends it; a viewer that already is the whole window there has no Full Screen. The button follows Escape and the page's own `requestFullscreen()` on the `<embedpdf-viewer>` element, shows the `fullscreenExit` icon while the viewer fills the screen, and dialogs and sheets open in the viewer stay on top as it goes full screen.

- [#1007](https://github.com/embedpdf/embed-pdf-viewer/pull/1007) by [@bobsingor](https://github.com/bobsingor) – Counts read right in every language: the number of files and comments, search results, redaction marks and selected annotations each pick their language's plural form, such as Polish's `few` and `many` and Arabic's six forms, instead of choosing between a singular and a plural word or a "Label: 3" wording. `attachments.countPlural` and `comments.countPlural` are gone: `attachments.count`, `comments.count`, `demo.searchResults`, `demo.redactConfirmBody`, `demo.redactConfirmCollateral` and `stylePanel.selected` take plural forms in `strings`, such as `{ one: '{count} file', other: '{count} files' }`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The thumbnail rail registers its view with `interaction: false` and `zoomGestures: false`, and the page controls read the Stage's state hook. Spread and scroll commands change the Stage through `updateSettings()`, and "Go to link" follows the link through `activate()`, which opens a website itself.

- [#923](https://github.com/embedpdf/embed-pdf-viewer/pull/923) by [@bobsingor](https://github.com/bobsingor) – The `zoom:in` and `zoom:out` commands are off at the zoom limits, and the toolbar's − and + buttons show it: they grey out at `maxZoom` and `minZoom`, set under `plugins.stage`. Zooming in and out steps through round levels (100%, 125%, 150%, 200% and so on).

## 3.0.0-next.23

### Minor Changes

- [#999](https://github.com/embedpdf/embed-pdf-viewer/pull/999) by [@bobsingor](https://github.com/bobsingor) – The viewer takes `null` for `identity` and `scope`, as its settings read them: `identity: null` is nobody, and `scope: null` lets the user do everything.

- [#1003](https://github.com/embedpdf/embed-pdf-viewer/pull/1003) by [@bobsingor](https://github.com/bobsingor) – A viewer command is a `CommandDefinition` (was `CommandDef`).

- [#1006](https://github.com/embedpdf/embed-pdf-viewer/pull/1006) by [@bobsingor](https://github.com/bobsingor) – A command of yours can have `labelParams`, which gets the same context as `enabled`: plugins by name through `get`, your `appState`, the document and the viewer. Its values fill the `{name}` slots in the command's label, and a number `count` picks the plural form of translated words.

- [#1004](https://github.com/embedpdf/embed-pdf-viewer/pull/1004) by [@bobsingor](https://github.com/bobsingor) – `strings` takes a language's words as a function that loads them the first time the language shows, and `plugins.i18n.fallbackLocale` sets the fallback language, also shown when the browser asks for none of the viewer's languages. `plugins.i18n` takes only `fallbackLocale`. `document:download` saves the document under its name.

- [#1000](https://github.com/embedpdf/embed-pdf-viewer/pull/1000) by [@bobsingor](https://github.com/bobsingor) – `ViewerLifetime.destroy()` replaces `dispose()`. The signature setting's key is `signingKey`.

- [#1011](https://github.com/embedpdf/embed-pdf-viewer/pull/1011) by [@bobsingor](https://github.com/bobsingor) – Selected redaction marks can be applied from the `annotation` bar: its new `annotation:apply-redaction` command shows when every selected annotation is a redaction mark, and asks first in the same confirmation as `redaction:apply`, counting only those marks and the other annotations under them. The confirmation's title takes plural forms in `strings` now (`demo.redactConfirmTitle`), and the command's label is `commands.redact.apply`, such as `{ one: 'Apply Redaction', other: 'Apply {count} Redactions' }`.

### Patch Changes

- [#1009](https://github.com/embedpdf/embed-pdf-viewer/pull/1009) by [@bobsingor](https://github.com/bobsingor) – A comment without an author shows as "Guest" instead of "Unknown", in every language, as it did in v2.

- [#997](https://github.com/embedpdf/embed-pdf-viewer/pull/997) by [@bobsingor](https://github.com/bobsingor) – The attachments panel reads a file's `sizeBytes`.

- [#1001](https://github.com/embedpdf/embed-pdf-viewer/pull/1001) by [@bobsingor](https://github.com/bobsingor) – On a phone, a submenu opened in a menu's sheet covers the menu under it completely. Before, once it finished sliding in, the rows of the menu under it that open submenus showed through its top rows.

- [#1002](https://github.com/embedpdf/embed-pdf-viewer/pull/1002) by [@bobsingor](https://github.com/bobsingor) – Follows engine-core: form fields are tagged `kind`.

- [#1007](https://github.com/embedpdf/embed-pdf-viewer/pull/1007) by [@bobsingor](https://github.com/bobsingor) – Counts read right in every language: the number of files and comments, search results, redaction marks and selected annotations each pick their language's plural form, such as Polish's `few` and `many` and Arabic's six forms, instead of choosing between a singular and a plural word or a "Label: 3" wording. `attachments.countPlural` and `comments.countPlural` are gone: `attachments.count`, `comments.count`, `demo.searchResults`, `demo.redactConfirmBody`, `demo.redactConfirmCollateral` and `stylePanel.selected` take plural forms in `strings`, such as `{ one: '{count} file', other: '{count} files' }`.

## 3.0.0-next.22

### Minor Changes

- [#973](https://github.com/embedpdf/embed-pdf-viewer/pull/973) by [@bobsingor](https://github.com/bobsingor) – The style panel has a **Type** row for a selected highlight, underline, squiggly line or strikethrough, and for a square or circle: one button per kind it can become, each with its tool's icon. Picking one changes the annotation's kind in place, with its comment and replies. The `annotation.style.kind` label is translated into every viewer language.

- [#971](https://github.com/embedpdf/embed-pdf-viewer/pull/971) by [@bobsingor](https://github.com/bobsingor) – The style panel offers no color for a shape's or line's stroke and for a form field's border, as it does for fills.

- [#980](https://github.com/embedpdf/embed-pdf-viewer/pull/980) by [@bobsingor](https://github.com/bobsingor) – Take a Snapshot, in the document menu: drag a box over a page, or click a page for all of it, and a bar under the box copies the picture (`Ctrl`/`Cmd`+`C`) or saves it as a PNG; `Escape` lets it go. New commands `tool:snapshot`, `snapshot:copy`, `snapshot:save` and `snapshot:clear`, the `snapshot` bar, and the `snapshots` feature for `disable`. A PDF that forbids copying has no Take a Snapshot. In all fifteen languages.

### Patch Changes

- [#970](https://github.com/embedpdf/embed-pdf-viewer/pull/970) by [@bobsingor](https://github.com/bobsingor) – The style panel's font picker offers only the fonts new text can be written in. A document font that can't be chosen (one the PDF holds only the characters of, a Type 3 font, one licensed for viewing only) is no longer listed greyed; the box that has it still shows it as its font, with why it can't be chosen for another box.

## 3.0.0-next.21

### Minor Changes

- [#958](https://github.com/embedpdf/embed-pdf-viewer/pull/958) by [@bobsingor](https://github.com/bobsingor) – The View menu's Scrolling group gains Page by page (`view:scroll-paged`, icon `pageByPage`), next to Vertical and Horizontal: one page or spread at a time, turned by scrolling or swiping past its edge. Vertical and Horizontal now also switch back to scrolling every page, and a lock on `flow` or `layout` greys them out. The label is in all 15 languages.

- [#957](https://github.com/embedpdf/embed-pdf-viewer/pull/957) by [@bobsingor](https://github.com/bobsingor) – The page number:
  - The `pager` bar holds the previous and next page buttons around the page number, one group that never moves into "More". The number and the count are one button, "3 / 12", that turns the number into a field to type a page: `pageNumber.page` and `pageNumber.pages` say `{current} / {total}` and `{first}–{last} / {total}` in every language. It names the pages the buttons step past, the Stage's `listCurrentPages()`: "2–3 / 12" while a spread fits across the view, so Next goes to 4–5, and the one page once you zoom in past it. A document of one page has no page number, and `page:next`, `page:previous`, `page:first` and `page:last` don't show for it.
  - A floating bar whose place says `hideWhenIdle: true`, and by default the bar with the page number, at every size, fades out once the pages and the pointer have been still for two seconds, and comes back when the pages move, the pointer moves over them or presses them, or the keyboard reaches it. It stays while the pointer is on it, while you're using it from the keyboard or typing in it, and while a menu from it is open. Out of sight it takes no clicks and keeps its place in the keyboard's order. `hideWhileScrolling` is gone.
  - A floating bar's corners follow the theme's `radius`, like its buttons, instead of being round.
  - A command's chevron to the next or previous page points the other way in a right-to-left language, in a bar, a menu and a strip bar, where the row mirrors.

- [#963](https://github.com/embedpdf/embed-pdf-viewer/pull/963) by [@bobsingor](https://github.com/bobsingor) – The strip over selected text sits below it, as the annotation strip does, and above it only when there's no room below. Its menus open on the strip's side, away from the text.

- [#963](https://github.com/embedpdf/embed-pdf-viewer/pull/963) by [@bobsingor](https://github.com/bobsingor) – The style panel shows only styles: the flags section (`/F`) is gone, with its title and hints (`annotationFlags.*`) in the language packs. A selection with nothing to style shows the panel's empty state.

### Patch Changes

- [#952](https://github.com/embedpdf/embed-pdf-viewer/pull/952) by [@bobsingor](https://github.com/bobsingor) – The spinner on a page whose picture is on its way turns in place. It slid across the page instead, because its placement and its spin shared one `transform`. The `page-loading` part is still the circle, so restyling it works as before.

## 3.0.0-next.20

### Minor Changes

- [#948](https://github.com/embedpdf/embed-pdf-viewer/pull/948) by [@bobsingor](https://github.com/bobsingor) – `appState` in the viewer's config: your app's state, which your commands get as `appState`. It follows its prop, and the commands' buttons follow it. `CommandDef<AppState>` and `CommandContext<AppState>` type it.

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – The viewer installs the fonts plugin: text typed in a free text box or a text field shows in the font program the engine writes with, a document's own fonts included. `viewer.get('fonts')` returns it.

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – `fonts` is a setting of the viewer's own (`ViewerCustomization`, with `ViewerFont.label`): each font is read once and registered on a local engine, and the fonts plugin draws it by program; a cloud engine's fonts are its server's, so the setting is ignored there, with a warning. The style panel's font picker lists every font text can be written in, for text boxes, form fields and redaction labels alike: In this document, Your fonts (Server fonts on the cloud), then the standard fonts; a font that can't be chosen shows greyed with why, and a box's own font shows either way. A typed signature's font goes to the stamp plugin, which registers it where the mark is written, and the maker shows the typed name in it.

- [#939](https://github.com/embedpdf/embed-pdf-viewer/pull/939) by [@bobsingor](https://github.com/bobsingor) – A page whose picture takes more than 400 milliseconds to arrive shows a spinner, in the main view and in the thumbnails, in the middle of the part of the page on screen; a page that can't load says so ("This page couldn't load.", or "You don't have access to this page." without `doc.render`), in all 15 languages. Restyle or hide them with the `page-loading` and `page-error` parts, and change the wait with `plugins.render.slowAfterMs`.

- [#931](https://github.com/embedpdf/embed-pdf-viewer/pull/931) by [@bobsingor](https://github.com/bobsingor) – The thumbnails panel follows its own permission: its rail draws each page's thumbnail, and the panel is there only when the session may have thumbnails (`doc.render.thumbnail`, which `doc.render` includes), like any command the session may not run. The reason it's missing is translated into every language the viewer ships.

- [#933](https://github.com/embedpdf/embed-pdf-viewer/pull/933) by [@bobsingor](https://github.com/bobsingor) – The facing-pages, scroll direction and view rotation commands follow setting locks: while a plugin or your app locks the setting one changes, its menu rows and buttons show greyed out, the current choice still checked, with the lock's reason as the tooltip. The general sentence, for a lock without a reason of its own, is translated into every language the viewer ships.

- [#949](https://github.com/embedpdf/embed-pdf-viewer/pull/949) by [@bobsingor](https://github.com/bobsingor) – The viewer's own tooltips replace the browser's `title` everywhere in the chrome (`useTooltip`, `WithTooltip`, `TooltipButton`). A tooltip shows once the pointer rests on its button (at once while another one shows or just went), at once on focus from the keyboard, and never for a touch; the pointer can move onto it, and it goes on a press, on Escape, or when the pointer and focus leave. One shows at a time. It opens in the top layer on the side its button's menu would open, or beside a menu's row, flipped when there's no room, in the theme's font and the `tooltip` and `tooltip-text` tokens. It says a command's label, its shortcut the way the platform writes it, and why it can't run, and names itself in the button's `aria-describedby` for what the button's name doesn't say already. Icon buttons in the panels and dialogs take their name (`aria-label`) from it. Text cut short (an attachment's file name, an outline item's title) shows whole in one, only while it's cut short. A menu is named after its button.

  Toolbars: a command's item takes `emphasis: 'primary'`, drawn filled in the accent, with the part `toolbar-button-primary` beside `toolbar-button`; every toolbar is the part `toolbar toolbar-<id>`; `{ custom, grow: true }` takes the room the bar has left, through the headless toolbar. Bars floating on one edge share it: the corner bars sit in the corners and the middle one stays centered, moving aside only as far as a corner bar needs; where it doesn't fit beside them, the corner bars move one row in, and two corner bars that don't fit side by side stack the same way. The bars on the two sides stay level until they'd meet, then sit one over the other. A floating bar's place takes `hideWhileScrolling`, on a phone by default for the bar with the page number. The page number reads a spread's first and last page ("Pages 1–2 of 8"), and opens its field at the first. `<epdf-button>` and `<epdf-menu-item>` take `active` (shown pressed or checked), and `<epdf-icon name size label>` draws an icon of the viewer's or of yours.

  Theme: `page-background` and `page-shadow` tokens beside `tooltip` and `tooltip-text`, and `light` beside `dark`: `light` or `dark` wins in its mode, then `tokens`, then `accent`.

  Panels: a built-in panel's id brings its title and icon in any layout, a whole layout of yours too. The panel's title is its button's label: a string for `panel:<id>` comes first, then the layout's `title` or `titleKey`. `open` opens a panel when each document opens, where it docks (the first in the layout of two on one side), and waits for its button where it would cover the pages; `closable: false` takes away its close button where it docks, and its button opens it without closing it. An overlay panel has a resize edge like a docked one, with Home and End, and a sheet on a viewer wider than a phone is as wide as the panel's `width`, centered.

  Config: `size` (`'auto'` or the size the layout is for at every width) and `touch` (`'auto'` or a boolean) set `env.size` and `env.touch`, and `warnBeforeLeaving: false` turns off the question on leaving the page; each is read once.

  `viewer.get()` of a document's plugin throws `PluginError('not-ready')` before its document has opened, and `watch()` waits while its read throws that, starting once the read works and waiting again after the document closes. `watch(read, onChange, options)` takes `{ immediate, isEqual }` (`WatchOptions`) in place of a third-argument `isEqual`; with `immediate`, `onChange` gets the first value too, with `previous` `undefined`.

  The words: `pageNumber.page`, `pageNumber.pages` and `pageNumber.goToPage`, and 23 `comments.*` keys, replace the `demo.*` ones in all 15 languages.

### Patch Changes

- [#938](https://github.com/embedpdf/embed-pdf-viewer/pull/938) by [@bobsingor](https://github.com/bobsingor) –
  - A click in a sheet or dialog that closes it and puts the cursor somewhere else, such as
    `form.focus()` from a panel of your own, leaves the cursor there instead of on the button that
    opened it.
  - A floating bar with `hideWhileScrolling` hides after a click on one of its buttons too: only a bar
    you're using from the keyboard, or typing in, stays while the pages scroll.

## 3.0.0-next.19

### Minor Changes

- [#923](https://github.com/embedpdf/embed-pdf-viewer/pull/923) by [@bobsingor](https://github.com/bobsingor) – Comment cards show what their thread has and offer what comes next. A mark with nothing said yet shows one box to write the comment, which becomes the annotation's own text where it may change, and a reply where it may not. A thread shows its comment, its replies and a box to reply; the box shows on the selected card, and stays while it holds a draft. A thread's status shows as a chip by its date once one is set. A check on the card marks the thread completed, and the card's menu (its ⋯ button, or a right-click on the card) sets any review status and deletes the thread. A page's count says how many comments are written on it. New commands `comment:status-accepted`, `comment:status-rejected`, `comment:status-cancelled`, `comment:status-completed`, `comment:status-none`, `comment:delete-thread` and the `comment-item` menu, and the icons `circleCheck` and `send`.

- [#918](https://github.com/embedpdf/embed-pdf-viewer/pull/918) by [@bobsingor](https://github.com/bobsingor) – The grant prompt (`grantPrompt` in every locale) asks for a grant's passphrase
  or its questions.

- [#920](https://github.com/embedpdf/embed-pdf-viewer/pull/920) by [@bobsingor](https://github.com/bobsingor) – Marquee Zoom in the zoom menu: the `tool:zoom` command switches to the `zoom` tool. Drag a box to zoom to it, or click to zoom in (Alt-click: out). It has labels in every built-in language.

- [#923](https://github.com/embedpdf/embed-pdf-viewer/pull/923) by [@bobsingor](https://github.com/bobsingor) – The rows of buttons at the top of the thumbnails, outline and attachments panels are bars of the layout, named after their panel: `thumbnails` (groups `edit`, `more`, `history`), `outline` (`filter`, `items`) and `attachments` (`count`, `files`). They fit the panel's width like any bar, with what doesn't fit in a "More" menu, so a narrow panel no longer cuts off undo and redo, and `add`, `remove` and `replace` change them. The thumbnails bar also has insert from a file, duplicate and extract where there's room, in place of the page menu's button. The outline's filter and the attachments' count are `{ custom: 'outline-filter' }` and `{ custom: 'attachments-count' }`. Any panel, your own too, draws the bars placed in it with `place: { panel: id }`.

- [#923](https://github.com/embedpdf/embed-pdf-viewer/pull/923) by [@bobsingor](https://github.com/bobsingor) – `FullViewer` takes a `fetch` prop, which every document at a URL downloads with.

- [#923](https://github.com/embedpdf/embed-pdf-viewer/pull/923) by [@bobsingor](https://github.com/bobsingor) – The viewer speaks Swedish (`sv`) and Traditional Chinese (`zh-TW`), for fifteen languages. Readers of Traditional Chinese (`zh-TW`, `zh-HK`, `zh-MO`, `zh-Hant`) now see it instead of English. Both are machine-translated in the terms Adobe Acrobat uses in each language, are waiting for a native speaker's review, and load the first time the viewer shows them. `strings` an app gives for `sv` or `zh-TW` now change the built-in language's words, and the words it leaves out show in that language instead of English.

### Patch Changes

- [#923](https://github.com/embedpdf/embed-pdf-viewer/pull/923) by [@bobsingor](https://github.com/bobsingor) – The bar for selected annotations sits below them, and above them when there's no room below. Its menus and the link editor open on the same side.

- [#923](https://github.com/embedpdf/embed-pdf-viewer/pull/923) by [@bobsingor](https://github.com/bobsingor) – The default bars make room in the order their groups say, now that a group's `importance` is its items' too. In a narrow main bar, pan and pointer are the first buttons to go into the "More" menu, then the View menu and zoom, and the document menu, thumbnails, search and comments never do. So a phone keeps the mode tabs, folded behind a chevron, beside search and comments. In the annotate, shapes and form bars, the text tools, polygons and the less common fields go before undo and redo. The measuring tools, and delete in the annotation bar, stay in their bars. An item you add with `layout.add(item, { group })` takes that group's importance unless you give it its own.

- [#923](https://github.com/embedpdf/embed-pdf-viewer/pull/923) by [@bobsingor](https://github.com/bobsingor) – The thumbnails panel has a scrollbar like the pages', and room above the first thumbnail: 20 px around the thumbnails, where the panel's narrow width used to give them the 4 px phone gutter. `plugins.thumbnails` can still set `padding` and `responsive`.

- [#923](https://github.com/embedpdf/embed-pdf-viewer/pull/923) by [@bobsingor](https://github.com/bobsingor) – Full Screen (`view:fullscreen`) fills the screen with the viewer's own box instead of the whole page, and leaves the page's own full screen alone. The viewer stays where the page put it, and nothing on the page moves or changes. In a frame without `allow="fullscreen"` the button isn't there, since the browser lets nothing in such a frame go full screen. Where the browser has no full screen for elements (Safari on iPhone) or refuses it, the viewer covers the whole window instead, until the button or Escape ends it; a viewer that already is the whole window there has no Full Screen. The button follows Escape and the page's own `requestFullscreen()` on the `<embedpdf-viewer>` element, shows the `fullscreenExit` icon while the viewer fills the screen, and dialogs and sheets open in the viewer stay on top as it goes full screen.

- [#923](https://github.com/embedpdf/embed-pdf-viewer/pull/923) by [@bobsingor](https://github.com/bobsingor) – The `zoom:in` and `zoom:out` commands are off at the zoom limits, and the toolbar's − and + buttons show it: they grey out at `maxZoom` and `minZoom`, set under `plugins.stage`. Zooming in and out steps through round levels (100%, 125%, 150%, 200% and so on).

## 3.0.0-next.18

### Patch Changes

- [#908](https://github.com/embedpdf/embed-pdf-viewer/pull/908) by [@bobsingor](https://github.com/bobsingor) – Hide the Measure tab when the session can neither draw measurements nor set a page's scale: the measurement panel, and the Measure bar's scale button that opens it, now follow the same permission checks as the measurement tools. The scale button is drawn like every other bar button, so the Measure bar is as tall as the other mode bars, and it shows pressed while the panel is open; clicking it again closes the panel.

- [#907](https://github.com/embedpdf/embed-pdf-viewer/pull/907) by [@bobsingor](https://github.com/bobsingor) – Where a document allows searching but not copying text, search opens as a find bar over the top corner of the pages instead of a panel of empty result rows. It shows which match you're on and how many there are, `Enter` and `Shift`+`Enter` step through them, and its options sit behind a button. In the search panel, `Enter` and `Shift`+`Enter` step through the matches too, and a match the engine finds no text around reads "Result 3" instead of an empty row.

- [#907](https://github.com/embedpdf/embed-pdf-viewer/pull/907) by [@bobsingor](https://github.com/bobsingor) – When a share link gets a passphrase or questions while its document is open, the viewer shows the same passphrase or questions form over the document, and the document goes on once they're given.

## 3.0.0-next.17

### Minor Changes

- [#902](https://github.com/embedpdf/embed-pdf-viewer/pull/902) by [@bobsingor](https://github.com/bobsingor) – The viewer asks for what a share link waits for: its passphrase, or who the visitor is, in the document's tab before it opens, and in a dialog when a change waits for the visitor's answers. The questions show the link owner's purpose and privacy notice, say that the visitor's name shows on what they add, and that the answers can't be changed later. A tab waiting for a passphrase or answers shows a lock. Translated in every language the viewer ships.

## 3.0.0-next.16

### Minor Changes

- [#891](https://github.com/embedpdf/embed-pdf-viewer/pull/891) by [@bobsingor](https://github.com/bobsingor) – The attachments panel: the files the document carries, its attachments and then the files on its pages, each with its kind, its name (without the characters that can disguise one), its size, its page and its description. Clicking an attachment saves it, clicking a page's file goes to it, and a row's menu saves, goes to the page and deletes, each as one undoable step. Add file in its header, or files dropped on it, attach them, a name the document has already getting a number. The outline and attachments panels show while they have a job: their list holds entries, or the session may add some with the feature on. A selected file attachment annotation's strip has Save file (`annotation:save-file`). New commands `attachment:add`, `attachment:save`, `attachment:go-to`, `attachment:delete` and the `attachment-item` menu.

- [#885](https://github.com/embedpdf/embed-pdf-viewer/pull/885) by [@bobsingor](https://github.com/bobsingor) – The Outline panel shows the document's bookmarks as a tree, beside Thumbnails, for every document (one without an outline says so). A row goes where its item goes; the item for where you are reading is marked and scrolls into view; a filter finds items by their title, in their place; the keyboard works the tree as the ARIA tree pattern does. A session that may change the outline adds items (`Mod+B`, after the selected one, at the place in view, renaming at once), renames them in their row, drags them to another place and level, deletes them, and edits an item's title, colour, style, open state and destination in its Properties. Each edit is one step of the history. The new `outline:*` commands and the `outline-item` menu are in the layout, and `outline.editing` is a feature `readOnly` turns off. The page number field gives focus back to the number in the same frame it closes.

- [#890](https://github.com/embedpdf/embed-pdf-viewer/pull/890) by [@bobsingor](https://github.com/bobsingor) – Pages are organized in the thumbnails panel, where the user may change them (`pages` feature, `doc.pages.assemble`).
  - A click selects a page and goes to it; Ctrl/Cmd+click and Shift+click select more. Each page has a menu (its ⋯ button, a right-click or a long press) with rotate, insert a blank page or a PDF, duplicate, extract and delete. Dragging moves pages, with a line where they land; a PDF dropped between pages is inserted there instead of opening as a tab. The arrows, Shift, Space, Alt+arrows, Delete and Ctrl/Cmd+A work while the list has focus.
  - The panel's header inserts a blank page, rotates and deletes the selection, opens its menu, and has undo and redo: every page edit is a step of the history.
  - New commands: `page:rotate-clockwise`, `page:rotate-counterclockwise`, `page:delete`, `page:duplicate`, `page:insert-blank`, `page:insert-file` (`args: { position, files }`), `page:extract` (in `documents.download`, so `readOnly` keeps it), `page:select-all` and `menu:page`, with the `page` menu. New icons: `pageRotateClockwise`, `pageRotateCounterClockwise`, `filePlus`, `fileExport`. Their strings are in all 13 languages.
  - Downloads of the document, a stamp library, a signature and a signed revision share one way of saving a file.

- [#883](https://github.com/embedpdf/embed-pdf-viewer/pull/883) by [@bobsingor](https://github.com/bobsingor) – **Print** (`document:print`, `Ctrl`/`Cmd`+`P`) opens a Print dialog: every page, the current page or pages such as `1-3, 5`, and whether annotations print. Nothing is made while the user chooses: **Print** prepares the chosen pages, shows how far it is with a progress bar (Cancel stops it), and opens the browser's print dialog when they're ready. In Safari, which prints only from a tap, it says the pages are ready and prints from the next tap on **Print**. It says when the document allows only low-resolution printing. In every language the viewer ships.

### Patch Changes

- [#876](https://github.com/embedpdf/embed-pdf-viewer/pull/876) by [@bobsingor](https://github.com/bobsingor) – With a finger as the main way of pointing, the viewer's own fields (search, the page number, comments, signatures and the rest) write in 16 px text, so iOS Safari doesn't zoom the page in when one takes focus.

- [#872](https://github.com/embedpdf/embed-pdf-viewer/pull/872) by [@bobsingor](https://github.com/bobsingor) – Fix sheets on a phone: a menu or panel sheet slides straight up from the bottom of the viewer instead of landing too high and dropping into place, and the whole viewer stays dimmed behind it while it slides in or is dragged. Dragging a sheet's handle down fades the dimming with it, and the dimming returns when the sheet is let go at rest.

## 3.0.0-next.15

### Minor Changes

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `stamps.assetEngine` names the local engine that stamp libraries and signature marks open in: an engine, or a function that makes one on first use. Left out, they open in the viewer's own engine, which only works when that engine is local.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The form designer. The Form mode opens for filling in; its **Form design** button (`form:design`) switches design on: fields select, move, resize and delete, and the form design sidebar (`form-design`) opens. A field tool switches design on too, and pressing Form design again or leaving the Form mode ends it. The sidebar lists the document's fields by page, and a click selects one and scrolls to it; with a field selected it shows the field's settings and, for a radio group or a checkbox, its buttons with **Add a button** or **Add a box**, which adds one next in line and selects it. A field's look stays in the Style sidebar, now on the Form toolbar too, and its settings left it. Every word is in all 13 languages.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) –
  - The style panel shows a Field section for a selected form field: name, tooltip, required, read-only, and its type's own settings.
  - The Form tab places push buttons.
  - Deleting selected form fields is one change, as the form says: a field goes whole when every box of it is selected.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Undo and redo work: the toolbar buttons, `Mod+Z`, and `Shift+Mod+Z` or `Mod+Y` undo and redo what the user changed, even while it is still on its way. A text field keeps its own undo.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The style panel speaks the viewer's language: its property labels, the line endings, blend modes, fonts, alignments and border styles, the flags and what each does, a form field's settings, the link editor, the thumbnails' tooltips and the panel's own words read from the language packs, by the libraries' `labelKey`s (`annotation.style.*`, `annotation.flags.*`, `form.settings.*`). Every key is in all 13 packs; the new words are machine-written and marked for a native speaker's review, as the other packs' are. The line-ending and border pickers name their options for screen readers. Readers of Traditional Chinese see English rather than Simplified Chinese, and the Go to Page dialog reads "Page [3] of 8" again (it split the sentence at every character).

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – Ctrl/Cmd+F is Find (`search:find`, with a search panel in the layout): it opens search with the cursor in its field and the text selected, and never closes it. It works from any text field in the viewer, the search field among them, so pressing it again selects the search text instead of opening the browser's find. The Search button puts the cursor in the field too (`panel:search` opens asking for focus), and an overlay or a sheet no longer takes focus from a field that took it as the panel opened. "Find" is in every language pack.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `layout` replaces `chrome`: a layout, or `(layout, env) => layout`, which gets the default layout and the viewer's env (`size`, `width`, `touch`, `dir`, measured on the viewer) and runs again when the env changes. `defaultLayout` replaces `defaultChrome`. A bar with a new `mode` adds its tab and its `mode:<id>` command; a bar with nothing visible draws nothing, a mode whose bars show nothing has no tab (an open one falls back to View), and a menu section, or a menu button, with nothing visible is gone. Menu sections show their titles. A layout that names an id the viewer doesn't have logs a warning with the closest id that exists.

  The built-in commands use the documented ids: `tool:<name>` for every tool (`tool:highlight`, `tool:square`, `tool:text-field`, `tool:redact`, `tool:distance`…), `view:rotate-clockwise`, `view:single-page`, `view:two-pages`, `view:cover-page`, `view:scroll-vertical`, `view:fullscreen`, `menu:document`, `menu:view`, `menu:zoom`, `panel:thumbnails`, `panel:comments` and `panel:style`. The view menu is `view`, the zoom field is the custom item `zoom`, and the groups and strip bars take the documented ids (`view`, `choices`, `signatures`, `actions`, `danger`, `selection`, `annotation`). Each command belongs to its feature (`annotations.highlight`, `shapes`, `forms.building`, `documents.print`…) and says what the scope must allow with `requires`, so a user without a permission doesn't see its tools; under `notAllowed: 'disable'` their tooltip says why. A shortcut whose command is turned off or not allowed, and Ctrl/Cmd+C on text the user may not copy, show a short notice instead of reaching the browser.

  `FullViewer` takes `disable` (features and single command ids in one list, replacing `disabledCategories`), `readOnly` (`true` or `{ except }`, on top of `disable`, only the interface), `scope` and `identity` (passed to the headless `<Viewer>`, so documents opened after a change use them) and `notAllowed`. `theme`, `locale`, `disable` and `readOnly` follow their props on a running viewer: the mode, the language and the commands' disabled settings change in place, and a `'system'` theme switches when the operating system's does. An explicit `locale` shows the closest language the viewer has (`'es-MX'` shows Spanish), else English.

  The viewer handle is now `Viewer`, made by `createViewer(kernel, plugins)`: `get(name)` and `tryGet(name)` take a plugin's name (`VIEWER_PLUGINS` lists them, `ViewerPlugins` types them) or its token, `documents` and `commands` are the two capabilities, and `watch` and `forDocument` stay. `on()`, `execute()`, `resolve()` and `watchCommand()` are removed, with `createViewerHandle`, `ViewerHandle` and `ScopedViewerHandle` (now `ScopedViewer`). `useTheme()` gives the mode only.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The viewer draws a bar in every place the layout gives it. Bars at `start` and `end` are vertical toolbars along the left and right edges, several per edge stacked from the outside in, and they swap sides in a right-to-left language: the viewer's root now carries its language's `dir`, while the pages keep their own layout. A docked panel sits inside the edge bars, beside the pages, and the top and bottom bars run the full width. Bars placed `{ float: … }` float over the pages in any of the eight positions, as a pill with a shadow, 20 px in from the edges so they clear the scrollbars, under the bars over a selection and under menus and dialogs. Each bar tells the menus that open from it which edge it is on.

  The page number is the `pager` bar's `{ custom: 'page-number' }` item, floating at the bottom of the pages as before, and it now goes to a page: press the number, type a page and press Enter (Escape keeps the page). The `PageControls` overlay is gone. `{ custom: 'zoom' }` draws the zoom field unless its variant is `'button'`, and a vertical bar draws its button.

  The document tabs show only while more than one document is open, unless the layout says otherwise with `tabs('always')` or `tabs('never')`.

  Menus open the right way and work from the keyboard. A menu opens away from the edge its bar sits on (below a top bar, above a bottom bar, beside a side bar, toward the middle from a floating bar), on the other side when there's no room, and moves to stay on screen. Menus open in the browser's top layer, so no bar, panel or the viewer's own box clips them, and a press anywhere outside closes them. The "More" menu and a folded group's menu open the same way, and a group with `collapse: 'menu'` draws as a menu button. A menu named by buttons in two bars opens only at the one pressed (at the first one drawn when code opens it), and a menu command in the bar over a selection opens its menu below that bar, away from the selection.

  Arrow keys, Home and End move through a menu, typing jumps to the item that starts with it, Enter and Space pick, and Escape closes the menu and gives focus back to its button, which says it's expanded. Rows are menu items to a screen reader, section titles name their groups, and the current choice is marked like an active toolbar button, in the accent color, never like the row the keyboard is on (`menuitemradio` / `menuitemcheckbox` with `aria-checked`; an outline with forced colors). A row whose command opens a menu opens it beside it, with a click or the arrow key toward it, and the arrow back closes it. Each row shows its command's shortcut, and a row that can't run says why in its tooltip.

  The `style` and `history` groups of the default mode bars are dependent: a mode bar left with only style, undo and redo shows nothing, and its tab goes. A read-only viewer shows no mode tabs, and turning off stamps, attachments and signatures removes the Insert tab. `onReady` and `onDocumentChange` are part of the customization: `onReady` gets the `viewer` once it's live, and `onDocumentChange` gets the active document's id whenever it changes, the first document included, and `null` once the last one closes. They replace `FullViewer`'s `onViewer`.

  What a turned-off feature made stays in the document, frozen: under `readOnly`, or with a feature in `disable`, its annotations can be selected and read but not moved, resized, restyled or deleted, and form fields take no input while filling is off; both follow the props live. A View only label (`{ custom: 'view-only' }`, in the main bar) shows while nothing can change the document, or the scope allows no change. The comments panel only reads while comment writing is off: no reply box, status, edit or delete.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – Panels come from the layout. The default layout lists every built-in panel by its id (`thumbnails`, `outline`, `attachments`, `search`, `comments`, `style`, `stamps`, `signatures`, `redaction`, `measurement`) with its side, title (`titleKey`) and icon, and the viewer draws the open ones from it: `layout.panel('thumbnails', { side: 'end' })` moves a panel, `layout.addPanel(id, panel)` adds your own and `layout.removePanel(id)` takes one out with its button. Every panel gets a `panel:<id>` command that opens and closes it, labeled and drawn by the panel's title and icon, so a panel you add has its button without a command of your own; the built-in ones go with their feature (`disable: ['thumbnails']`), and `defaultCommands` no longer lists them. The panels' surfaces use the same ids (`thumbnails`, `comments`, `style`).

  One panel shows per side, both sides at once: opening a panel closes the one open on its side, however it was opened, and the header of an open panel switches between the panels on its side. A panel whose button goes while it's open (its feature turned off with `disable` or `readOnly`, live) closes. Each document keeps its own open panels, so switching tabs brings them back. Every panel opens in the viewer's panel frame, which names it after its title for assistive technology, and its body is the slot `panel:<id>`: the built-in content is the slot's fallback, and a panel of your own shows what you put in its slot, or nothing. In a sheet or an overlay, picking a page in the thumbnails closes it. The thumbnails wrap into as many columns as the panel's width fits (one at the default width); they're a second Stage, which `viewer.get('thumbnails')` finds and `plugins.thumbnails` gives its settings (`zoom: { pageWidth: 110 }`, `columns: 1`). The tools that open a panel (the stamp and signature tools, the comment and style buttons over a selected annotation) open it through its `panel:<id>` command.

  The outline and attachments panels have no button yet: there is nothing for them to show.

  Panels open in a frame (`PanelFrame`) that decides how: what the panel's `present` says for the viewer's size, else docked beside the pages when it's wide, over the pages' edge at medium widths and as a sheet from the bottom on a phone. The frame draws the panel's header (its title, or a switcher in its place, and a close button). A docked panel's inner edge drags it wider or narrower within the panel's `width` (288 px to start, from 200 px to 640 px, never more than half the viewer), and takes the arrow keys, Home and End when it has focus, unless the panel isn't `resizable`; the viewer keeps the width per panel while it runs, from one document to the next, and tells the app each width the user gives it (`onPanelResize` with `{ id, width }`, once a drag ends and on each key; `PanelResizeEvent`). An overlay dims only the pages and closes on a click on them: the bars around the pages keep working while it's open. A sheet slides up over the pages, its handle drags it between half the viewer and nearly all of it or down to close, a flick moves it a whole step, and a tap above it closes it. A panel that holds a list, the thumbnails or the search results, closes from a sheet or an overlay once something in it is picked (`useCloseOnPick`).

  On a phone every menu opens as a sheet from the bottom of the viewer instead of beside its button, and a submenu slides in over the menu it opened from, with a Back row; the arrow keys open and leave it as beside a row. The floating bar with the page number hides while the pages scroll on a phone and comes back once they stop. When the main pointer is a finger, every bar button, document tab, panel header button and menu row is at least 44 px tall, from the viewer's own env, not a media query. Where the viewer reaches the edge of the screen, as in full screen or as a phone app's whole page, it and its sheets keep clear of the notch, the rounded corners and the home bar.

  Sheets and dialogs hold the keyboard: they take focus when they open, keep Tab inside, close on Escape and give focus back to the button that opened them. An overlay takes focus, closes on Escape and gives focus back the same way, but Tab moves on from it to the rest of the viewer: it's a dialog that isn't modal. A docked panel is a region named by its title and never takes focus. The redaction, sign, signature and calibration dialogs open centered over the viewer in the browser's top layer, above a sheet or panel they open from, and Escape cancels them unless they're busy.

  Your own components get the viewer's places by name: a toolbar item is the slot `item:<id>` (it was the bare id), and the regions are `header`, `footer` (new, below everything), `tabs` and `empty` (new, over the pages while no document is open). A slotted toolbar item is measured where it renders, told where it sits as `data-orientation`, `data-edge` (`top`, `bottom`, `start`, `end`, `float` or `selection`), `data-variant` and `data-size`, kept live as its bar moves or the viewer resizes, and its first control is a stop of the toolbar's arrow keys. The viewer draws its own components placed in the page (`<epdf-button>`, `<epdf-menu>`) with its toolbar button and its menus. The zoom field is one Tab stop: its buttons are on the toolbar's arrow keys.

  `plugins` in the viewer's config: a built-in plugin's settings by its name (`stage: { spread: 'odd' }`), merged over the viewer's own, and a plugin of your own as its definition (`analytics: analyticsPlugin()`), which `viewer.get('analytics')` then finds. A name the viewer doesn't know is left out with a warning naming the closest plugin. Settings the viewer's own keys also set only take away: the annotation plugin's `editable` and the form plugin's `fillable` keep only what both they and `disable`/`readOnly` allow, and the commands plugin's `disabledCategories` and `disabledCommands` add to theirs. The engine's fonts come from the delivery's `engine.fonts` (`fonts` on `FullViewer`; `annotations.fonts` is gone): each is read once, registered on a local engine, mounted for the live editor and offered in the style panel, with its family name as its label.

  A `viewer` is done once the viewer it reaches unmounts or mounts again: `createViewer()` returns it with a `dispose()`, after which the listeners and registrations made through it stop, reads and `get()` throw `instance-closed`, and every other call rejects with it. `RenderToken`, `LinkToken`, `PageEditToken` and `ActionsToken` are exported with the other tokens.

  Opening a file is one command, `document:open` (the `documents.open` feature, `Ctrl`/`Cmd`+`O`): **Open** is the first row of the document menu and asks for a PDF, and a PDF dropped on the pages opens too, each as a new tab named after the file. A drop target shows while a PDF is dragged over the pages; other files, dragged text and annotations are left to the page. The command is there only while the engine opens files (`documents.canOpenFiles()`), so a viewer on the cloud engine never offers it and its `Ctrl`/`Cmd`+`O` stays the browser's, and `disable: ['documents.open']` turns off the row, the key and drops together. The tab strip's "+" button and `TabBar`'s `allowOpenFile` prop are gone.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – Commands and shortcuts, as Buttons & commands describes them:
  - A command in `commands` shows its own `label`, and its functions get `get`, which takes a plugin's name (`get('selection')`) or its token, the `viewer` (the one `onReady` gets) and the `documentId`. `CommandDef` and `CommandContext` are the viewer's own types for them.
  - A command with a built-in id merges over the built-in command: what it leaves out stays, so `{ id: 'document:download', run }` keeps Download's label, icon, shortcut and checks. That holds for the `panel:<id>` and `mode:<id>` commands the layout brings too.
  - A shortcut of yours takes its keys from every built-in command that has them, so the key runs your command and the built-in one's tooltip no longer shows it.
  - Keyboard shortcuts reach a viewer only while focus is inside it, or in one of your components slotted into it, so two viewers on a page never both take a key and the page keeps its own keys everywhere else. A press on the pages puts focus inside the viewer.
  - `?` opens a sheet with every shortcut, in groups, in the viewer's language (`help:shortcuts`). Ctrl/Cmd+F opens the search panel, Ctrl/Cmd+O opens a file, Ctrl/Cmd+S downloads, and Delete or Backspace removes the selected annotations.
  - New built-in commands: `page:next`, `page:previous`, `page:first`, `page:last` and `page:go-to` (with `args: { page }`, else a Go to Page dialog), `selection:highlight`, `selection:underline` and `selection:strikeout` (in the bar over selected text), and `redaction:apply` (which asks first). A tool of yours in `plugins.annotation.tools` gets its `tool:<id>` command, labelled and drawn from its `meta` or the tool it extends.
  - The built-in commands ask the plugins' `can*` checks whether the session may run them, instead of naming scope permissions.
  - An icon in `icons` is a path, a list of paths, or `{ paths, fill: true }` to fill them; one with a built-in icon's name replaces it everywhere, the armed tool's cursor included. `IconName` names the viewer's own icons.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – A document that couldn't be opened says why, on its pane and on its tab's warning sign: the file wasn't found, the user has no access, it isn't a PDF or is damaged, or this viewer can't open that kind of document. **Try again** next to Close opens it again in the same tab.

  Changes that would be lost are asked about first: closing a tab whose document has changes that weren't downloaded asks before it closes, and leaving the page asks while any document has them. What the app's own code closes doesn't ask.

  The tabs' labels (Close, Loading, an unnamed document) are translated.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – Features, as All features, Annotations and Forms & signatures describe them:
  - The settings only the viewer has sit next to their plugin's, in `plugins`: `plugins.stamp.standard` (`true`, the standard stamps from your own build; a URL with `{locale}`; or `false` for none), `plugins.stamp.quick` (stamps shown in the Insert toolbar as `library:name`, `standard` for the standard stamps: `['standard:Approved']`) and `plugins.stamp.sidebar`; `plugins.signature.kinds`, `plugins.signature.fonts` and `plugins.signature.libraries`. The `stamps` and `signatures` keys are gone: `key`, `mode`, `trust` and `allowCertify` are the signature plugin's own settings in `plugins.signature`, and `assetEngine` the stamp plugin's in `plugins.stamp`. `ViewerStampSettings`, `ViewerSignatureSettings` and `SignatureFont` replace `StampsCustomization` and `SignaturesCustomization`.
  - Typed signatures offer three handwriting fonts by default, Allura, Great Vibes and Caveat, each read the first time the signature maker's Type tab opens on it and embedded in the PDF a typed mark goes into. A `plugins.signature.fonts` list replaces them; a font there is a `url` or its `data`. Helvetica and Times are no longer offered for typed marks.
  - A feature's interface isn't part of the first load: the search, comments, style, stamps, signatures, redaction and measurement panels, the signature maker, sign dialog and inspector, the redaction confirmation, the calibration dialog and the link editor are chunks of their own. Once a document shows and the browser is idle, the viewer fetches them in the background, so they still open at once; one opened before that loads right then.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The viewer speaks thirteen languages: English, German, French, Spanish, Italian, Dutch, Portuguese (Brazil), Polish, Japanese, Chinese (Simplified, `zh-CN`), Korean, Arabic and Hebrew. English is in every build; each other language is a chunk of its own that loads the first time the viewer shows it. The eleven languages besides English and Spanish are machine-translated in the terms Adobe Acrobat uses in each language, and are waiting for a native speaker's review. Spanish now calls redaction "Censurar", as Acrobat does.

  In Arabic and Hebrew the viewer reads right to left: the bars mirror, `start` and `end` swap sides, and the zoom field, the search panel, menus and panels lay out from the right. A language you add through `strings` reads right to left when its code says so (`fa`, `ur`, `ku-Arab`), and is named in itself (`sv` is "svenska") where the browser knows the language. A `strings` code matches the viewer's own languages in any case (`zh-cn` is `zh-CN`).

  A built-in button's label has its command's id as its key in `strings`, per language: `strings: { de: { 'document:download': 'Kopie speichern' } }` relabels that one button in German, and a language with no string for the id keeps its own label. The zoom field's buttons take their commands' labels, and the search panel's previous and next buttons are translated.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The viewer's look is the public `--epdf-*` variables: `--epdf-accent`, `--epdf-background`, `--epdf-surface`, `--epdf-surface-raised`, `--epdf-text`, `--epdf-text-muted`, `--epdf-border`, `--epdf-hover`, `--epdf-canvas`, `--epdf-radius` and `--epdf-font`. The stylesheet declares each on the viewer's root with a default for light and for dark, and mixes every other shade from them, so the chrome's hover, pressed, tinted and secondary colors and its corners follow them. A value the page sets on the viewer or around it wins over the config and the defaults, and your own components in the viewer can use every one. The chrome's own `--ep-*` variables are gone.

  `theme` takes `accent` next to `preference`, `tokens` and `dark`, and `tokens` and `dark` take the token names above (`THEME_TOKENS`, typed as `ThemeTokens`); another name warns and is ignored. `themeTokenCss()` turns a theme into the CSS a delivery applies on the viewer's root, in place of `themeTokenProperty()`.

  Every bar is the `toolbar` part: the bars along the edges, a floating bar's pill and the bars over selected text and a selected annotation. Every button in a bar is `toolbar-button` (with `toolbar-button-active` while it's pressed or its menu is open): the zoom field's buttons, "More", a folded group's button and the bars over a selection's buttons too. The chevron the mode tabs fold behind is a `mode-tab`, `mode-tab-active` while the open mode is behind it.

  The bar over selected text and the bar over a selected annotation sit above it, and below it when there's no room above; on a touch screen the text's bar keeps clear of the selection handles. A menu from either opens on the side the bar sits, away from the selection.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The viewer has the metadata plugin: `viewer.get('metadata')` is the document's title, author and custom fields, read the first time something asks (`await viewer.get('metadata').ensureLoaded()`, or `useMetadataState()` in your components), never as a document opens.

### Patch Changes

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The viewer uses the annotation plugin's nouns and hooks: the style panel and the flags read `useAnnotationProperties()`, the comments panel asks a check per verb, and the menus come from `@embedpdf/react/annotation`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The inert placeholder `signature` tool is removed; the signature button opens the signatures panel.

  Annotation editors, tool defaults, sidebars, and page controls use the engine's updated kind-specific annotation fields and page-space geometry. Forms, search, and signature controls follow the revised document API.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The light and dark themes set EmbedPDF's theming variables (`--epdf-accent`, `--epdf-scrollbar-thumb`, `--epdf-toolbar-*`), and the chrome's accent is `--epdf-accent`, with its hover, pressed and tinted shades mixed from it: one variable themes the pages and the chrome. The theme token `accent` sets `--epdf-accent`.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – Follows the documents, interaction and stage contracts (`documents.save`, `getActiveToolId`, `getCurrentPage`, `revealIndex`, `rotateViewBy`, `getSettings`); page controls count pages from the page registry. Annotation UI reads the page-space records (`listSelected`, `raw` for engine-only fields), the comments panel uses the renamed comment verbs and `useAnnotationStatus`. Widget deletion resolves fields through `getFieldForWidget` and deletes by ref; the signature inspector reads the fill feed through `FormHostToken`. Stamp and signature panels use the renamed stamp verbs; library export is asynchronous. `ViewerHandle` gains `on(event, listener)` over the document lifecycle events (`opened`, `openFailed`, `locked`, `closed`, `activeChanged`, `pagesChanged`).

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Follows the documents capability: the download command calls `documents.download()`, which runs the document's save actions itself, the download and print commands read `canDownload()` and `canPrint()`, and the tab bar and document panes read `useDocumentsState()`. `DocumentInfo` is exported (was `DocInfo`).

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The viewer paints form fields at rest again: the page picture leaves out only what the annotation and form layers paint. The sign dialog offers signing and drawing per field.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The signature inspector anchors at the signature widget's row in the form.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The viewer fills forms through `<FormLayer>` above its `<AnnotationLayer>`, and its signature panel and inspector read `useSignatureState()`; the inspector anchors at the signed field's own box.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – Toolbar menus and the style panel's dropdowns also close on a press on the page around the viewer. The page's `--epdf-accent`, `--epdf-scrollbar-thumb` and `--epdf-toolbar-*` win over the chrome's defaults in light and in dark, whether set on the viewer or on an element around it; with none set, the chrome's defaults also reach the parts drawn on the pages, so both agree.

  The viewer handle carries the viewer's kernel for the framework wrappers, under a registered symbol. It is not part of the handle's API.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Reads the active tool with `useInteractionState()` and the open menus with `useShellState()`, replacing the removed `useTool()` and `useMenus()`.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – Ctrl/Cmd+C and Edit → Copy reach a viewer only while focus is inside it, like its other shortcuts: with two viewers on a page only the one focus is in copies its selected text, and the page keeps its own copying everywhere else.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Fix the Measure scale panel freezing the viewer when opened.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – Commands, the link editor, the signature inspector and the measurement panel address pages by `PageRef`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A document's scripts ask who the user is and get the document's user, from the viewer's identity or the token, instead of a fixed name.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The search panel reads its matches with `useSearchHits()` and the active match from `useSearchState().activeHitIndex`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The stamps, signatures, measurement and redaction panels read the plugins' state hooks (`useStampState`, `useMeasurementState`, `useRedactionState`) and arm stamps with `useStamp().armAsset()`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The square, circle, line and arrow tools show their ghost.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The thumbnail rail registers its view with `interaction: false` and `zoomGestures: false`, and the page controls read the Stage's state hook. Spread and scroll commands change the Stage through `updateSettings()`, and "Go to link" follows the link through `activate()`, which opens a website itself.

## 3.0.0-next.14

### Minor Changes

- [#827](https://github.com/embedpdf/embed-pdf-viewer/pull/827) by [@bobsingor](https://github.com/bobsingor) – Add a Measure toolbar with distance drawing, a scale sidebar, and known-length calibration controls. Support Escape to cancel an unfinished drawing, with English and Spanish labels.

  Use distinct calibration and scale-setting icons that inherit the viewer's theme and active-state colors.

  Add Perimeter and Area tools, dynamic stroke-colored measurement icons across toolbar and cursor, separate area-unit controls, selected area/perimeter readouts, and a reset-label-position action.

## 3.0.0-next.13

### Minor Changes

- [#817](https://github.com/embedpdf/embed-pdf-viewer/pull/817) by [@bobsingor](https://github.com/bobsingor) – Add bold, italic, and underline controls to the FreeText style panel while preserving the active text selection.

  Support `annotations.fonts` for additional font choices. Fonts are fetched, registered with the engine, and mounted for the live editor before appearing in the picker, so editing and PDF output use the same font bytes.

- [#812](https://github.com/embedpdf/embed-pdf-viewer/pull/812) by [@bobsingor](https://github.com/bobsingor) – Add signature and initials libraries with drawn, typed, and imported artwork, plus signature-field authoring, signing dialogs, and visual-only filling. Configure signers, trust anchors, certification options, and signing modes.

  Add signature inspection with validation details, signed revision downloads, and notices when pending edits would invalidate a signature. Support filtering the stamps sidebar by library kind and showing quick-access stamps in the toolbar.

## 3.0.0-next.12

### Minor Changes

- [#803](https://github.com/embedpdf/embed-pdf-viewer/pull/803) by [@bobsingor](https://github.com/bobsingor) – The Insert tab's Stamp action now opens the stamps sidebar instead of a click-then-pick file dialog; the Image action handles arbitrary PNG and JPEG insertion. The sidebar is now the classic picker over real libraries. Its built-in library comes from `@embedpdf/default-stamps` — the standard rubber stamps as one Acrobat-compatible PDF per locale — loaded on the panel's first open (never at boot), in the locale negotiated from the viewer's language and the browser's, and swapped when the viewer's locale changes; the canvas-drawn placeholder set is gone. The panel gets a library dropdown ("All stamps" plus one entry per library, shown once there are two), a two-column thumbnail grid with the label as tooltip, a hover `×` that removes a stamp from a user library, and per-library export as PDF and remove. Custom libraries persist in IndexedDB across reloads.

  "Make stamp" joins the annotation selection strip: with one or more annotations selected on a page, it turns their appearances into a vector stamp in a "My stamps" library and opens the panel on it. Widgets and pending redaction marks are excluded.

  New `stamps` option on the viewer customization: `stamps: { defaultLibrary: false }` ships no built-in library and makes no request (air-gapped); `stamps: { defaultLibrary: 'https://your.cdn/{locale}/stamps.pdf' }` self-hosts a copy of `@embedpdf/default-stamps`. The default is the copy that ships with the viewer, loaded as a lazy chunk of your own build; nothing is ever fetched from a third party. English and Spanish strings updated.

## 3.0.0-next.11

### Patch Changes

- [#793](https://github.com/embedpdf/embed-pdf-viewer/pull/793) by [@bobsingor](https://github.com/bobsingor) – The viewer wires the action engine in: `actionsPlugin()` joins the plugin set and the Shell installs the default URI/Print UI adapter.

- [#793](https://github.com/embedpdf/embed-pdf-viewer/pull/793) by [@bobsingor](https://github.com/bobsingor) – The chrome save/print commands become the Phase-4 verb owners: `document:download` runs WS → serialize → DS as ONE queued operation (the WillSave mutations are IN the downloaded bytes; two rapid saves can never interleave) and `document:print` runs WP → `window.print()` → DP under the reentrancy latch — both degrading to today's behavior when the actions plugin is absent.

- [#793](https://github.com/embedpdf/embed-pdf-viewer/pull/793) by [@bobsingor](https://github.com/bobsingor) – Scripting migrates to `actionsPlugin({ javascript: { enabled: true } })` with a bare `formPlugin()`; the Shell's form scripting provider hook is gone — `useActionsUiAdapter` carries everything.

## 3.0.0-next.10

### Minor Changes

- [#788](https://github.com/embedpdf/embed-pdf-viewer/pull/788) by [@bobsingor](https://github.com/bobsingor) – Add a comments and review sidebar with loading, retry, and navigation states,
  plus an anchored editor for annotation links. Commands and controls now
  reflect document and per-record permissions, with updated locale strings for
  the new states.

## 3.0.0-next.9

## 3.0.0-next.8

## 3.0.0-next.7

### Minor Changes

- [#775](https://github.com/embedpdf/embed-pdf-viewer/pull/775) by [@bobsingor](https://github.com/bobsingor) – Enable draggable touch selection handles and register vibration feedback by default when the platform supports it.

## 3.0.0-next.6

### Patch Changes

- [#768](https://github.com/embedpdf/embed-pdf-viewer/pull/768) by [@bobsingor](https://github.com/bobsingor) – Adopt the unified `RenderLayer` page composition so the full viewer gets policy-driven deep-zoom tiling without mounting a separate tile layer. Base and sharp tile pixels now follow one rendering lifecycle through zoom, pan, annotation, and page-view surfaces.

## 3.0.0-next.5

### Minor Changes

- [#759](https://github.com/embedpdf/embed-pdf-viewer/pull/759) by [@bobsingor](https://github.com/bobsingor) – Add a floating text-selection strip with permission-aware Copy, native keyboard clipboard wiring, localized labels, and shared contextual-strip rendering. A successful menu copy clears the unchanged selection so both its highlight and menu dismiss, while failed or superseded copies preserve the current selection.

## 3.0.0-next.4

## 3.0.0-next.3

## 3.0.0-next.2

## 3.0.0-next.1

## 3.0.0-next.0

### Major Changes

- [#711](https://github.com/embedpdf/embed-pdf-viewer/pull/711) by [@bobsingor](https://github.com/bobsingor) – Introduces the shared implementation package for the full viewer interface. It contains the measured toolbar, menus, panels, responsive layout, and default feature composition consumed by the distributable viewer packages.
