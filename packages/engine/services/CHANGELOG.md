# @embedpdf/engine-services

## 3.12.0

### Patch Changes

- [#1336](https://github.com/embedpdf/embed-pdf-viewer/pull/1336) by [@bobsingor](https://github.com/bobsingor) – `signatures.prepare()` and `sign()` refuse a signing that would sign a second field too, with `SignatureRefused` and the name of that field.

  A field in a file can refer to an object the file doesn't have. When the new signature was written as that object, the field that referred to it was signed as well.

- [#1340](https://github.com/embedpdf/embed-pdf-viewer/pull/1340) by [@bobsingor](https://github.com/bobsingor) – An object that an app writes again as it was no longer changes what `analyze()` says about a signature.
  - **Another font on the page.** When an update gave the page's text another font, and also wrote the list of fonts that the page shares with the form again as it was, the change was missed: it read `permitted` or `unchanged`. It reads `forbidden`, as it does without the list. A font decides which characters a reader sees.
  - **A comment and its popup.** A comment that was edited, with its popup written again as it was, reads `permitted`. It read `forbidden`.
  - **Changed, then restored.** `later.undoneObjectNumbers` lists only objects that hold the signed value again after an update that changed the document. It also listed objects that an app wrote again as they were, and `modifications.undone` was set for them. It is empty when something else is still changed.

## 3.11.0

## 3.10.0

### Minor Changes

- [#1285](https://github.com/embedpdf/embed-pdf-viewer/pull/1285) by [@bobsingor](https://github.com/bobsingor) – Preparing a signature with no `field` makes one that shows nowhere, on the signing candidate, as preparing a document timestamp does.

  The field made gets the first free name, up to `Signature1000` or `Timestamp1000`. A document timestamp stopped at `Timestamp64`.

  Signing a field an earlier signature locked says so: `SignatureRefused` now names the signature that locked it, and `details.lockedBy` has its index and what covers the field, in the shape of `FormField.lockedBy`. A lock on every field, or on all but a few, also covers a field the engine would make.

### Patch Changes

- [#1289](https://github.com/embedpdf/embed-pdf-viewer/pull/1289) by [@bobsingor](https://github.com/bobsingor) – The field the engine makes for a seal, a certification or a document timestamp is one object with its widget, as pyHanko and DSS write it. On a certified document, a validator that looks for the signature on the page's annotation now finds it: DSS warned that the document had changes its certification doesn't allow.

## 3.9.0

### Patch Changes

- [#1282](https://github.com/embedpdf/embed-pdf-viewer/pull/1282) by [@bobsingor](https://github.com/bobsingor) – Read the revision that added a document timestamp when verifying changes after a later validation data update.

- [#1261](https://github.com/embedpdf/embed-pdf-viewer/pull/1261) by [@bobsingor](https://github.com/bobsingor) – Speed up remote annotation updates on pages with many comments. Individual edits and edits applied together can read the annotation being updated without repeatedly reading the whole page.

- [#1280](https://github.com/embedpdf/embed-pdf-viewer/pull/1280) by [@bobsingor](https://github.com/bobsingor) – Reading or writing a document's security store now fails with `PayloadTooLarge` if it holds or would hold more than 2,000 certificates, OCSP responses or CRLs of any one kind. Reads return no partial data. Writes count only new entries and refuse the whole batch before making changes if any kind would exceed the limit.

## 3.8.0

### Patch Changes

- [#1251](https://github.com/embedpdf/embed-pdf-viewer/pull/1251) by [@bobsingor](https://github.com/bobsingor) – Keep attachments available when a thread is deleted and restored, even if its replies span several transfers. Hidden replies and confirmed files no longer fill the queue for pending edits.

  Checked replies count shared files once per writer. A writer who fills their file allowance can still receive another writer's replies.

  After an offline restart, a refused delete restores the thread and its replies together in the page stack. Deleting overlapping annotations in reverse order also preserves their stacking when the server refuses the deletion.

## 3.7.0

### Minor Changes

- [#1217](https://github.com/embedpdf/embed-pdf-viewer/pull/1217) by [@bobsingor](https://github.com/bobsingor) – Track annotation synchronization in the worker only for documents opened with sync enabled. The worker keeps one committed record per changed key and rolls back an edit if collecting its records fails. Untracked documents skip sync key scans. Tracked documents read original keys lazily, reuse simple write results and build snapshots without listing the page again.

  In server order the worker queues local submissions in the same transaction as the PDF edit. It restores refused deletions at their original object numbers and positions so earlier edits remain undoable. Restoring a refused attachment replacement preserves the confirmed file’s creation and modification dates. It retains resources by hash and rejects structural writes and signing while submissions are outstanding. Reading or confirming a single ordinary annotation avoids scanning unrelated annotations on the page.

  The worker reads visible resources from the PDF on demand and retains shared bytes for waiting replies across transfers. It skips outgoing record transfers when no listener is present. Structural edits retire the old records on commit. While exchange is paused, the worker maintains key lookups from edit results without reading the full page for sync. Completing a signature starts over on the signed bytes.

  Undo and redo skip an annotation already recreated by sync and preserve the link between a popup and its note. Editing a note's open flag through its popup attributes the edit to the opener. Undo reports the restored note.

- [#1239](https://github.com/embedpdf/embed-pdf-viewer/pull/1239) by [@bobsingor](https://github.com/bobsingor) – Apply annotation sync records inside the worker transaction with the supplied author’s scope and the document’s restrictions. Checked imports verify resource hashes before writing. Both trusted and checked imports reject malformed replies before they can wait for a parent and block its arrival. Generated annotation names and sync keys honor the session’s optional prefix.

  Undo and redo now ignore the last editor when comparing annotation values and PDF dictionaries. Restoring an annotation keeps its saved metadata, including the original date and editor. Undoing a popup deletion or move restores the relationship without overwriting the parent’s last editor.

  Creating a popup that opens or closes an existing note checks permission to edit that note and credits the change to the popup’s creator. The note keeps its original owner and group.

### Patch Changes

- [#1233](https://github.com/embedpdf/embed-pdf-viewer/pull/1233) by [@bobsingor](https://github.com/bobsingor) – Keep annotation snapshots and waiting replies consistent with the records written to the document, including attribution, links and resource IDs. Single edits now update just the affected records and waiting links. Failed edits restore the prior records and shared resource counts.

- [#1244](https://github.com/embedpdf/embed-pdf-viewer/pull/1244) by [@bobsingor](https://github.com/bobsingor) – Restore server-ordered annotations and pending submissions on an authorized opening PDF or layer. The worker checks access after password unlock, validates saved rows and attachment bytes, and preserves submission IDs for retries. Each committed edit or answer returns its checkpoint changes. A rollback sends nothing.

- [#1243](https://github.com/embedpdf/embed-pdf-viewer/pull/1243) by [@bobsingor](https://github.com/bobsingor) – Retrying an edit with the same operation ID after a rollback now applies it once. Only committed changes count toward undo history.

## 3.6.0

## 3.5.0

### Minor Changes

- [#1163](https://github.com/embedpdf/embed-pdf-viewer/pull/1163) by [@bobsingor](https://github.com/bobsingor) – Read and write who fills a form field in as one assignment, a group, anyone or unassigned, and lock a field anyone fills in at the first signature after it holds a value, by one rule on the local and the cloud engine.
  - **Stored** in the field's `/EMBD_Metadata`: a group as `/GroupID`, as before, anyone as `/ForAnyone true`, unassigned as neither. A create and an update write it, and a copy, an export and an import keep it. An import completes the bundle first, as reading a file does: a row an earlier version wrote, without an assignment, is its group's, or unassigned. A `/ForAnyone` entry beside a group, or on a signature field, counts for nothing, and goes when an update leaves the field without a group.
  - **Writes.** A create and an update take `assignment` or the `groupId` shorthand, each from any assignment: a group id for that group, `null` for unassigned. Both in one write, or anyone on a signature field, fail with `InvalidArg`, and nothing is written.
  - **Filling in.** Every fill check, a reset's, a values import's and an undo's or redo's included, lets every user who may fill in some field fill in a field anyone fills in.
  - **Signing.** A signature without a `lock` of its own now also locks every field anyone fills in that holds a value at that signing (text that isn't empty, a checkbox or radio button that is on, a selected option), whoever filled it in, the sender included; the FieldMDP lock names them beside the rest of the signer's group. This holds for a signature field in no group too, which locked nothing before and still locks nothing when no such field holds a value. A field still empty stays open for the next signer. A signing that names its own `lock`, and a document timestamp, add none.
  - **A signature field's own lock.** A signature field that carries a `/Lock` of its own signs with that lock alone, when the signing names no `lock`: nothing is added to it, neither these fields nor the rest of its group. Before, a field in a group with a `/Lock` that didn't name exactly its group's fields refused to be signed (`SignatureRefused`), as the runtime refuses a lock other than the field's own.
  - **Undo.** An update's undo puts the assignment back whole, also when the update named only `groupId`, and only while it still holds what the update left: a field another update gave to someone since stays theirs, and the update's other properties still go back.
  - **Rights.** Anyone takes `fields:set-group:all`, a group `fields:set-group` for it, and unassigned form design alone, on a create, an update, a copy and an import that copies; the assignment a field already has takes none, and a restoring import keeps each field's under its own rights. `FormCopier` and `FormImporter` take an optional `assignmentOf`, which decides a field's whole assignment; `groupOf` becomes optional, and decides a group's or an unassigned field's only without it.

  A document in which no field is anyone's behaves as before.

- [#1168](https://github.com/embedpdf/embed-pdf-viewer/pull/1168) by [@bobsingor](https://github.com/bobsingor) – Every form field read says which signed signature locked it (`lockedBy`), from the same lookup a write refuses a locked field by, whether or not the field is marked read-only. The lookup is read once for each version of the document and doesn't depend on the policy: under `signedDocumentPolicy: 'permit'` a field still names its lock, while writes go through. `readFieldAt()` and `readFormFields()` take the lookup (`fieldLocksOf()`), `null` where none is known.

- [#1173](https://github.com/embedpdf/embed-pdf-viewer/pull/1173) by [@bobsingor](https://github.com/bobsingor) – Read and write a form field's placeholder, the author's text for the empty field, by one rule on the local and the cloud engine.
  - **Stored** in the field's `/EMBD_Metadata` as `/Placeholder`, beside `/Purpose`, as a PDF text string, so text in any language is kept as it was written. Never in the tooltip (`/TU`) or the default value (`/DV`). An entry that is no placeholder a write takes (another tool's, or one with space around it) reads as `null`, so every placeholder read can be written back.
  - **Writes.** A create and an update take `placeholder`, on every kind of field: a text sets it, `null` takes it away, and left out it stays. One that breaks the rule fails with `InvalidArg`, and nothing is written. It is form design (`doc.forms.modify`): a fill never writes it, and it is never the field's value.
  - **Changes.** An update's `expect` compares it, and an undo puts it back.
  - **Copies.** A copy, an export and an import keep it.
  - **Signatures.** As for every design write, a field an earlier signature locked refuses it with `ProtectedDocument`. On a field a signature covers and leaves open it is written, and the change analysis judges it as it judges a purpose: a change of the field's own entry after the signature.

- [#1190](https://github.com/embedpdf/embed-pdf-viewer/pull/1190) by [@bobsingor](https://github.com/bobsingor) – The engine applies the new change op `forms.repeat`: a form field shown at the same place on more pages, in one pass. The form is read once, every copy is written, and the field is read back once, so the work grows with the number of pages and not with its square. Its undo and its redo are one step each, as quick as the repeat: as boxes the new widgets leave their pages and the field's dictionary goes back, and only that dictionary is kept for the undo; as fields the new fields are deleted together, with the form read once. On the local engine 2,000 pages take about 0.3 s to add as boxes and 0.1 s to undo, and about 3 s each way as fields.
  - `FormMutator.addWidgets()` adds several widgets to a field as one write, and `addWidget()` is that with one widget. `FormMutator.deleteFields()` deletes several fields as one write.
  - A widget added to a checked checkbox now shows checked, and so does a button added to a radio group with `radiosInUnison` whose value is on. Before, a new checkbox or radio widget always started off, whatever the field held.
  - A copy of fields (`forms.copy`) and a design import no longer read each new field back as they make it: the fields are read once at the end. Copying 400 fields took about 1.1 s on the local engine and takes about 0.2 s.
  - **Undoing `addWidget()`** is now that same one step. Each new widget leaves its field's own list of widgets and its page's list of annotations, wherever the file keeps them: a field whose `/Kids` is an object of its own kept a reference to the deleted widget in the saved file, and a page whose `/Annots` is one kept the widget on the page, out of its field. A field stored as one object with its widget goes back where its split widget stands now, so a reorder since stays. Its redo answers `forms.addWidget` (it answered `forms.removeWidget`). It captures the field's dictionary only, not every widget the field has.
  - **An undo leaves what someone changed since:** a create's, a copy's, an import's or a repeat's field whose widget was moved or restyled since stays, and so does an `addWidget()` or repeat whose new widget was.
  - **A deleted field's undo, and a repeat's redo,** leave out a field whose name another field now sits under or above (`billing` beside `billing.name`); they checked the exact name only.

- [#1191](https://github.com/embedpdf/embed-pdf-viewer/pull/1191) by [@bobsingor](https://github.com/bobsingor) – `addWidget()` and `repeat()` add widgets to a checkbox or radio group whose values a list in the field names (`/Opt`, `hasValuesList`): the new widget's value goes in the list at its place, so it reads back the value it was given and goes on with that value. A value the group has takes that value's on-state, and a new value the lowest number the group's widgets don't use; a repeat keeps each source's. Their undo takes the entries back out of the list and their redo puts them back, and removing or deleting a widget takes its entry out, so the widgets after it keep their values. A checkbox or radio group is read with `hasValuesList`.

- [#1165](https://github.com/embedpdf/embed-pdf-viewer/pull/1165) by [@bobsingor](https://github.com/bobsingor) – A push button holds an image, and a mark in a signature field is stored once however many fields show it.
  - `forms.setButtonImage` puts an image (a PNG, a JPEG or a one-page PDF) in every widget of a push button as its icon (`/MK /I`) and draws each widget again from it, or takes it out. A widget's `layout` (`/MK /TP`) is read and written; a push button reads `hasImage`.
  - A push button reads `takesImage`, whether it is an image field, from its widgets' press: every widget's activation action or mouse-up action is Acrobat's import-icon script and nothing else. `forms.create` and `forms.update` write it: `true` writes that script as each widget's activation action and `false` takes it off where the press is exactly it, both without `doc.forms.script`, and `true` is refused while a widget's press runs another action. `forms.addWidget` gives an image field's new widget the script. An update's undo puts each press back as it was.
  - A mark drawn into a signature field, signed or not, is now a drawing the document holds once, as a stamp's picture is: the same picture in ten fields saves as one image, not ten. A file saved before reads as it did, and its marks are found again when the same picture is placed.
  - `forms.addWidget` on a push button that holds an image gives the new widget the same drawing as its icon; its `layout` is the placement's.
  - A copy with its values keeps a push button's image, a form export carries it as the widget's `image` resource (except for a field marked `noExport`), and an import places it.
  - A signing that names no lock locks a field anyone fills in once it holds an image, as it does one that holds text.

### Patch Changes

- [#1162](https://github.com/embedpdf/embed-pdf-viewer/pull/1162) by [@bobsingor](https://github.com/bobsingor) – Fill in a field, or draw a mark into a signature field and sign it, after another signature, and that signature now stays valid. A fill used to stamp who filled the field into its `/EMBD_Metadata`, and a mark recorded its fit on the widget: Acrobat and `analyze()` both read those changes as the document altered after signing. A fill now writes only the value and its drawing, and a widget reads as holding a mark from its drawing alone.

- [#1187](https://github.com/embedpdf/embed-pdf-viewer/pull/1187) by [@bobsingor](https://github.com/bobsingor) – The default lock of a signing asks `@embedpdf/engine-core`'s `fieldHoldsValue()` whether a field anyone fills in holds a value, where it had the rule of its own. It reads what it read, and locks what it locked.

## 3.4.0

### Minor Changes

- [#1157](https://github.com/embedpdf/embed-pdf-viewer/pull/1157) by [@bobsingor](https://github.com/bobsingor) – Read a page's text positions in batches. `PageGeometryReader` asks the runtime for up to 4,096 characters in one call with `EPDFText_GetPageGeometry`, where it made two calls and read 25 values for every character, and it no longer reads the cells of upright characters, which a run never carries. A page's geometry stays the same, and reading it takes about half the time on a page of text. The read of a very large page still stops at an abort, between two calls. Adds `appendGlyphRecords`, which decodes the runtime's records, and `EPDF_PAGE_CHAR_GEOMETRY_LAYOUT`.

  A stamp of the picture a signature field's mark shows places the drawing the document already has for that mark, where it added a second copy.

- [#1140](https://github.com/embedpdf/embed-pdf-viewer/pull/1140) by [@bobsingor](https://github.com/bobsingor) – Write a form field's group by one rule on the local and the cloud engine: a new field is in no group unless its draft names one, and `groupId: null` takes a field out of its group.

  **This changes what a create does.** A field created without a `groupId` used to go in the session's own group (`identity.groupId`). It is now in no group. Only a session whose identity has a group, and that creates a field without naming one, sees a difference. To keep the old result, name the group in the draft. Copies follow the same rule: `forms.copy`, and an import with `attribution: 'stamp'`, leave a field that was in no group in none, where it used to go in the caller's own group.
  - `groupId: null` in `forms.update` takes the field out of its group. It takes `doc.forms.modify` and no `fields:set-group` permission. Before, the local engine removed the group only for a session with `fields:set-group:all` and refused the others with `fields:set-group:group=null`, and the cloud engine refused the request.
  - Undo of an update puts a removed group back and takes an assigned one away. When the field was changed in between, undoing an assignment used to leave the field in the group.
  - An update's `expect: { groupId: null }` matches a field in no group.
  - The local engine refuses a `groupId` that is empty or longer than 256 characters with `InvalidArg`, as the cloud engine does. It used to write an empty one, which read back as no group.

- [#1147](https://github.com/embedpdf/embed-pdf-viewer/pull/1147) by [@bobsingor](https://github.com/bobsingor) – Read and write a form field's `purpose` and `format`, by one rule on the local and the cloud engine.
  - **`purpose`** is kept as `/Purpose` in the field's `/EMBD_Metadata`, beside its group. A create and an update write it, `null` in an update removes it, and an entry that is no purpose a write takes reads as none.
  - **`format`** on a text field and a dropdown is read from the field's format script (`/AA /F`), as Acrobat decides it: a date, a time, `other`, or `null` without a script. A create and an update write a date or a time as the two scripts Acrobat writes, `AFDate_FormatEx("pattern");` and `AFDate_KeystrokeEx("pattern");` for a date, `AFTime_FormatEx("pattern");` and `AFTime_Keystroke(n);` for a time, in place of the format and keystroke scripts the field had. `null` removes both; on a field with no format script it changes nothing, so a keystroke script on its own stays. The format a field already has changes nothing.
  - Both take `doc.forms.modify` alone. A pattern or a purpose that is none, a `format` on another kind of field, and a `format` beside `actions.format` or `actions.keystroke` are refused with `InvalidArg` before anything is written.
  - Undo puts both back, and an update's `expect` can name them. The undo of a format is the undo of the two scripts it wrote: after a later change to the field it puts back the scripts the field had, a number format's too, and it leaves the field as it is when someone wrote one of those scripts since.
  - The undo of a script write, a format's included, no longer puts back half of it. When the field was changed since and one of the scripts replaced actions no script write can make (a script that goes on to a GoTo), the scripts stay as the write left them and the item reports them skipped. It used to put the other scripts back, leave that one, and report an update. A copy and an import keep both; without `doc.forms.script` a date or a time format is written again from its pattern instead of being left out.

- [#1145](https://github.com/embedpdf/embed-pdf-viewer/pull/1145) by [@bobsingor](https://github.com/bobsingor) – Draw a PNG or a JPEG into a signature field, and take a mark out again. A mark was read as a PDF only, so an image failed with `the appearance PDF could not be opened`, for `forms.setSignatureAppearance` and for a signing's `appearance`. An image passed as its bytes is now drawn at its own size and fitted whole into the field's box, as a PDF mark is, upright in a turned field. It becomes a page the same way a stamp's image does. A mark passed as `{ pdf }` is read as a PDF only, as before.

  `forms.setSignatureAppearance` with no mark (`null`) takes out a mark that was drawn in without signing: the widget reads `hasMark: false` again, draws the field's box in its style, and its style can change. Undo brings the mark back. A widget with no mark is left as it is, and a signed field is refused as before.

### Patch Changes

- [#1102](https://github.com/embedpdf/embed-pdf-viewer/pull/1102) by [@bobsingor](https://github.com/bobsingor) – Let a signer whose signing is limited to a group add a document timestamp when they hold `doc.sign`. A document timestamp names no field, so it is the document's to sign, but it was checked as a field in no group: with any `fields:sign` permission in the scope it failed with `permission denied (target): doc.sign`, also when the scope had `doc.sign`. The validation data was stored and the timestamp after it was refused. Signing fields stays as narrow as before: `doc.sign` beside a `fields:sign` permission signs no field in another group or in none.

- [#1118](https://github.com/embedpdf/embed-pdf-viewer/pull/1118) by [@bobsingor](https://github.com/bobsingor) – Keep the mark in a signature field fitted when the field changes. A mark, a signature's or one drawn in with `forms.setSignatureAppearance()`, is a drawing fitted into the field's box. Until now a resize stretched it to the new size and a new turn left it as it was. It is now fitted again whenever the widget's box or its turn (`rotation`) changes, the way a stamp's drawing is: by the fit it records, and a signature's by `contain`. A move alone still writes nothing but where the widget stands.

## 3.3.0

### Minor Changes

- [#1088](https://github.com/embedpdf/embed-pdf-viewer/pull/1088) by [@bobsingor](https://github.com/bobsingor) – Read and store a document's validation data, and read a page's earlier annotation list from the file.
  - `ValidationInfoReader` reads the certificates, OCSP responses and CRLs of the document security store (`/DSS`), and `ValidationInfoMutator` stores new ones. The mutator checks every entry before it writes the first, and leaves out an entry the document already holds.
  - The worker host answers two new requests, `signatures.validationInfo` and `signatures.addValidationInfo`. The second is a write: it runs in one transaction and has no undo.
  - `SignatureAnalyzer` reads the objects the rules ask for that a revision did not write, and hands them to the rules. A signature field or timestamp that Acrobat adds to a page whose annotation list is an object of its own now reads `permitted` for the earlier signature.
  - `SignatureMutator.prepare()` takes a document timestamp with no `field`: it makes the field on the signing candidate, so the live document gets it when the signing completes, in the timestamp's own revision, and never when it is cancelled.

  This needs a runtime that has `EPDFDss_GetCount`, `EPDFDss_GetData`, `EPDFDss_Add` and `EPDFDoc_GetLoadedObjectValue`.

## 3.2.0

### Minor Changes

- [#1071](https://github.com/embedpdf/embed-pdf-viewer/pull/1071) by [@bobsingor](https://github.com/bobsingor) – The worker applies the new op `annotations.copy`. It reads each named annotation, creates the copies as one change, all or nothing, and records the reverse, so an undo deletes them. A copied stamp places the drawing its original places, so the document gets no second drawing, and a copied attachment gets the same file bytes with its dates. Every create is checked before the first write: the session needs `doc.annotate.read` and the right to create each kind. A copy carries what a bundle may: as many annotations, and as many drawings and files, of that size each and together. A drawing counts once however many copies place it. Past a limit the copy is refused with `PayloadTooLarge` before anything is written. `document.applyChanges` takes the deployment's `limits`; without them the defaults apply.

- [#1075](https://github.com/embedpdf/embed-pdf-viewer/pull/1075) by [@bobsingor](https://github.com/bobsingor) – The worker applies the new op `forms.copy`. It reads the form, plans the copies before the first write, and creates each new field as a design import creates one: with its widgets, their flags, its value when asked, and its place in the calculation order. Its reverse deletes the fields it made, the last first. It needs `doc.forms.modify`; a script, a submit or a link is left out and reported without `doc.forms.script`. A copy names at most as many fields as the bundle limits' `items`; more is refused with `PayloadTooLarge` before the form is read.

- [#1049](https://github.com/embedpdf/embed-pdf-viewer/pull/1049) by [@bobsingor](https://github.com/bobsingor) – `annotations.update` and `forms.updateWidget` write a new `nm` to the annotation's own `/NM`, or remove it for `null`. The object, its replies, its appearance and its other keys stay as they are. A name another annotation on the page has is refused with `InvalidArg`. An empty name removes `/NM`, as a create given one writes none.

## 3.1.0

### Minor Changes

- [#1030](https://github.com/embedpdf/embed-pdf-viewer/pull/1030) by [@bobsingor](https://github.com/bobsingor) – Listing pages reads each page's measurement viewports from its dictionary, without loading the page, and `measure.viewports` and scale writes no longer load the page either. A `pages.setScale` op applies a scale to every page it names, taking a scale's origin on each page's own visible box, and records each page's previous scale for undo.

## 3.0.0

### Major Changes

- [#711](https://github.com/embedpdf/embed-pdf-viewer/pull/711) by [@bobsingor](https://github.com/bobsingor) – Introduces the runtime-independent Engine v3 service implementations. The same document, page, annotation, form, search, and mutation logic runs over both the local WASM runtime and CloudPDF's native worker runtime.

### Minor Changes

- [#788](https://github.com/embedpdf/embed-pdf-viewer/pull/788) by [@bobsingor](https://github.com/bobsingor) – Read and write annotation subjects and text review states, preserve current
  annotation state during sparse writes, and use `EPDFAnnot_SetRect` for moves
  that must not regenerate appearances. Event delivery now reports gaps that
  require a full client refresh.

- [#803](https://github.com/embedpdf/embed-pdf-viewer/pull/803) by [@bobsingor](https://github.com/bobsingor) – New `annotations.flatten` and `annotations.exportAppearance` worker jobs over the runtime's set-based flatten: resolve refs on the page, hand the set to one candidate plan, and either paint in place (bumping that page's revision and weak-annotation state like a page flatten) or into a scratch document returned as PDF bytes.

  Every page list now includes the catalog's named-page registrations (`namedPages`), read from the runtime with each value classified as page, template, or dangling. New `pages.setName` and `pages.removeName` worker jobs register, rename, or remove `/Names /Pages` entries and return the fresh layout; page deletion drops the registrations that pointed at the page.

  Annotation `/Name` is written and read as text: note and file-attachment icons map their ids to PDF names, stamps accept any non-empty name (standard or custom) and report custom names verbatim instead of collapsing them, and a stamp patch with `name: null` removes the entry without touching the appearance.

- [#973](https://github.com/embedpdf/embed-pdf-viewer/pull/973) by [@bobsingor](https://github.com/bobsingor) – An update with a sibling `subtype` writes the annotation as its new kind: its `/Subtype`, its fields as the new kind's, and an appearance drawn as one. Undo puts the old kind back, also when the annotation changed since.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The appearance batch renders every mode and state an annotation stores, each labelled, and reads each annotation's `appearanceState`. Page renders draw form fields with the annotations unless `includeFormFields` is `false`.

- [#891](https://github.com/embedpdf/embed-pdf-viewer/pull/891) by [@bobsingor](https://github.com/bobsingor) – Attachment ops apply inside changes, with their reverses: a delete keeps the file so its undo puts it back under its name, and undoing an add leaves a file someone put under that name since, even with the same bytes. The `attachments.create` and `attachments.delete` worker jobs are removed. A decode refused past its limit names the limit (`details.limit`).

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A bundle's export and import pieces are shared by every family: the page table (`bundlePagesOf`), the resources kept once by hash (`BundleResources`), and the check of a received bundle (`checkWireBundle`, `assertImageWithinLimit`). The annotation exporter and importer use them; their bundles are unchanged.

- [#755](https://github.com/embedpdf/embed-pdf-viewer/pull/755) by [@bobsingor](https://github.com/bobsingor) – Replace the parallel `rects[]` and `quads[]` geometry on `SearchMatch` with canonical `segments: PdfTextSegment[]`, validated by `PdfTextSegmentSchema`.

  Search tokens now always encode `format=segments1`, preventing newer clients from consuming stale CDN-cached responses with the old geometry shape; old tokens fail decoding instead.

- [#755](https://github.com/embedpdf/embed-pdf-viewer/pull/755) by [@bobsingor](https://github.com/bobsingor) – Persist and render caret rotation through the engine annotation services.
  - Read and write the caret `rotation` and `unrotatedRect` metadata pair during create, patch, and list operations.
  - Treat caret subtype 14 as box-family when rendering annotation appearances, returning a rotation-stripped raster placed by the logical box so consumers do not double-rotate it after reload.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Every write stamps its `meta` with the request's `opId` and whether it can be undone: `DocumentSession.beginTransaction(opId)` opens the write's transaction with its id, and `writeStamp()` and `markUndoable()` read and set what the meta reports. The page-space boundary converts `document.apply` requests and results.

  Add `ChangeApplier`, which runs a change's ops in one transaction, each checked against the change's `ChangeAuthority` as its single verb checks it, and records the steps that reverse them, from what it found and wrote: dictionaries captured before a write and put back exactly when nothing changed them since, with a fallback by value for annotation updates, field properties and form values; deletes captured and restored at the same numbers and positions; creates removed only when nobody changed or built on them. Add `ChangeLedger` (`changeLedgerOf(session)`), which keeps each change's answer under its `opId`, refusals included, and its record until a final change (redaction apply, flatten, signing, form repair) ends undo or the 64 MB capture budget runs out. The worker answers `document.apply`, and runs every undoable single verb as a one-op change, so its `opId` undoes it.

  The worker answers `document.applyChanges`: a server request's changes in one job, each in its own transaction, answered with its result and the record that undoes it, or its refusal; an undo of a change outside the request runs the record the server sends. Add `packChangeRecord` / `unpackChangeRecord`, a record as JSON beside one blob of its captures.

  Add `SessionEventPublisher.publishChange(opId, events, undoOf?)`, which publishes a change's events and, for an undo, the change it undid.

- [#793](https://github.com/embedpdf/embed-pdf-viewer/pull/793) by [@bobsingor](https://github.com/bobsingor) – The action model reader extracts the SubmitForm payload atomically (feature-detecting the Phase-4 runtime getters: an older runtime payload yields the bare recognized-inert node — the pin-lag skew case, unit-pinned; a NEW runtime withholding an unresolvable `/F` degrades the whole node to `unknown` + `payload-dropped`). `/Fields` targets and the URL/CharSet strings charge the existing aggregate budgets.

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – Serve the `document.fonts.list`, `document.fonts.resolve` and `document.fonts.program` worker requests: every font the document holds, wherever it sits (form resources, page and form XObject resources, patterns, soft masks, Type 3 resources and annotation appearances), with what each program is and whether new text can be written with it.

  A free text, a widget or a form field can name a font the document holds whole by its name. The write uses the document's own program instead of embedding another; a font that can't be chosen (a subset, a font the document only names, a preview-and-print licence, a Type 1, CFF or Type 3 program, or one without a Unicode cmap) is refused with `InvalidArg` and `details.restrictions`. A widget's or a box's `fontFamily` reads back by that name.

  A write that draws characters no font has reports them in `meta.missingCharacters`. A change reports them per op, in each item's `meta`, and for the whole change in its own, so the cloud, whose writes are changes, reports them too.

  Fix `forms.create` and `forms.addWidget` refusing a widget whose `fontFamily` names a registered font.

  A document font that is Type 1, bare CFF or a TrueType without a Unicode cmap is served as its display program: `document.fonts.program` takes a display hash (`displayHash`) and returns what a browser loads.

  Every thread registers the last-resort font, and registers it again after `fonts.clear`, so a character no font has is drawn as a box, embedded with the appearance, and reported. Fallback fonts have tiers: `FontRegistrar.addFallback(key, tier)` and `StartupFontSpec.tier`; `fallbackKeys()` lists them by tier. Characters a form field or a redaction label drew with no font are reported in the write's `meta.missingCharacters`, and `document.fonts.resolve` for a widget answers what its write draws.

  A write says whether it changed the fonts the document's list shows (`fontsChanged`): from a session's first write with `reportEveryFontChange` (the server's), else once the session's fonts were listed. Read from the runtime's fonts fingerprint, which on a layer walks only what the write touched. Serve the `fonts.list` and `fonts.program` requests (the engine's fonts, and a served one's bytes); a startup font takes `serve`.

- [#885](https://github.com/embedpdf/embed-pdf-viewer/pull/885) by [@bobsingor](https://github.com/bobsingor) – Read and write the document's outline in the worker: an outline reader with loop guards and read limits, the outline ops with undo (deleted items come back from a capture under the numbers they had), and the `outline.read` worker job. Link and outline targets share one writer, so an outline item's target is written as `/A`, as a link's is.

- [#793](https://github.com/embedpdf/embed-pdf-viewer/pull/793) by [@bobsingor](https://github.com/bobsingor) – The action-model walker now materialises interpreter payloads (destinations, URIs + `/IsMap`, named-action names, Hide targets + `/H`, ResetForm three-state fields + exclude, file specs) with reserve-before-allocate budgeting — payload lengths are charged against the aggregate read budget before any scratch buffer is allocated, and name-tree script names ride the same budget. `readActionModel` and the annotation/form field readers take the owning document pointer; `readDestination` moved to a shared `features/destinations/` home. The link target is now a pure projection of the payload-carrying activate tree (`linkTargetFromActionTree`) — the duplicate native root-read is gone, an `incomplete` tree projects `unsupported`, and a malformed `/A` no longer silently falls back to `/Dest`.

- [#783](https://github.com/embedpdf/embed-pdf-viewer/pull/783) by [@bobsingor](https://github.com/bobsingor) – `WorkerHost` accepts an optional injected `WorkerImageEncoder` (third
  constructor argument) and dispatches the new `*.renderEncoded` kinds
  through it on a narrowly-scoped async path. No new dependencies: the
  native encoder stays in the injecting package. Hosts without an encoder
  (browser/local workers) reject those kinds with `NotImplemented`;
  existing two-argument construction is unchanged.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Form writes stamp field attribution in the field's `/EMBD_Metadata` (`features/forms/internal/fieldAttribution.ts`): `create` stamps the creator, a value write that changes the value and a script's value effect stamp the filler, a reset clears it. The stamp is written inside the change's capture, so undo puts the previous one back. The form read reports the six attribution members; widget rows report none.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A form write checks each field against the caller's groups.
  - **Filling in:** a value or displayed text, each field a reset puts back, and the undo of a fill, need the field's group. A field a script calculates, or a script's show or hide, is allowed when the same change fills one of the caller's own fields.
  - **Signing:** the signature look, `signatures.prepare` and `complete` need `sign` on the field's group.
  - **Groups:** creating or moving a field, and copying a form bundle in, need `set-group` for a group other than the caller's own. A restoring import keeps each field's group.
  - **Values import:** a values import leaves out the fields the caller may not fill in.
  - **Default lock:** signing a signature field in a group, without a `lock`, locks the group's other fields as they are at signing, but not its signature fields. A field's group is read from and written to its `/EMBD_Metadata /GroupID`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Field scripts and the calculation order are written: `writeActionTree` builds an action tree with the runtime's creators, `writeFieldScripts` sets a field's events (skipping one already as written), and the form mutator keeps `/AcroForm /CO` in step with the calculate scripts. `forms.reorderCalculations` moves fields by neighbour; a `calculations.restore` undo step takes back what a change did to the order, where nobody changed it since. An update's undo by value covers scripts. `createDestination` moved to the destinations feature.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `FormExporter` and `FormImporter`: the form bundle's export, and its design and values imports as change ops (`forms.import`, `forms.importValues`), each recording its undo. A design import's undo deletes each field it made, with its widgets and calculation-order slot; a values import's puts back each value and its filler. A restoring import's undo and redo take `doc.forms.import`. Worker kinds `forms.export`, `forms.import` and `forms.importValues` replace the FDF/XFDF ones; `sniffFormat`, `FormReader.exportData` and `FormMutator.importData` are gone. `doc.apply` refuses a form import op.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The form read builds every widget row from the pages (only widget rows: another annotation's subtype is read, never its row), and the annotation read builds no widget row. Appearance batches render one family. `forms.updateWidget` runs as a form op with its undo; annotation ops refuse widgets. Form results carry the rows of the widgets they changed.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The `forms.deleteWidget` op: the widget leaves its field (field and widget dictionaries captured around it) and its page (the widget captured there). Its undo step brings it back at its place and re-attaches it, unless its field changed since; the undo's undo deletes it again.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) –
  - Widgets read and write an underline border, a dashed border's dash, and a check box's or radio button's check style.
  - Form writes report the widgets whose pictures changed (`redrawnWidgets`).
  - `forms.setDisplay` and `forms.setAppearanceText` are change ops; the form-effects batch and its `forms.applyEffects` job are removed.
  - A reset of fields already at their defaults, or a display that changes no widget, writes nothing: it can't be undone.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) –
  - Form values, resets, options and defaults are worked out by engine-core's rules and written with the fork's plain writers. A value a field already holds writes nothing and can't be undone.
  - Pages read their tab order; list boxes their top row; widgets their font as a face, so a registered font reads back as its key.
  - A widget takes a registered font. A widget update that changes only its colour or size keeps its font and size, and a free text's border colour change keeps its font.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – An annotation import runs as a change (`ChangeApplier` op `annotations.import`): kept under its `opId` with the record that undoes it, a retry answers again, and `meta.undoable` is `true`. Its undo removes each imported thread whole, where nothing changed since; a restoring import's undo and redo take the import's rights (`doc.annotate.modify` and `doc.annotate.import`) instead of the per-annotation delete rules. A stamping import checks each annotation as its create would. `doc.apply` refuses an import op.

- [#911](https://github.com/embedpdf/embed-pdf-viewer/pull/911) by [@bobsingor](https://github.com/bobsingor) – `pages.insert` and `pages.extract` bring the form fields of the copied pages' widgets, written into the document's `/AcroForm`, so the fields stay fillable after a save and in other PDF apps. An extract brings only the widgets on the extracted pages. An inserted top-level field whose name the document already uses comes in as `name_2` (or the next free number), with its fields under it, so two copies of a filled-in form keep their own values.

- [#978](https://github.com/embedpdf/embed-pdf-viewer/pull/978) by [@bobsingor](https://github.com/bobsingor) – A markup annotation's comment reads and writes as rich text: `richText` reads its `/RC` (`null` without one) and a write sets `/RC` and `/Contents` together, as Acrobat writes a note's, without touching its appearance. Writing `contents` alone on a formatted comment rewrites its `/RC` too, so other PDF apps no longer show the old text. A comment body that names no font reads as Helvetica, and is written back naming none. A redaction's overlay font is read from its `/DA` alone, so a comment in another font no longer changes it.

- [#827](https://github.com/embedpdf/embed-pdf-viewer/pull/827) by [@bobsingor](https://github.com/bobsingor) – Read and write PDF measurement dictionaries and viewports, derive labels on geometry or scale edits, and preserve imported labels on style edits. Move manual shape captions with rigid geometry transforms and validate measurement input before native writes.

  Avoid an additional full-document buffer copy when exporting a saved PDF.

- [#971](https://github.com/embedpdf/embed-pdf-viewer/pull/971) by [@bobsingor](https://github.com/bobsingor) – `color: null` on a square, circle, polygon, polyline, line or ink is written as `/C []`, the empty color ISO 32000 defines as no color. A shape whose `/C` is empty or left out reads `color: null`, where it read red before.

- [#940](https://github.com/embedpdf/embed-pdf-viewer/pull/940) by [@bobsingor](https://github.com/bobsingor) – Copy pages of the document (`pages.copy`), with their annotations and their form fields as fields of their own, and insert pages at the object numbers a caller names (`pages.insert` with `objectNumbers`). An undo of an insert or a copy deletes the form fields its pages brought along with the pages, and a redo brings both back.

  Page edits now move `/PageLabels` with the pages: a section stays with the page it starts at, a page takes the numbering of the section it lands in, and an undo puts the sections back as they were. The page list reads its labels from the sections.

- [#755](https://github.com/embedpdf/embed-pdf-viewer/pull/755) by [@bobsingor](https://github.com/bobsingor) – Reads boxes, oriented cells, flags, and text orientation through the new runtime geometry call, preserving the compact upright wire shape while emitting rotated runs for non-upright glyphs. Native page-redaction failures are now reported instead of being mistaken for pages without redaction annotations.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – Resolve `PageRef` addresses at the worker boundary and emit the new page-identity record shapes: page state, revision tokens, annotation refs and DTOs, widget refs (`null` when unplaced), destinations, search matches, named-page targets, and the page fields of flatten, redaction, insert and scale results.

- [#890](https://github.com/embedpdf/embed-pdf-viewer/pull/890) by [@bobsingor](https://github.com/bobsingor) – Page ops apply inside changes, with their reverses: a delete keeps each page so its undo puts it back where it was, and undoing an insert, a move or a turn leaves the pages someone changed since.

- [#772](https://github.com/embedpdf/embed-pdf-viewer/pull/772) by [@bobsingor](https://github.com/bobsingor) – Implement blank-page insertion with PDFium and dispatch the new
  `pages.insertBlank` worker request. The implementation validates page size,
  count, and `toIndex`, creates persistent blank pages, and returns
  their new page object numbers and layout.

- [#883](https://github.com/embedpdf/embed-pdf-viewer/pull/883) by [@bobsingor](https://github.com/bobsingor) – The worker's page extract makes flattened copies with the runtime's `EPDFDoc_ExportPagesFlattened`: annotations and form fields painted in as they draw for the usage (an annotation without a stored appearance included), no annotations or page actions left, layers in their state for the usage. Every extracted copy keeps the document's title.

- [#883](https://github.com/embedpdf/embed-pdf-viewer/pull/883) by [@bobsingor](https://github.com/bobsingor) – The page renderer draws print pictures (`usage: 'print'`): with PDFium's printing flag, so layers take their print state and annotations and form fields draw by their `print` flag, sized by the picture's `dpi` viewport.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Push buttons are created (family code 1) and their widgets drawn by the runtime's push-button generator, with the caption written through `EPDFAnnot_SetMKText` and read back for push buttons only. A caption on another family's widget is refused; its `caption: null`, as its row reads, is dropped. A widget update draws the widget again only when the update's appearance decision says so, so a move, new actions or a row sent back keep the drawing a file has.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A reorder is one block move in a page's `/Annots`, planned against the page's stack: the rows land beside their own family's rows and the other family keeps its order. Each reorder's undo restores the old neighbours of the rows still where it left them. Page reorder and insert resolve a position to the index the engine moves to. Internal reads find an annotation's `/Annots` position from its ref, not from a row field.

- [#817](https://github.com/embedpdf/embed-pdf-viewer/pull/817) by [@bobsingor](https://github.com/bobsingor) – Read and write FreeText rich-text documents through the shared annotation services, preserve registered font keys on readback, and reject mismatched plain and rich text before applying a mutation. Default-style changes preserve explicit run overrides, while plain-text replacement resets run formatting.

  Carry font identity, editing authorization, and document font settings through the worker protocol.

- [#800](https://github.com/embedpdf/embed-pdf-viewer/pull/800) by [@LazyCompiler](https://github.com/LazyCompiler) – Local engines honour the `ignoreWhitespace` search flag: a query carrying it re-folds the cached page text with whitespace dropped, so `invoice` finds a letter-spaced `i n v o i c e`, and search cursors key on the flag so a resumed search never mixes hits from the two folds. Combining the flag with `regex` is rejected with `InvalidArg`.

- [#982](https://github.com/embedpdf/embed-pdf-viewer/pull/982) by [@bobsingor](https://github.com/bobsingor) – A signature field draws its box: placing one writes its background and border, and a restyle draws them again, as it does for a widget in no field. Once a mark is in the field (it is signed, or a mark was drawn in), the mark stays: a resize keeps it, and a style change is refused with `InvalidArg`. A mark drawn in records how it fits the widget, as a stamp records its own.

- [#812](https://github.com/embedpdf/embed-pdf-viewer/pull/812) by [@bobsingor](https://github.com/bobsingor) – Add signature readers, revision and working-copy analysis, two-phase signing, and session-independent candidate finalization. Support signature-field creation and visual appearances, enforce declared document and field restrictions, and install completed signatures as new immutable bases.

  Preserve loaded bytes for unchanged or reverted edits. Use file-backed candidates, layer artifacts, overlays, and streamed downloads for native file sessions to reduce memory use, while retaining buffer-based support for WASM sessions.

- [#945](https://github.com/embedpdf/embed-pdf-viewer/pull/945) by [@bobsingor](https://github.com/bobsingor) – Annotation reads include `structurePosition`, the annotation's place in the document's tags, found from the annotation up without loading its page.

- [#759](https://github.com/embedpdf/embed-pdf-viewer/pull/759) by [@bobsingor](https://github.com/bobsingor) – Build validated full-fidelity page text snapshots from the runtime's text and character-map calls. Search now converts matched string offsets back into character-space ranges before producing hit geometry, so search, selection, and copied text remain aligned when extracted text diverges from PDF character slots.

- [#1000](https://github.com/embedpdf/embed-pdf-viewer/pull/1000) by [@bobsingor](https://github.com/bobsingor) – A worker image encoder's result says `mimeType` (was `contentType`), as render results do.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `EventHub` and `SessionEventPublisher` moved to `@embedpdf/engine-core/runtime`: they run on the main thread beside a document handle, and this package is the engine host's.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A widget's actions are written: `writeWidgetActions` sets or removes each event's action through the runtime (`/A` for `activate`, the `/AA` entry for the others), from a widget's placement and from a widget update. On a field merged with its widget, the field's own scripts are left alone. The change ops check `doc.forms.script` for a script, submit or URI action, and an update's undo by value converts the read actions back to a write.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A widget's turn is read from and written to `/MK /R` (counterclockwise in the file, clockwise in the API), its box worked out from `/Rect`. A placement, by its `rect` or its `box`, is resolved once (`placedWidgetOf`), and its `rotation` is written before the field adopts the widget, so its appearance is drawn turned; a placement turn that isn't a quarter turn, or one with no place, is refused with `InvalidArg`. Box kinds' writers take the placed draft (`PlacedDraft`).

- [#884](https://github.com/embedpdf/embed-pdf-viewer/pull/884) by [@bobsingor](https://github.com/bobsingor) – Rename `DocumentSession.useObjectNumber()` to `claimObjectNumber()`. It claims a number from the session's reserved object numbers for the open transaction, the counterpart of `reserveObjectNumbers()`. The old name read as a React hook, so dev tools that look for hooks rewrote the engine worker around it.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Run every document write as one layer transaction. A write that fails leaves the document and its derived caches as they were; a commit that fails makes the session refuse later jobs with `DocNotOpen` until the document is opened again.

  Annotation updates, deletes and reorders find their annotations without loading the page, so none parses the page's content. A write that moves entries of a page's annotation list (a delete, a reorder, a flatten, a redaction, a merged form field's split) first turns the page's inline annotations into objects in place. Annotation updates and deletes check the caller's authority against what the write finds.

  Remove plain (non-layer) sessions and checkpoint rollback.

  `pages.insertBlank` inserts each page without loading it.

  Page flatten and redaction apply are all or nothing: a page that fails, or a cancel, rejects the call and leaves every page as it was, instead of keeping the pages before it.

  Name every annotation for life: by its object number, or, for an annotation the file stores inline, by the position it was born at, which it keeps after the layer gives it an object number. Pages inserted into a layer hold only objects. The engine no longer writes an `/NM` into an annotation it changes, and keeps no page revisions.

  Create objects at the object numbers a write names: annotations, blank pages, form fields, widgets and a merged field's split widget. A session that hands numbers out (`objectNumbers: 'session'`, the default) refuses a number it doesn't hold, spends the ones a write commits, and keeps them when it aborts; one the caller vouches for (`'caller'`) is created as asked. A write that would pass the highest object number a file should have is refused with `LayerFull`.

  Name every annotation a create makes without an `nm` with a fresh UUIDv7, widgets included, and give the copies of a stamping import fresh names. `SessionEventPublisher.publishWrite(opId, ...events)` replaces `publishLocal`: every event of a write carries its `opId` as `origin.tx`.

  A write request's `objectNumberFloor` raises the layer's last object number before the write, so what the write makes for itself is numbered from the floor. Opens, saved layer artifacts and a finalized signing candidate report the layer's last object number.

- [#913](https://github.com/embedpdf/embed-pdf-viewer/pull/913) by [@bobsingor](https://github.com/bobsingor) – `metadata.update` keeps a document's XMP packet in step with its `/Info` fields: a field it sets is written to its XMP property (`dc:title`, `dc:creator`, `dc:description`, `pdf:Keywords`, `xmp:CreatorTool`, `pdf:Producer`, `xmp:CreateDate`, `xmp:ModifyDate`, `pdf:Trapped`), added when the packet doesn't have it, and a field it sets to `null` is removed from the packet too. A packet's `dc:subject` keyword list follows the keywords. `metadata.custom.update` changes or removes the `pdfx:` property Adobe apps copy a custom key to, and never adds one. Everything else in the packet stays as written; a document without XMP gets none, and XMP that isn't well-formed is left as it is.

### Patch Changes

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Reads and writes use the `Annotation` type (was `AnnotationDTO`). An update that sends back the `file: null` a file attachment without an embedded file reads as changes nothing; removing an existing file is still refused.

- [#768](https://github.com/embedpdf/embed-pdf-viewer/pull/768) by [@bobsingor](https://github.com/bobsingor) – Bound individual annotation-appearance raster allocations at deep zoom by reducing the effective appearance scale while preserving the original placement rectangle. Oversized page-spanning appearances now degrade softly instead of exhausting the wasm heap with multi-gigabyte bitmap requests.

- [#868](https://github.com/embedpdf/embed-pdf-viewer/pull/868) by [@bobsingor](https://github.com/bobsingor) – The write checks and import planners come from `@embedpdf/engine-core/validation`. Every annotation write is still checked against its kind's schema before its first native write, and a rect or box with `Infinity` or `NaN` in it is now refused with `InvalidArg` on `rect`, where it used to be written.

  An update writes what a viewer predicted for it: a field sent back as it reads is not a change and isn't written again, so nothing follows from it. A measured polygon that resends its vertices with a new color keeps its caption and label, where the label used to be worked out again; a changed value the kind can't write is still refused.

- [#1019](https://github.com/embedpdf/embed-pdf-viewer/pull/1019) by [@bobsingor](https://github.com/bobsingor) – The engine's font list says which of its fonts are the fallback fonts it comes with (`builtIn`). Registering a font key that is already registered keeps the first font and registers nothing, as `FontSpec` promises, so a font is never in the runtime twice.

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – A free text box written in a document font is drawn in that font's own program, and its `/DS` and `/RC` name the font's family, weight and italic. They used to name the font list's name, which no font in the file has, so the box was drawn in Helvetica while it read back the chosen name. A document font is found by the name the font list gives it, everything the PDF draws under that name, when a write or `resolve` names it. `resolve` uses the program a write would. A font program two font dictionaries read differently is served by display hash, so each download and coverage is the one its dictionary draws, and `resolve` for a field in either gives the one its own dictionary reads: both used to get one dictionary's widths.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `forms.addWidget`'s answer lists every widget new to the field: for a merged field, the widget half it split off at its new number too, so a reader's rows follow where it went.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – Widget records are built through `formWidget` everywhere the engine reads or echoes them, so `ref` is always present; attach and detach resolve the widget from its annotation address.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – An attachment's bytes are found by the key its `resources.file` names.

- [#997](https://github.com/embedpdf/embed-pdf-viewer/pull/997) by [@bobsingor](https://github.com/bobsingor) – Reads and writes a `submit-form` action's flags by name, and says the renamed fields (`sizeBytes`, `md5`, `displaySha256`, `contentsSizeBytes`, `changedRefs`, the seed value's booleans).

- [#995](https://github.com/embedpdf/embed-pdf-viewer/pull/995) by [@bobsingor](https://github.com/bobsingor) – A stamping import still puts an item in no group in the caller's group, now that an annotation create's `groupId: null` asks for no group, and still gives each copy a fresh name, now that `nm: null` asks for none.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A page picture draws form fields without the other annotations when asked: the widget pass no longer depends on drawing annotations.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A page whose parsed content is bigger than the whole parsed-page budget now
  stays parsed between the jobs that use it, so the tiles, reads and re-renders of
  a heavy drawing share one parse instead of parsing the page again for each job.
  Pages that fit stay beside it within the budget, and it closes when the pages
  jobs hold need that room.

- [#985](https://github.com/embedpdf/embed-pdf-viewer/pull/985) by [@bobsingor](https://github.com/bobsingor) – Page text comes from `toPageText`: lines end in `\n`, and noncharacters such as the U+FFFE PDFium writes for a joined line-end hyphen give no text. An annotation's `/Contents` reads with `\n` line breaks and is written with `\r`, as Acrobat writes it. Hard line breaks in rich text runs read as `\n` and are written as `\r`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Annotation changes check each annotation they touch: a widget takes `doc.forms.modify` and never the annotation permissions. This covers creates, updates, deletes, moves and their undo. A move carries the caller's authority into the worker, as updates and deletes do.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Renders pages in slices of 8 ms (`renderSliceMs`), letting the worker receive messages between them, so aborting a render stops it at the next slice instead of after the whole page. Requests that arrive during a render wait their turn in arrival order, and an aborted request that is still waiting is answered at once without running.

  The malformed-page error names the page's object number as `details.pageObjectNumber`.

  Keeps up to 128 MB of decoded images between read-only jobs (`decodedImageBudgetBytes` on the worker host), so tiles of image-heavy pages no longer decode the same images again. Any other job empties the store before it runs, and output stays byte-identical. On a plan drawn as one 35-megapixel JPEG, ten zoomed tiles take 21 ms instead of 490 ms.

  Keeps a page loaded between read-only jobs (renders, appearance renders, text, geometry, search) instead of parsing it again for every job, so the tiles of a page with millions of objects no longer each pay for a full parse. Output stays byte-identical to loading the page again: kept pages drop their decoded images between jobs, every other job closes kept pages before it runs, and at most one page with many objects is kept per runtime.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `doc.redaction.apply({ annotations })` applies a page's marks in one pass: their regions are redacted together, so an image under several marks is read and written once, and the page's other redaction marks stay.

- [#1003](https://github.com/embedpdf/embed-pdf-viewer/pull/1003) by [@bobsingor](https://github.com/bobsingor) – Follows engine-core's names.

- [#891](https://github.com/embedpdf/embed-pdf-viewer/pull/891) by [@bobsingor](https://github.com/bobsingor) – Undo fixes. Each op of a change converts to and from page space as it runs, so changes sent together (or ops of one change) that delete, make or bring back a page another one names apply instead of failing the job. Guards compare canonical bytes, which a save that only encodes a stream again, or the layer learning its file's hash, no longer changes: the undo of a page insert applies after the page was turned and turned back. The undo of opening an outline item counts the items above it again; the undo of a delete or move that emptied an open item opens it again; the undo of an item made applies after the page its target goes to was deleted; the undo of a retarget skips the target when its old page is gone. No outline item is made under the deepest item a read shows.

- [#1002](https://github.com/embedpdf/embed-pdf-viewer/pull/1002) by [@bobsingor](https://github.com/bobsingor) – Follows engine-core: form fields are tagged `kind`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A widget update that changes only its border style keeps the border's width, and one that changes only the width keeps the style. Before, a new style reset the width to 1, and a new width made a dashed border solid.

- [#950](https://github.com/embedpdf/embed-pdf-viewer/pull/950) by [@KleiKodesh](https://github.com/KleiKodesh) – An `/XYZ` destination that leaves out trailing parameters, such as `[page /XYZ 10 700]`, keeps the left and top it has instead of reading all three as `null`. `/XYZ` is now read through `FPDFDest_GetView` and the null-parameter mask like every other view type. A `0` zoom still reads as `null`, which means the same.

## 3.0.0-next.23

### Minor Changes

- [#982](https://github.com/embedpdf/embed-pdf-viewer/pull/982) by [@bobsingor](https://github.com/bobsingor) – A signature field draws its box: placing one writes its background and border, and a restyle draws them again, as it does for a widget in no field. Once a mark is in the field (it is signed, or a mark was drawn in), the mark stays: a resize keeps it, and a style change is refused with `InvalidArg`. A mark drawn in records how it fits the widget, as a stamp records its own.

- [#1000](https://github.com/embedpdf/embed-pdf-viewer/pull/1000) by [@bobsingor](https://github.com/bobsingor) – A worker image encoder's result says `mimeType` (was `contentType`), as render results do.

### Patch Changes

- [#997](https://github.com/embedpdf/embed-pdf-viewer/pull/997) by [@bobsingor](https://github.com/bobsingor) – Reads and writes a `submit-form` action's flags by name, and says the renamed fields (`sizeBytes`, `md5`, `displaySha256`, `contentsSizeBytes`, `changedRefs`, the seed value's booleans).

- [#995](https://github.com/embedpdf/embed-pdf-viewer/pull/995) by [@bobsingor](https://github.com/bobsingor) – A stamping import still puts an item in no group in the caller's group, now that an annotation create's `groupId: null` asks for no group, and still gives each copy a fresh name, now that `nm: null` asks for none.

- [#985](https://github.com/embedpdf/embed-pdf-viewer/pull/985) by [@bobsingor](https://github.com/bobsingor) – Page text comes from `toPageText`: lines end in `\n`, and noncharacters such as the U+FFFE PDFium writes for a joined line-end hyphen give no text. An annotation's `/Contents` reads with `\n` line breaks and is written with `\r`, as Acrobat writes it. Hard line breaks in rich text runs read as `\n` and are written as `\r`.

- [#1003](https://github.com/embedpdf/embed-pdf-viewer/pull/1003) by [@bobsingor](https://github.com/bobsingor) – Follows engine-core's names.

- [#1002](https://github.com/embedpdf/embed-pdf-viewer/pull/1002) by [@bobsingor](https://github.com/bobsingor) – Follows engine-core: form fields are tagged `kind`.

## 3.0.0-next.22

### Minor Changes

- [#973](https://github.com/embedpdf/embed-pdf-viewer/pull/973) by [@bobsingor](https://github.com/bobsingor) – An update with a sibling `subtype` writes the annotation as its new kind: its `/Subtype`, its fields as the new kind's, and an appearance drawn as one. Undo puts the old kind back, also when the annotation changed since.

- [#978](https://github.com/embedpdf/embed-pdf-viewer/pull/978) by [@bobsingor](https://github.com/bobsingor) – A markup annotation's comment reads and writes as rich text: `richText` reads its `/RC` (`null` without one) and a write sets `/RC` and `/Contents` together, as Acrobat writes a note's, without touching its appearance. Writing `contents` alone on a formatted comment rewrites its `/RC` too, so other PDF apps no longer show the old text. A comment body that names no font reads as Helvetica, and is written back naming none. A redaction's overlay font is read from its `/DA` alone, so a comment in another font no longer changes it.

- [#971](https://github.com/embedpdf/embed-pdf-viewer/pull/971) by [@bobsingor](https://github.com/bobsingor) – `color: null` on a square, circle, polygon, polyline, line or ink is written as `/C []`, the empty color ISO 32000 defines as no color. A shape whose `/C` is empty or left out reads `color: null`, where it read red before.

## 3.0.0-next.21

### Patch Changes

- [#950](https://github.com/embedpdf/embed-pdf-viewer/pull/950) by [@KleiKodesh](https://github.com/KleiKodesh) – An `/XYZ` destination that leaves out trailing parameters, such as `[page /XYZ 10 700]`, keeps the left and top it has instead of reading all three as `null`. `/XYZ` is now read through `FPDFDest_GetView` and the null-parameter mask like every other view type. A `0` zoom still reads as `null`, which means the same.

## 3.0.0-next.20

### Minor Changes

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – Serve the `document.fonts.list`, `document.fonts.resolve` and `document.fonts.program` worker requests: every font the document holds, wherever it sits (form resources, page and form XObject resources, patterns, soft masks, Type 3 resources and annotation appearances), with what each program is and whether new text can be written with it.

  A free text, a widget or a form field can name a font the document holds whole by its name. The write uses the document's own program instead of embedding another; a font that can't be chosen (a subset, a font the document only names, a preview-and-print licence, a Type 1, CFF or Type 3 program, or one without a Unicode cmap) is refused with `InvalidArg` and `details.restrictions`. A widget's or a box's `fontFamily` reads back by that name.

  A write that draws characters no font has reports them in `meta.missingCharacters`. A change reports them per op, in each item's `meta`, and for the whole change in its own, so the cloud, whose writes are changes, reports them too.

  Fix `forms.create` and `forms.addWidget` refusing a widget whose `fontFamily` names a registered font.

  A document font that is Type 1, bare CFF or a TrueType without a Unicode cmap is served as its display program: `document.fonts.program` takes a display hash (`displayHash`) and returns what a browser loads.

  Every thread registers the last-resort font, and registers it again after `fonts.clear`, so a character no font has is drawn as a box, embedded with the appearance, and reported. Fallback fonts have tiers: `FontRegistrar.addFallback(key, tier)` and `StartupFontSpec.tier`; `fallbackKeys()` lists them by tier. Characters a form field or a redaction label drew with no font are reported in the write's `meta.missingCharacters`, and `document.fonts.resolve` for a widget answers what its write draws.

  A write says whether it changed the fonts the document's list shows (`fontsChanged`): from a session's first write with `reportEveryFontChange` (the server's), else once the session's fonts were listed. Read from the runtime's fonts fingerprint, which on a layer walks only what the write touched. Serve the `fonts.list` and `fonts.program` requests (the engine's fonts, and a served one's bytes); a startup font takes `serve`.

- [#940](https://github.com/embedpdf/embed-pdf-viewer/pull/940) by [@bobsingor](https://github.com/bobsingor) – Copy pages of the document (`pages.copy`), with their annotations and their form fields as fields of their own, and insert pages at the object numbers a caller names (`pages.insert` with `objectNumbers`). An undo of an insert or a copy deletes the form fields its pages brought along with the pages, and a redo brings both back.

  Page edits now move `/PageLabels` with the pages: a section stays with the page it starts at, a page takes the numbering of the section it lands in, and an undo puts the sections back as they were. The page list reads its labels from the sections.

- [#945](https://github.com/embedpdf/embed-pdf-viewer/pull/945) by [@bobsingor](https://github.com/bobsingor) – Annotation reads include `structurePosition`, the annotation's place in the document's tags, found from the annotation up without loading its page.

### Patch Changes

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – A free text box written in a document font is drawn in that font's own program, and its `/DS` and `/RC` name the font's family, weight and italic. They used to name the font list's name, which no font in the file has, so the box was drawn in Helvetica while it read back the chosen name. A document font is found by the name the font list gives it, everything the PDF draws under that name, when a write or `resolve` names it. `resolve` uses the program a write would. A font program two font dictionaries read differently is served by display hash, so each download and coverage is the one its dictionary draws, and `resolve` for a field in either gives the one its own dictionary reads: both used to get one dictionary's widths.

## 3.0.0-next.19

## 3.0.0-next.18

### Minor Changes

- [#911](https://github.com/embedpdf/embed-pdf-viewer/pull/911) by [@bobsingor](https://github.com/bobsingor) – `pages.insert` and `pages.extract` bring the form fields of the copied pages' widgets, written into the document's `/AcroForm`, so the fields stay fillable after a save and in other PDF apps. An extract brings only the widgets on the extracted pages. An inserted top-level field whose name the document already uses comes in as `name_2` (or the next free number), with its fields under it, so two copies of a filled-in form keep their own values.

- [#913](https://github.com/embedpdf/embed-pdf-viewer/pull/913) by [@bobsingor](https://github.com/bobsingor) – `metadata.update` keeps a document's XMP packet in step with its `/Info` fields: a field it sets is written to its XMP property (`dc:title`, `dc:creator`, `dc:description`, `pdf:Keywords`, `xmp:CreatorTool`, `pdf:Producer`, `xmp:CreateDate`, `xmp:ModifyDate`, `pdf:Trapped`), added when the packet doesn't have it, and a field it sets to `null` is removed from the packet too. A packet's `dc:subject` keyword list follows the keywords. `metadata.custom.update` changes or removes the `pdfx:` property Adobe apps copy a custom key to, and never adds one. Everything else in the packet stays as written; a document without XMP gets none, and XMP that isn't well-formed is left as it is.

## 3.0.0-next.17

## 3.0.0-next.16

### Minor Changes

- [#891](https://github.com/embedpdf/embed-pdf-viewer/pull/891) by [@bobsingor](https://github.com/bobsingor) – Attachment ops apply inside changes, with their reverses: a delete keeps the file so its undo puts it back under its name, and undoing an add leaves a file someone put under that name since, even with the same bytes. The `attachments.create` and `attachments.delete` worker jobs are removed. A decode refused past its limit names the limit (`details.limit`).

- [#885](https://github.com/embedpdf/embed-pdf-viewer/pull/885) by [@bobsingor](https://github.com/bobsingor) – Read and write the document's outline in the worker: an outline reader with loop guards and read limits, the outline ops with undo (deleted items come back from a capture under the numbers they had), and the `outline.read` worker job. Link and outline targets share one writer, so an outline item's target is written as `/A`, as a link's is.

- [#890](https://github.com/embedpdf/embed-pdf-viewer/pull/890) by [@bobsingor](https://github.com/bobsingor) – Page ops apply inside changes, with their reverses: a delete keeps each page so its undo puts it back where it was, and undoing an insert, a move or a turn leaves the pages someone changed since.

- [#883](https://github.com/embedpdf/embed-pdf-viewer/pull/883) by [@bobsingor](https://github.com/bobsingor) – The worker's page extract makes flattened copies with the runtime's `EPDFDoc_ExportPagesFlattened`: annotations and form fields painted in as they draw for the usage (an annotation without a stored appearance included), no annotations or page actions left, layers in their state for the usage. Every extracted copy keeps the document's title.

- [#883](https://github.com/embedpdf/embed-pdf-viewer/pull/883) by [@bobsingor](https://github.com/bobsingor) – The page renderer draws print pictures (`usage: 'print'`): with PDFium's printing flag, so layers take their print state and annotations and form fields draw by their `print` flag, sized by the picture's `dpi` viewport.

- [#884](https://github.com/embedpdf/embed-pdf-viewer/pull/884) by [@bobsingor](https://github.com/bobsingor) – Rename `DocumentSession.useObjectNumber()` to `claimObjectNumber()`. It claims a number from the session's reserved object numbers for the open transaction, the counterpart of `reserveObjectNumbers()`. The old name read as a React hook, so dev tools that look for hooks rewrote the engine worker around it.

### Patch Changes

- [#891](https://github.com/embedpdf/embed-pdf-viewer/pull/891) by [@bobsingor](https://github.com/bobsingor) – Undo fixes. Each op of a change converts to and from page space as it runs, so changes sent together (or ops of one change) that delete, make or bring back a page another one names apply instead of failing the job. Guards compare canonical bytes, which a save that only encodes a stream again, or the layer learning its file's hash, no longer changes: the undo of a page insert applies after the page was turned and turned back. The undo of opening an outline item counts the items above it again; the undo of a delete or move that emptied an open item opens it again; the undo of an item made applies after the page its target goes to was deleted; the undo of a retarget skips the target when its old page is gone. No outline item is made under the deepest item a read shows.

## 3.0.0-next.15

### Minor Changes

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The appearance batch renders every mode and state an annotation stores, each labelled, and reads each annotation's `appearanceState`. Page renders draw form fields with the annotations unless `includeFormFields` is `false`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A bundle's export and import pieces are shared by every family: the page table (`bundlePagesOf`), the resources kept once by hash (`BundleResources`), and the check of a received bundle (`checkWireBundle`, `assertImageWithinLimit`). The annotation exporter and importer use them; their bundles are unchanged.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Every write stamps its `meta` with the request's `opId` and whether it can be undone: `DocumentSession.beginTransaction(opId)` opens the write's transaction with its id, and `writeStamp()` and `markUndoable()` read and set what the meta reports. The page-space boundary converts `document.apply` requests and results.

  Add `ChangeApplier`, which runs a change's ops in one transaction, each checked against the change's `ChangeAuthority` as its single verb checks it, and records the steps that reverse them, from what it found and wrote: dictionaries captured before a write and put back exactly when nothing changed them since, with a fallback by value for annotation updates, field properties and form values; deletes captured and restored at the same numbers and positions; creates removed only when nobody changed or built on them. Add `ChangeLedger` (`changeLedgerOf(session)`), which keeps each change's answer under its `opId`, refusals included, and its record until a final change (redaction apply, flatten, signing, form repair) ends undo or the 64 MB capture budget runs out. The worker answers `document.apply`, and runs every undoable single verb as a one-op change, so its `opId` undoes it.

  The worker answers `document.applyChanges`: a server request's changes in one job, each in its own transaction, answered with its result and the record that undoes it, or its refusal; an undo of a change outside the request runs the record the server sends. Add `packChangeRecord` / `unpackChangeRecord`, a record as JSON beside one blob of its captures.

  Add `SessionEventPublisher.publishChange(opId, events, undoOf?)`, which publishes a change's events and, for an undo, the change it undid.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Form writes stamp field attribution in the field's `/EMBD_Metadata` (`features/forms/internal/fieldAttribution.ts`): `create` stamps the creator, a value write that changes the value and a script's value effect stamp the filler, a reset clears it. The stamp is written inside the change's capture, so undo puts the previous one back. The form read reports the six attribution members; widget rows report none.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A form write checks each field against the caller's groups.
  - **Filling in:** a value or displayed text, each field a reset puts back, and the undo of a fill, need the field's group. A field a script calculates, or a script's show or hide, is allowed when the same change fills one of the caller's own fields.
  - **Signing:** the signature look, `signatures.prepare` and `complete` need `sign` on the field's group.
  - **Groups:** creating or moving a field, and copying a form bundle in, need `set-group` for a group other than the caller's own. A restoring import keeps each field's group.
  - **Values import:** a values import leaves out the fields the caller may not fill in.
  - **Default lock:** signing a signature field in a group, without a `lock`, locks the group's other fields as they are at signing, but not its signature fields. A field's group is read from and written to its `/EMBD_Metadata /GroupID`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Field scripts and the calculation order are written: `writeActionTree` builds an action tree with the runtime's creators, `writeFieldScripts` sets a field's events (skipping one already as written), and the form mutator keeps `/AcroForm /CO` in step with the calculate scripts. `forms.reorderCalculations` moves fields by neighbour; a `calculations.restore` undo step takes back what a change did to the order, where nobody changed it since. An update's undo by value covers scripts. `createDestination` moved to the destinations feature.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `FormExporter` and `FormImporter`: the form bundle's export, and its design and values imports as change ops (`forms.import`, `forms.importValues`), each recording its undo. A design import's undo deletes each field it made, with its widgets and calculation-order slot; a values import's puts back each value and its filler. A restoring import's undo and redo take `doc.forms.import`. Worker kinds `forms.export`, `forms.import` and `forms.importValues` replace the FDF/XFDF ones; `sniffFormat`, `FormReader.exportData` and `FormMutator.importData` are gone. `doc.apply` refuses a form import op.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The form read builds every widget row from the pages (only widget rows: another annotation's subtype is read, never its row), and the annotation read builds no widget row. Appearance batches render one family. `forms.updateWidget` runs as a form op with its undo; annotation ops refuse widgets. Form results carry the rows of the widgets they changed.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The `forms.deleteWidget` op: the widget leaves its field (field and widget dictionaries captured around it) and its page (the widget captured there). Its undo step brings it back at its place and re-attaches it, unless its field changed since; the undo's undo deletes it again.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) –
  - Widgets read and write an underline border, a dashed border's dash, and a check box's or radio button's check style.
  - Form writes report the widgets whose pictures changed (`redrawnWidgets`).
  - `forms.setDisplay` and `forms.setAppearanceText` are change ops; the form-effects batch and its `forms.applyEffects` job are removed.
  - A reset of fields already at their defaults, or a display that changes no widget, writes nothing: it can't be undone.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) –
  - Form values, resets, options and defaults are worked out by engine-core's rules and written with the fork's plain writers. A value a field already holds writes nothing and can't be undone.
  - Pages read their tab order; list boxes their top row; widgets their font as a face, so a registered font reads back as its key.
  - A widget takes a registered font. A widget update that changes only its colour or size keeps its font and size, and a free text's border colour change keeps its font.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – An annotation import runs as a change (`ChangeApplier` op `annotations.import`): kept under its `opId` with the record that undoes it, a retry answers again, and `meta.undoable` is `true`. Its undo removes each imported thread whole, where nothing changed since; a restoring import's undo and redo take the import's rights (`doc.annotate.modify` and `doc.annotate.import`) instead of the per-annotation delete rules. A stamping import checks each annotation as its create would. `doc.apply` refuses an import op.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – Resolve `PageRef` addresses at the worker boundary and emit the new page-identity record shapes: page state, revision tokens, annotation refs and DTOs, widget refs (`null` when unplaced), destinations, search matches, named-page targets, and the page fields of flatten, redaction, insert and scale results.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Push buttons are created (family code 1) and their widgets drawn by the runtime's push-button generator, with the caption written through `EPDFAnnot_SetMKText` and read back for push buttons only. A caption on another family's widget is refused; its `caption: null`, as its row reads, is dropped. A widget update draws the widget again only when the update's appearance decision says so, so a move, new actions or a row sent back keep the drawing a file has.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A reorder is one block move in a page's `/Annots`, planned against the page's stack: the rows land beside their own family's rows and the other family keeps its order. Each reorder's undo restores the old neighbours of the rows still where it left them. Page reorder and insert resolve a position to the index the engine moves to. Internal reads find an annotation's `/Annots` position from its ref, not from a row field.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `EventHub` and `SessionEventPublisher` moved to `@embedpdf/engine-core/runtime`: they run on the main thread beside a document handle, and this package is the engine host's.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A widget's actions are written: `writeWidgetActions` sets or removes each event's action through the runtime (`/A` for `activate`, the `/AA` entry for the others), from a widget's placement and from a widget update. On a field merged with its widget, the field's own scripts are left alone. The change ops check `doc.forms.script` for a script, submit or URI action, and an update's undo by value converts the read actions back to a write.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A widget's turn is read from and written to `/MK /R` (counterclockwise in the file, clockwise in the API), its box worked out from `/Rect`. A placement, by its `rect` or its `box`, is resolved once (`placedWidgetOf`), and its `rotation` is written before the field adopts the widget, so its appearance is drawn turned; a placement turn that isn't a quarter turn, or one with no place, is refused with `InvalidArg`. Box kinds' writers take the placed draft (`PlacedDraft`).

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Run every document write as one layer transaction. A write that fails leaves the document and its derived caches as they were; a commit that fails makes the session refuse later jobs with `DocNotOpen` until the document is opened again.

  Annotation updates, deletes and reorders find their annotations without loading the page, so none parses the page's content. A write that moves entries of a page's annotation list (a delete, a reorder, a flatten, a redaction, a merged form field's split) first turns the page's inline annotations into objects in place. Annotation updates and deletes check the caller's authority against what the write finds.

  Remove plain (non-layer) sessions and checkpoint rollback.

  `pages.insertBlank` inserts each page without loading it.

  Page flatten and redaction apply are all or nothing: a page that fails, or a cancel, rejects the call and leaves every page as it was, instead of keeping the pages before it.

  Name every annotation for life: by its object number, or, for an annotation the file stores inline, by the position it was born at, which it keeps after the layer gives it an object number. Pages inserted into a layer hold only objects. The engine no longer writes an `/NM` into an annotation it changes, and keeps no page revisions.

  Create objects at the object numbers a write names: annotations, blank pages, form fields, widgets and a merged field's split widget. A session that hands numbers out (`objectNumbers: 'session'`, the default) refuses a number it doesn't hold, spends the ones a write commits, and keeps them when it aborts; one the caller vouches for (`'caller'`) is created as asked. A write that would pass the highest object number a file should have is refused with `LayerFull`.

  Name every annotation a create makes without an `nm` with a fresh UUIDv7, widgets included, and give the copies of a stamping import fresh names. `SessionEventPublisher.publishWrite(opId, ...events)` replaces `publishLocal`: every event of a write carries its `opId` as `origin.tx`.

  A write request's `objectNumberFloor` raises the layer's last object number before the write, so what the write makes for itself is numbered from the floor. Opens, saved layer artifacts and a finalized signing candidate report the layer's last object number.

### Patch Changes

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Reads and writes use the `Annotation` type (was `AnnotationDTO`). An update that sends back the `file: null` a file attachment without an embedded file reads as changes nothing; removing an existing file is still refused.

- [#868](https://github.com/embedpdf/embed-pdf-viewer/pull/868) by [@bobsingor](https://github.com/bobsingor) – The write checks and import planners come from `@embedpdf/engine-core/validation`. Every annotation write is still checked against its kind's schema before its first native write, and a rect or box with `Infinity` or `NaN` in it is now refused with `InvalidArg` on `rect`, where it used to be written.

  An update writes what a viewer predicted for it: a field sent back as it reads is not a change and isn't written again, so nothing follows from it. A measured polygon that resends its vertices with a new color keeps its caption and label, where the label used to be worked out again; a changed value the kind can't write is still refused.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `forms.addWidget`'s answer lists every widget new to the field: for a merged field, the widget half it split off at its new number too, so a reader's rows follow where it went.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – Widget records are built through `formWidget` everywhere the engine reads or echoes them, so `ref` is always present; attach and detach resolve the widget from its annotation address.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – An attachment's bytes are found by the key its `resources.file` names.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A page picture draws form fields without the other annotations when asked: the widget pass no longer depends on drawing annotations.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A page whose parsed content is bigger than the whole parsed-page budget now
  stays parsed between the jobs that use it, so the tiles, reads and re-renders of
  a heavy drawing share one parse instead of parsing the page again for each job.
  Pages that fit stay beside it within the budget, and it closes when the pages
  jobs hold need that room.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Annotation changes check each annotation they touch: a widget takes `doc.forms.modify` and never the annotation permissions. This covers creates, updates, deletes, moves and their undo. A move carries the caller's authority into the worker, as updates and deletes do.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Renders pages in slices of 8 ms (`renderSliceMs`), letting the worker receive messages between them, so aborting a render stops it at the next slice instead of after the whole page. Requests that arrive during a render wait their turn in arrival order, and an aborted request that is still waiting is answered at once without running.

  The malformed-page error names the page's object number as `details.pageObjectNumber`.

  Keeps up to 128 MB of decoded images between read-only jobs (`decodedImageBudgetBytes` on the worker host), so tiles of image-heavy pages no longer decode the same images again. Any other job empties the store before it runs, and output stays byte-identical. On a plan drawn as one 35-megapixel JPEG, ten zoomed tiles take 21 ms instead of 490 ms.

  Keeps a page loaded between read-only jobs (renders, appearance renders, text, geometry, search) instead of parsing it again for every job, so the tiles of a page with millions of objects no longer each pay for a full parse. Output stays byte-identical to loading the page again: kept pages drop their decoded images between jobs, every other job closes kept pages before it runs, and at most one page with many objects is kept per runtime.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `doc.redaction.apply({ annotations })` applies a page's marks in one pass: their regions are redacted together, so an image under several marks is read and written once, and the page's other redaction marks stay.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A widget update that changes only its border style keeps the border's width, and one that changes only the width keeps the style. Before, a new style reset the width to 1, and a new width made a dashed border solid.

## 3.0.0-next.14

### Minor Changes

- [#827](https://github.com/embedpdf/embed-pdf-viewer/pull/827) by [@bobsingor](https://github.com/bobsingor) – Read and write PDF measurement dictionaries and viewports, derive labels on geometry or scale edits, and preserve imported labels on style edits. Move manual shape captions with rigid geometry transforms and validate measurement input before native writes.

  Avoid an additional full-document buffer copy when exporting a saved PDF.

- [#800](https://github.com/embedpdf/embed-pdf-viewer/pull/800) by [@LazyCompiler](https://github.com/LazyCompiler) – Local engines honour the `ignoreWhitespace` search flag: a query carrying it re-folds the cached page text with whitespace dropped, so `invoice` finds a letter-spaced `i n v o i c e`, and search cursors key on the flag so a resumed search never mixes hits from the two folds. Combining the flag with `regex` is rejected with `InvalidArg`.

## 3.0.0-next.13

### Minor Changes

- [#817](https://github.com/embedpdf/embed-pdf-viewer/pull/817) by [@bobsingor](https://github.com/bobsingor) – Read and write FreeText rich-text documents through the shared annotation services, preserve registered font keys on readback, and reject mismatched plain and rich text before applying a mutation. Default-style changes preserve explicit run overrides, while plain-text replacement resets run formatting.

  Carry font identity, editing authorization, and document font settings through the worker protocol.

- [#812](https://github.com/embedpdf/embed-pdf-viewer/pull/812) by [@bobsingor](https://github.com/bobsingor) – Add signature readers, revision and working-copy analysis, two-phase signing, and session-independent candidate finalization. Support signature-field creation and visual appearances, enforce declared document and field restrictions, and install completed signatures as new immutable bases.

  Preserve loaded bytes for unchanged or reverted edits. Use file-backed candidates, layer artifacts, overlays, and streamed downloads for native file sessions to reduce memory use, while retaining buffer-based support for WASM sessions.

## 3.0.0-next.12

### Minor Changes

- [#803](https://github.com/embedpdf/embed-pdf-viewer/pull/803) by [@bobsingor](https://github.com/bobsingor) – New `annotations.flatten` and `annotations.exportAppearance` worker jobs over the runtime's set-based flatten: resolve refs on the page, hand the set to one candidate plan, and either paint in place (bumping that page's revision and weak-annotation state like a page flatten) or into a scratch document returned as PDF bytes.

  Every page list now includes the catalog's named-page registrations (`namedPages`), read from the runtime with each value classified as page, template, or dangling. New `pages.setName` and `pages.removeName` worker jobs register, rename, or remove `/Names /Pages` entries and return the fresh layout; page deletion drops the registrations that pointed at the page.

  Annotation `/Name` is written and read as text: note and file-attachment icons map their ids to PDF names, stamps accept any non-empty name (standard or custom) and report custom names verbatim instead of collapsing them, and a stamp patch with `name: null` removes the entry without touching the appearance.

## 3.0.0-next.11

### Minor Changes

- [#793](https://github.com/embedpdf/embed-pdf-viewer/pull/793) by [@bobsingor](https://github.com/bobsingor) – The action model reader extracts the SubmitForm payload atomically (feature-detecting the Phase-4 runtime getters: an older runtime payload yields the bare recognized-inert node — the pin-lag skew case, unit-pinned; a NEW runtime withholding an unresolvable `/F` degrades the whole node to `unknown` + `payload-dropped`). `/Fields` targets and the URL/CharSet strings charge the existing aggregate budgets.

- [#793](https://github.com/embedpdf/embed-pdf-viewer/pull/793) by [@bobsingor](https://github.com/bobsingor) – The action-model walker now materialises interpreter payloads (destinations, URIs + `/IsMap`, named-action names, Hide targets + `/H`, ResetForm three-state fields + exclude, file specs) with reserve-before-allocate budgeting — payload lengths are charged against the aggregate read budget before any scratch buffer is allocated, and name-tree script names ride the same budget. `readActionModel` and the annotation/form field readers take the owning document pointer; `readDestination` moved to a shared `features/destinations/` home. The link target is now a pure projection of the payload-carrying activate tree (`linkTargetFromActionTree`) — the duplicate native root-read is gone, an `incomplete` tree projects `unsupported`, and a malformed `/A` no longer silently falls back to `/Dest`.

## 3.0.0-next.10

### Minor Changes

- [#788](https://github.com/embedpdf/embed-pdf-viewer/pull/788) by [@bobsingor](https://github.com/bobsingor) – Read and write annotation subjects and text review states, preserve current
  annotation state during sparse writes, and use `EPDFAnnot_SetRect` for moves
  that must not regenerate appearances. Event delivery now reports gaps that
  require a full client refresh.

## 3.0.0-next.9

### Minor Changes

- [#772](https://github.com/embedpdf/embed-pdf-viewer/pull/772) by [@bobsingor](https://github.com/bobsingor) – Implement blank-page insertion with PDFium and dispatch the new
  `pages.insertBlank` worker request. The implementation validates page size,
  count, and destination index, creates persistent blank pages, and returns
  their new page object numbers and layout.

## 3.0.0-next.8

### Minor Changes

- [#783](https://github.com/embedpdf/embed-pdf-viewer/pull/783) by [@bobsingor](https://github.com/bobsingor) – `WorkerHost` accepts an optional injected `WorkerImageEncoder` (third
  constructor argument) and dispatches the new `*.renderEncoded` kinds
  through it on a narrowly-scoped async path. No new dependencies: the
  native encoder stays in the injecting package. Hosts without an encoder
  (browser/local workers) reject those kinds with `NotImplemented`;
  existing two-argument construction is unchanged.

## 3.0.0-next.7

## 3.0.0-next.6

### Patch Changes

- [#768](https://github.com/embedpdf/embed-pdf-viewer/pull/768) by [@bobsingor](https://github.com/bobsingor) – Bound individual annotation-appearance raster allocations at deep zoom by reducing the effective appearance scale while preserving the original placement rectangle. Oversized page-spanning appearances now degrade softly instead of exhausting the wasm heap with multi-gigabyte bitmap requests.

## 3.0.0-next.5

### Minor Changes

- [#759](https://github.com/embedpdf/embed-pdf-viewer/pull/759) by [@bobsingor](https://github.com/bobsingor) – Build validated full-fidelity page text snapshots from the runtime's text and character-map calls. Search now converts matched string offsets back into character-space ranges before producing hit geometry, so search, selection, and copied text remain aligned when extracted text diverges from PDF character slots.

## 3.0.0-next.4

### Minor Changes

- [#755](https://github.com/embedpdf/embed-pdf-viewer/pull/755) by [@bobsingor](https://github.com/bobsingor) – Replace the parallel `rects[]` and `quads[]` geometry on `SearchMatch` with canonical `segments: PdfTextSegment[]`, validated by `PdfTextSegmentSchema`.

  Search tokens now always encode `format=segments1`, preventing newer clients from consuming stale CDN-cached responses with the old geometry shape; old tokens fail decoding instead.

- [#755](https://github.com/embedpdf/embed-pdf-viewer/pull/755) by [@bobsingor](https://github.com/bobsingor) – Persist and render caret rotation through the engine annotation services.
  - Read and write the caret `rotation` and `unrotatedRect` metadata pair during create, patch, and list operations.
  - Treat caret subtype 14 as box-family when rendering annotation appearances, returning a rotation-stripped raster placed by the logical box so consumers do not double-rotate it after reload.

- [#755](https://github.com/embedpdf/embed-pdf-viewer/pull/755) by [@bobsingor](https://github.com/bobsingor) – Reads boxes, oriented cells, flags, and text orientation through the new runtime geometry call, preserving the compact upright wire shape while emitting rotated runs for non-upright glyphs. Native page-redaction failures are now reported instead of being mistaken for pages without redaction annotations.

## 3.0.0-next.3

## 3.0.0-next.2

## 3.0.0-next.1

## 3.0.0-next.0

### Major Changes

- [#711](https://github.com/embedpdf/embed-pdf-viewer/pull/711) by [@bobsingor](https://github.com/bobsingor) – Introduces the runtime-independent Engine v3 service implementations. The same document, page, annotation, form, search, and mutation logic runs over both the local WASM runtime and CloudPDF's native worker runtime.
