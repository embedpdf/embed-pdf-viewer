# @embedpdf/engine-core

## 3.12.0

### Patch Changes

- [#1336](https://github.com/embedpdf/embed-pdf-viewer/pull/1336) by [@bobsingor](https://github.com/bobsingor) – `analyze()` and `validateSignatures()` judge more changes made after a signature the way Acrobat does: a signature given to another field, a form that moved or changed, and a new field in a list that is an object of its own (`SIGNATURE_POLICY_VERSION` 10).
  - **A signature in another field.** When an update sets a signature, or a copy of it, as the value of another signature field, both fields read `forbidden`. They read as validly signed. Signatures made after that change keep their own verdict, and one signature that was in two fields when it was made stays valid for both.
  - **A form that moved.** A form that an update keeps in another object is compared with the one it replaces, and reads `unchanged` when it says the same, or `permitted` when a field is filled in or signed in the same change. It read `forbidden` in most cases. A form that moved between the document catalog and an object reads `forbidden`, and so does one that lost a field or gained anything a later change may not add. They read `permitted` in some cases.
  - **How a form draws its fields.** A change of the form's default appearance (`/DA`), text alignment (`/Q`) or `/NeedAppearances` reads `forbidden`. It read `permitted`. Taking `/NeedAppearances true` away is allowed. A font of its default resources (`/DR`) may change with the form, also when they are an object of their own; that read `forbidden`.
  - **A list of fields in an object of its own.** A document timestamp or another signature in a new field reads `permitted` when the form's `/Fields` list is an object of its own, as it does for a list inside the form, also when validation data follows it. It read `forbidden`. The list may only grow, at its end.
  - **After a timestamp other software made.** Such a timestamp can give the page a copy of its resources, or declare an extension. The signatures before it now stay `permitted` when validation data in a new store, another timestamp or a metadata change follows it, and also when a comment follows one that declares an extension. Most of these read `forbidden`.
  - **Names in a file.** A changed entry counts as a change whatever its name is. With some unusual names it was missed, and the change could read `permitted`.

- [#1340](https://github.com/embedpdf/embed-pdf-viewer/pull/1340) by [@bobsingor](https://github.com/bobsingor) – `analyze()` and `validateSignatures()` read `unchanged` when only data to check signatures with was added after a signature, as Acrobat says "not modified" (`SIGNATURE_POLICY_VERSION` 10). They read `permitted`, as they do for a filled-in field.

  The same holds for what is written beside it: the document information and metadata, the catalog's version and extensions, and the flags and default resources of the form. A filled-in field, a comment, a new field and another signature still read `permitted`. A certification that allows no changes still refuses all of it.

  **The drawing of a field.** When an update gave a field another drawing and wrote the field itself again as it was, the change was missed and could read `unchanged`. It reads `permitted`, as it does when the field is left alone. A drawing that two fields share reads `forbidden` then, also when a signature locks one of them.

  **What a timestamp copied.** Some software gives the page a copy of its resources, or the file a copy of its catalog, when it adds a document timestamp. A signature before it stays `permitted` when an app then writes the original again as it was. It read `forbidden`.

## 3.11.0

## 3.10.0

### Minor Changes

- [#1285](https://github.com/embedpdf/embed-pdf-viewer/pull/1285) by [@bobsingor](https://github.com/bobsingor) – A signature needs no field: `doc.signatures.prepare({})` seals or certifies a document with nothing to place on a page first.
  - Without a `field` the engine makes one, as it does for a document timestamp: a name no other field has (`Signature1`, `Signature2`, and so on) and one widget of no size on the first page, in the same revision as the signature. `SignaturePrepared.field` names it. It failed with `InvalidArg`.
  - It works on a certified document that allows signing, where creating a field is refused.
  - It needs `doc.sign`, not the right to sign a group's fields, and takes no `appearance`.
  - `SIGNATURE_WITHOUT_FIELD_SINCE` is the version it arrived in on the wire.

- [#1292](https://github.com/embedpdf/embed-pdf-viewer/pull/1292) by [@bobsingor](https://github.com/bobsingor) – `sync.apply()` now includes `authorId` on each `dropped` entry, with the user ID supplied for that record or `null` for trusted input.

  With name prefixes, an edit can wait for its annotation and be refused during someone else's call. Use `drop.authorId` to identify the sender and `drop.record.key` to identify the annotation. If you construct `SyncDrop` values yourself, including in test doubles, supply the new required field.

### Patch Changes

- [#1291](https://github.com/embedpdf/embed-pdf-viewer/pull/1291) by [@bobsingor](https://github.com/bobsingor) – With name prefixes, an edit or a delete that `sync.apply()` holds until its annotation arrives can no longer be lost to someone else's change with the same revision.

  The second change was reported as `superseded`, even when the first was then refused, so a moderator's delete could be missing on a device that got the changes in that order. Each author's change now waits and is checked on its own.

- [#1284](https://github.com/embedpdf/embed-pdf-viewer/pull/1284) by [@bobsingor](https://github.com/bobsingor) – `analyze()` and `validateSignatures()` follow Acrobat in three more places when they judge a change after a signature (`SIGNATURE_POLICY_VERSION` 9).
  - An object a comment points at, such as its page or a font, is judged by its own rules. It was judged as part of the comment.
  - A signature or a document timestamp added to a certified form reads `permitted` when the page has a comment too. It read `forbidden` after a certification that allows form filling and no comments.
  - A signature field added under a name an earlier signature locked reads `forbidden` for that signature. A lock on every field so also rules out a later signature or document timestamp in a new field, which the engine already refuses to make. Validation data stays `permitted`.

## 3.9.0

### Patch Changes

- [#1282](https://github.com/embedpdf/embed-pdf-viewer/pull/1282) by [@bobsingor](https://github.com/bobsingor) – Recognize an unchanged page resource dictionary, an ESIC extension declaration and an equivalent catalog copied when adding a document timestamp. The same checks apply after adding validation data in a later revision. Revision analysis uses signature policy version 8.

## 3.8.0

### Minor Changes

- [#1251](https://github.com/embedpdf/embed-pdf-viewer/pull/1251) by [@bobsingor](https://github.com/bobsingor) – Keep confirmed and trusted annotation replies when the waiting area fills. A server answer, a restored checkpoint or a delete can hide accepted replies until their parent returns.

  Each authenticated writer now has a separate allowance for replies that need to wait. The engine resolves links across the batch first. When a checked revision exceeds its writer's allowance, `sync.apply` keeps the revision held before the call and reports `waiting-full` for the eligible revisions of that key in the batch.

  The engine bounds the work it spends resolving dependent refusals. If it reaches that limit, `sync.apply` rejects the entire call with `PayloadTooLarge` and reason `sync-too-complex`. Send the original changes separately or send smaller groups of snapshot records.

  Use `splitSyncSnapshot` to divide a large snapshot into ordered transfers. Each part includes the resources its rows use. Trusted client snapshots passed directly to `apply` can still exceed the JSON manifest limit. Each call now checks the entire snapshot for a maximum of 2,000 distinct resources and 50 MiB of resource bytes. Split larger snapshots before applying them.

  Client and server transfers and offline recovery now place early replies as soon as their parent appears. Sending the same rows in smaller batches keeps consecutive threads together in the page stack.

- [#1253](https://github.com/embedpdf/embed-pdf-viewer/pull/1253) by [@bobsingor](https://github.com/bobsingor) – Export `SyncCheckpointHeader` from `@embedpdf/engine-core` so storage adapters can name the header separately from a full checkpoint.

## 3.7.0

### Minor Changes

- [#1216](https://github.com/embedpdf/embed-pdf-viewer/pull/1216) by [@bobsingor](https://github.com/bobsingor) – Add annotation sync records, stable keys, revision helpers and JSON codecs to `@embedpdf/engine-core`. Backends can use `checkSyncRecord` to check a write against its author's rights and stamp the accepted record with their user ID. A delete keeps whose annotation it was, so a later change to it is checked as a change to that person's annotation. Records travel as JSON with size and hash checks. Version 1 identifies an optional saved layer by its SHA-256 hash. Replies edited or created in the same batch that removes their parent retain their final contents and resources until the parent returns.

  The sync planners and state tables are engine implementation details available only from `@embedpdf/engine-core/runtime`. They may change independently of the record format.

- [#1217](https://github.com/embedpdf/embed-pdf-viewer/pull/1217) by [@bobsingor](https://github.com/bobsingor) – Add client and server ordering to the local annotation sync API. Choose `sync: 'client'` or `sync: 'server'` at open and narrow `DocumentSync` by its `order` property. Omit the option or pass `null` to disable tracking. Disabled handles report `order: null`.

  The package root exports the sync types, key helpers and JSON codecs. Use `SyncSubmission` to retry an edit with its original ID and `parseSyncAnswer` and `stringifySyncAnswer` to exchange the server's decision. Each answer names the original PDF and saved layer, and covers every submitted key. Unsupported change and answer versions report `InvalidArg` with reason `unsupported-version` and the expected and received versions.

  Backends can use `reconcileSyncChange` from `@embedpdf/engine-core/validation` to check a submission against document permissions and existing owners, assign revisions, and return confirmed rows and refusal reasons. The package includes JSON examples for implementing the same decisions in other languages.

- [#1239](https://github.com/embedpdf/embed-pdf-viewer/pull/1239) by [@bobsingor](https://github.com/bobsingor) – Add `SyncApplyOptions.author` and `OpenOptions.annotationNamePrefix` to the annotation sync API. Author checks require a user ID and valid scope. A delete that arrives before the annotation now requires permission to delete the author's own annotation.

  Synchronization now includes the note when creating a popup or undoing a popup move changes the note’s open flag.

- [#1244](https://github.com/embedpdf/embed-pdf-viewer/pull/1244) by [@bobsingor](https://github.com/bobsingor) – Add the optional `syncStorage` contract for server-ordered local documents. Storage adapters reserve one file version per account, load a complete checkpoint and commit incremental changes atomically. Test custom adapters with `runSyncStorageConformance` from `@embedpdf/engine-core/conformance`. Subscribe to `sync.recovery.onFailure` to retry persistence while the original operation is still pending. The recovery status tells callers when they must reopen. Check `sync.recovery.canDownloadCopy` before offering `downloadCopy()` to save local changes separately. Malformed checkpoint records report `invalid-checkpoint`. A newer format reports `unsupported-version`. Configure storage calls, worker replies and user retry decisions separately with `storageTimeoutMs`, `workerTimeoutMs` and `retryDecisionTimeoutMs`.

  Use `stringifySyncSnapshot` and `parseSyncSnapshot` for JSON broadcasts of accepted rows and for complete snapshots. They carry referenced resources as base64 and enforce the transfer limits. The `SyncSnapshot` object contains only `base`, `records` and `resources`. The JSON helpers add and validate `format: 'embedpdf/sync-snapshot'` and `version: 1`. Parsing reports `unsupported-version` before reading records from a different version and verifies resource hashes for supported messages.

  The local engine types now preserve the sync choice through `open()` and `doc.with()`. When the order is dynamic, check `doc.sync.order` to select the available methods.

### Patch Changes

- [#1233](https://github.com/embedpdf/embed-pdf-viewer/pull/1233) by [@bobsingor](https://github.com/bobsingor) – Keep the final accepted version of each annotation when applying sync records, including the checked author and the owner of a deletion. Apply results still identify the records the caller submitted.

  Keep peer revision ordering separate from server answers. Pending edits preserve the newest confirmed server row even when replies arrive out of order or a server revision matches a provisional one.

- [#1245](https://github.com/embedpdf/embed-pdf-viewer/pull/1245) by [@bobsingor](https://github.com/bobsingor) – `unflatten` and `flatten` now refuse a key with a `__proto__`, `constructor` or `prototype` segment, and `unflatten` follows only the fields its result holds itself.

## 3.6.0

### Minor Changes

- [#1212](https://github.com/embedpdf/embed-pdf-viewer/pull/1212) by [@bobsingor](https://github.com/bobsingor) – `runSignatureConformance()` checks what a signing candidate's digest tells: two candidates of the same document with the same inputs and signing time have different digests, for a signature and a document timestamp, and a signed revision's `/ID` gets a new second half while an encrypted file keeps its first. `SignatureConformanceFixtures` takes an optional `encrypted` fixture with its `password` for the encrypted file. Layer sessions in the suite now open with every permission, as its other sessions do.

## 3.5.0

### Minor Changes

- [#1163](https://github.com/embedpdf/embed-pdf-viewer/pull/1163) by [@bobsingor](https://github.com/bobsingor) – Who fills a form field in is one fact, `FormField.assignment`: one group's signers (`{ kind: 'group', groupId }`), anyone (`{ kind: 'anyone' }`), or no one in particular (`{ kind: 'unassigned' }`). Every user who may fill in some field may fill in a field anyone fills in, whatever group their permission names; a user who may fill in no field still can't, and a group's permission still doesn't reach an unassigned field.
  - **The type.** `FieldAssignment` is the union, in the public list both engine packages export. `FormField.groupId` stays, and reads the group's id, or `null` for anyone and unassigned.
  - **Writes.** `FormFieldDraft` and `FormFieldPatch` take `assignment` beside `groupId`, its shorthand: a group id for that group, `null` for unassigned. Either works from any assignment; both in one write, or `{ kind: 'anyone' }` on a signature field, is refused with `InvalidArg` (`details.field: 'assignment'`). `draftAssignment()` and `assignmentAfter()` work out what a create and an update leave, as the engine does; `assignmentOfGroup()`, `groupIdOfAssignment()` and `assignmentsEqual()` go between an assignment and a group id.
  - **The checks.** `checkFieldAction()`, `allowsFieldWrite()` and `authorizeFieldWrite()` take a `FieldAssignment` beside a group id alone, and `DocumentSecurityService.allowsField('fill' | 'sign', field)` reads the field's `assignment`, else its `groupId`. A field anyone fills in takes any fill right: `doc.forms.fill`, `fields:fill:all` or a `fields:fill:group=…`.
  - **Rights.** `authorizeFieldAssignment()`: a group takes `fields:set-group` for it, anyone `fields:set-group:all`, since it reaches every group, and unassigned nothing. `fieldRights().setGroup` is `{ all: true }` exactly when a user may give a field to anyone.
  - **Prediction.** `formFieldOfDraft()` and `formFieldAfter()` give the assignment, and the `groupId` it reads as, as the engine reads them back.
  - **The wire.** A named `FieldAssignment` component, a closed union on `kind`. `FormFieldDTOSchema` reads a field of a server older than `assignment` by its group, and `completeFormBundle()` does the same for a bundle kept from before it. `FIELD_ASSIGNMENT_SINCE` (`'3.5'`) is the version it arrives in on the wire.
  - **Conformance.** `runAnyoneFieldsConformance()` and its fixture `ANYONE_FIELDS_PDF` hold both engines to the rules, the lock included.

  A field built by hand as a `FormField` (a test fixture) needs `assignment`.

- [#1168](https://github.com/embedpdf/embed-pdf-viewer/pull/1168) by [@bobsingor](https://github.com/bobsingor) – A form field says which signed signature locked it: `FormField.lockedBy` is a `FieldSignatureLock` (`{ signatureIndex, source }`, `source` being `'fieldmdp'` or `'lock'`), or `null`.
  - **The one lookup.** `fieldLockRefusing(action, fieldName, protection, enforced)` gives the lock that refuses a fill or a signing of a field: a signing whatever the policy, as the runtime authors no signature into a locked field, a fill only where the engine enforces the document's signatures. `fieldSignatureLockOf()` turns a document's lock into what a field reads. `DocumentFieldLock` now extends `FieldSignatureLock`.
  - **The check.** `DocumentSecurityService.allowsField('fill' | 'sign', field)` takes the field's `name` beside its group and assignment, and answers `false` for a field such a lock covers. A target without a `name`, as 3.4 callers pass, is checked as before.
  - **The wire.** A named `FieldSignatureLock` component. `FormFieldDTOSchema` reads a field of a server older than `lockedBy` as locked by nothing, and `completeFormBundle()` does the same for a bundle kept from before it. `FieldSignatureLock` is in the public list both engine packages export.
  - **Conformance.** `runFieldLocksConformance()` and its fixture `FIELD_LOCKS_PDF`, a sealed file whose lock leaves the locked fields not read-only, hold both engines to the rule.

  A field built by hand as a `FormField` (a test fixture) needs `lockedBy`.

- [#1173](https://github.com/embedpdf/embed-pdf-viewer/pull/1173) by [@bobsingor](https://github.com/bobsingor) – A form field holds a placeholder: `FormField.placeholder`, the text the form's author wrote to show in the field while it is empty, such as `'name@example.com'`. It is kept with the field, beside its `purpose`, and is never the field's value. Every kind of field holds one or `null`, and the engine reads nothing into it: which fields show one, and how, is its reader's to decide.
  - **Writes.** `FormFieldDraft` and `FormFieldPatch` take `placeholder`: a text, or `null` for none, which a draft also says by leaving it out. It takes what a purpose takes: 1 to 256 characters with no white space at its start or end and no NUL character. Anything else is refused with `InvalidArg` (`details.field: 'placeholder'`), not trimmed. `isFieldPlaceholder()` and `checkedPlaceholder()` are the rule, as `isFieldPurpose()` and `checkedPurpose()` are a purpose's.
  - **Prediction.** `formFieldOfDraft()` and `formFieldAfter()` give the placeholder as the engine reads it back.
  - **Transfer.** A form bundle's field carries it, a copy and an import write it, and `completeFormBundle()` reads a bundle kept from before it with `placeholder: null`.
  - **The wire.** `FormFieldDTOSchema` reads a field of a server older than placeholders with `placeholder: null`, and the draft and patch schemas take the member. `FIELD_PLACEHOLDER_SINCE` (`'3.5'`) is the version it arrives in on the wire.
  - **Conformance.** `runFieldPlaceholderConformance()` and its fixtures `FIELD_PLACEHOLDER_PDF` and `FIELD_PLACEHOLDER_SIGNED_PDF` hold both engines to the rules: text in any language through a save, an undo, a copy and an import, and what a signature allows.

  A field built by hand as a `FormField` (a test fixture) needs `placeholder`.

- [#1174](https://github.com/embedpdf/embed-pdf-viewer/pull/1174) by [@bobsingor](https://github.com/bobsingor) – `FIELD_PLACEHOLDER_MAX_LENGTH`, the most characters a form field's placeholder takes, is exported beside `isFieldPlaceholder()` and `checkedPlaceholder()`, so a settings panel gives its input the limit the engine checks.

- [#1162](https://github.com/embedpdf/embed-pdf-viewer/pull/1162) by [@bobsingor](https://github.com/bobsingor) – Deprecate `FormField.filledBy`, `filledByName` and `filledAt`: they always read `null`, because a fill no longer records who filled a field in. A fill writes only the value and its drawing, as every PDF app does, so a signature made before it stays valid. `FormValuesImportOptions.attribution` is deprecated too and has no effect. All four go in 4.0. `runFormAttributionConformance` takes a `sign` option, for an engine whose server judges a completion's CMS.

- [#1181](https://github.com/embedpdf/embed-pdf-viewer/pull/1181) by [@bobsingor](https://github.com/bobsingor) – `isKeystrokeOfFormat(format, keystroke)` is exported from `@embedpdf/engine-core/runtime`: whether a field's keystroke script is the one its date or time `format` goes with.

  A field's `format` is read from its format script alone, so a field can show a date without checking one. This tells a caller that the file asks for the check too. The form plugin uses it to check a dropdown's date itself where the document's scripts run, since a dropdown's keystroke script is not run.

- [#1190](https://github.com/embedpdf/embed-pdf-viewer/pull/1190) by [@bobsingor](https://github.com/bobsingor) – `doc.forms.repeat(ref, { pages, as })` shows a form field at the same place on more pages, as one change: on every page (`pages: 'all'`) or on the pages named. It is the new change op `forms.repeat` (`field`, `pages`, `as`, `objectNumbers`), so it works on the local and the cloud engine, goes in a change with other ops, and one undo takes all of it away.
  - **What a page gets** follows from what the field holds, unless `as` says: one more widget of the field (`'boxes'`) for a field with a value, a new field (`'fields'`) for an image field. A signature field is refused with `InvalidArg`.
  - **What is repeated** is every widget the field has on the page of its first one. The place is measured from the top-left corner of the page as it is shown, so a copy on a page shown turned stands where a reader sees the original and reads the same way, and a copy that would stand past the edge of a smaller page is moved in.
  - **As boxes** a page the field already shows on is left as it is, and a radio group gets `radiosInUnison` in the same op. **As fields** each page but the field's own gets a field named as a copy is (`initials_2`), with no value.
  - **It resolves** `FormRepeatResult`: `as`, `fields` (the field as it is now, or the new fields), `widgets` (the new widgets' rows), `dropped` and `meta`. Its result item has the same members, and an undo of a repeat answers the same item with `undone: true`.
  - **Events.** As boxes one `forms.widgetAdded` for the field, with every new widget's row; as fields one `forms.created` per field. An undo is one item too, with `undone: true`: as boxes it fires one `forms.widgetRemoved`, whose `meta.changedWidgets` names the widgets that went, and as fields one `forms.deleted` per field, its item's `fields` holding the fields that went.
  - **Limits.** A repeat reaches at most `BundleLimits.pages` pages and makes at most `BundleLimits.items` widgets and fields; more is refused with `PayloadTooLarge` before anything is written.
  - **Versions.** `forms.repeat` arrived in 3.5 (`CHANGE_KIND_SINCE`): a client holds it back from an older server, and a server sends an older client `full-refresh` in its place.

  The rule is one pure function, which the engine applies and a viewer can use: `planFormRepeats` (with `formRepeatPlaceOf`, `formRepeatRefusalOf`, `formRepeatDefaultOf` and the types `FormRepeatAs`, `FormRepeatOptions`, `FormRepeatPage`, `FormRepeatPlan`, `PlannedRepeatWidget`), and `planFormRepeat` in `@embedpdf/engine-core/validation`, which also checks each new field against the create schema. `addedWidgetChecked` says whether a widget added to a checkbox or a radio group shows checked.

  `runFormRepeatConformance` in `@embedpdf/engine-core/conformance` checks all of it on any engine. Its fixture is `REPEAT_PAGES_PDF`, four pages with one shown turned and one smaller, and its options are `FormRepeatConformanceOptions`.

  `planFormRepeats` takes `limits` (`FormRepeatLimits`) and refuses past them with `PayloadTooLarge` before it plans anything. `formRepeatScopeOf` says what a repeat would reach (`FormRepeatScope`: the pages that get something and how many widgets and fields it makes) without planning any of it, for a viewer to check a repeat before it sends it.

- [#1191](https://github.com/embedpdf/embed-pdf-viewer/pull/1191) by [@bobsingor](https://github.com/bobsingor) – A checkbox's and a radio group's `hasValuesList` says whether the PDF names its widgets' values in a list in the field (`/Opt`), as Acrobat does for values that repeat or aren't plain names: each widget's `exportValue` is then the list's entry at its place, and its `onState` only a key. An answer from a server without it reads `false`. `addedToggleStates` gives the on-state names of new checkbox or radio widgets: the one given, else the one the field's widgets of the same value have, else the value itself, or in a group with `hasValuesList` the lowest number its widgets don't use. `planFormRepeats` keeps each copy's on-state (`PlannedRepeatWidget.onState`), so the copies of one value go on together in such a group too. `runFormRepeatConformance` checks such groups: copies and new buttons read back their values and switch in unison, a list that repeats the on-state names, a list of one `Yes`, a deleted button, and undo and redo with the list read from the saved file.

- [#1165](https://github.com/embedpdf/embed-pdf-viewer/pull/1165) by [@bobsingor](https://github.com/bobsingor) – A push button can hold an image, as Acrobat's image field does: `doc.forms.setButtonImage(field, image | null)` puts a PNG, a JPEG or a one-page PDF in every widget of the field, or takes it out. The image is one part of the button's look, which is drawn from the image, the caption and the layout.
  - **`layout` on a widget** (`WidgetLayout`): where a push button's widget shows its caption and its image (`/MK /TP`): `'caption'`, `'image'`, `'caption-below'`, `'caption-above'`, `'caption-right'`, `'caption-left'` or `'caption-over'`. All seven read from the file, and a placement (`create()`, `addWidget()`) and `updateWidget()` write any of them. Every other widget reads `null` and refuses one; a push button's widget always has one, so `null` is refused there.
  - **`hasImage` on a push button** (`PushButtonField`): whether one of its widgets has an icon (`/MK /I`), one `setButtonImage()` put in or another app made.
  - **`takesImage` on a push button** (`PushButtonField`, its draft and its patch): whether it is an image field, which a person fills with a picture. A PDF has no such field type: Acrobat's is a push button whose press runs one script, `event.target.buttonImportIcon()`, so the engine reads the fact from that script and writes the script when the fact is set. It reads `true` when the button has a widget and every widget's activation action or mouse-up action is that script and nothing else; a button that only shows an image, a logo say, reads `false`, and so does one whose press does anything else. `takesImage: true` in `create()` or `update()` writes the script as each widget's activation action, as Acrobat writes it, and `false` takes it off each widget whose press is exactly it. It is form design and takes no `doc.forms.script`. It is refused with `InvalidArg` (`details.field: 'takesImage'`) when a widget's press already runs another action, which is never overwritten, when a create names it beside a widget's `actions.activate` or `actions.mouseUp`, when the button has no widget, and on any other kind of field. A widget added to an image field gets the script too, and a copy and an import of an image field make one without `doc.forms.script`. `takesImageOf()`, `pressImportsIcon()`, `isImportIconScript()` and `IMPORT_ICON_SCRIPT` are the reading, and `formFieldOfDraft()` and `formFieldAfter()` predict the write.
  - **A predicted widget holds its actions as a read does.** `widgetAfterPatch()`, `formFieldOfDraft()`, `annotationOfDraft()` and `applyAnnotationPatch()` give a widget's `actions` the shape a read gives: each written event as its `PdfActionTree`, with its `subtype`, a `uri`'s `isMap` and a submit's whole `payload`; an event the write leaves out kept, an event set to `null` and `actions: null` removed, and `null` when no event is left. Until now the written patch replaced the row's `actions` as it was written, so a predicted row lost the events a patch left out and held actions no reader of a read could follow. `actionReadOf()` is the rule for one action, the inverse of `actionWriteOf()`, and `widgetActionsAfter()` for a widget's patch; `actionTreeOf()` and a format's scripts follow the same rule. A created push button's predicted `takesImage` follows its rows, so one whose placements write the import script itself reads `true` before the engine answers too. `pressPatchOf()` is what a `takesImage` write writes to one widget.
  - **`doc.forms.setButtonImage()`** is filling in: it takes `doc.forms.fill`, or `fields:fill` for the field's group (any signer's, for a field anyone fills in), and a field a signature locked refuses it with `ProtectedDocument`. A signing that names no lock locks a field anyone fills in once it holds an image, as it does one that holds text. It is one change with one undo step, the op `forms.setButtonImage` of `doc.apply` (`{ field, image }`), and emits `forms.updated`. Each widget shows the image as its `layout` says, which is left as it is.
  - **A place added later gets the image:** `addWidget()` on a push button that holds one gives the new widget the same image, as a text field's new widget shows its value. It shows it as the placement's `layout` says; without `layout: 'image'` the new place keeps the image and shows its caption.
  - **The image is stored once**, however many push buttons, signature fields and stamps show it. A copy with its values (`doc.forms.copy()`) keeps a push button's image, and a form bundle carries it as the widget's `image` resource, once. A field marked `noExport` exports without it (`hasImage: false`, no resource), as without its value.
  - **Signatures: an image is filling in.** `doc.signatures.analyze()` counts a push button's image as filling in, as Acrobat does: putting one in or taking it out (a change of `/MK /I` and nothing else in `/MK`, and the drawing under it) is `permitted` after an approval signature and after a certification that allows form filling. A field a signature locked stays `forbidden`, and so does a change to a button's caption, colors or layout under such a certification.
  - **Reading an older side:** a field or a bundle without `hasImage` or `takesImage` reads `false` for it, and a widget row without `layout` reads `'caption'` for a push button's and `null` for any other (`WidgetDTOSchema`, `FormFieldDTOSchema`, `completeFormBundle()`). `BUTTON_IMAGE_AND_LAYOUT_SINCE` (`'3.5'`) is the version they arrive in on the wire, `takesImage` in a draft and a patch too, and `forms.setButtonImage` is a change kind of that version. On the wire the op names its image's part as `resources: { image }` (`ButtonImageResourceKeysSchema`).

- [#1187](https://github.com/embedpdf/embed-pdf-viewer/pull/1187) by [@bobsingor](https://github.com/bobsingor) – `fieldHoldsValue(facts)` is the one rule for whether a form field holds a value, with `fieldValueFactsOf(field)` and the type `FieldValueFacts`: text that isn't empty (a text field, a dropdown), a checkbox or a radio button that is on, a selected option (a list), a picture (a push button). A signature field holds none, signed or with a mark drawn in it.
  - **The rule reads a kind and one fact,** so the engine answers it from its own reads and a viewer from a field it has read: `fieldHoldsValue(fieldValueFactsOf(field))`. A radio group is judged by its buttons, not by the value it exports.
  - **The engine's default lock asks it.** A signing with no lock of its own locks the fields anyone fills in that hold a value, as it did: the answer for every kind is the one it was.
  - **Conformance.** `runSigningFlowConformance()` holds an engine to signing as a person's last step: a mark drawn into a signature field seals and locks nothing, a signing with no `appearance` keeps the mark the field shows (and shows nothing for a field that holds none), what was written before the signing is inside the signed revision, the signature locks its signer's group and leaves the next signer's fields open, once a signing is prepared the form reads as it will be sealed and takes no change until the signing is completed or cancelled, and after the next signer finished the same way the changes since the first signature are permitted. It also pins the rule kind by kind against what the default lock locks. It is exported from `@embedpdf/engine-core/conformance` with `SigningFlowConformanceOptions` and `SigningFlowSigning`.

  No engine behavior changed.

### Patch Changes

- [#1161](https://github.com/embedpdf/embed-pdf-viewer/pull/1161) by [@bobsingor](https://github.com/bobsingor) – A new look on a signature field that nobody signed no longer reads as a forbidden change.

  A mark drawn into such a field (`forms.setSignatureAppearance()`) and saved after someone else signed made `analyze()` and `validateSignatures()` read that earlier signature as `forbidden`: "is referenced from object N at AP/N and no rule explains it". Acrobat keeps the signature valid: after an approval signature it reports the document as not modified, and after a certification that allows form filling (`permission: 2`) it reports a permitted change. The engine now reads it as `permitted`, with the rule `signature-appearance`, when the field and its widgets change their `/AP` and nothing else and everything the new appearance draws with is new.

  A new look on a signed field stays `forbidden`: it replaces the look the signature was made with. Acrobat doesn't report that change. When an unsigned signature field changes more than its appearance, the analysis now names the keys that changed instead of every reference to the field.

  `SIGNATURE_POLICY_VERSION` is 6, so analyses cached on the cloud are computed again.

## 3.4.0

### Minor Changes

- [#1140](https://github.com/embedpdf/embed-pdf-viewer/pull/1140) by [@bobsingor](https://github.com/bobsingor) – A new form field is in no group unless its draft names one, and `groupId: null` takes a field out of its group. Both engines follow the same rule.

  **This changes what a create does.** Until now a field created without a `groupId` went in the session's own group (`identity.groupId`). It is now in no group. Only a session whose identity has a group, and that creates a field without naming one, sees a difference. To keep the old result, name the group in the draft: `doc.forms.create({ kind: 'text', name: 'note', groupId: 'legal', widgets })`. Naming your own group still takes no `fields:set-group` permission. Documents that already exist don't change, and annotations keep their rules: a new annotation still goes in its creator's group, and its group can't be removed.
  - `FormFieldDraft.groupId` and `FormFieldPatch.groupId` are `string | null`. In a draft, `null` means the same as leaving it out. In a patch, `null` takes the field out of its group. That takes form design (`doc.forms.modify`) and no `fields:set-group` permission. A field's group used to be documented as "changed, never removed".
  - `FormFieldDraftSchema` and `FormFieldPatchSchema` take `groupId: null`, so a request to the cloud engine does too.
  - `authorizeFieldGroup()` takes `null`, which needs no right.
  - `formFieldOfDraft()` gives a field in no group for a draft that names none. `FieldDraftContext.groupId` is deprecated and no longer read. It goes in 4.0.
  - `runFieldGroupsConformance` checks the default, `null` in a draft and in a patch, the right each one takes, and undo.

- [#1147](https://github.com/embedpdf/embed-pdf-viewer/pull/1147) by [@bobsingor](https://github.com/bobsingor) – A form field has two more facts: its `purpose` (what its value means) and, on a text field and a dropdown, its `format` (the shape its value has).
  - **`purpose: string | null`** on every `FormField`, and in `FormFieldDraft` and `FormFieldPatch`, where `null` means none. The engine keeps it with the field and reads nothing into it. A purpose is 1 to 256 characters with no space at its start or end and no NUL character (`isFieldPurpose()`); anything else is refused with `InvalidArg`.
  - **`format: FormFieldFormat | null`** on `TextField` and `ComboBoxField`: `{ kind: 'date', pattern }`, `{ kind: 'time', pattern }`, `{ kind: 'other' }` for a format script the engine doesn't recognise, or `null` without one. It is read from the field's format script, as Acrobat decides it (`formatOfActions()`): `AFDate_FormatEx("pattern")`, the older `AFDate_Format(n)`, and the same two calls for a time. A keystroke script on its own is no format.
  - **A draft and a patch take `format: FormFieldFormatWritable | null`**, a date or a time. The engine writes the field's format script and keystroke script from the pattern, as Acrobat writes them, so it takes `doc.forms.modify` and no `doc.forms.script`. `null` removes both scripts. An `other` format is read, never written.
  - **Patterns, per kind:** `isDatePattern()` and `isTimePattern()` say whether a string is a pattern a date or a time format is written with, and `STANDARD_DATE_PATTERNS` and `STANDARD_TIME_PATTERNS` are the patterns Acrobat's older calls name by number. A pattern is one a field can show and read back. A date's has at least one date group, the year, the month and the day each once at most, may carry one time written with colons (`m/d/yy HH:MM`), and has no two numbers touching. A time's is a time and nothing else (`HH:MM`, `h:MM:ss tt`). So `yyyymmdd`, `yyyy/mm/mm/dd`, `HH.MM`, a time alone as a date and a date as a time are refused in a write, and a format script that uses one reads as `other`.
  - `formFieldOfDraft()` and `formFieldAfter()` work out both facts, and the two scripts a format write leaves in `actions`. `fieldDraftOf()` keeps both in a copy and an import; a date or a time format comes along without `doc.forms.script`.
  - `FormFieldDTOSchema` reads a field from a server older than both facts: no purpose, and the format its scripts give. `FormFieldFormatSchema` reads a kind it doesn't know as `other`. `withCatchAll()` takes a fourth argument that fills in what an older server leaves out. `FIELD_PURPOSE_AND_FORMAT_SINCE` is the version both arrived in on the wire.
  - A form bundle written before both facts reads whole too: `FormTransfer.parse()` gives each of its fields `purpose: null` and the format its scripts give, and `completeFormBundle()` does the same for a bundle that came another way.
  - `runFieldPurposeFormatConformance` checks both facts on an engine: reads, writes, refusals, undo, copies, imports and the permission each takes.

  A field you build by hand as a `FormField` (in a test, say) now needs `purpose`, and a text field or a dropdown `format`.

- [#1145](https://github.com/embedpdf/embed-pdf-viewer/pull/1145) by [@bobsingor](https://github.com/bobsingor) – A signature field's mark is a PNG, a JPEG or a one-page PDF, and it can be taken out again. `doc.forms.setSignatureAppearance(field, appearance)` and the `appearance` of `doc.signatures.prepare()` take the picture's bytes themselves, a `Uint8Array` or a `Blob`, in the formats a stamp's `appearance` resource takes; `SignatureAppearance` is their type. `setSignatureAppearance(field, null)` takes the mark out, and the change op `forms.setSignatureAppearance` takes `appearance: null` the same way. Bytes that are no PNG, JPEG or PDF are refused with `InvalidArg` before anything is sent. `{ pdf }` works as before and takes a one-page PDF only: an image under it is still refused.

  On the wire, an image travels in the `appearance` part a PDF travels in, and the op's `resources.appearance` may be `null` for no mark (`FieldAppearanceResourceKeysSchema`). Both arrived in 3.4 (`MARK_IMAGE_OR_NONE_SINCE`). A `forms.setSignatureAppearance` worker request carries a mark passed as its bytes as `appearance`, and one passed as `{ pdf }` as `pdf`.

- [#1151](https://github.com/embedpdf/embed-pdf-viewer/pull/1151) by [@bobsingor](https://github.com/bobsingor) – The schemas are built with zod 4 (`^4.6.6`), so installing EmbedPDF no longer brings in a zod that npm reports for GHSA-mrhx-c7xc-m3w5. What they accept and refuse is the same; the wording of a refused value's message is zod 4's. Code that combines an exported schema with its own needs zod 4 too.

### Patch Changes

- [#1150](https://github.com/embedpdf/embed-pdf-viewer/pull/1150) by [@draarivpatel-ui](https://github.com/draarivpatel-ui) – `OpenInputLayerBytes` accepts `baseSha256`, the verified SHA-256 of the base bytes the worker's `open.layerMemBase` message already reads.

## 3.3.0

### Minor Changes

- [#1093](https://github.com/embedpdf/embed-pdf-viewer/pull/1093) by [@bobsingor](https://github.com/bobsingor) – An analysis URL names the server's `analysis` engine value, and no policy number.
  - `encodeAnalysisToken()` no longer writes `policy`, and `decodeAnalysisToken()` reads past one. `AnalysisToken.policyVersion` is deprecated and ignored; it goes in 4.0.
  - `analysisQueryString()` no longer writes `policy`. It takes `engine`, the server's `analysis` value, and writes it as a query parameter.
  - `VersionAnalysisQuerySchema` has `engine` in place of `policy`.
  - `wirePaths.layerVersionSignatures()` takes `engine`, the server's `signatures` value, and writes it as a query parameter. `VersionSignaturesQuerySchema` is its query.

  `SIGNATURE_POLICY_VERSION` and `policyVersion` on an analysis are as they were.

- [#1088](https://github.com/embedpdf/embed-pdf-viewer/pull/1088) by [@bobsingor](https://github.com/bobsingor) – Read and store the validation data of a document, timestamp a document with no field made first, and judge two cases the way Acrobat does.

  **`doc.signatures.getValidationInfo()` and `doc.signatures.addValidationInfo()`.** A PDF keeps what a reader needs to check its signatures later with no network in its document security store (`/DSS`): certificates, OCSP responses and CRLs.
  - `getValidationInfo()` returns them as `{ certificates, ocspResponses, crls }`, each entry as DER bytes, once. It reads the document as it is now, so an entry that was added and not yet saved is among them. It needs `doc.forms.read`.
  - `addValidationInfo(input)` stores entries and returns `{ added, meta }`, where `added` counts the new ones of each kind. An entry the document already holds, byte for byte, is not stored again.
    - Each entry must be one DER object of at most 16 MiB (`VALIDATION_INFO_LIMITS.entryBytes`). Otherwise the call fails with `InvalidArg`, `details.field` names the entry, and nothing is stored. What an entry says is not checked.
    - It is a change of the document: it is in the file at the next save, as a revision after the signatures, and a signature made after it seals it in. It has no undo (`meta.undoable` is `false`), and undoing another change leaves it in place.
    - It needs `doc.sign`. After a certification that allows no changes it fails with `ProtectedDocument`.
    - It fires `signatures.validationInfoAdded`, with `added`, when it stored something.
  - New exports: the types `ValidationInfo`, `ValidationInfoAddResult`, `ValidationInfoCounts` and `ValidationInfoKind`, `VALIDATION_INFO_KINDS`, `VALIDATION_INFO_LIMITS`, and `validationInfoEntryProblem()`, which says why bytes are not an entry the engine stores.

  **A document timestamp needs no field.** `doc.signatures.prepare({ kind: 'timestamp' })` may leave `field` out: the engine then makes a signature field for it, with a name no other field has (`Timestamp1`, `Timestamp2`, and so on) and one widget of no size on the first page, in the same revision as the timestamp. `SignaturePrepareInput.field` is optional for that reason, and `SignaturePrepared.field` names the field the engine made. A signature with no `field` fails with `InvalidArg`. It needs `doc.sign`, not the right to sign a group's fields.

  **A certification that allows no changes (`permission: 1`) allows no later revision.** The PDF standard lets validation data and a document timestamp follow one, and the engine did too. Acrobat reports such a certification as invalid once anything is added, so:
  - `analyze()` and `validateSignatures()` read every object written after it as `forbidden`, with the rule `no-changes-certification`. Validation data and a document information dictionary read `permitted` before.
  - The engine refuses signing, a document timestamp included, and metadata changes on such a document, with `ProtectedDocument`. `doc.security.allows('doc.sign')` is `false` there. `signedDocumentPolicy: 'permit'` still turns the refusals off.
  - A document timestamp that was added after such a certification is judged on its own, as Acrobat judges it: the certification reads changed, the timestamp does not inherit its limit.

  **What Acrobat adds to a page no longer reads as a forbidden change because of where the page keeps its annotation list.** Acrobat keeps a page's `/Annots` as an object of its own. A document timestamp, a signature in a new field or a comment added after a signature read `forbidden` for the earlier signature in three cases, and now read `permitted`, as they do when the list is an array inside the page:
  - the list moves out of the page into an object of its own, with the new signature field's widget (what Acrobat does the first time);
  - the list already is an object of its own and grows there;
  - the page is pointed at a new list object and the old one stays in the file, unwritten (what Acrobat does for a second timestamp). No later revision holds the old list, so the engine reads it from the earlier revision.

  For that third case an engine hands the rules the objects they ask for: `unwrittenObjectsToRead()` names them, and `StepInput.unwritten` carries them (`UnwrittenObject`). Without them such a page reads `forbidden`, with a reason that says the earlier list could not be read.

  `SIGNATURE_POLICY_VERSION` is 5. For a certification at level 2 or 3 and for approval signatures nothing changes.

  **On the wire, for the cloud (3.3).** `@embedpdf/engine-core/wire` has the schemas for validation data as base64 (`ValidationInfoWireSchema`, `ValidationInfoAddBodySchema`, `ValidationInfoAddResultSchema`, with `encodeValidationInfo()` and `decodeValidationInfo()`), a cached read kind `validationInfo` with its paths and resource, and `VALIDATION_INFO_SINCE`, the version these arrived in. A prepare's body may leave `field` out, and its answer may carry the `field` the engine made. The worker's answer to a prepare says the object number of the field the signing goes in.

### Patch Changes

- [#1080](https://github.com/embedpdf/embed-pdf-viewer/pull/1080) by [@bobsingor](https://github.com/bobsingor) – An app that imports `@embedpdf/engine` builds with Parcel again. The check behind the development warnings read `process?.env?.NODE_ENV`, which Parcel does not replace: it took it for a use of Node's `process` and stopped the build with `Node builtin polyfill "process/" is not installed`. The check now reads `process.env.NODE_ENV` as written, the expression every bundler replaces.

## 3.2.0

### Minor Changes

- [#1071](https://github.com/embedpdf/embed-pdf-viewer/pull/1071) by [@bobsingor](https://github.com/bobsingor) – New change op `annotations.copy`, and `doc.annotations.copy(refs, { page?, offset?, objectNumbers? })` for it: copies of annotations inside one document, made as one change that one undo takes away. A copy carries every field of its kind, `locked` included, and a stamp's drawing or an attachment's file, so `doc.download` isn't needed. It gets its own ref and a fresh `nm`, and the session is its author. Links between copies stay: a reply to an annotation that is copied too replies to that one's copy, so a copied group is a group of its own. The result holds the copies, `refMap` and `dropped`, with the reasons an import uses. `planAnnotationCopies(sources, placement)` is the rule itself, without zod, for a viewer that shows the copies before the engine answers. The op arrived in 3.2 (`CHANGE_KIND_SINCE`), so an older server is never sent it and an older client reads everything again. `runAnnotationCopyConformance` checks an engine against it. A copy stays within the bundle limits (`items`, `resources`, `resourceBytes` and `bundleBytes`); past one it is refused with `PayloadTooLarge`, and `details.limit` names the limit.

- [#1056](https://github.com/embedpdf/embed-pdf-viewer/pull/1056) by [@bobsingor](https://github.com/bobsingor) – Every kind of change op and result item says the version it arrived in, so a client and a server of different versions can tell which kinds the other has. `CHANGE_KIND_SINCE` lists the kinds that arrived after 3.0 (`pages.setScale` in 3.1), `changeKindsUnknownTo(version, kinds)` names the kinds a side of that version lacks, and `lacksWhatArrivedIn(version, since)` makes the comparison for anything else that arrived in a version. `stream.desynced` has a second `reason`, `'unknown-change'`: a change of a kind this version doesn't know arrived. Each op of a `POST …/changes` request is now strict about its own fields: an op with a field the schema doesn't name is refused, where the field used to be dropped.

- [#1075](https://github.com/embedpdf/embed-pdf-viewer/pull/1075) by [@bobsingor](https://github.com/bobsingor) – New change op `forms.copy`, and `doc.forms.copy(fields, { page?, offset?, values?, widgets?, objectNumbers? })` for it: a new field from each field named, made as one change that one undo takes away. A copy has its source's settings, scripts and default value, and each widget's place, look, flags and actions, moved by `offset` or put on `page`. It is named after its source with the next free number (`email` becomes `email_2`, `billing.name` becomes `billing.name_2`), and it has its source's value unless `values` is `false`; a signature never comes along. `widgets` names the widgets to copy when it isn't all of them. The result holds the new fields, their widgets, `refMap` and `dropped`, with the reasons a form import uses, and its events are one `forms.created` per field. `planFormCopies` is the rule itself, without zod, for a viewer that shows the copies before the engine answers; `copyNameOf` and `fieldNameTaken` name a copy. The op arrived in 3.2 (`CHANGE_KIND_SINCE`), so an older server is never sent it and an older client reads everything again. `runFormCopyConformance` checks an engine against it. A form import and a copy now also carry a widget's check style and its dash pattern. `fields` names at most as many fields as the bundle limits' `items`; more is refused with `PayloadTooLarge`, and `details.limit` names the limit.

- [#1049](https://github.com/embedpdf/embed-pdf-viewer/pull/1049) by [@bobsingor](https://github.com/bobsingor) – An annotation update can change `nm`. A new name renames the annotation in place, and `nm: null` removes its name. A new name must be free on its page, checked against the page as the change's earlier ops left it; an undo puts back the name the annotation had. The conformance suites check renames, and `runChangeConformance`'s `open` option takes the PDF to open, such as `NAMES_FIXTURE_PDF`, a file with missing and shared names.

## 3.1.0

### Minor Changes

- [#1030](https://github.com/embedpdf/embed-pdf-viewer/pull/1030) by [@bobsingor](https://github.com/bobsingor) – A page's layout carries its measurement viewports: `PageLayout.viewports`, left out for a page without any. A page scale is a change op, `pages.setScale { pages, measure }`, with the verb `doc.pages.setScale(pages, measure)`: one change can set the scale of many pages, and its undo puts back what each page had. The `pages.scaleSet` event and `PageScaleResult` carry `pages`, `measure` and the new `layout`; `page` stays as the first of `pages`. A pending scale change shows in the predicted page list (`viewportsWithScale`, `scaleBackOf`). The cloud layout token and manifest carry an optional `viewportsVersion`.

## 3.0.0

### Major Changes

- [#711](https://github.com/embedpdf/embed-pdf-viewer/pull/711) by [@bobsingor](https://github.com/bobsingor) – Introduces the transport-independent Engine v3 contract. It includes engine and document interfaces, DTOs, wire schemas, error handling, abortable operations, and a conformance harness shared by local and cloud implementations.

### Minor Changes

- [#788](https://github.com/embedpdf/embed-pdf-viewer/pull/788) by [@bobsingor](https://github.com/bobsingor) – Add annotation subjects, text review states, comment-thread composition, and
  coherent whole-document annotation snapshots. Extend document security with
  per-record collaboration checks, add versioned annotation wire resources and
  the public whole-document annotation path, and surface unrecoverable event
  gaps through `stream.desynced`.

- [#803](https://github.com/embedpdf/embed-pdf-viewer/pull/803) by [@bobsingor](https://github.com/bobsingor) – Selective annotation flatten and appearance export. `page(pon).annotations.flatten(refs, usage?)` is `pages.flatten` for a chosen set: painted annotations are removed from the page, ineligible ones (hidden for the usage, popups, no appearance) stay and report `skipped`, and the result (`AnnotationFlattenResult`) carries that page's new pins plus an `annotations.flattened` event. `page(pon).annotations.exportAppearance(refs)` returns the chosen annotations' normal appearances as one single-page PDF sized to their union rect — vector, positions preserved, the source untouched; all-or-nothing. Both are optional service members; `runAnnotationFlattenConformance` and `runAnnotationAppearanceExportConformance` lock the shared behavior.

  Named pages join the page list. `PageListSnapshot.namedPages` carries the catalog's `/Names /Pages` and `/Names /Templates` registrations in tree order — `NamedPageEntry` is the decoded key plus a target classified as `page` (a page in `pages`), `template` (a hidden `/Type /Template` page that is never listed or rendered), or `dangling`. Because a registration only means something against the page set that contains its target, it is layout data like `label` and shares the layout version rather than a plane of its own.

  `DocumentPagesService` gains two optional page-structure mutations: `setName({ name, pageObjectNumber, replace? })` registers a key, replaces what an existing key points at, or renames in one job; `removeName({ name })` drops a registration and keeps the page. Both return the fresh layout as `PageNameResult` (layout plus the docVersion/layoutVersion pins) and publish a `pages.named` event. Deleting a page removes every registration pointing at it. `runNamedPagesConformance` locks these invariants for every engine. The engine never interprets key text.

  Stamp `/Name` accepts any non-empty name — a standard stamp name or a custom identifier such as an Acrobat library's `#…` key — and a stamp patch may clear it with `name: null`.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – One string key for an annotation address: `annotationKey(ref)` (`obj:<n>` for object numbers, which are document-unique; `nm:<page>:<name>` because `/NM` is only unique per page; `idx:<page>:<i>` for weak refs) and `refFromStableId(page, id)` to rebuild an address from an event's page and stable id. The page-qualified `refKey` is removed; thread and comment composition use `annotationKey`. The wire encoders `encodePageKey` and `encodeStableIdKey` are unchanged.

- [#973](https://github.com/embedpdf/embed-pdf-viewer/pull/973) by [@bobsingor](https://github.com/bobsingor) – An update can change an annotation's kind to a sibling: a highlight, underline, squiggly line or strikeout into another of the four, and a square into a circle and back, the kinds ISO 32000-2 describes with one table of entries. New `siblingKindsOf(subtype)` lists the kinds an annotation can become, `canChangeKind(annotation, subtype)` says whether it can become one now, and `fieldTheKindCannotHold(annotation, subtype)` names the value in the way. The patch is the new kind's patch, checked against its schema, and the annotation stays itself: its ref, `nm`, replies, popup, group and author. Any other subtype is refused with `InvalidArg` (`details.field` `'subtype'`), naming the kinds it can become. A value the new kind has no field for is refused, never dropped (`details.field` names it): clear it first, in the same change, as a replacement's strikeout clears its `intent`.

  `applyAnnotationPatch` and `mergeAnnotationPatch` predict the new kind, a field only it has reading `null`, and `annotationPatchBetween` states `subtype` when the kind changed.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The annotation type is called `Annotation` (was `AnnotationDTO`), and each kind's read is `<Kind>Annotation` (`FreeTextAnnotation`, `StampAnnotation`, …); its schema is `AnnotationSchema`. A file attachment's read goes back into a create or an update: its `file` (with the size, checksum and dates a read adds) is taken as it is, and `null` is too, as on a create without it.

  A field an update takes back as read, with one schema for both (such as a popup's `parent`), accepts that schema once, nullable when the read is: its JSON Schema no longer lists the same type twice.

  The annotation export conformance suite pins the file today's runtime writes, whose appearance numbers take their shortest exact form.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `ImageSource`, an encoded image as a blob and an object URL (what `PageImageHandle` adds to its result), and `imageSourceOfBytes(bytes, contentType)` for a picture made on the device, to paint like one the engine rendered.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Appearance images now come with every look an annotation has. `renderAppearances()` returns each mode the annotation stores (at rest, under the pointer, pressed) and every state of each mode (a check box's `Off` and its on state), each image labelled with `mode` and the new `state`. `modes` is now a filter on both engines, defaulting to every mode; an empty list is refused with `InvalidArg`. Annotations gain `appearanceState` (their `/AS`), and the new `shownAppearances(appearances, annotations)` picks each annotation's look at rest in the state it shows. Page renders gain `includeFormFields`, which defaults to `includeAnnotations`, so a page rendered with its annotations now shows its filled form fields.

- [#891](https://github.com/embedpdf/embed-pdf-viewer/pull/891) by [@bobsingor](https://github.com/bobsingor) – Attachments are change ops: `attachments.create` (the file's name, type and description, its bytes as the `file` resource) and `attachments.delete`, each recorded with its reverse, so `doc.apply({ undoOf })` undoes and redoes them. An undo of a delete brings the same file back, with its bytes, description and dates, and publishes `attachments.restored`. `attachmentVerbs()` makes `doc.attachments.create()` and `delete()` one-op changes. `doc.attachments.download()` returns the bytes; the name and type are what the listing says, as for an annotation's `downloadResource(ref, 'file')`. `ATTACHMENT_LIMITS.decodedBytes` names the local engine's decode limit, and `AttachmentWireComponents` the attachment models. `wirePaths` no longer lists the attachment write routes; `wireTemplates` gains the current attachment reads.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – What every bundle shares is its own module, ready for a second family: `BundlePage`, `BundleImportPages`, `BundleImportTarget`, `BundleKind`, `resourceIdOf` and `bundlePageMapping`; the limits are `BundleLimits` and `DEFAULT_BUNDLE_LIMITS`, and their messages name the bundle's kind; `bundleCodec()` makes a family's JSON file (`AnnotationTransfer` is one), with `BundleTransferOptions`. Renamed: `AnnotationBundleLimits` → `BundleLimits`, `DEFAULT_ANNOTATION_BUNDLE_LIMITS` → `DEFAULT_BUNDLE_LIMITS`, `AnnotationBundlePage` → `BundlePage`, `AnnotationImportPages` → `BundleImportPages`, `AnnotationImportTarget` → `BundleImportTarget`, `assertBundleManifest` → `assertAnnotationBundleManifest`, `AnnotationTransferOptions` → `BundleTransferOptions`; the access response's `annotationBundleLimits` is `bundleLimits` (`BundleLimitsSchema`). Annotation bundles, their files and their messages are unchanged.

- [#755](https://github.com/embedpdf/embed-pdf-viewer/pull/755) by [@bobsingor](https://github.com/bobsingor) – Add the canonical affine-aware text layout engine under `text/layout`: `buildPageTextLayout`, `textGlyphAt`, `expandTextRangeToWord`/`Line`, `textGlyphQuad`, and `textSegmentsForRange`, producing `PdfTextSegment { quad, rect, advance }`.

  Orientation frames are derived from the semantic edges of glyph quads and keyed by baseline direction and ascent handedness. Rotated and mirrored text become upright inside their frame, while shear remains an in-frame variation so mixed roman and italic text stays in one segment. Every run in a cluster uses the same canonical frame, and upright documents retain a byte-identical fast path.

- [#944](https://github.com/embedpdf/embed-pdf-viewer/pull/944) by [@bobsingor](https://github.com/bobsingor) – `scopeNotCovered(wanted, held)` returns what a scope would allow that another doesn't, in scope words (empty when `held` covers it). It compares capabilities with their implications, collab writes and their filters, `pdf.permissions` under every combination of a file's permission bits, and plugin permissions.

- [#755](https://github.com/embedpdf/embed-pdf-viewer/pull/755) by [@bobsingor](https://github.com/bobsingor) – Extend the caret annotation contract with box-family rotation metadata.

  Caret DTOs, drafts, patches, and schemas now carry optional `rotation` and `unrotatedRect` fields with the same tri-state semantics as other box-family annotations. Rotation-stripped appearance documentation now includes carets.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `objectNumbersReferencedBy(change)`: every object number a change's ops refer to, next to `objectNumbersNamedBy`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add changes: `doc.apply(change, options)` applies one user action as one transaction, its ops in order, all of them or none. A `Change` is `{ ops }` or `{ undoOf: opId }`; `ChangeOp` takes exactly the parameters of each single verb (annotations create, update, delete and move; form values, display, appearance text, reset, field create, update and delete, widget add and remove, signature appearance; metadata and custom metadata), with an optional `expect` that refuses the whole change with the new `ChangeConflict` when the document doesn't hold it. `ChangeResult` has one `ChangeItem` per op and the change's `meta`; an undo's items report what it left alone in `skipped`, and `annotations.restore` and `forms.restore` items name what came back. Add `isUndoChange`, `resolveChangeResources` and `changeEvents` (the events a change publishes, in op order).

  Every write's `meta` carries `opId`, the write's id (what `{ undoOf }` names), and `undoable`. Add the `annotations.restored` and `forms.restored` events, and the `UndoUnavailable` and `IdempotencyKeyReused` error codes.

  Add `ChangeAuthority` (an `AnnotationAuthority` with the document's signature `protection`), `authorizeCapability`, `authorizeUnprotected` and `authorizeAnnotationCreate`, so a write checks each of its ops inside the write. Add `annotationResourceBuffers`. Worker write requests require `opId`; add the `document.apply` worker request.

  Add `runChangeConformance` and `CHANGE_FIXTURE_PDF`.

  An undo's items report what it left alone: an op left alone entirely is a `SkippedChangeItem`, `{ type: 'skipped', op, meta }` naming the item it would have been (`isSkippedItem`), and an update item (`annotations.update`, `forms.update`, `forms.reset`, metadata) lists in `skipped` what it left alone. Add `ChangeItemType`, `changeFingerprint` (what a retry under the same `opId` must match) and `isKeptRefusal` (the refusals a change keeps under its `opId`). `AppearanceAction` gains `'restored'`: an undo put the appearance back as it was.

  Add the `POST …/changes` wire: `ChangeRequestSchema`, `ChangeResponseSchema` (with `ChangeOpWireSchema`, `ChangeEntryWireSchema`, `ChangeItemSchema`, `ChangeResultSchema`, `ChangeAnswerSchema`), `CHANGE_REQUEST_LIMITS`, and `wirePaths.layerChanges` / `wireTemplates.layerChanges`. Add the `document.applyChanges` worker request, which runs a request's changes in one job, each in its own transaction, and answers each with its result and record or its refusal.

  Add stable public component names for OpenAPI projections, like `AnnotationWireComponents`: `DocumentWireComponents` (`PageRef`, `CacheDelta`, `MutationMeta`, `DocumentMetadata`, `MetadataPatch`), `FormWireComponents` (`FormFieldRef`, `FormField`, `FormFieldValue`, `FormWidget`, `FormFieldDraft`, `FormFieldPatch`, `WidgetPlacement`, `FormMutationMeta`) and `ChangeWireComponents` (`ChangeOp`, `ChangeItem`, `ChangeResult`). `AnnotationWireComponents` gains `AnnotationRef`, `AnnotationDraft`, `AnnotationPatch`, `PdfLinkTarget` and `PdfLinkTargetWritable`.

  `FormFieldValueSchema` is one object holding exactly one of `value`, `checked` or `selectedValues`, and a `POST …/changes` entry one object holding exactly one of `ops` or `undoOf`, so the API reference can label every union; the `FormFieldValue` type is unchanged.

  Add `ChangeAnswer` (one change's answer from the server, applied or refused) and `objectNumbersNamedBy(change)`. `EventOrigin` gains `undoOf`: on the events of an undo, the `opId` of the change it undid.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Document events of this session's own mutations are published before the mutation's promise settles, in every engine; the document-events conformance suite checks it. `generateUuid` is exported for clients that tag a created annotation with its `/NM` before the engine confirms it. `positionKey(page, index)` is the key of the annotation at a position of a page's `/Annots` array, as a weak reference addresses it.

  Revise the engine contract around durable page references, page-space coordinates, upright text and annotation geometry, and one annotation data shape per kind. Add annotation bundle import and export, update form and signature operation shapes, and return the confirmed annotation record and rect from writes. Render targets, page transforms, image bytes, and event payloads follow the same document model across local and cloud engines.

- [#991](https://github.com/embedpdf/embed-pdf-viewer/pull/991) by [@bobsingor](https://github.com/bobsingor) – The manifest has `contentsVersion`, the document-wide pin of every page's content: it moves with any write that moves a page's `contentVersion`, inserts a page or deletes one, and a write's `cacheDelta` carries it when it moved. A search token pins `contentsVersion` and `layoutVersion` instead of `epoch`, and `searchContentEpoch` is gone.

- [#793](https://github.com/embedpdf/embed-pdf-viewer/pull/793) by [@bobsingor](https://github.com/bobsingor) – The SubmitForm intent and the document's-home submit contract (Phase 4). The `submit-form` node grows an ATOMIC optional `payload` (`url` + `fields` + decoded `SubmitFormFlags` + `charSet?`; absent = older-runtime extraction, the node stays recognized-inert — partial states are unrepresentable). `decodeSubmitFormFlags` is the ONE ISO Table-240 decode (`exclude` derived from bit 1, never duplicated; bit 12 is `ExclFKey`, bit 13 reserved, `EmbedForm` is bit 14; bit 9 SubmitPDF dominates format with GetMethod kept alive). NEW: `doc.forms.submit?(request)` — the optional delivery-to-the-document's-HOME capability (present only where a home exists; the local engine truthfully lacks it), gated by the NEW grant-minted `doc.forms.submit` scope (no PDF permission bit exists for submission, so `pdf.permissions` never expands it); `FormSubmissionRequest`/`Receipt` DTOs + wire schemas fix the record shape (dataset entries + declared intent as METADATA — the home derives WHO submitted from its own verified session, and never fetches the PDF's URL). Conformance pins the payload extraction (`/UF` precedence, flag decode, both degrade shapes) in both flavors.

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – Add a document's fonts as one list: `DocumentFontsService`, with `list()` (a `FontList` of the standard fonts, the engine's and the document's own, the fallbacks in the order they are tried, and the last-resort program), `resolve(request)` (which font and program a write would draw each run in, its fallbacks, and the characters no font has), `getProgram(displayHash)` (the code points a program covers, its ascent and descent) and `downloadProgram(displayHash)`. A `Font` says whether it `canChoose` and, when not, its `restrictions` (`'subset'`, `'not-embedded'`, `'preview-and-print'`, `'unsupported-format'`, `'no-unicode-map'`, `'not-served'`). A document's font is named by its PostScript name without the subset tag, so `fontFamily` can name it in a free text or a widget like any other font.

  Add the `fonts.changed` document event, and `meta.missingCharacters` on a write that drew characters no font has. A change's items say it for their op, and its `meta` for the whole change.

  Rename `FreeTextFont` to `FontName`, `faceForFreeTextFont` to `faceForFontName`, and `freeTextFontForFace` to `fontNameForFace`. `LocalDocumentHandle.fonts` is a `LocalDocumentFontsService` (the reads above, plus `setEmbeddingPolicy` and `setTypographicFeatures`) in place of `DocumentFontSettings`.

  Add the `document.fonts.list`, `document.fonts.resolve` and `document.fonts.program` worker requests.

  `DescribeFont` answers a font's face only (family, weight and italic).

  A document program with a display program can go to a browser: `FontProgramFacts.displaySha256` names it, and `displayHash` is it, so a form's Type 1 or CFF field font is `canDownload` while it still can't be chosen for new text. The `document.fonts.program` worker request names its program by `displayHash`.

  Fallback fonts have tiers (`FALLBACK_TIERS`): the app's own (the server's on the cloud) are tried before the ones the engine comes with, whatever their style, and `FontList.fallbacks` lists them in that order. The `fonts.addFallback` worker request takes a `tier`. A document that drew a character no font has holds the last-resort program, which `doc.fonts.list()` doesn't list as one of its fonts: it is the list's `lastResort`.

  Add `runMixedScriptConformance` to the conformance suites: mixed-script text in a free text and a text field, read back from the appearance each exports (each run's font, text, `/ActualText`, direction and place), and flattened, each character's box inside the box it was written in and its right-to-left runs reading as written. `drawnTextOf(pdf)` is the reader it uses.

  `fonts` is on every `DocumentHandle` (`LocalDocumentHandle` narrows it to `LocalDocumentFontsService`). A write that changes the fonts the document's list shows ends its events with `fonts.changed` (`SessionEventPublisher.noteFontsChanged`), published with the write before it settles. `TEXT_WRITING_CAPABILITIES`, `listedProgram(list, displayHash)` and `downloadableProgram(list, displayHash)` are the rules `downloadProgram` follows on every engine. `runDocumentFontsConformance` checks a document's fonts on an engine.

  For the cloud: `DocumentManifest.fontsVersion` and `serverFonts`, `CacheDelta.fontsVersion`, the font routes' paths (`wirePaths.layerFonts`, `docFonts`, `layerFontsResolve`, `layerFontProgram`, `layerFontProgramFile`, `fontProgramFile`), token (`FontsToken`, `encodeFontsToken`, `decodeFontsToken`), resources and schemas (`FontListSchema`, `FontProgramInfoSchema`, `FontResolveRequestSchema`, `FontResolutionSchema`). A picture's token carries `serverFonts` (`RenderVersions`, `AnnotationRenderVersion`, `WidgetRenderVersion`), and a versioned one requires it. The `fonts.list` and `fonts.program` worker requests read the engine's fonts without a document; a write's payload says `fontsChanged` (`WritePayloadFacts`).

- [#885](https://github.com/embedpdf/embed-pdf-viewer/pull/885) by [@bobsingor](https://github.com/bobsingor) – Read and edit the document's outline (its bookmarks) with `doc.outline`: `get()` lists every item depth first with its parent, its target in page space (read the way a link's is), its `/A` action tree, its colour, its style and whether it opens; `create`, `update`, `move` and `delete` are change ops (`outline.create`, `outline.update`, `outline.move`, `outline.delete`) that apply through `doc.apply`, undo by reference, and publish `outline.created`, `outline.updated`, `outline.moved`, `outline.deleted` and `outline.restored` events. Items are named by object number and placed by neighbour (`OutlinePosition`); a delete takes the items under an item with it, and its undo brings the same items back. Writing needs the new `doc.outline.modify` capability (granted by the PDF's modify or assemble right, and protected by certifying signatures).

  `outlineItemOfDraft`, `outlineItemAfter` and `outlineItemWithChildren` work out what an outline write leaves before the engine runs it, and `runOutlineConformance` checks both engines against them. `actionTreeOf` gives the action tree a link target is written as. The cloud wire carries the outline plane: `LayerScopes.outline`, `outlineVersion` in the manifest and in `CacheDelta`, and the `outline` and `layer-outline` resources.

- [#902](https://github.com/embedpdf/embed-pdf-viewer/pull/902) by [@bobsingor](https://github.com/bobsingor) – Add `wirePaths.layerDownloadLink` and its template, the route that makes a short-lived download URL for a layer's PDF.

- [#720](https://github.com/embedpdf/embed-pdf-viewer/pull/720) by [@bobsingor](https://github.com/bobsingor) – Exports `wireTemplates`, the canonical Fastify-style path templates for backend-callable, unversioned document-plane routes. The templates let `@cloudpdf/contract` and server route-conformance checks share one source of truth without exposing the viewer-only immutable URL variants.

- [#793](https://github.com/embedpdf/embed-pdf-viewer/pull/793) by [@bobsingor](https://github.com/bobsingor) – `PdfActionNode` is now a discriminated union carrying full interpreter payloads — a `goto` without its destination or a `uri` without its URI is unrepresentable. Executable arms: `javascript` (script), `goto` (destination), `uri` (+ `isMap`), `named`, `hide` (targets + `/H`), `reset-form` (`fields: PdfActionTargetRef[] | null` — null means `/Fields` was absent and every field resets — plus the exclude flag), the file-spec arms, and `rendition` with its optional `/JS`. Unreadable payloads degrade that node to `unknown` with the new `payload-dropped` tree warning. `DocumentActionsSnapshot` gains `openDestination` (the destination-form `/OpenAction`, schema-defaulted and mutually exclusive with `openAction`), `ActionReadBudget` gains target-entry and payload-text limits, and `PdfDestinationSchema` moved to a neutral `dto/` module (re-exported from its old home). The wire entry now also exposes `PdfActionWireComponents`, the stable named-schema registry used by API generators. This is a breaking source-level contract for code that constructed or narrowed action nodes, recorded as minor only because the `3.0.0-next` train is prerelease.

- [#783](https://github.com/embedpdf/embed-pdf-viewer/pull/783) by [@bobsingor](https://github.com/bobsingor) – Add the `*.renderEncoded` wire kinds (`pages.renderEncoded`,
  `document.renderPageFileEncoded`, `annotations.renderAppearancesEncoded`)
  plus their `RenderEncode` / `EncodedImageWire` shapes — cloud-server
  surface (types only): the raster is encoded where it is produced and only
  the compressed image crosses the engine boundary.

  Make document access endpoints document-scoped by changing
  `wirePaths.access` to a `wirePaths.access(docId)` builder. Keep
  `wirePaths.accessLegacy` for transitional clients and allow the scoped
  endpoint to omit `docId` from the request body.

- [#749](https://github.com/embedpdf/embed-pdf-viewer/pull/749) by [@bobsingor](https://github.com/bobsingor) – Adds `share` to the `OpenInput` union and a `SharePasswordRequired` engine error code.
  - `OpenInputShare` (`{ kind: 'share', shareToken, sharePassword?, password? }`) is the third cloud reference form, alongside `id` and `token`: a public share token from the dashboard's embed snippet, resolved by the cloud engine itself. Rejected by `@embedpdf/engine`, like the other cloud kinds.
  - `sharePassword` is the grant's passphrase (checked at exchange); `password` stays the PDF's own encryption password, same slot as every other kind.
  - `EngineErrorCode.SharePasswordRequired` is the prompt-and-retry signal for protected grants — the share sibling of `DocPasswordRequired`.

- [#989](https://github.com/embedpdf/embed-pdf-viewer/pull/989) by [@bobsingor](https://github.com/bobsingor) – Every cached read's token carries its kind's engine value and the shape the client reads (`engine`, `shape`): the encoders take a `TokenPin` and the decoders return one as `pin`. `CACHED_READ_KINDS`, `SHAPES`, `tokenPinOf`, `EngineValues` and `TokenPin` are exported from the wire entry. `DocumentHead` gains `engine`, this server's engine value for each kind. `DocumentManifest` no longer carries `serverFonts`, and render and appearance tokens carry the engine value in its place. The layout and search tokens drop `format` (`LAYOUT_FORMAT` and `SEARCH_RESULT_FORMAT` are gone): their shape is `shape`. `PAGE_TEXT_VERSION` and `LINE_BREAKS_VERSION` version the rules page text and returned text are read by.

- [#868](https://github.com/embedpdf/embed-pdf-viewer/pull/868) by [@bobsingor](https://github.com/bobsingor) – zod stays off the page. The root entry, `@embedpdf/engine-core/runtime` and `@embedpdf/engine-core/public` no longer import zod or build any schema, so an app's bundler never sees it on the main thread. The checks the engine runs where it runs, in its worker and on the server, move to a new entry, `@embedpdf/engine-core/validation`, built with zod:
  - `assertAnnotationDraft`, `pdfResolveAnnotationDraft`, `pdfResolveAnnotationPatch`, `planAnnotationImport`, `planFormImport` and `planFormValuesImport`, with the types `AnnotationImportPlan`, `PlannedAnnotation`, `FormImportPlan`, `PlannedFormField`, `PlannedValueWrite` and `FormValuesImportTarget`, are exported from `@embedpdf/engine-core/validation` instead of `/runtime` and the root entry;
  - `assertAnnotationPatch`, the update check `pdfResolveAnnotationPatch` runs, is exported there too. Like `assertAnnotationDraft`, it only accepts or refuses.

  `annotationImportFacts`, `formImportFacts` and `formValuesImportFacts` stay in `/runtime`.

  `annotationOfDraft`, `resolveAnnotationDraft`, `resolveAnnotationPatch` and `applyAnnotationPatch` predict a write without schema validation: what a viewer shows while a write is on its way. They prepare and derive a write with the same code the engine runs, and the engine's schema check between the two only accepts or refuses, so the engine writes what the viewer predicted. They still refuse, with `InvalidArg`, a field the kind doesn't declare, a changed subtype or `nm`, a `rect` with a new shape, a box kind that can't be placed, and what nothing can follow from; a value only the schema refuses (a color that isn't `'#rrggbb'`, an opacity above 1) is refused by the engine when the write reaches it, and a pending change it refuses leaves the view as any refused change does. A field an update sends back as it reads is not a change: the page and the engine both drop it, so nothing follows from it (a measured polygon that resends its vertices with a new color keeps its caption). A changed value stays, and the engine refuses one its kind can't write.

  Rects are finite everywhere: a rect or box with `Infinity` or `NaN` in it is refused, with `InvalidArg` on `rect`, by the prediction (`resolveRectCommand`, a box kind placed by its `rect`), by the engine's schemas, and by the wire's `PdfRectSchema` and `PageBoxSchema`, which used to accept `Infinity`.

  `ANNOTATION_RESOURCE_ROLES` has an entry for every kind (`{}` for a kind that takes no resources).

- [#994](https://github.com/embedpdf/embed-pdf-viewer/pull/994) by [@bobsingor](https://github.com/bobsingor) – One error body for every HTTP error, `ErrorResponseSchema` (`{ error: { code, message, details? } }`), and `EngineErrorSchema` for the error inside it, replacing `EngineErrorPayloadSchema`. A serialized `EngineError` no longer carries `name`. `EngineErrorCode` is the one code list: it gains the codes the server sends (`Conflict`, `EngineBusy`, `EngineRestarting`, `DocumentQuarantined`, `ThumbnailNotReady`, `TooManyRequests`, `GrantExpired`, `OriginRequired`, `OriginNotAllowed`, `FeatureNotEnabled`, `FeatureStopped`, `LicenseInvalid`, `LicenseUsageLimit`, `UpstreamError`), and `isEngineErrorCode` tells whether a value is one. `SignatureWireComponents` names `DocMdpPermission` and `FieldLockSpec` for the OpenAPI document.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Form fields say who created them and who last filled them in: `createdBy`, `createdAt`, `filledBy`, `filledByName`, `filledAt` and `importedBy`, stamped by the engine from the session's identity and stored in the field's own `/EMBD_Metadata`. A write that changes a value names its filler, a script's value counts as filled in by the user whose fill ran it, a reset and an anonymous fill name nobody, and undoing a fill puts the previous filler back. Widget rows report no attribution of their own: the field holds it. The form worker requests carry the `actor`. New suite `runFormAttributionConformance`.

  Two grant-only rights: `doc.forms.import` (an import keeps who created and filled in the fields; a signature removes it with `doc.forms.fill`) and `doc.forms.script` (write scripts, submit-form and URI actions into the form; a signature removes it with `doc.forms.modify`). `pdf.permissions` never expands either. Builders `caps.doc.forms.import()` and `caps.doc.forms.script()`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Field groups: each form field can belong to a group, its `groupId`. The group is who fills the field in, such as the buyer's fields, and is stored in the field's `/EMBD_Metadata /GroupID`.
  - **Fields:** a field's `groupId` is on `FormFieldDTO`, its draft and its patch. A new field goes in the session's own group (`identity.groupId`) unless the draft names another. A group can be changed, never removed. Widget rows report no group.
  - **Scopes:** `fields:<fill|sign|set-group|*>:<all|group=X>`, with `collab.fields.*` builders. A `fields:fill` scope narrows filling in, and `fields:sign` narrows signing, per action as for annotations. Form design (`doc.forms.modify`) is never narrowed, and `pdf.permissions` stays what the file allows. Any `fields:` scope lets the holder read the form.
  - **Checks:** `checkFieldAction`, `checkAnyFieldAction`, `authorizeFieldWrite`, `allowsFieldWrite`, `allowsSomeFieldWrite` and `authorizeFieldGroup`. `checkSetGroup` now takes the entity first: `checkSetGroup('fields' | 'annotations', group, own, scope)`.
  - **Security service:** `doc.security.allowsField('fill' | 'sign', field)` and `allowsField('set-group', { groupId })`.
  - **`group=X` compares only the record's group:** the session no longer has to be a member. `Identity.groups` is removed.
  - **Values import:** a values import leaves out a field the session may not fill in, with the reason `fill-not-allowed`.
  - **Worker protocol:** the form fill, design and signing jobs carry the caller's `authority` instead of an `actor`.
  - **Conformance:** `runFieldGroupsConformance` runs a buyer and seller contract (`FIELD_GROUPS_PDF`, `FIELD_GROUP_TOKENS`).

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A field's scripts can be written: `create()` and `update()` take `actions` (`FieldActionsPatch`: `keystroke`, `format`, `validate`, `calculate`, each a `FieldScriptWrite` or `null` to remove it; an event left out keeps its script). A field event takes JavaScript only. Writing a script takes `doc.forms.script` too (`writesScripts()`); removing one does not.

  The calculation order follows the calculate scripts: a script puts the field at the end, removing it or deleting the field takes the field out. New `doc.forms.reorderCalculations(fields, position)` (`FieldPosition`), its change op `forms.reorderCalculations` and event `forms.calculationsReordered`, answering the whole order. Results of `create`, `update` and `delete` carry `calculationOrder` when they changed it. Undo puts scripts and the order back.

  New write shapes for actions: `PdfActionWrite` (JavaScript, go-to, URI, named, hide, reset-form, submit-form, with `next`), `actionWriteOf()` (a read tree as a write), `fieldScriptOf()`, `isFieldScript()`, `needsScriptRight()`. New suite `runFormScriptConformance`; the change round trips cover scripts and the order.

- [#1019](https://github.com/embedpdf/embed-pdf-viewer/pull/1019) by [@bobsingor](https://github.com/bobsingor) – Every font in `doc.fonts.list()` says whether the engine comes with it: `builtIn` is `true` for the standard fonts and for the Hebrew and Arabic fallback fonts the engine adds on its own, and `false` for the fonts you register (your server's, on the cloud) and the document's. A font picker can leave out the built-in fallback fonts, which fill in characters whichever font a box names.

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – `FontWireComponents` names the fonts wire models once for an OpenAPI projection, and `wireTemplates` gains the layer font routes (`layerFonts`, `layerFontsResolve`, `layerFontProgram`, `layerFontProgramFile`). A document font is now everything the PDF draws under one name (`documentFontsOf`): copies of one font that editors described differently are one entry, and two fonts described alike keep their own names, so no two fonts in a list share one. A font without a PostScript name is named by its family and exact style (`'Inter,Medium'`, `'Inter,ExtraBold'`). `documentFontNameOf(face, postScriptName)` names one program. One program stream two font dictionaries read differently (other widths or encodings) is two programs of the font, one per display hash, and a resolved run (`ResolvedRunFacts.displaySha256`) names its own by both. The fonts conformance suite takes `fontProgram` and `sharedProgram` fixtures and checks names on documents written by different editors.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Form bundles replace FDF/XFDF. `doc.forms.export(selection)` takes whole fields out as a `FormBundle` (each field with its widgets, value, scripts, actions and attribution; a signature and a `noExport` value never travel); `doc.forms.import(bundle, options)` copies the design and `doc.forms.importValues(bundle, options)` fills fields of the same name, each one change you can undo, answered again on a retry. New: `FormBundle`, `FormTransfer` (one JSON file), `FormExportSelection`, `FormImportOptions`, `FormValuesImportOptions`, `FormImportResult`, `FormValuesImportResult`, the drop reasons, the pure planners `planFormImport` and `planFormValuesImport`, `formImportFacts` and `formValuesImportFacts`, `FormImportOp`, the wire schemas, paths, resources (`form-export`, `layer-form-export`) and the export token, and `allowsCapability()`. Removed: `FormDataFormat`, `FormDataExport`, the FDF/XFDF `FormImportResult`, the `forms.imported` event and the `form/data` paths. New conformance suite `runFormTransferConformance`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A form field's widgets come with the form, never with the annotations:
  - **`doc.forms.list()` returns `widgets`:** every widget's row (place, look, state and its `field`), beside the fields. `doc.annotations.list()` and `page.annotations.list()` hold every annotation except widgets. `FormFieldWidget` loses `rect`; read a widget's place from its row. `SignatureDTO.widget` loses it too, and the signature types are no longer generic.
  - **`page.forms.renderAppearances()`** renders a page's widget images, every mode and state; `page.annotations.renderAppearances()` renders the rest.
  - **`doc.forms.updateWidget(widget, patch)`** and the `forms.updateWidget` change op change a widget's place and look, with `forms.widgetUpdated`. `annotations.create`, `annotations.update` and `annotations.delete` refuse widgets with `InvalidArg`.
  - **Form results carry the widget rows they changed** (`widgets`), and `forms.restored` too.
  - **Pins and planes:** `DocumentManifest.formsVersion`, `CachePins.widgetVersion`, `CacheDelta.formsVersion` and a `forms` plane in `LayerScopes`. New read families `form@` and `form/pages/{p}/appearances@` (resources `form`, `page-form` and their layer twins, `doc.forms.read`), with their tokens, paths and query schemas.
  - `AnnotationFamily` and `familyOfSubtype`; the conformance suites read widgets from the form.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) –
  - **`doc.forms.deleteWidget(widget)`** deletes a widget: it leaves its page, and its field when it has one, and answers that field (`null` for a widget in no field). A merged field/widget is refused with `InvalidArg` naming `doc.forms.delete`. The change op `forms.deleteWidget` (with `expect`) is undone by `forms.restoreWidget`, which brings the widget back at its place and into its field; events `forms.widgetDeleted` and `forms.widgetRestored`.
  - **Annotation import leaves out every widget**, in a field or not: the drop reason `'form-field'` is now `'widget'`.
  - **Conformance:** `runWidgetFindingConformance` (where the form finds a widget in awkward files: only in `/Annots`, inline, no `/AcroForm`, a stale `/P`, a deleted page, no field type) and `runPermissionConformance` (reads, appearance images, pictures, writes and events through an everything, a fill-only and a comment-only token). `pdfOf` is exported for tests.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – `FormWidgetRef` is now `FormWidget`: a widget as the field tree sees it, carrying `ref: AnnotationRef | null`, the widget's annotation address computed once by the engine (present exactly when the widget is an indirect object placed on a page). `formWidget(objectNumber, page)` is the one constructor. `forms.removeWidget` takes the widget's `AnnotationRef` instead of a raw record, and `forms.addWidget` takes a placement and creates the widget.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The form rules, for a viewer to show a form write before the engine answers:
  - `fieldAfterValue`, `fieldAfterReset`, `widgetsAfterDisplay`, `formFieldOfDraft`, `formFieldAfter` and `widgetAfterPatch` give the field or widget a write leaves, by the rules the engines write by (a text value cut to its maximum length, check boxes and radio buttons in unison, list options in option order, a reset to the default). `runFormPredictionConformance` checks them against each engine.
  - `doc.security.fieldRights()` lists the groups the handle may fill in, sign and assign (`fieldRightsOf` for a scope).
  - Widgets: `borderStyle` can be `'underline'`, `dashArray` is the dash of a dashed border, and check boxes and radio buttons have a `checkStyle` (`null` is the family's own mark).
  - A form write's `meta.redrawnWidgets` lists the widgets whose pictures it changed.
  - `doc.forms.applyEffects` is removed, with its `forms.effectsApplied` event: a script run's effects are one change, `doc.apply({ ops: formEffectOps(effects) })`. A `forms.setDisplay` op takes no `expect`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) –
  - A checkbox's or radio group's value is the checked widget's on-state name (`fieldAfterValue`, `fieldAfterReset`); a default that names a widget by position picks that widget.
  - `PageLayout.tabOrder`: the order a page's annotations take keyboard focus in (`/Tabs`), or `null`.
  - A list box's `topIndex`: the option in its top row (`/TI`).
  - A widget's `fontFamily` names a font as a free text's does: a standard font's name, a registered font's key, or the family of a font the document has.
  - `freeTextFontForFace` and `familyKey` (font faces to names), `defaultEntryOfDraft` and `topRowOf` are engine-core's.
  - `assertChoiceDefault`: a dropdown's or list box's default is checked against its options (free text only for a dropdown that allows editing). The engine and the predictions refuse the same drafts and updates.

- [#918](https://github.com/embedpdf/embed-pdf-viewer/pull/918) by [@bobsingor](https://github.com/bobsingor) – The open input for a CloudPDF grant is `{ kind: 'grant', grant, passphrase?,
restart? }` (`OpenInputGrant`), and a document opened with one has `doc.grant`
  (`DocumentGrant`), whose `resume()` takes `passphrase`. `ShareOpenRequest` is
  `GrantOpenRequest`, with `passphraseProvided`, and `SharePasswordRequired` is
  `GrantPassphraseRequired`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – An annotation import is a change: `AnnotationImportOp`, the op `doc.annotations.import` runs, and `RecordedOp` / `RecordedChange`, what the engine runs and records (a change's ops, or an import). `doc.apply` takes no import, so writing restored attribution stays the import's. A change's items can be `annotations.import`, an import's own answer, and `changeEvents` publishes it as one `annotations.created` per annotation. New `itemWrote()`: whether an item wrote (an import that left every item out didn't). The import conformance suite covers undo and redo, a changed annotation left alone, a retry, a final write ending undo, and the import's rights.

- [#911](https://github.com/embedpdf/embed-pdf-viewer/pull/911) by [@bobsingor](https://github.com/bobsingor) – New `runPageFormFieldsConformance` suite checks that `pages.insert` and `pages.extract` bring form fields, keep same-named fields apart, and survive a save in either mode.

- [#996](https://github.com/embedpdf/embed-pdf-viewer/pull/996) by [@bobsingor](https://github.com/bobsingor) – Every point in time on the wire is an ISO 8601 string: an access's `expiresAt` and its CDN's `cdn.expiresAt` (`DocumentAccessInfo`, `CdnAccessInfo`, `AccessResponseSchema`), a layer version's `createdAt`, and a prepared signature's `expiresAt` (now typed `IsoDateTimeSchema`). They were Unix seconds, and a layer version's milliseconds.

- [#974](https://github.com/embedpdf/embed-pdf-viewer/pull/974) by [@bobsingor](https://github.com/bobsingor) – Latin a font lacks is never a box. After the fallback fonts, the engine draws a character the run's font doesn't have in the standard font that stands in for that font, in its weight and italic (Times for Times New Roman, Courier for Courier New, Helvetica for any other), and only then in the last resort. `doc.fonts.resolve()` says so: each run's `fallbacks` ends with that standard font's program, unless the run is drawn in it. `standardFontForFace(face)`, the rule that picks it, is exported from `@embedpdf/engine-core/runtime`.

- [#902](https://github.com/embedpdf/embed-pdf-viewer/pull/902) by [@bobsingor](https://github.com/bobsingor) – Add the `LayerDeleted` error code: the cloud layer was deleted, what it held is gone, and its name is refused from then on.

- [#812](https://github.com/embedpdf/embed-pdf-viewer/pull/812) by [@bobsingor](https://github.com/bobsingor) – Add digital signature and document version types, signing permissions, events,
  wire schemas, and the optional `DocumentSignaturesService` API. Support
  signature-field authoring and appearances, file-backed layer inputs, file
  downloads, and configurable session and signed-document policies.

  Add revision change analysis and protection helpers that distinguish declared
  editing restrictions from the rules used to judge later modifications.

  Prevent excessive processing time when decoding malformed base64 containing long
  runs of padding characters.

- [#978](https://github.com/embedpdf/embed-pdf-viewer/pull/978) by [@bobsingor](https://github.com/bobsingor) – Every markup annotation has `richText`, its comment with formatting (`/RC`, ISO 32000-2 §12.5.6.2): a note, a highlight, a shape, a line, ink, a stamp, a caret, a file attachment or a redaction. It is the `RichTextDocument` a free text has, or `null` when the comment is plain text, and `contents` is its plain projection. A create or update with `richText` brings its `contents`; `contents` alone on a formatted comment replaces its paragraphs with plain ones and keeps its body; `richText: null` keeps the text and drops the formatting. `contents` and `richText` given together must say the same text, line breaks however spelled, for every kind. Links, popups and widgets have no `richText`. The rich text schemas are named `RichTextDocument` and `RichTextDocumentInput` among the annotation wire components.

- [#827](https://github.com/embedpdf/embed-pdf-viewer/pull/827) by [@bobsingor](https://github.com/bobsingor) – Add measurement DTOs, page calibration contracts, and shared distance, perimeter, area, and number-format helpers. Caption positions use PDF coordinates and support partial updates and explicit resets.

  Report invalid geometry for crossing, overlapping, or degenerate area boundaries while accepting either winding and an explicit closing vertex.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Every multipart message has one shape: a JSON `body` part, and each file as a part `resource:<key>` that the body names by role, `resources: { <role>: <key> }`. New key schemas (`ResourceKeySchema`, `AnnotationResourceKeysSchema`, `AppearanceResourceKeysSchema`, `FileResourceKeysSchema`, `SourceResourceKeysSchema`, `ImageResourceKeysSchema`). `WireAttachmentFile` names its file as `resources.file`; a page insert's body names its source as `resources.source`; a signature's drawn appearance and a prepare's artwork are `resources.appearance`, and so is the `forms.setSignatureAppearance` change op on the wire. An appearance batch's entries name their image as `resources.image`. Renamed: `AnnotationAppearanceManifest` → `AnnotationAppearanceBatch` (and its entry and schema), `AnnotationImportManifest` → `AnnotationImportBody` (and its schema).

- [#997](https://github.com/embedpdf/embed-pdf-viewer/pull/997) by [@bobsingor](https://github.com/bobsingor) – Names, units and flags follow one rule (naming.md, "The HTTP API"):
  - **Flags are named booleans.** A `submit-form` action reads and writes `exclude`, `includeNoValueFields`, `format`, `method` and the rest flat on its payload or action, without a `flags` object or a raw word; `encodeSubmitFormFlags` is the inverse of `decodeSubmitFormFlags`. An action tree drops `warningFlags` (its `warnings` name them). A seed value says `filterRequired`, `subFiltersRequired`, `parserVersionRequired`, `digestMethodsRequired` and `reasonsRequired` instead of `requiredFlags` and `presentFlags`, and its `version` is `parserVersion`. A form submission's intent drops `flagsRaw`.
  - **One name, one meaning.** Mutation results list what they touched in `changedRefs` (was `changed`).
  - **Units and algorithms in names.** An attachment's `size` and `checksum` are `sizeBytes` and `md5`; a font program's `displayHash` and `sourceHash` are `displaySha256` and `sourceSha256`; a version's `byteLength` is `sizeBytes`; a signature's `contentsSize` (and `prepare`'s) is `contentsSizeBytes`; the head, the manifest and the version list say `baseSha256`, the head `sizeBytes` and the manifest `baseSizeBytes` (was `baseByteLength`); an editing session's `expiresIn` (`EditSessionAccess`, `EditSessionStatus`, an object-number reservation) is `expiresInSeconds`.
  - **Path parameters are spelled out** in `wireTemplates`: `:annotationKey`, `:sha256` and `:displaySha256`. The `document.fonts.program` worker request names its program by `displaySha256`, and `signatures.finalizeCandidate` takes `contentsSizeBytes`.

- [#971](https://github.com/embedpdf/embed-pdf-viewer/pull/971) by [@bobsingor](https://github.com/bobsingor) – A square, circle, polygon, polyline, line or ink annotation takes `color: null` for no stroke, and keeps its `strokeWidth`. A shape whose file gives it no stroke color reads `color: null`. `runNoStrokeConformance` and `NO_STROKE_FIXTURE_PDF` check both engines read, write and draw it as Acrobat does.

- [#995](https://github.com/embedpdf/embed-pdf-viewer/pull/995) by [@bobsingor](https://github.com/bobsingor) – One spelling for "nothing" (naming.md, "Nothing: left out or `null`"):
  - A destination always has its axes: `PageDestination`'s `x`, `y` and `zoom` (and `PdfDestination`'s `left`, `top` and `zoom`) are always there, `null` to keep the viewer's value, never left out.
  - `DocumentActionsSnapshot.openDestination` is always there, `null` when the document has none.
  - `CommentThreadReview.mine` is always there: `null` when the reviewer has none, or when no `currentUserId` was given.
  - An annotation create's `groupId: null` is no group, refused to a caller who has one; left out is still the caller's own group. It used to put the annotation in the caller's group.
  - A free text's new rich text replaces the body whole when it gives one (what it leaves out takes the default, as on a comment), and keeps the current body when it doesn't. A partial body used to merge over the current one.
  - An annotation create left without `nm` still gets a fresh name; `nm: null` now writes none, as a file from a tool that names nothing reads. It used to mint one too. A copy leaves `nm` out.
  - A widget's `fontFamily`, `fontSize` and `fontColor` take values only: a font can't be removed, so `null` is only the read sent back (no font on the widget or the form), and is refused beside a font. It used to write Helvetica 12 black.
  - A line's `captionEnabled` reads `false` without `/Cap`, the PDF's default, and takes no `null`. A polygon's and polyline's keep `null` for no caption and no placement.
  - `OpenOptions.password` is `string`, left out for none.
  - `LineCaptionPatch` and `ShapeCaptionPatch`, unused, are gone.

- [#993](https://github.com/embedpdf/embed-pdf-viewer/pull/993) by [@bobsingor](https://github.com/bobsingor) – Every union a response carries with a catch-all kind is a named contract model: a field's stored value (`FormValueEntry`) and a measure (`PdfMeasurement`) join `Annotation`, `FormField`, `PdfLinkTarget` and `PdfActionNode` in the wire components. Each of the six, a widget's `fieldFamily` and an error's `code` now describe what a client reads a kind or value it doesn't know as. `openUnionOf()` and `openUnionsIn()` in `@embedpdf/engine-core/conformance` find the unions with a catch-all in a schema.

- [#940](https://github.com/embedpdf/embed-pdf-viewer/pull/940) by [@bobsingor](https://github.com/bobsingor) – `pagesAfter` works out the document's page list once a page op applies, before the engine runs it: a rotate, a reorder, a delete, or a blank insert or copy that names its pages (`objectNumbers`). It takes and returns a `PageList` (the pages and their label sections); an op the engine refuses leaves it as it is, and the same list comes back. `pagesAfterRestore` gives the list once a delete's undo brings pages back, and `pagesRelabelled` once an undo puts the label sections back. `restoredPagesOf`, `reorderBackOf` and `rotateBackOf` give what undoing a delete, a reorder or a rotate shows. `runPagePredictionConformance` checks both engines against them, for each op, its undo and its redo.

  `doc.pages.copy(pages, position?, options?)` and the `pages.copy` op copy pages of the document: the copies bring the pages' annotations, and their form fields as fields of their own (a name the document uses gets the first free `name_2`). It needs only `doc.pages.assemble`, and an undo takes the copies and their fields away. `pages.insert` takes `objectNumbers` as `pages.insertBlank` does, and `PageInsertBlankOptions` is now `PageInsertOptions`, shared by the three. `runPageCopyConformance` checks both engines.

  `pages.list()` answers with `labels`, the page label sections (`PageLabelSection`), and each page's `label` is read from them (`labelAt`). Page edits move the sections with the pages (`sectionsAfterDelete`, `sectionsAfterInsert`, `sectionsAfterMove`): a section stays with the page it starts at, a page takes the numbering of the section it lands in, and the first section starts at the first page. The layout token carries a `format`, so an answer cached before `labels` is never read as one with them.

- [#755](https://github.com/embedpdf/embed-pdf-viewer/pull/755) by [@bobsingor](https://github.com/bobsingor) – Extends page geometry snapshots with an upright/rotated run union, oriented glyph cells, rotation and ascent-flip metadata, uniform quad and bounds helpers, wire schemas, and orientation conformance coverage.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Page pictures come in four families, by what they draw beside the page content: nothing, the annotations, the form fields, or both. `PAGE_RENDER_FAMILIES` is the one table of what each draws, needs, depends on, pins and where its path is. `render/annotated/` is renamed `render/all/` and now draws form fields too, and `render/annotations/` and `render/fields/` are new.
  - **Paths:** `wirePaths.docPageRender`, `layerPageRender` and their `…Current` twins take the family.
  - **Resources:** `page-render-annotations`, `page-render-fields` and `page-render-all`, with their `layer-` twins, replace `page-render-annotated`, and CDN coverage grants each by its own rights and planes.
  - **Tokens:** a picture's token carries its family's pins, `widgetVersion` included, and `PageRenderQuerySchemas` holds one schema per family.
  - **Codec:** `pageRenderOptionsFromImageOptions` takes what to draw from the parsed options.
  - **Types:** `PageRenderLayers` names what a picture draws.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – Address pages by `PageRef` everywhere. A page's identity is `{ kind: 'objectNumber', objectNumber }`, built with `toPageRef(n)` and compared with `pageRefsEqual`; `encodePageKey`/`decodePageKey` give it the `obj:N` wire form that mirrors `annotKey` and `fieldKey`.

  `DocumentHandle.page(ref)`, `pages.move/rotate/delete/flatten/extract(pages: PageRef[])`, `pages.setName({ name, page })`, `annotations.listRaw(page)` and `beginWeakEdit(pages)` take refs. `PageLayout.ref` and `PageHandle.ref` replace `pageObjectNumber`, and every record that points at a page carries `page: PageRef`: `AnnotationRef`, `AnnotationDTO`, `RevisionToken`, `PageState`, `FormWidgetRef` (`null` when unplaced), `PdfDestination`, `SearchMatch`, `NamedPageTarget`, cache deltas and comment threads. Document events carry `page`/`pages`; `PageInsertResult.insertedPages` and the per-page items of flatten, redaction and scale results carry `page`. Weak-annotation session requests and responses use `pages`.

- [#985](https://github.com/embedpdf/embed-pdf-viewer/pull/985) by [@bobsingor](https://github.com/bobsingor) – Page text ends its lines in `\n` and leaves out the characters a reader can't see as text. A line break PDFium extracts as `\r\n` gives `\n`: its `\r` keeps its place in character space and gives no text. A Unicode noncharacter gives no text either, so a word PDFium joined across a line-end hyphen (which it marks with U+FFFE) reads, copies and searches whole: `Verita-` and `serum` read `Veritaserum`. Character positions don't change, so selections, highlights and search hits are where they were. New exports: `toPageText` (the projection), `isNoncharacter` and `toLineBreaks`.

  Search ignores invisible characters, so a match runs across a soft hyphen, a zero-width space or joiner, a bidi mark, U+FEFF, a control code other than whitespace, or a noncharacter. `SEARCH_FOLD_VERSION` is now 2.

  Every other string the engine returns ends its lines in `\n` too: an annotation's `contents` (its rich text's plain projection joins paragraphs with `\n`) and a hard line break inside a rich text run, which `RichTextRun.text` now spells `\n`.

- [#890](https://github.com/embedpdf/embed-pdf-viewer/pull/890) by [@bobsingor](https://github.com/bobsingor) – Page structure edits are change ops: `pages.rotate`, `pages.reorder`, `pages.delete`, `pages.insertBlank` and `pages.insert`, each recorded with its reverse, so `doc.apply({ undoOf })` undoes and redoes them. An undo of a delete brings the same pages back under the same refs, with their annotations and names, and publishes `pages.restored`. `pageVerbs()` makes the structure verbs of `doc.pages` one-op changes, so each verb's `opId` undoes it. `wirePaths` and `wireTemplates` no longer list the single page write routes.

- [#772](https://github.com/embedpdf/embed-pdf-viewer/pull/772) by [@bobsingor](https://github.com/bobsingor) – Add the required `pages.insertBlank(spec, toIndex?)` document operation
  and make `pages.insert` and `pages.extract` required across engine
  implementations. Add the blank-page input types, wire protocol, HTTP paths
  and schemas, conformance coverage, and `pages.inserted` event assertions.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `pdf.permissions` grants what Acrobat allows on the file. A file that allows changing the document (bit 4) now also allows filling in, signing and assembling pages. Fill and sign come with bit 4, 6 or 9, and assembly with bit 4 or 11. Form design still needs both bit 4 and bit 6. The scope resolver and the permission advisory (`advisoryFromPdfBits`) both read the bits through `materializePdfPermissions`, so the three can no longer disagree.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `pdf.permissions` gives `doc.text.search` and `doc.text.select` whatever the file's copy flag says, as Acrobat finds and selects text in a file that forbids copying. The copy flag (bit 5) governs taking the text out: `doc.text.copy` and `doc.content.copy`, and through them a search's snippets. A copy-protected document is searchable, with matches but no snippets, and its text selectable, but not copied.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Permission fixes:
  - **Widgets are form design.** Creating, changing, moving or deleting a widget through the annotation calls takes `doc.forms.modify`. The `annotations:…` permissions never apply to widgets, and a widget patch can't set `groupId`. `allowsAnnotation('update' | 'delete', widget)` answers the same way: `AnnotationOwner` gains `subtype`.
  - **Page pictures draw what the caller may read.** Left out, `includeAnnotations` draws the annotations when the caller may read them (`doc.annotate.read`), and `includeFormFields` the form fields when they may read the form. Asking for either when the caller may not read it is refused with `Forbidden`, naming the option. The new `resolvePageLayers` helper applies this rule.
  - **Cloud pictures and permissions.** Cloud pictures with annotations need `doc.annotate.read`, and they draw no form fields; the render token loses `formFields`.
  - `runAppearanceStatesConformance` takes `pageRendersDrawFormFields`.

- [#1005](https://github.com/embedpdf/embed-pdf-viewer/pull/1005) by [@bobsingor](https://github.com/bobsingor) – A PDF's permissions are named flags, `PdfPermissionFlags`: `print`, `modifyContents`, `copy`, `modifyAnnotations`, `fillForms`, `copyForAccessibility`, `assemble` and `printHighQuality` (pdf.js's names), replacing `PdfBits` and its `bit3`…`bit12`. A document head's and security state's `permissions.flags` replaces the raw `bits` word, and `PdfPermissionInfo` carries `flags` with no `bits`. The `advisory` (`canPrint`, …) and `advisoryFromPdfBits()` are gone: `materializePdfPermissions(flags)` says what `pdf.permissions` grants. `permissionFlagsOf(word)` replaces `decodePdfBits()`, and the permission checks take `permissionFlags`.

- [#931](https://github.com/embedpdf/embed-pdf-viewer/pull/931) by [@bobsingor](https://github.com/bobsingor) – Each kind of page picture needs its own permission and no other. A new permission, `doc.render.thumbnail`, allows thumbnails, and `doc.render` includes it (`caps.doc.render.thumbnail()`). A thumbnail is a `{ kind: 'thumbnail' }` viewport: the whole page, `PAGE_THUMBNAIL_SIZE` (512) pixels on its long side, drawn by the screen's rules; it takes no `target`. Print pictures no longer need `doc.render`: `doc.print`, and at 300 DPI `doc.print.high`, is enough, so a session can print, or have thumbnails, without rendering pages. `checkRenderUsage` checks each picture's own right, and takes `PagePictureRights` (`render`, `thumbnail`, `print`, `printHigh`) in place of `PagePrintRights`. On the wire, thumbnails have their own families and addresses (`PAGE_THUMBNAIL_FAMILIES`, `render/thumbnail/…`, `wirePaths.docPageThumbnail` and `layerPageThumbnail`), and `pagePictureOf(layers, options)` picks the picture from the render options.

- [#936](https://github.com/embedpdf/embed-pdf-viewer/pull/936) by [@bobsingor](https://github.com/bobsingor) – `doc.security.allows()` takes a plugin's own permission (`'protected-display.view'`) as well as the core's. A plugin declares its permissions in `PluginPermissions`, by declaration merging, so they're typed like the core's and a typo stays an error; `PluginPermission` is the union of what's declared. `isPluginId(id)` says whether an id can be a plugin's: lowercase words joined by dashes, not a core name.

- [#926](https://github.com/embedpdf/embed-pdf-viewer/pull/926) by [@bobsingor](https://github.com/bobsingor) – Scopes accept plugin permissions. A dotted permission whose first part isn't one of the core's names parses as a plugin's own permission, such as `protected-display.view`, instead of being refused. The core carries it and never grants a core capability for it. `pluginPermissionsOf(scope, installed)` and `checkPluginPermission(permission, scope, installed)` answer which installed plugin permissions a scope holds (all of them under `*`); `pluginOfPermission` names whose a permission is. `CORE_NAMESPACES` lists the core's names, which no plugin id can take: the permission namespaces (`doc`, `docs`, `pdf`, `annotations`, `fields`, `tokens`, `grants`, `shares`, `tenants`) and the prefixes of the core's events (`layer`, `visitor`, `document`, `submission`, `signature`). `LocalPageRenderService` is renamed `RawPageRenderService`: the page rendering that also gives the raw pixels (`raw()`), which a server module's own pages have too, not only the local engine's.

- [#883](https://github.com/embedpdf/embed-pdf-viewer/pull/883) by [@bobsingor](https://github.com/bobsingor) – `pages.extract(pages, options)` makes a copy of the pages as they draw: `{ flatten: { usage: 'print' } }` is a print copy, with the annotations and form fields that print painted into the pages, nothing interactive left and layers in their print state; `flatten: {}` is the copy as shown on screen. `includeAnnotations` and `includeFormFields` choose what is painted, with a page picture's defaults, and are refused without `flatten`. A flattened copy needs `doc.download` or `doc.download.flattened`, and paints only what the caller may read; `resolvePageExtract()` is that check, shared by both engines. The wire schema of `POST …/pages/extract` takes the options, and `runPrintCopyConformance` checks a print copy against the print picture on any engine.

- [#883](https://github.com/embedpdf/embed-pdf-viewer/pull/883) by [@bobsingor](https://github.com/bobsingor) – Page pictures can be made for paper. `usage: 'print'` with `viewport: { kind: 'dpi', dpi: 150 | 300 }` draws the page by the print rules: layers in their print state, and only the annotations and form fields with the `print` flag (no-view ones included, hidden ones never). The DPI counts on the paper the page prints on, A4 or Letter: a bigger page gets no more pixels than it needs shrunk to fit. A print picture is the whole page, upright, on white, so it takes no `target`, `rotation` or `background`, and a `dpi` viewport is for print pictures only. It needs `doc.print`, and 300 DPI `doc.print.high`.
  - **Options:** `PageRenderOptions` gains `usage`, and `PageRenderViewport` the `dpi` kind; `PageScreenViewport` is the screen sizes alone, which appearance renders take. `checkRenderUsage()` checks a render's usage, and the caller's rights when it knows them; `printDpiOf()` reads a print picture's DPI. `PrintDpi` and `PagePrintRights` name them.
  - **Size:** `renderSize()` and `pageTransform()` size a `dpi` viewport for its paper (`printScale()`, `PRINT_PAPER`).
  - **Paths:** each picture family has a print family at each tier, `render/print/…` (`doc.print`) and `render/print-high/…` (`doc.print.high`), with the family's planes and pins. The tier is a right, so it is a path of its own, and the CDN signs it only for a session with that right. `PAGE_PRINT_FAMILIES`, `PAGE_PICTURES`, `pagePictureOf()`, `wirePaths.docPagePrint`, `layerPagePrint` and their `…Current` twins, and `PagePrintQuerySchemas`.
  - **Conformance:** `runPrintRenderConformance` and its fixture `PRINT_RULES_PDF`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Push buttons can be created: `PushButtonFieldDraft` (`family: 'pushbutton'`, widgets only) and `PushButtonFieldPatch` (the settings every field has). A widget's new `caption` (`/MK /CA`) is a push button's caption, read and written on its row, its placement and `updateWidget()`; every other widget reads `null`, and a caption written to one is refused. `SignatureFieldDraft` and `SignatureFieldPatch` are exported too.

  A widget's appearance follows the rule every annotation does: a move keeps it (`rect` is translatable geometry), and so do the widget's field, family and actions (inert keys); only a change to its look draws it again.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Every move names a neighbour, never an index, and each family has its own reorder verb:
  - **`ListPosition`:** `{ before: ref }`, `{ after: ref }`, `'start'` or `'end'` (`PagePosition`, `AnnotationPosition`), with `anchorOf`, `positionIndex`, `reorderedList` and `reorderPart`.
  - **`doc.pages.reorder(pages, position)`** replaces `pages.move(pages, toIndex)` (`PageReorderInput`, `PageReorderResult` with the moved `pages`, `pages.reordered`). `pages.insert(bytes, position?)` and `pages.insertBlank(spec, position?)` take a position; `pages.inserted` loses `toIndex`.
  - **`page.annotations.reorder(refs, position)`** replaces `annotations.move(refs, toIndex)`: it answers the page's whole new `order` as refs and publishes `annotations.reordered`. **`doc.forms.reorderWidgets(widgets, position)`** restacks a page's widgets, with `forms.widgetsReordered`. Widgets paint above every annotation, so each verb takes and anchors on its own family only: the other family is `InvalidArg` naming the right verb, a neighbour that's gone `NotFound`, one of the moved rows `InvalidArg`.
  - **Change ops** `annotations.reorder` and `forms.reorderWidgets` (no `expect`) replace `annotations.move`; their undo puts each row back beside its old neighbours.
  - **Annotation and widget rows lose `index`;** `PageLayout.index` stays. `annotationMoveEvents`, `AnnotationMoveResult`, `PageMoveResult` and `FormWidgetsMoveResult` are gone.
  - Wire paths `…/items/reorder`, `…/pages/reorder` and `…/form/widgets/{pageKey}/reorder`, with their body and result schemas.

- [#817](https://github.com/embedpdf/embed-pdf-viewer/pull/817) by [@bobsingor](https://github.com/bobsingor) – Add rich-text document types and schemas for FreeText annotation reads, drafts, and patches, including paragraph settings and per-run style overrides. FreeText reads now include a rich-text representation even for plain text, and custom font keys are accepted in response schemas.

  Add optional document font settings for embedding policy and typographic features, font identity and embedding-permission metadata, and explicit editing authorization for registered fonts.

- [#800](https://github.com/embedpdf/embed-pdf-viewer/pull/800) by [@LazyCompiler](https://github.com/LazyCompiler) – Add the `ignoreWhitespace` flag to `SearchQuery`. A literal query folded with it drops whitespace on both sides instead of collapsing it, so `invoice` finds the letter-spaced `i n v o i c e` that OCR'd scans and tracked-out headings produce, and `total amount` finds `totalamount`. Hits still span the original text including the dropped whitespace, and `wholeWord` boundaries are checked on the original text. The flag is literal-only — `validateSearchQuery` rejects it together with `regex` (`ignore-whitespace-with-regex`) — and it round-trips through search tokens. `foldText` gains the matching `dropWhitespace` option, and the shared search conformance suite covers the flag.

- [#907](https://github.com/embedpdf/embed-pdf-viewer/pull/907) by [@bobsingor](https://github.com/bobsingor) – `DocumentShare` gets `openRequest`, `onOpenRequest()` and `resume()`: a passphrase, or questions asked on open, that a share link gets while a document is open are asked of the visitor, and `resume({ sharePassword })` or `resume({ visitor })` lets the document go on as the same visitor. `ShareOpenRequest` and `shareOpenRequestOf()` move here from `@embedpdf/core`, which re-exports the type.

- [#902](https://github.com/embedpdf/embed-pdf-viewer/pull/902) by [@bobsingor](https://github.com/bobsingor) – `OpenInputShare.restart` starts over on a share link that keeps each visitor's layer, and `DocumentHandle.share` (`layerMode`, `keep`) says how a document opened from a share link reaches its layer.

- [#982](https://github.com/embedpdf/embed-pdf-viewer/pull/982) by [@bobsingor](https://github.com/bobsingor) – A widget reads `hasMark`: `true` when it is a signature field's widget with a mark in it, because the field is signed or a mark was drawn in with `forms.setSignatureAppearance`. A new signature field's widget is predicted with its appearance (its box), and `WIDGET_STYLE_NAMES` lists the fields that make up a widget's style.

- [#945](https://github.com/embedpdf/embed-pdf-viewer/pull/945) by [@bobsingor](https://github.com/bobsingor) – Every annotation has `structurePosition`: where it sits in the document's tags (its logical structure), as the index of each step from the structure tree's root down, or `null` when it isn't tagged. `tabOrderOf(annotations, pages)` puts annotations in the order Tab visits them, page by page, following each page's `tabOrder`: rows, columns, the tags' reading order for `'structure'` (annotations the tags leave out come after, in the order the page lists them), form fields first for `'widgets'`, and the page's own order otherwise. `compareStructurePositions()` compares two positions in that reading order.

- [#759](https://github.com/embedpdf/embed-pdf-viewer/pull/759) by [@bobsingor](https://github.com/bobsingor) – Add an explicit character-to-text map to page text snapshots, with shared helpers for translating boundaries, converting text offsets to character ranges, slicing selected text, and validating the wire representation. Search hits are now defined in character space, and reusable conformance coverage verifies non-printing characters, supplementary-plane text, and exact search-to-selection round trips.

- [#990](https://github.com/embedpdf/embed-pdf-viewer/pull/990) by [@bobsingor](https://github.com/bobsingor) – Responses are read tolerantly, as `docs/conventions/api-evolution.md` asks, so a client keeps working against a newer server. No schema a response is parsed with refuses a field it doesn't know any more, nested ones included (`LineLeaderSchema`, a measure's `origin`, `IdentitySchema`, `RedactionApplyScopeSchema`, `BundleLimitsSchema`, `ImageResourceKeysSchema`); requests are still parsed strictly, with `LineLeaderWriteSchema`, `IdentityInputSchema` and `RedactionApplyScopeInputSchema`.

  An annotation of a subtype the client doesn't know reads as `unsupported` instead of failing the whole list, keeping the fields every annotation has, with `rawSubtypeCode` and `rawSubtypeName` from the body when it carries them and `0` and `null` when it doesn't. A subtype the client knows with a malformed body still fails. The other sets with a catch-all read the same way: an error `code` as `Unknown`, a widget's `fieldFamily` and a form field's `family` as `unknown`, a measure as `unknown`, a link or outline target as `unsupported`, an action as `unknown` and a field's value entry as `unsupported`.

  Every other enum, literal and union a response carries is marked closed with the new `closed()`, next to `readsUnknownAs()` and `withCatchAll()` for open ones, and `readingProblems()` and `withUnknownFields()` in `@embedpdf/engine-core/conformance` check a schema against the convention.

- [#1003](https://github.com/embedpdf/embed-pdf-viewer/pull/1003) by [@bobsingor](https://github.com/bobsingor) – `FormField` (with `TextField`, `CheckboxField`, `RadioField`, `ComboBoxField`, `ListBoxField`, `PushButtonField`, `SignatureField` and `UnknownField`) and `Signature` replace the `…DTO` names. The deprecated `Point`, `Rect`, `Size` and `Rotation` aliases and `PointSchema`/`RectSchema` are gone: use the `Pdf…` names. Exported functions take `options`, never `opts`.

- [#891](https://github.com/embedpdf/embed-pdf-viewer/pull/891) by [@bobsingor](https://github.com/bobsingor) – A change crosses the worker in page space both ways (`DocumentApplyWorkerRequest`, `DocumentApplyChangesWorkerRequest`, `ServerChange`, `ServerChangeOutcome` lose their coordinates parameter): each op is measured on the document as the ops before it left it, so one change can annotate a page and then delete it, or make a page and annotate it. The single page routes' input schemas (`PageReorderInputSchema`, `PageRotateInputSchema`, `PageDeleteInputSchema`, `PageInsertInputSchema`, `PageInsertBlankInputSchema`) are gone with the routes. The change conformance covers the new cases on both engines.

- [#1002](https://github.com/embedpdf/embed-pdf-viewer/pull/1002) by [@bobsingor](https://github.com/bobsingor) – A form field is tagged `kind`, not `family`, as naming.md tags things that are: `field.kind === 'checkbox'`, the type `FormFieldKind`, a draft's and a patch's `kind`, and a widget annotation's `fieldKind`. A values import's diagnostics say `unsupported-kind` and `wrong-kind`.

- [#992](https://github.com/embedpdf/embed-pdf-viewer/pull/992) by [@bobsingor](https://github.com/bobsingor) – `API_VERSION` is the version this release speaks, the major and minor of its package version, with `parseApiVersion` and `apiVersionOf` to read one.

- [#1000](https://github.com/embedpdf/embed-pdf-viewer/pull/1000) by [@bobsingor](https://github.com/bobsingor) – An event's `origin` spells out its fields: `subject` (was `sub`), `at` as an ISO 8601 string (was `ts`, milliseconds), `serverSequence` (was `serverId`) and `transaction` (was `tx`); `stream.desynced` carries `at`, and the event stream's `lastServerSequence()` replaces `lastServerId()`. A grant's callbacks are `onIdentityRequested` and `onOpenRequested`, and `resume()` takes `visitorIdentity`. Render results and appearance pictures say `mimeType`, as attachments and stamps do (was `contentType`).

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `Engine` has `canOpenFiles`: whether `open()` takes a file's own bytes (`{ kind: 'bytes' }`), such as a file someone picked on their computer. Every engine sets it; the local engine says `true`, the cloud engine `false`.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `EventHub` and `SessionEventPublisher`, the in-process `DocumentEventStream` both engines publish their document events on, are exported from `@embedpdf/engine-core/runtime`, next to the stream they implement.

- [#902](https://github.com/embedpdf/embed-pdf-viewer/pull/902) by [@bobsingor](https://github.com/bobsingor) – New engine code `VisitorIdentityRequired`: a share link asks who the visitor is, and its `details` (`VisitorIdentityRequest`: `fields`, `missing`, `invalid`, `purpose`, `privacyUrl`) say what; `visitorIdentityRequestOf(error)` reads them. `OpenInputShare.visitor` sends the visitor's answers (`VisitorAnswers`) with the open. `DocumentHandle.share` is now a `DocumentShare`: besides `layerMode` and `keep`, `identityRequest` says what the link asks before the first change, `identify(answers)` answers it, `onIdentityRequest` is called when a change waits for the answers, and `decline()` lets the waiting changes fail.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A widget's actions can be written: `doc.forms.updateWidget()` takes `actions` (`WidgetActionsPatch`: `activate` and the widget's other events, each a `PdfActionWrite` or `null` to remove it; an event left out keeps its action; `actions: null` removes them all), and so does each widget placement of `create()` and `addWidget()`. A read's `actions` passed back unchanged keeps them. Undo puts them back. Destinations are in page space, as everywhere.

  An action that runs a script, submits or opens a URI takes `doc.forms.script` too; go-to, named, hide and reset-form need `doc.forms.modify` alone. `writesScripts()` takes a widget patch, and a read's trees count as none; new `draftWritesScripts()` covers a draft's field and widget actions. New `widgetActionsOf()` (a widget's read actions as a patch), `WIDGET_ACTION_EVENTS`, `WidgetActionEvent`, and the schemas `PdfActionWriteSchema` and `WidgetActionsPatchSchema` (named components `PdfActionWrite`, `WidgetActionsPatch`). `runFormScriptConformance` covers widget actions.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Widgets turn. A widget reads like every kind that turns: `box` (the frame its contents are laid out in), `rotation` (a clockwise quarter turn, `/MK /R`; `null` upright) and `rect` (where it stands, worked out). A placement takes `rotation` and its `rect` or its `box` (`placedWidgetOf` works out the rect; with both, `box` is the shape); an update takes `box`, `rotation` or `rect`. Every kind that turns as a box (square, circle, free text, stamp, caret, widget) can be created by its `rect` with a quarter turn instead of its `box` (`rect` at another angle is refused), and an update's `rect` now resizes a box at a quarter turn along its own sides. New `quarterTurnOf()`, `pdfQuarterTurnBox()`, `PlacedDraft`; `pdfRectTurnedBounds()` is exact at quarter turns; a create's `rect` is typed as a box. New conformance suite `runWidgetRotationConformance` with `TURNED_FIELDS_PDF`; the rotation suite covers create by `rect`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add `AnnotationAuthority`, with `authorizeAnnotationUpdate` and `authorizeAnnotationDelete`: an annotation update or delete carries who it acts for and the caller's grants, and the engine checks them against the annotations the write finds, inside the write. The `annotations.update` and `annotations.delete` worker requests take `authority` in place of `actor` and `checked`.

  Remove `SessionKind`: every document opens as an immutable base with an editable layer.

  `PageFlattenResult` and `RedactionApplyResult` report each page as `'applied'` or `'unchanged'` only: the `'failed'` and `'skipped'` statuses and the per-page `error` are gone, because a page that fails now fails the whole call.

  An annotation's ref is its name for life, in one of two kinds: `{ kind: 'objectNumber', page, objectNumber }`, or `{ kind: 'baseIndex', page, baseIndex }` for an annotation the uploaded file stores inline, named by the position it was born at in its page's `/Annots`. Remove the `index` and `nm` ref kinds; an annotation's `nm` is data only. `AnnotationRef` replaces `AnnotationStableId` everywhere: `meta.changed` and the `annotations.deleted` event's `deleted` are `AnnotationRef[]`, `annotationKey(ref)` is the one string key (`obj:42`, `base:<page>:<i>`), and `encodeAnnotKey`/`decodeAnnotKey` give a route's `:annotKey` (`obj:42`, `base:2`).

  Remove page revisions and weak annotations: `PageState`, `identityQuality`, `weakRefsInvalidated`, `shouldRefetch`, weak edit sessions (`doc.annotations.beginEdit`, `DocumentHandle.capabilities`) and the `InvalidReference` and `WeakAnnotationSessionConflict` error codes. `meta.affectedPages`, `AnnotationList.pages` and an appearance result's `page` are `PageRef`s; a manifest page is `{ page, cache }`.

  Every write takes its options last: `WriteOptions`, with an `opId` that names the write. Every event a write publishes carries it as `origin.tx`, `{ id, index, count }`; without one the engine makes one up. An `opId` is 1 to 255 visible ASCII characters (`opIdOf` checks it), on every engine. A create's bytes move into the options: `page.annotations.create(data, { resources, objectNumber, opId })` and `update(ref, patch, { resources, opId })`, in place of a positional `resources`.

  Name objects before they exist. `DocumentHandle.objectNumbers` is the session's `ObjectNumberPool` (`take()`, `held`, `reserve(count)`, `onLost(listener)`). A create that names one of its numbers makes its object at exactly that number: `page.annotations.create(data, { objectNumber })`, `pages.insertBlank(spec, toIndex, { objectNumbers })`, `forms.create(draft, { objectNumber, widgetObjectNumbers })` and `forms.addWidget(ref, placement, { objectNumber, splitObjectNumber })`. Add the `ObjectNumberUnavailable` error (`details.reason` `'not-held'` or `'taken'`) and `LayerFull`, past `OBJECT_NUMBER_CEILING`; `ObjectNumberRange`, `objectNumbersIn` and `OBJECT_NUMBER_ISSUE_LIMIT`; the `objectNumbers.reserve` worker request, and the open requests' `objectNumbers` and `reserveObjectNumbers`.

  Add `generateUuidV7`. A prediction (`annotationOfDraft`) takes the engine's `nm` from its context, like the ref. Add `runObjectNumberConformance`.

  Add the cloud editing session to the wire: `formatObjectNumberRanges` and `parseObjectNumberRanges` (the `EmbedPDF-Object-Numbers` header), `EditSessionAccess` (`DocumentAccessInfo.edit`), `EditSessionStatus` (the event stream's `session` event), the access request's `objectNumbers`, and the bulk reservation's schemas and `wirePaths.objectNumbers`. Worker write requests take `objectNumberFloor`; opens, saved layer artifacts and `signatures.finalizeCandidate` report `lastObjectNumber`.

### Patch Changes

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) –
  - `widgetAfterPatch` works out where a widget stands after a move, a resize or a turn (`rect`: its box, with the sides swapped under a quarter turn), as the engine reads it back.

- [#972](https://github.com/embedpdf/embed-pdf-viewer/pull/972) by [@bobsingor](https://github.com/bobsingor) – A dashed border whose `dashArray` is left out, on create or by an update that makes it dashed while it has no pattern, now states the default `[3, 3]` and reads it back, for every kind with a border and for widget placements. The pattern is written into the file because Acrobat redraws a dashed border whose file names none as a solid line. `dashArray: null` is no pattern: written as none, it reads back `null`. A write refuses an empty `dashArray`: an empty pattern is a solid line, which is `borderStyle: 'solid'`.

- [#910](https://github.com/embedpdf/embed-pdf-viewer/pull/910) by [@bobsingor](https://github.com/bobsingor) – The version wire paths and resources are the layer's: `wirePaths.layerVersions`, `layerVersionSignatures`, `layerVersionSignatureContents`, `layerVersionSignatureDigest`, `layerVersionAnalysis`, `layerVersionDownload` and `layerVersionRevision` take the layer name. The resources are now `layer-versions` and `layer-version-*`, so a layer's CDN grant covers only its own versions.

  The catalog schema is `LayerVersionsSchema` (`{ baseSha, versions }`, was `DocumentVersionsSchema` with `head`).

- [#999](https://github.com/embedpdf/embed-pdf-viewer/pull/999) by [@bobsingor](https://github.com/bobsingor) – A widget's `dashArray` doc says what the code does: left out on a dashed border is the default pattern, and `null` is no pattern.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The redaction apply conformance suite checks that a mark's label is part of the page after apply, at a set size and fitted to its region.

  It also checks that several marks of a page applied together leave the page's other marks in place.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `origin.sessionId` names the open document (the handle) that made a change, not the engine: every open is its own session. `runPermissionConformance`'s `openSameDocument` receives the suite's engine.

- [#909](https://github.com/embedpdf/embed-pdf-viewer/pull/909) by [@bobsingor](https://github.com/bobsingor) – `identity` is the one word for who the user is, on both engines. `OpenOptions.identity` is who your page knows the user is: the local engine's session identity, as before; on the cloud engine a document token decides, and a share link takes it as the visitor's answers to what the link asks. The share input's `visitor` is gone (pass `identity` in the options instead), and `DocumentShare.resume()` takes `{ sharePassword, identity }`. `doc.security.identity` says who a session acts for.

  The runtime entry exports `devWarn`, `isDev` and `resetDevWarnings` for engines: development-only warnings, once per key.

- [#895](https://github.com/embedpdf/embed-pdf-viewer/pull/895) by [@bobsingor](https://github.com/bobsingor) – Signature change analysis handles loops of unchanged objects (structure trees, outlines, popups) in one pass. A comment added to a tagged PDF (Chrome, Word) after an approval signature now reads `permitted` instead of `indeterminate`. In `ObjectReferrer` labels, `…` stands for a route inside a loop, as in `StructTreeRoot/…/Pg`.

- [#910](https://github.com/embedpdf/embed-pdf-viewer/pull/910) by [@bobsingor](https://github.com/bobsingor) – `EngineErrorCode.StaleBase` is gone. A signature no longer moves the document, so no layer is ever behind it and every layer can sign over its own base.

## 3.0.0-next.23

### Minor Changes

- [#991](https://github.com/embedpdf/embed-pdf-viewer/pull/991) by [@bobsingor](https://github.com/bobsingor) – The manifest has `contentsVersion`, the document-wide pin of every page's content: it moves with any write that moves a page's `contentVersion`, inserts a page or deletes one, and a write's `cacheDelta` carries it when it moved. A search token pins `contentsVersion` and `layoutVersion` instead of `epoch`, and `searchContentEpoch` is gone.

- [#989](https://github.com/embedpdf/embed-pdf-viewer/pull/989) by [@bobsingor](https://github.com/bobsingor) – Every cached read's token carries its kind's engine value and the shape the client reads (`engine`, `shape`): the encoders take a `TokenPin` and the decoders return one as `pin`. `CACHED_READ_KINDS`, `SHAPES`, `tokenPinOf`, `EngineValues` and `TokenPin` are exported from the wire entry. `DocumentHead` gains `engine`, this server's engine value for each kind. `DocumentManifest` no longer carries `serverFonts`, and render and appearance tokens carry the engine value in its place. The layout and search tokens drop `format` (`LAYOUT_FORMAT` and `SEARCH_RESULT_FORMAT` are gone): their shape is `shape`. `PAGE_TEXT_VERSION` and `LINE_BREAKS_VERSION` version the rules page text and returned text are read by.

- [#994](https://github.com/embedpdf/embed-pdf-viewer/pull/994) by [@bobsingor](https://github.com/bobsingor) – One error body for every HTTP error, `ErrorResponseSchema` (`{ error: { code, message, details? } }`), and `EngineErrorSchema` for the error inside it, replacing `EngineErrorPayloadSchema`. A serialized `EngineError` no longer carries `name`. `EngineErrorCode` is the one code list: it gains the codes the server sends (`Conflict`, `EngineBusy`, `EngineRestarting`, `DocumentQuarantined`, `ThumbnailNotReady`, `TooManyRequests`, `GrantExpired`, `OriginRequired`, `OriginNotAllowed`, `FeatureNotEnabled`, `FeatureStopped`, `LicenseInvalid`, `LicenseUsageLimit`, `UpstreamError`), and `isEngineErrorCode` tells whether a value is one. `SignatureWireComponents` names `DocMdpPermission` and `FieldLockSpec` for the OpenAPI document.

- [#996](https://github.com/embedpdf/embed-pdf-viewer/pull/996) by [@bobsingor](https://github.com/bobsingor) – Every point in time on the wire is an ISO 8601 string: an access's `expiresAt` and its CDN's `cdn.expiresAt` (`DocumentAccessInfo`, `CdnAccessInfo`, `AccessResponseSchema`), a layer version's `createdAt`, and a prepared signature's `expiresAt` (now typed `IsoDateTimeSchema`). They were Unix seconds, and a layer version's milliseconds.

- [#997](https://github.com/embedpdf/embed-pdf-viewer/pull/997) by [@bobsingor](https://github.com/bobsingor) – Names, units and flags follow one rule (naming.md, "The HTTP API"):
  - **Flags are named booleans.** A `submit-form` action reads and writes `exclude`, `includeNoValueFields`, `format`, `method` and the rest flat on its payload or action, without a `flags` object or a raw word; `encodeSubmitFormFlags` is the inverse of `decodeSubmitFormFlags`. An action tree drops `warningFlags` (its `warnings` name them). A seed value says `filterRequired`, `subFiltersRequired`, `parserVersionRequired`, `digestMethodsRequired` and `reasonsRequired` instead of `requiredFlags` and `presentFlags`, and its `version` is `parserVersion`. A form submission's intent drops `flagsRaw`.
  - **One name, one meaning.** Mutation results list what they touched in `changedRefs` (was `changed`).
  - **Units and algorithms in names.** An attachment's `size` and `checksum` are `sizeBytes` and `md5`; a font program's `displayHash` and `sourceHash` are `displaySha256` and `sourceSha256`; a version's `byteLength` is `sizeBytes`; a signature's `contentsSize` (and `prepare`'s) is `contentsSizeBytes`; the head, the manifest and the version list say `baseSha256`, the head `sizeBytes` and the manifest `baseSizeBytes` (was `baseByteLength`); an editing session's `expiresIn` (`EditSessionAccess`, `EditSessionStatus`, an object-number reservation) is `expiresInSeconds`.
  - **Path parameters are spelled out** in `wireTemplates`: `:annotationKey`, `:sha256` and `:displaySha256`. The `document.fonts.program` worker request names its program by `displaySha256`, and `signatures.finalizeCandidate` takes `contentsSizeBytes`.

- [#995](https://github.com/embedpdf/embed-pdf-viewer/pull/995) by [@bobsingor](https://github.com/bobsingor) – One spelling for "nothing" (naming.md, "Nothing: left out or `null`"):
  - A destination always has its axes: `PageDestination`'s `x`, `y` and `zoom` (and `PdfDestination`'s `left`, `top` and `zoom`) are always there, `null` to keep the viewer's value, never left out.
  - `DocumentActionsSnapshot.openDestination` is always there, `null` when the document has none.
  - `CommentThreadReview.mine` is always there: `null` when the reviewer has none, or when no `currentUserId` was given.
  - An annotation create's `groupId: null` is no group, refused to a caller who has one; left out is still the caller's own group. It used to put the annotation in the caller's group.
  - A free text's new rich text replaces the body whole when it gives one (what it leaves out takes the default, as on a comment), and keeps the current body when it doesn't. A partial body used to merge over the current one.
  - An annotation create left without `nm` still gets a fresh name; `nm: null` now writes none, as a file from a tool that names nothing reads. It used to mint one too. A copy leaves `nm` out.
  - A widget's `fontFamily`, `fontSize` and `fontColor` take values only: a font can't be removed, so `null` is only the read sent back (no font on the widget or the form), and is refused beside a font. It used to write Helvetica 12 black.
  - A line's `captionEnabled` reads `false` without `/Cap`, the PDF's default, and takes no `null`. A polygon's and polyline's keep `null` for no caption and no placement.
  - `OpenOptions.password` is `string`, left out for none.
  - `LineCaptionPatch` and `ShapeCaptionPatch`, unused, are gone.

- [#993](https://github.com/embedpdf/embed-pdf-viewer/pull/993) by [@bobsingor](https://github.com/bobsingor) – Every union a response carries with a catch-all kind is a named contract model: a field's stored value (`FormValueEntry`) and a measure (`PdfMeasurement`) join `Annotation`, `FormField`, `PdfLinkTarget` and `PdfActionNode` in the wire components. Each of the six, a widget's `fieldFamily` and an error's `code` now describe what a client reads a kind or value it doesn't know as. `openUnionOf()` and `openUnionsIn()` in `@embedpdf/engine-core/conformance` find the unions with a catch-all in a schema.

- [#985](https://github.com/embedpdf/embed-pdf-viewer/pull/985) by [@bobsingor](https://github.com/bobsingor) – Page text ends its lines in `\n` and leaves out the characters a reader can't see as text. A line break PDFium extracts as `\r\n` gives `\n`: its `\r` keeps its place in character space and gives no text. A Unicode noncharacter gives no text either, so a word PDFium joined across a line-end hyphen (which it marks with U+FFFE) reads, copies and searches whole: `Verita-` and `serum` read `Veritaserum`. Character positions don't change, so selections, highlights and search hits are where they were. New exports: `toPageText` (the projection), `isNoncharacter` and `toLineBreaks`.

  Search ignores invisible characters, so a match runs across a soft hyphen, a zero-width space or joiner, a bidi mark, U+FEFF, a control code other than whitespace, or a noncharacter. `SEARCH_FOLD_VERSION` is now 2.

  Every other string the engine returns ends its lines in `\n` too: an annotation's `contents` (its rich text's plain projection joins paragraphs with `\n`) and a hard line break inside a rich text run, which `RichTextRun.text` now spells `\n`.

- [#1005](https://github.com/embedpdf/embed-pdf-viewer/pull/1005) by [@bobsingor](https://github.com/bobsingor) – A PDF's permissions are named flags, `PdfPermissionFlags`: `print`, `modifyContents`, `copy`, `modifyAnnotations`, `fillForms`, `copyForAccessibility`, `assemble` and `printHighQuality` (pdf.js's names), replacing `PdfBits` and its `bit3`…`bit12`. A document head's and security state's `permissions.flags` replaces the raw `bits` word, and `PdfPermissionInfo` carries `flags` with no `bits`. The `advisory` (`canPrint`, …) and `advisoryFromPdfBits()` are gone: `materializePdfPermissions(flags)` says what `pdf.permissions` grants. `permissionFlagsOf(word)` replaces `decodePdfBits()`, and the permission checks take `permissionFlags`.

- [#982](https://github.com/embedpdf/embed-pdf-viewer/pull/982) by [@bobsingor](https://github.com/bobsingor) – A widget reads `hasMark`: `true` when it is a signature field's widget with a mark in it, because the field is signed or a mark was drawn in with `forms.setSignatureAppearance`. A new signature field's widget is predicted with its appearance (its box), and `WIDGET_STYLE_NAMES` lists the fields that make up a widget's style.

- [#990](https://github.com/embedpdf/embed-pdf-viewer/pull/990) by [@bobsingor](https://github.com/bobsingor) – Responses are read tolerantly, as `docs/conventions/api-evolution.md` asks, so a client keeps working against a newer server. No schema a response is parsed with refuses a field it doesn't know any more, nested ones included (`LineLeaderSchema`, a measure's `origin`, `IdentitySchema`, `RedactionApplyScopeSchema`, `BundleLimitsSchema`, `ImageResourceKeysSchema`); requests are still parsed strictly, with `LineLeaderWriteSchema`, `IdentityInputSchema` and `RedactionApplyScopeInputSchema`.

  An annotation of a subtype the client doesn't know reads as `unsupported` instead of failing the whole list, keeping the fields every annotation has, with `rawSubtypeCode` and `rawSubtypeName` from the body when it carries them and `0` and `null` when it doesn't. A subtype the client knows with a malformed body still fails. The other sets with a catch-all read the same way: an error `code` as `Unknown`, a widget's `fieldFamily` and a form field's `family` as `unknown`, a measure as `unknown`, a link or outline target as `unsupported`, an action as `unknown` and a field's value entry as `unsupported`.

  Every other enum, literal and union a response carries is marked closed with the new `closed()`, next to `readsUnknownAs()` and `withCatchAll()` for open ones, and `readingProblems()` and `withUnknownFields()` in `@embedpdf/engine-core/conformance` check a schema against the convention.

- [#1003](https://github.com/embedpdf/embed-pdf-viewer/pull/1003) by [@bobsingor](https://github.com/bobsingor) – `FormField` (with `TextField`, `CheckboxField`, `RadioField`, `ComboBoxField`, `ListBoxField`, `PushButtonField`, `SignatureField` and `UnknownField`) and `Signature` replace the `…DTO` names. The deprecated `Point`, `Rect`, `Size` and `Rotation` aliases and `PointSchema`/`RectSchema` are gone: use the `Pdf…` names. Exported functions take `options`, never `opts`.

- [#1002](https://github.com/embedpdf/embed-pdf-viewer/pull/1002) by [@bobsingor](https://github.com/bobsingor) – A form field is tagged `kind`, not `family`, as naming.md tags things that are: `field.kind === 'checkbox'`, the type `FormFieldKind`, a draft's and a patch's `kind`, and a widget annotation's `fieldKind`. A values import's diagnostics say `unsupported-kind` and `wrong-kind`.

- [#992](https://github.com/embedpdf/embed-pdf-viewer/pull/992) by [@bobsingor](https://github.com/bobsingor) – `API_VERSION` is the version this release speaks, the major and minor of its package version, with `parseApiVersion` and `apiVersionOf` to read one.

- [#1000](https://github.com/embedpdf/embed-pdf-viewer/pull/1000) by [@bobsingor](https://github.com/bobsingor) – An event's `origin` spells out its fields: `subject` (was `sub`), `at` as an ISO 8601 string (was `ts`, milliseconds), `serverSequence` (was `serverId`) and `transaction` (was `tx`); `stream.desynced` carries `at`, and the event stream's `lastServerSequence()` replaces `lastServerId()`. A grant's callbacks are `onIdentityRequested` and `onOpenRequested`, and `resume()` takes `visitorIdentity`. Render results and appearance pictures say `mimeType`, as attachments and stamps do (was `contentType`).

### Patch Changes

- [#999](https://github.com/embedpdf/embed-pdf-viewer/pull/999) by [@bobsingor](https://github.com/bobsingor) – A widget's `dashArray` doc says what the code does: left out on a dashed border is the default pattern, and `null` is no pattern.

## 3.0.0-next.22

### Minor Changes

- [#973](https://github.com/embedpdf/embed-pdf-viewer/pull/973) by [@bobsingor](https://github.com/bobsingor) – An update can change an annotation's kind to a sibling: a highlight, underline, squiggly line or strikeout into another of the four, and a square into a circle and back, the kinds ISO 32000-2 describes with one table of entries. New `siblingKindsOf(subtype)` lists the kinds an annotation can become, `canChangeKind(annotation, subtype)` says whether it can become one now, and `fieldTheKindCannotHold(annotation, subtype)` names the value in the way. The patch is the new kind's patch, checked against its schema, and the annotation stays itself: its ref, `nm`, replies, popup, group and author. Any other subtype is refused with `InvalidArg` (`details.field` `'subtype'`), naming the kinds it can become. A value the new kind has no field for is refused, never dropped (`details.field` names it): clear it first, in the same change, as a replacement's strikeout clears its `intent`.

  `applyAnnotationPatch` and `mergeAnnotationPatch` predict the new kind, a field only it has reading `null`, and `annotationPatchBetween` states `subtype` when the kind changed.

- [#974](https://github.com/embedpdf/embed-pdf-viewer/pull/974) by [@bobsingor](https://github.com/bobsingor) – Latin a font lacks is never a box. After the fallback fonts, the engine draws a character the run's font doesn't have in the standard font that stands in for that font, in its weight and italic (Times for Times New Roman, Courier for Courier New, Helvetica for any other), and only then in the last resort. `doc.fonts.resolve()` says so: each run's `fallbacks` ends with that standard font's program, unless the run is drawn in it. `standardFontForFace(face)`, the rule that picks it, is exported from `@embedpdf/engine-core/runtime`.

- [#978](https://github.com/embedpdf/embed-pdf-viewer/pull/978) by [@bobsingor](https://github.com/bobsingor) – Every markup annotation has `richText`, its comment with formatting (`/RC`, ISO 32000-2 §12.5.6.2): a note, a highlight, a shape, a line, ink, a stamp, a caret, a file attachment or a redaction. It is the `RichTextDocument` a free text has, or `null` when the comment is plain text, and `contents` is its plain projection. A create or update with `richText` brings its `contents`; `contents` alone on a formatted comment replaces its paragraphs with plain ones and keeps its body; `richText: null` keeps the text and drops the formatting. `contents` and `richText` given together must say the same text, line breaks however spelled, for every kind. Links, popups and widgets have no `richText`. The rich text schemas are named `RichTextDocument` and `RichTextDocumentInput` among the annotation wire components.

- [#971](https://github.com/embedpdf/embed-pdf-viewer/pull/971) by [@bobsingor](https://github.com/bobsingor) – A square, circle, polygon, polyline, line or ink annotation takes `color: null` for no stroke, and keeps its `strokeWidth`. A shape whose file gives it no stroke color reads `color: null`. `runNoStrokeConformance` and `NO_STROKE_FIXTURE_PDF` check both engines read, write and draw it as Acrobat does.

### Patch Changes

- [#972](https://github.com/embedpdf/embed-pdf-viewer/pull/972) by [@bobsingor](https://github.com/bobsingor) – A dashed border whose `dashArray` is left out, on create or by an update that makes it dashed while it has no pattern, now states the default `[3, 3]` and reads it back, for every kind with a border and for widget placements. The pattern is written into the file because Acrobat redraws a dashed border whose file names none as a solid line. `dashArray: null` is no pattern: written as none, it reads back `null`. A write refuses an empty `dashArray`: an empty pattern is a solid line, which is `borderStyle: 'solid'`.

## 3.0.0-next.21

## 3.0.0-next.20

### Minor Changes

- [#944](https://github.com/embedpdf/embed-pdf-viewer/pull/944) by [@bobsingor](https://github.com/bobsingor) – `scopeNotCovered(wanted, held)` returns what a scope would allow that another doesn't, in scope words (empty when `held` covers it). It compares capabilities with their implications, collab writes and their filters, `pdf.permissions` under every combination of a file's permission bits, and plugin permissions.

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – Add a document's fonts as one list: `DocumentFontsService`, with `list()` (a `FontList` of the standard fonts, the engine's and the document's own, the fallbacks in the order they are tried, and the last-resort program), `resolve(request)` (which font and program a write would draw each run in, its fallbacks, and the characters no font has), `getProgram(displayHash)` (the code points a program covers, its ascent and descent) and `downloadProgram(displayHash)`. A `Font` says whether it `canChoose` and, when not, its `restrictions` (`'subset'`, `'not-embedded'`, `'preview-and-print'`, `'unsupported-format'`, `'no-unicode-map'`, `'not-served'`). A document's font is named by its PostScript name without the subset tag, so `fontFamily` can name it in a free text or a widget like any other font.

  Add the `fonts.changed` document event, and `meta.missingCharacters` on a write that drew characters no font has. A change's items say it for their op, and its `meta` for the whole change.

  Rename `FreeTextFont` to `FontName`, `faceForFreeTextFont` to `faceForFontName`, and `freeTextFontForFace` to `fontNameForFace`. `LocalDocumentHandle.fonts` is a `LocalDocumentFontsService` (the reads above, plus `setEmbeddingPolicy` and `setTypographicFeatures`) in place of `DocumentFontSettings`.

  Add the `document.fonts.list`, `document.fonts.resolve` and `document.fonts.program` worker requests.

  `DescribeFont` answers a font's face only (family, weight and italic).

  A document program with a display program can go to a browser: `FontProgramFacts.displaySha256` names it, and `displayHash` is it, so a form's Type 1 or CFF field font is `canDownload` while it still can't be chosen for new text. The `document.fonts.program` worker request names its program by `displayHash`.

  Fallback fonts have tiers (`FALLBACK_TIERS`): the app's own (the server's on the cloud) are tried before the ones the engine comes with, whatever their style, and `FontList.fallbacks` lists them in that order. The `fonts.addFallback` worker request takes a `tier`. A document that drew a character no font has holds the last-resort program, which `doc.fonts.list()` doesn't list as one of its fonts: it is the list's `lastResort`.

  Add `runMixedScriptConformance` to the conformance suites: mixed-script text in a free text and a text field, read back from the appearance each exports (each run's font, text, `/ActualText`, direction and place), and flattened, each character's box inside the box it was written in and its right-to-left runs reading as written. `drawnTextOf(pdf)` is the reader it uses.

  `fonts` is on every `DocumentHandle` (`LocalDocumentHandle` narrows it to `LocalDocumentFontsService`). A write that changes the fonts the document's list shows ends its events with `fonts.changed` (`SessionEventPublisher.noteFontsChanged`), published with the write before it settles. `TEXT_WRITING_CAPABILITIES`, `listedProgram(list, displayHash)` and `downloadableProgram(list, displayHash)` are the rules `downloadProgram` follows on every engine. `runDocumentFontsConformance` checks a document's fonts on an engine.

  For the cloud: `DocumentManifest.fontsVersion` and `serverFonts`, `CacheDelta.fontsVersion`, the font routes' paths (`wirePaths.layerFonts`, `docFonts`, `layerFontsResolve`, `layerFontProgram`, `layerFontProgramFile`, `fontProgramFile`), token (`FontsToken`, `encodeFontsToken`, `decodeFontsToken`), resources and schemas (`FontListSchema`, `FontProgramInfoSchema`, `FontResolveRequestSchema`, `FontResolutionSchema`). A picture's token carries `serverFonts` (`RenderVersions`, `AnnotationRenderVersion`, `WidgetRenderVersion`), and a versioned one requires it. The `fonts.list` and `fonts.program` worker requests read the engine's fonts without a document; a write's payload says `fontsChanged` (`WritePayloadFacts`).

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – `FontWireComponents` names the fonts wire models once for an OpenAPI projection, and `wireTemplates` gains the layer font routes (`layerFonts`, `layerFontsResolve`, `layerFontProgram`, `layerFontProgramFile`). A document font is now everything the PDF draws under one name (`documentFontsOf`): copies of one font that editors described differently are one entry, and two fonts described alike keep their own names, so no two fonts in a list share one. A font without a PostScript name is named by its family and exact style (`'Inter,Medium'`, `'Inter,ExtraBold'`). `documentFontNameOf(face, postScriptName)` names one program. One program stream two font dictionaries read differently (other widths or encodings) is two programs of the font, one per display hash, and a resolved run (`ResolvedRunFacts.displaySha256`) names its own by both. The fonts conformance suite takes `fontProgram` and `sharedProgram` fixtures and checks names on documents written by different editors.

- [#940](https://github.com/embedpdf/embed-pdf-viewer/pull/940) by [@bobsingor](https://github.com/bobsingor) – `pagesAfter` works out the document's page list once a page op applies, before the engine runs it: a rotate, a reorder, a delete, or a blank insert or copy that names its pages (`objectNumbers`). It takes and returns a `PageList` (the pages and their label sections); an op the engine refuses leaves it as it is, and the same list comes back. `pagesAfterRestore` gives the list once a delete's undo brings pages back, and `pagesRelabelled` once an undo puts the label sections back. `restoredPagesOf`, `reorderBackOf` and `rotateBackOf` give what undoing a delete, a reorder or a rotate shows. `runPagePredictionConformance` checks both engines against them, for each op, its undo and its redo.

  `doc.pages.copy(pages, position?, options?)` and the `pages.copy` op copy pages of the document: the copies bring the pages' annotations, and their form fields as fields of their own (a name the document uses gets the first free `name_2`). It needs only `doc.pages.assemble`, and an undo takes the copies and their fields away. `pages.insert` takes `objectNumbers` as `pages.insertBlank` does, and `PageInsertBlankOptions` is now `PageInsertOptions`, shared by the three. `runPageCopyConformance` checks both engines.

  `pages.list()` answers with `labels`, the page label sections (`PageLabelSection`), and each page's `label` is read from them (`labelAt`). Page edits move the sections with the pages (`sectionsAfterDelete`, `sectionsAfterInsert`, `sectionsAfterMove`): a section stays with the page it starts at, a page takes the numbering of the section it lands in, and the first section starts at the first page. The layout token carries a `format`, so an answer cached before `labels` is never read as one with them.

- [#931](https://github.com/embedpdf/embed-pdf-viewer/pull/931) by [@bobsingor](https://github.com/bobsingor) – Each kind of page picture needs its own permission and no other. A new permission, `doc.render.thumbnail`, allows thumbnails, and `doc.render` includes it (`caps.doc.render.thumbnail()`). A thumbnail is a `{ kind: 'thumbnail' }` viewport: the whole page, `PAGE_THUMBNAIL_SIZE` (512) pixels on its long side, drawn by the screen's rules; it takes no `target`. Print pictures no longer need `doc.render`: `doc.print`, and at 300 DPI `doc.print.high`, is enough, so a session can print, or have thumbnails, without rendering pages. `checkRenderUsage` checks each picture's own right, and takes `PagePictureRights` (`render`, `thumbnail`, `print`, `printHigh`) in place of `PagePrintRights`. On the wire, thumbnails have their own families and addresses (`PAGE_THUMBNAIL_FAMILIES`, `render/thumbnail/…`, `wirePaths.docPageThumbnail` and `layerPageThumbnail`), and `pagePictureOf(layers, options)` picks the picture from the render options.

- [#936](https://github.com/embedpdf/embed-pdf-viewer/pull/936) by [@bobsingor](https://github.com/bobsingor) – `doc.security.allows()` takes a plugin's own permission (`'protected-display.view'`) as well as the core's. A plugin declares its permissions in `PluginPermissions`, by declaration merging, so they're typed like the core's and a typo stays an error; `PluginPermission` is the union of what's declared. `isPluginId(id)` says whether an id can be a plugin's: lowercase words joined by dashes, not a core name.

- [#926](https://github.com/embedpdf/embed-pdf-viewer/pull/926) by [@bobsingor](https://github.com/bobsingor) – Scopes accept plugin permissions. A dotted permission whose first part isn't one of the core's names parses as a plugin's own permission, such as `protected-display.view`, instead of being refused. The core carries it and never grants a core capability for it. `pluginPermissionsOf(scope, installed)` and `checkPluginPermission(permission, scope, installed)` answer which installed plugin permissions a scope holds (all of them under `*`); `pluginOfPermission` names whose a permission is. `CORE_NAMESPACES` lists the core's names, which no plugin id can take: the permission namespaces (`doc`, `docs`, `pdf`, `annotations`, `fields`, `tokens`, `grants`, `shares`, `tenants`) and the prefixes of the core's events (`layer`, `visitor`, `document`, `submission`, `signature`). `LocalPageRenderService` is renamed `RawPageRenderService`: the page rendering that also gives the raw pixels (`raw()`), which a server module's own pages have too, not only the local engine's.

- [#945](https://github.com/embedpdf/embed-pdf-viewer/pull/945) by [@bobsingor](https://github.com/bobsingor) – Every annotation has `structurePosition`: where it sits in the document's tags (its logical structure), as the index of each step from the structure tree's root down, or `null` when it isn't tagged. `tabOrderOf(annotations, pages)` puts annotations in the order Tab visits them, page by page, following each page's `tabOrder`: rows, columns, the tags' reading order for `'structure'` (annotations the tags leave out come after, in the order the page lists them), form fields first for `'widgets'`, and the page's own order otherwise. `compareStructurePositions()` compares two positions in that reading order.

## 3.0.0-next.19

### Minor Changes

- [#918](https://github.com/embedpdf/embed-pdf-viewer/pull/918) by [@bobsingor](https://github.com/bobsingor) – The open input for a CloudPDF grant is `{ kind: 'grant', grant, passphrase?,
restart? }` (`OpenInputGrant`), and a document opened with one has `doc.grant`
  (`DocumentGrant`), whose `resume()` takes `passphrase`. `ShareOpenRequest` is
  `GrantOpenRequest`, with `passphraseProvided`, and `SharePasswordRequired` is
  `GrantPassphraseRequired`.

## 3.0.0-next.18

### Minor Changes

- [#911](https://github.com/embedpdf/embed-pdf-viewer/pull/911) by [@bobsingor](https://github.com/bobsingor) – New `runPageFormFieldsConformance` suite checks that `pages.insert` and `pages.extract` bring form fields, keep same-named fields apart, and survive a save in either mode.

- [#907](https://github.com/embedpdf/embed-pdf-viewer/pull/907) by [@bobsingor](https://github.com/bobsingor) – `DocumentShare` gets `openRequest`, `onOpenRequest()` and `resume()`: a passphrase, or questions asked on open, that a share link gets while a document is open are asked of the visitor, and `resume({ sharePassword })` or `resume({ visitor })` lets the document go on as the same visitor. `ShareOpenRequest` and `shareOpenRequestOf()` move here from `@embedpdf/core`, which re-exports the type.

### Patch Changes

- [#910](https://github.com/embedpdf/embed-pdf-viewer/pull/910) by [@bobsingor](https://github.com/bobsingor) – The version wire paths and resources are the layer's: `wirePaths.layerVersions`, `layerVersionSignatures`, `layerVersionSignatureContents`, `layerVersionSignatureDigest`, `layerVersionAnalysis`, `layerVersionDownload` and `layerVersionRevision` take the layer name. The resources are now `layer-versions` and `layer-version-*`, so a layer's CDN grant covers only its own versions.

  The catalog schema is `LayerVersionsSchema` (`{ baseSha, versions }`, was `DocumentVersionsSchema` with `head`).

- [#909](https://github.com/embedpdf/embed-pdf-viewer/pull/909) by [@bobsingor](https://github.com/bobsingor) – `identity` is the one word for who the user is, on both engines. `OpenOptions.identity` is who your page knows the user is: the local engine's session identity, as before; on the cloud engine a document token decides, and a share link takes it as the visitor's answers to what the link asks. The share input's `visitor` is gone (pass `identity` in the options instead), and `DocumentShare.resume()` takes `{ sharePassword, identity }`. `doc.security.identity` says who a session acts for.

  The runtime entry exports `devWarn`, `isDev` and `resetDevWarnings` for engines: development-only warnings, once per key.

- [#910](https://github.com/embedpdf/embed-pdf-viewer/pull/910) by [@bobsingor](https://github.com/bobsingor) – `EngineErrorCode.StaleBase` is gone. A signature no longer moves the document, so no layer is ever behind it and every layer can sign over its own base.

## 3.0.0-next.17

### Minor Changes

- [#902](https://github.com/embedpdf/embed-pdf-viewer/pull/902) by [@bobsingor](https://github.com/bobsingor) – Add `wirePaths.layerDownloadLink` and its template, the route that makes a short-lived download URL for a layer's PDF.

- [#902](https://github.com/embedpdf/embed-pdf-viewer/pull/902) by [@bobsingor](https://github.com/bobsingor) – Add the `LayerDeleted` error code: the cloud layer was deleted, what it held is gone, and its name is refused from then on.

- [#902](https://github.com/embedpdf/embed-pdf-viewer/pull/902) by [@bobsingor](https://github.com/bobsingor) – `OpenInputShare.restart` starts over on a share link that keeps each visitor's layer, and `DocumentHandle.share` (`layerMode`, `keep`) says how a document opened from a share link reaches its layer.

- [#902](https://github.com/embedpdf/embed-pdf-viewer/pull/902) by [@bobsingor](https://github.com/bobsingor) – New engine code `VisitorIdentityRequired`: a share link asks who the visitor is, and its `details` (`VisitorIdentityRequest`: `fields`, `missing`, `invalid`, `purpose`, `privacyUrl`) say what; `visitorIdentityRequestOf(error)` reads them. `OpenInputShare.visitor` sends the visitor's answers (`VisitorAnswers`) with the open. `DocumentHandle.share` is now a `DocumentShare`: besides `layerMode` and `keep`, `identityRequest` says what the link asks before the first change, `identify(answers)` answers it, `onIdentityRequest` is called when a change waits for the answers, and `decline()` lets the waiting changes fail.

## 3.0.0-next.16

### Minor Changes

- [#891](https://github.com/embedpdf/embed-pdf-viewer/pull/891) by [@bobsingor](https://github.com/bobsingor) – Attachments are change ops: `attachments.create` (the file's name, type and description, its bytes as the `file` resource) and `attachments.delete`, each recorded with its reverse, so `doc.apply({ undoOf })` undoes and redoes them. An undo of a delete brings the same file back, with its bytes, description and dates, and publishes `attachments.restored`. `attachmentVerbs()` makes `doc.attachments.create()` and `delete()` one-op changes. `doc.attachments.download()` returns the bytes; the name and type are what the listing says, as for an annotation's `downloadResource(ref, 'file')`. `ATTACHMENT_LIMITS.decodedBytes` names the local engine's decode limit, and `AttachmentWireComponents` the attachment models. `wirePaths` no longer lists the attachment write routes; `wireTemplates` gains the current attachment reads.

- [#885](https://github.com/embedpdf/embed-pdf-viewer/pull/885) by [@bobsingor](https://github.com/bobsingor) – Read and edit the document's outline (its bookmarks) with `doc.outline`: `get()` lists every item depth first with its parent, its target in page space (read the way a link's is), its `/A` action tree, its colour, its style and whether it opens; `create`, `update`, `move` and `delete` are change ops (`outline.create`, `outline.update`, `outline.move`, `outline.delete`) that apply through `doc.apply`, undo by reference, and publish `outline.created`, `outline.updated`, `outline.moved`, `outline.deleted` and `outline.restored` events. Items are named by object number and placed by neighbour (`OutlinePosition`); a delete takes the items under an item with it, and its undo brings the same items back. Writing needs the new `doc.outline.modify` capability (granted by the PDF's modify or assemble right, and protected by certifying signatures).

  `outlineItemOfDraft`, `outlineItemAfter` and `outlineItemWithChildren` work out what an outline write leaves before the engine runs it, and `runOutlineConformance` checks both engines against them. `actionTreeOf` gives the action tree a link target is written as. The cloud wire carries the outline plane: `LayerScopes.outline`, `outlineVersion` in the manifest and in `CacheDelta`, and the `outline` and `layer-outline` resources.

- [#890](https://github.com/embedpdf/embed-pdf-viewer/pull/890) by [@bobsingor](https://github.com/bobsingor) – Page structure edits are change ops: `pages.rotate`, `pages.reorder`, `pages.delete`, `pages.insertBlank` and `pages.insert`, each recorded with its reverse, so `doc.apply({ undoOf })` undoes and redoes them. An undo of a delete brings the same pages back under the same refs, with their annotations and names, and publishes `pages.restored`. `pageVerbs()` makes the structure verbs of `doc.pages` one-op changes, so each verb's `opId` undoes it. `wirePaths` and `wireTemplates` no longer list the single page write routes.

- [#883](https://github.com/embedpdf/embed-pdf-viewer/pull/883) by [@bobsingor](https://github.com/bobsingor) – `pages.extract(pages, options)` makes a copy of the pages as they draw: `{ flatten: { usage: 'print' } }` is a print copy, with the annotations and form fields that print painted into the pages, nothing interactive left and layers in their print state; `flatten: {}` is the copy as shown on screen. `includeAnnotations` and `includeFormFields` choose what is painted, with a page picture's defaults, and are refused without `flatten`. A flattened copy needs `doc.download` or `doc.download.flattened`, and paints only what the caller may read; `resolvePageExtract()` is that check, shared by both engines. The wire schema of `POST …/pages/extract` takes the options, and `runPrintCopyConformance` checks a print copy against the print picture on any engine.

- [#883](https://github.com/embedpdf/embed-pdf-viewer/pull/883) by [@bobsingor](https://github.com/bobsingor) – Page pictures can be made for paper. `usage: 'print'` with `viewport: { kind: 'dpi', dpi: 150 | 300 }` draws the page by the print rules: layers in their print state, and only the annotations and form fields with the `print` flag (no-view ones included, hidden ones never). The DPI counts on the paper the page prints on, A4 or Letter: a bigger page gets no more pixels than it needs shrunk to fit. A print picture is the whole page, upright, on white, so it takes no `target`, `rotation` or `background`, and a `dpi` viewport is for print pictures only. It needs `doc.print`, and 300 DPI `doc.print.high`.
  - **Options:** `PageRenderOptions` gains `usage`, and `PageRenderViewport` the `dpi` kind; `PageScreenViewport` is the screen sizes alone, which appearance renders take. `checkRenderUsage()` checks a render's usage, and the caller's rights when it knows them; `printDpiOf()` reads a print picture's DPI. `PrintDpi` and `PagePrintRights` name them.
  - **Size:** `renderSize()` and `pageTransform()` size a `dpi` viewport for its paper (`printScale()`, `PRINT_PAPER`).
  - **Paths:** each picture family has a print family at each tier, `render/print/…` (`doc.print`) and `render/print-high/…` (`doc.print.high`), with the family's planes and pins. The tier is a right, so it is a path of its own, and the CDN signs it only for a session with that right. `PAGE_PRINT_FAMILIES`, `PAGE_PICTURES`, `pagePictureOf()`, `wirePaths.docPagePrint`, `layerPagePrint` and their `…Current` twins, and `PagePrintQuerySchemas`.
  - **Conformance:** `runPrintRenderConformance` and its fixture `PRINT_RULES_PDF`.

- [#891](https://github.com/embedpdf/embed-pdf-viewer/pull/891) by [@bobsingor](https://github.com/bobsingor) – A change crosses the worker in page space both ways (`DocumentApplyWorkerRequest`, `DocumentApplyChangesWorkerRequest`, `ServerChange`, `ServerChangeOutcome` lose their coordinates parameter): each op is measured on the document as the ops before it left it, so one change can annotate a page and then delete it, or make a page and annotate it. The single page routes' input schemas (`PageReorderInputSchema`, `PageRotateInputSchema`, `PageDeleteInputSchema`, `PageInsertInputSchema`, `PageInsertBlankInputSchema`) are gone with the routes. The change conformance covers the new cases on both engines.

### Patch Changes

- [#895](https://github.com/embedpdf/embed-pdf-viewer/pull/895) by [@bobsingor](https://github.com/bobsingor) – Signature change analysis handles loops of unchanged objects (structure trees, outlines, popups) in one pass. A comment added to a tagged PDF (Chrome, Word) after an approval signature now reads `permitted` instead of `indeterminate`. In `ObjectReferrer` labels, `…` stands for a route inside a loop, as in `StructTreeRoot/…/Pg`.

## 3.0.0-next.15

### Minor Changes

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – One string key for an annotation address: `annotationKey(ref)` (`obj:<n>` for object numbers, which are document-unique; `nm:<page>:<name>` because `/NM` is only unique per page; `idx:<page>:<i>` for weak refs) and `refFromStableId(page, id)` to rebuild an address from an event's page and stable id. The page-qualified `refKey` is removed; thread and comment composition use `annotationKey`. The wire encoders `encodePageKey` and `encodeStableIdKey` are unchanged.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The annotation type is called `Annotation` (was `AnnotationDTO`), and each kind's read is `<Kind>Annotation` (`FreeTextAnnotation`, `StampAnnotation`, …); its schema is `AnnotationSchema`. A file attachment's read goes back into a create or an update: its `file` (with the size, checksum and dates a read adds) is taken as it is, and `null` is too, as on a create without it.

  A field an update takes back as read, with one schema for both (such as a popup's `parent`), accepts that schema once, nullable when the read is: its JSON Schema no longer lists the same type twice.

  The annotation export conformance suite pins the file today's runtime writes, whose appearance numbers take their shortest exact form.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `ImageSource`, an encoded image as a blob and an object URL (what `PageImageHandle` adds to its result), and `imageSourceOfBytes(bytes, contentType)` for a picture made on the device, to paint like one the engine rendered.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Appearance images now come with every look an annotation has. `renderAppearances()` returns each mode the annotation stores (at rest, under the pointer, pressed) and every state of each mode (a check box's `Off` and its on state), each image labelled with `mode` and the new `state`. `modes` is now a filter on both engines, defaulting to every mode; an empty list is refused with `InvalidArg`. Annotations gain `appearanceState` (their `/AS`), and the new `shownAppearances(appearances, annotations)` picks each annotation's look at rest in the state it shows. Page renders gain `includeFormFields`, which defaults to `includeAnnotations`, so a page rendered with its annotations now shows its filled form fields.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – What every bundle shares is its own module, ready for a second family: `BundlePage`, `BundleImportPages`, `BundleImportTarget`, `BundleKind`, `resourceIdOf` and `bundlePageMapping`; the limits are `BundleLimits` and `DEFAULT_BUNDLE_LIMITS`, and their messages name the bundle's kind; `bundleCodec()` makes a family's JSON file (`AnnotationTransfer` is one), with `BundleTransferOptions`. Renamed: `AnnotationBundleLimits` → `BundleLimits`, `DEFAULT_ANNOTATION_BUNDLE_LIMITS` → `DEFAULT_BUNDLE_LIMITS`, `AnnotationBundlePage` → `BundlePage`, `AnnotationImportPages` → `BundleImportPages`, `AnnotationImportTarget` → `BundleImportTarget`, `assertBundleManifest` → `assertAnnotationBundleManifest`, `AnnotationTransferOptions` → `BundleTransferOptions`; the access response's `annotationBundleLimits` is `bundleLimits` (`BundleLimitsSchema`). Annotation bundles, their files and their messages are unchanged.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `objectNumbersReferencedBy(change)`: every object number a change's ops refer to, next to `objectNumbersNamedBy`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add changes: `doc.apply(change, options)` applies one user action as one transaction, its ops in order, all of them or none. A `Change` is `{ ops }` or `{ undoOf: opId }`; `ChangeOp` takes exactly the parameters of each single verb (annotations create, update, delete and move; form values, display, appearance text, reset, field create, update and delete, widget add and remove, signature appearance; metadata and custom metadata), with an optional `expect` that refuses the whole change with the new `ChangeConflict` when the document doesn't hold it. `ChangeResult` has one `ChangeItem` per op and the change's `meta`; an undo's items report what it left alone in `skipped`, and `annotations.restore` and `forms.restore` items name what came back. Add `isUndoChange`, `resolveChangeResources` and `changeEvents` (the events a change publishes, in op order).

  Every write's `meta` carries `opId`, the write's id (what `{ undoOf }` names), and `undoable`. Add the `annotations.restored` and `forms.restored` events, and the `UndoUnavailable` and `IdempotencyKeyReused` error codes.

  Add `ChangeAuthority` (an `AnnotationAuthority` with the document's signature `protection`), `authorizeCapability`, `authorizeUnprotected` and `authorizeAnnotationCreate`, so a write checks each of its ops inside the write. Add `annotationResourceBuffers`. Worker write requests require `opId`; add the `document.apply` worker request.

  Add `runChangeConformance` and `CHANGE_FIXTURE_PDF`.

  An undo's items report what it left alone: an op left alone entirely is a `SkippedChangeItem`, `{ type: 'skipped', op, meta }` naming the item it would have been (`isSkippedItem`), and an update item (`annotations.update`, `forms.update`, `forms.reset`, metadata) lists in `skipped` what it left alone. Add `ChangeItemType`, `changeFingerprint` (what a retry under the same `opId` must match) and `isKeptRefusal` (the refusals a change keeps under its `opId`). `AppearanceAction` gains `'restored'`: an undo put the appearance back as it was.

  Add the `POST …/changes` wire: `ChangeRequestSchema`, `ChangeResponseSchema` (with `ChangeOpWireSchema`, `ChangeEntryWireSchema`, `ChangeItemSchema`, `ChangeResultSchema`, `ChangeAnswerSchema`), `CHANGE_REQUEST_LIMITS`, and `wirePaths.layerChanges` / `wireTemplates.layerChanges`. Add the `document.applyChanges` worker request, which runs a request's changes in one job, each in its own transaction, and answers each with its result and record or its refusal.

  Add stable public component names for OpenAPI projections, like `AnnotationWireComponents`: `DocumentWireComponents` (`PageRef`, `CacheDelta`, `MutationMeta`, `DocumentMetadata`, `MetadataPatch`), `FormWireComponents` (`FormFieldRef`, `FormField`, `FormFieldValue`, `FormWidget`, `FormFieldDraft`, `FormFieldPatch`, `WidgetPlacement`, `FormMutationMeta`) and `ChangeWireComponents` (`ChangeOp`, `ChangeItem`, `ChangeResult`). `AnnotationWireComponents` gains `AnnotationRef`, `AnnotationDraft`, `AnnotationPatch`, `PdfLinkTarget` and `PdfLinkTargetWritable`.

  `FormFieldValueSchema` is one object holding exactly one of `value`, `checked` or `selectedValues`, and a `POST …/changes` entry one object holding exactly one of `ops` or `undoOf`, so the API reference can label every union; the `FormFieldValue` type is unchanged.

  Add `ChangeAnswer` (one change's answer from the server, applied or refused) and `objectNumbersNamedBy(change)`. `EventOrigin` gains `undoOf`: on the events of an undo, the `opId` of the change it undid.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Document events of this session's own mutations are published before the mutation's promise settles, in every engine; the document-events conformance suite checks it. `generateUuid` is exported for clients that tag a created annotation with its `/NM` before the engine confirms it. `positionKey(page, index)` is the key of the annotation at a position of a page's `/Annots` array, as a weak reference addresses it.

  Revise the engine contract around durable page references, page-space coordinates, upright text and annotation geometry, and one annotation data shape per kind. Add annotation bundle import and export, update form and signature operation shapes, and return the confirmed annotation record and rect from writes. Render targets, page transforms, image bytes, and event payloads follow the same document model across local and cloud engines.

- [#868](https://github.com/embedpdf/embed-pdf-viewer/pull/868) by [@bobsingor](https://github.com/bobsingor) – zod stays off the page. The root entry, `@embedpdf/engine-core/runtime` and `@embedpdf/engine-core/public` no longer import zod or build any schema, so an app's bundler never sees it on the main thread. The checks the engine runs where it runs, in its worker and on the server, move to a new entry, `@embedpdf/engine-core/validation`, built with zod:
  - `assertAnnotationDraft`, `pdfResolveAnnotationDraft`, `pdfResolveAnnotationPatch`, `planAnnotationImport`, `planFormImport` and `planFormValuesImport`, with the types `AnnotationImportPlan`, `PlannedAnnotation`, `FormImportPlan`, `PlannedFormField`, `PlannedValueWrite` and `FormValuesImportTarget`, are exported from `@embedpdf/engine-core/validation` instead of `/runtime` and the root entry;
  - `assertAnnotationPatch`, the update check `pdfResolveAnnotationPatch` runs, is exported there too. Like `assertAnnotationDraft`, it only accepts or refuses.

  `annotationImportFacts`, `formImportFacts` and `formValuesImportFacts` stay in `/runtime`.

  `annotationOfDraft`, `resolveAnnotationDraft`, `resolveAnnotationPatch` and `applyAnnotationPatch` predict a write without schema validation: what a viewer shows while a write is on its way. They prepare and derive a write with the same code the engine runs, and the engine's schema check between the two only accepts or refuses, so the engine writes what the viewer predicted. They still refuse, with `InvalidArg`, a field the kind doesn't declare, a changed subtype or `nm`, a `rect` with a new shape, a box kind that can't be placed, and what nothing can follow from; a value only the schema refuses (a color that isn't `'#rrggbb'`, an opacity above 1) is refused by the engine when the write reaches it, and a pending change it refuses leaves the view as any refused change does. A field an update sends back as it reads is not a change: the page and the engine both drop it, so nothing follows from it (a measured polygon that resends its vertices with a new color keeps its caption). A changed value stays, and the engine refuses one its kind can't write.

  Rects are finite everywhere: a rect or box with `Infinity` or `NaN` in it is refused, with `InvalidArg` on `rect`, by the prediction (`resolveRectCommand`, a box kind placed by its `rect`), by the engine's schemas, and by the wire's `PdfRectSchema` and `PageBoxSchema`, which used to accept `Infinity`.

  `ANNOTATION_RESOURCE_ROLES` has an entry for every kind (`{}` for a kind that takes no resources).

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Form fields say who created them and who last filled them in: `createdBy`, `createdAt`, `filledBy`, `filledByName`, `filledAt` and `importedBy`, stamped by the engine from the session's identity and stored in the field's own `/EMBD_Metadata`. A write that changes a value names its filler, a script's value counts as filled in by the user whose fill ran it, a reset and an anonymous fill name nobody, and undoing a fill puts the previous filler back. Widget rows report no attribution of their own: the field holds it. The form worker requests carry the `actor`. New suite `runFormAttributionConformance`.

  Two grant-only rights: `doc.forms.import` (an import keeps who created and filled in the fields; a signature removes it with `doc.forms.fill`) and `doc.forms.script` (write scripts, submit-form and URI actions into the form; a signature removes it with `doc.forms.modify`). `pdf.permissions` never expands either. Builders `caps.doc.forms.import()` and `caps.doc.forms.script()`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Field groups: each form field can belong to a group, its `groupId`. The group is who fills the field in, such as the buyer's fields, and is stored in the field's `/EMBD_Metadata /GroupID`.
  - **Fields:** a field's `groupId` is on `FormFieldDTO`, its draft and its patch. A new field goes in the session's own group (`identity.groupId`) unless the draft names another. A group can be changed, never removed. Widget rows report no group.
  - **Scopes:** `fields:<fill|sign|set-group|*>:<all|group=X>`, with `collab.fields.*` builders. A `fields:fill` scope narrows filling in, and `fields:sign` narrows signing, per action as for annotations. Form design (`doc.forms.modify`) is never narrowed, and `pdf.permissions` stays what the file allows. Any `fields:` scope lets the holder read the form.
  - **Checks:** `checkFieldAction`, `checkAnyFieldAction`, `authorizeFieldWrite`, `allowsFieldWrite`, `allowsSomeFieldWrite` and `authorizeFieldGroup`. `checkSetGroup` now takes the entity first: `checkSetGroup('fields' | 'annotations', group, own, scope)`.
  - **Security service:** `doc.security.allowsField('fill' | 'sign', field)` and `allowsField('set-group', { groupId })`.
  - **`group=X` compares only the record's group:** the session no longer has to be a member. `Identity.groups` is removed.
  - **Values import:** a values import leaves out a field the session may not fill in, with the reason `fill-not-allowed`.
  - **Worker protocol:** the form fill, design and signing jobs carry the caller's `authority` instead of an `actor`.
  - **Conformance:** `runFieldGroupsConformance` runs a buyer and seller contract (`FIELD_GROUPS_PDF`, `FIELD_GROUP_TOKENS`).

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A field's scripts can be written: `create()` and `update()` take `actions` (`FieldActionsPatch`: `keystroke`, `format`, `validate`, `calculate`, each a `FieldScriptWrite` or `null` to remove it; an event left out keeps its script). A field event takes JavaScript only. Writing a script takes `doc.forms.script` too (`writesScripts()`); removing one does not.

  The calculation order follows the calculate scripts: a script puts the field at the end, removing it or deleting the field takes the field out. New `doc.forms.reorderCalculations(fields, position)` (`FieldPosition`), its change op `forms.reorderCalculations` and event `forms.calculationsReordered`, answering the whole order. Results of `create`, `update` and `delete` carry `calculationOrder` when they changed it. Undo puts scripts and the order back.

  New write shapes for actions: `PdfActionWrite` (JavaScript, go-to, URI, named, hide, reset-form, submit-form, with `next`), `actionWriteOf()` (a read tree as a write), `fieldScriptOf()`, `isFieldScript()`, `needsScriptRight()`. New suite `runFormScriptConformance`; the change round trips cover scripts and the order.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Form bundles replace FDF/XFDF. `doc.forms.export(selection)` takes whole fields out as a `FormBundle` (each field with its widgets, value, scripts, actions and attribution; a signature and a `noExport` value never travel); `doc.forms.import(bundle, options)` copies the design and `doc.forms.importValues(bundle, options)` fills fields of the same name, each one change you can undo, answered again on a retry. New: `FormBundle`, `FormTransfer` (one JSON file), `FormExportSelection`, `FormImportOptions`, `FormValuesImportOptions`, `FormImportResult`, `FormValuesImportResult`, the drop reasons, the pure planners `planFormImport` and `planFormValuesImport`, `formImportFacts` and `formValuesImportFacts`, `FormImportOp`, the wire schemas, paths, resources (`form-export`, `layer-form-export`) and the export token, and `allowsCapability()`. Removed: `FormDataFormat`, `FormDataExport`, the FDF/XFDF `FormImportResult`, the `forms.imported` event and the `form/data` paths. New conformance suite `runFormTransferConformance`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A form field's widgets come with the form, never with the annotations:
  - **`doc.forms.list()` returns `widgets`:** every widget's row (place, look, state and its `field`), beside the fields. `doc.annotations.list()` and `page.annotations.list()` hold every annotation except widgets. `FormFieldWidget` loses `rect`; read a widget's place from its row. `SignatureDTO.widget` loses it too, and the signature types are no longer generic.
  - **`page.forms.renderAppearances()`** renders a page's widget images, every mode and state; `page.annotations.renderAppearances()` renders the rest.
  - **`doc.forms.updateWidget(widget, patch)`** and the `forms.updateWidget` change op change a widget's place and look, with `forms.widgetUpdated`. `annotations.create`, `annotations.update` and `annotations.delete` refuse widgets with `InvalidArg`.
  - **Form results carry the widget rows they changed** (`widgets`), and `forms.restored` too.
  - **Pins and planes:** `DocumentManifest.formsVersion`, `CachePins.widgetVersion`, `CacheDelta.formsVersion` and a `forms` plane in `LayerScopes`. New read families `form@` and `form/pages/{p}/appearances@` (resources `form`, `page-form` and their layer twins, `doc.forms.read`), with their tokens, paths and query schemas.
  - `AnnotationFamily` and `familyOfSubtype`; the conformance suites read widgets from the form.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) –
  - **`doc.forms.deleteWidget(widget)`** deletes a widget: it leaves its page, and its field when it has one, and answers that field (`null` for a widget in no field). A merged field/widget is refused with `InvalidArg` naming `doc.forms.delete`. The change op `forms.deleteWidget` (with `expect`) is undone by `forms.restoreWidget`, which brings the widget back at its place and into its field; events `forms.widgetDeleted` and `forms.widgetRestored`.
  - **Annotation import leaves out every widget**, in a field or not: the drop reason `'form-field'` is now `'widget'`.
  - **Conformance:** `runWidgetFindingConformance` (where the form finds a widget in awkward files: only in `/Annots`, inline, no `/AcroForm`, a stale `/P`, a deleted page, no field type) and `runPermissionConformance` (reads, appearance images, pictures, writes and events through an everything, a fill-only and a comment-only token). `pdfOf` is exported for tests.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – `FormWidgetRef` is now `FormWidget`: a widget as the field tree sees it, carrying `ref: AnnotationRef | null`, the widget's annotation address computed once by the engine (present exactly when the widget is an indirect object placed on a page). `formWidget(objectNumber, page)` is the one constructor. `forms.removeWidget` takes the widget's `AnnotationRef` instead of a raw record, and `forms.addWidget` takes a placement and creates the widget.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The form rules, for a viewer to show a form write before the engine answers:
  - `fieldAfterValue`, `fieldAfterReset`, `widgetsAfterDisplay`, `formFieldOfDraft`, `formFieldAfter` and `widgetAfterPatch` give the field or widget a write leaves, by the rules the engines write by (a text value cut to its maximum length, check boxes and radio buttons in unison, list options in option order, a reset to the default). `runFormPredictionConformance` checks them against each engine.
  - `doc.security.fieldRights()` lists the groups the handle may fill in, sign and assign (`fieldRightsOf` for a scope).
  - Widgets: `borderStyle` can be `'underline'`, `dashArray` is the dash of a dashed border, and check boxes and radio buttons have a `checkStyle` (`null` is the family's own mark).
  - A form write's `meta.redrawnWidgets` lists the widgets whose pictures it changed.
  - `doc.forms.applyEffects` is removed, with its `forms.effectsApplied` event: a script run's effects are one change, `doc.apply({ ops: formEffectOps(effects) })`. A `forms.setDisplay` op takes no `expect`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) –
  - A checkbox's or radio group's value is the checked widget's on-state name (`fieldAfterValue`, `fieldAfterReset`); a default that names a widget by position picks that widget.
  - `PageLayout.tabOrder`: the order a page's annotations take keyboard focus in (`/Tabs`), or `null`.
  - A list box's `topIndex`: the option in its top row (`/TI`).
  - A widget's `fontFamily` names a font as a free text's does: a standard font's name, a registered font's key, or the family of a font the document has.
  - `freeTextFontForFace` and `familyKey` (font faces to names), `defaultEntryOfDraft` and `topRowOf` are engine-core's.
  - `assertChoiceDefault`: a dropdown's or list box's default is checked against its options (free text only for a dropdown that allows editing). The engine and the predictions refuse the same drafts and updates.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – An annotation import is a change: `AnnotationImportOp`, the op `doc.annotations.import` runs, and `RecordedOp` / `RecordedChange`, what the engine runs and records (a change's ops, or an import). `doc.apply` takes no import, so writing restored attribution stays the import's. A change's items can be `annotations.import`, an import's own answer, and `changeEvents` publishes it as one `annotations.created` per annotation. New `itemWrote()`: whether an item wrote (an import that left every item out didn't). The import conformance suite covers undo and redo, a changed annotation left alone, a retry, a final write ending undo, and the import's rights.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Every multipart message has one shape: a JSON `body` part, and each file as a part `resource:<key>` that the body names by role, `resources: { <role>: <key> }`. New key schemas (`ResourceKeySchema`, `AnnotationResourceKeysSchema`, `AppearanceResourceKeysSchema`, `FileResourceKeysSchema`, `SourceResourceKeysSchema`, `ImageResourceKeysSchema`). `WireAttachmentFile` names its file as `resources.file`; a page insert's body names its source as `resources.source`; a signature's drawn appearance and a prepare's artwork are `resources.appearance`, and so is the `forms.setSignatureAppearance` change op on the wire. An appearance batch's entries name their image as `resources.image`. Renamed: `AnnotationAppearanceManifest` → `AnnotationAppearanceBatch` (and its entry and schema), `AnnotationImportManifest` → `AnnotationImportBody` (and its schema).

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Page pictures come in four families, by what they draw beside the page content: nothing, the annotations, the form fields, or both. `PAGE_RENDER_FAMILIES` is the one table of what each draws, needs, depends on, pins and where its path is. `render/annotated/` is renamed `render/all/` and now draws form fields too, and `render/annotations/` and `render/fields/` are new.
  - **Paths:** `wirePaths.docPageRender`, `layerPageRender` and their `…Current` twins take the family.
  - **Resources:** `page-render-annotations`, `page-render-fields` and `page-render-all`, with their `layer-` twins, replace `page-render-annotated`, and CDN coverage grants each by its own rights and planes.
  - **Tokens:** a picture's token carries its family's pins, `widgetVersion` included, and `PageRenderQuerySchemas` holds one schema per family.
  - **Codec:** `pageRenderOptionsFromImageOptions` takes what to draw from the parsed options.
  - **Types:** `PageRenderLayers` names what a picture draws.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – Address pages by `PageRef` everywhere. A page's identity is `{ kind: 'objectNumber', objectNumber }`, built with `toPageRef(n)` and compared with `pageRefsEqual`; `encodePageKey`/`decodePageKey` give it the `obj:N` wire form that mirrors `annotKey` and `fieldKey`.

  `DocumentHandle.page(ref)`, `pages.move/rotate/delete/flatten/extract(pages: PageRef[])`, `pages.setName({ name, page })`, `annotations.listRaw(page)` and `beginWeakEdit(pages)` take refs. `PageLayout.ref` and `PageHandle.ref` replace `pageObjectNumber`, and every record that points at a page carries `page: PageRef`: `AnnotationRef`, `AnnotationDTO`, `RevisionToken`, `PageState`, `FormWidgetRef` (`null` when unplaced), `PdfDestination`, `SearchMatch`, `NamedPageTarget`, cache deltas and comment threads. Document events carry `page`/`pages`; `PageInsertResult.insertedPages` and the per-page items of flatten, redaction and scale results carry `page`. Weak-annotation session requests and responses use `pages`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `pdf.permissions` grants what Acrobat allows on the file. A file that allows changing the document (bit 4) now also allows filling in, signing and assembling pages. Fill and sign come with bit 4, 6 or 9, and assembly with bit 4 or 11. Form design still needs both bit 4 and bit 6. The scope resolver and the permission advisory (`advisoryFromPdfBits`) both read the bits through `materializePdfPermissions`, so the three can no longer disagree.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `pdf.permissions` gives `doc.text.search` and `doc.text.select` whatever the file's copy flag says, as Acrobat finds and selects text in a file that forbids copying. The copy flag (bit 5) governs taking the text out: `doc.text.copy` and `doc.content.copy`, and through them a search's snippets. A copy-protected document is searchable, with matches but no snippets, and its text selectable, but not copied.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Permission fixes:
  - **Widgets are form design.** Creating, changing, moving or deleting a widget through the annotation calls takes `doc.forms.modify`. The `annotations:…` permissions never apply to widgets, and a widget patch can't set `groupId`. `allowsAnnotation('update' | 'delete', widget)` answers the same way: `AnnotationOwner` gains `subtype`.
  - **Page pictures draw what the caller may read.** Left out, `includeAnnotations` draws the annotations when the caller may read them (`doc.annotate.read`), and `includeFormFields` the form fields when they may read the form. Asking for either when the caller may not read it is refused with `Forbidden`, naming the option. The new `resolvePageLayers` helper applies this rule.
  - **Cloud pictures and permissions.** Cloud pictures with annotations need `doc.annotate.read`, and they draw no form fields; the render token loses `formFields`.
  - `runAppearanceStatesConformance` takes `pageRendersDrawFormFields`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Push buttons can be created: `PushButtonFieldDraft` (`family: 'pushbutton'`, widgets only) and `PushButtonFieldPatch` (the settings every field has). A widget's new `caption` (`/MK /CA`) is a push button's caption, read and written on its row, its placement and `updateWidget()`; every other widget reads `null`, and a caption written to one is refused. `SignatureFieldDraft` and `SignatureFieldPatch` are exported too.

  A widget's appearance follows the rule every annotation does: a move keeps it (`rect` is translatable geometry), and so do the widget's field, family and actions (inert keys); only a change to its look draws it again.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Every move names a neighbour, never an index, and each family has its own reorder verb:
  - **`ListPosition`:** `{ before: ref }`, `{ after: ref }`, `'start'` or `'end'` (`PagePosition`, `AnnotationPosition`), with `anchorOf`, `positionIndex`, `reorderedList` and `reorderPart`.
  - **`doc.pages.reorder(pages, position)`** replaces `pages.move(pages, toIndex)` (`PageReorderInput`, `PageReorderResult` with the moved `pages`, `pages.reordered`). `pages.insert(bytes, position?)` and `pages.insertBlank(spec, position?)` take a position; `pages.inserted` loses `toIndex`.
  - **`page.annotations.reorder(refs, position)`** replaces `annotations.move(refs, toIndex)`: it answers the page's whole new `order` as refs and publishes `annotations.reordered`. **`doc.forms.reorderWidgets(widgets, position)`** restacks a page's widgets, with `forms.widgetsReordered`. Widgets paint above every annotation, so each verb takes and anchors on its own family only: the other family is `InvalidArg` naming the right verb, a neighbour that's gone `NotFound`, one of the moved rows `InvalidArg`.
  - **Change ops** `annotations.reorder` and `forms.reorderWidgets` (no `expect`) replace `annotations.move`; their undo puts each row back beside its old neighbours.
  - **Annotation and widget rows lose `index`;** `PageLayout.index` stays. `annotationMoveEvents`, `AnnotationMoveResult`, `PageMoveResult` and `FormWidgetsMoveResult` are gone.
  - Wire paths `…/items/reorder`, `…/pages/reorder` and `…/form/widgets/{pageKey}/reorder`, with their body and result schemas.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `Engine` has `canOpenFiles`: whether `open()` takes a file's own bytes (`{ kind: 'bytes' }`), such as a file someone picked on their computer. Every engine sets it; the local engine says `true`, the cloud engine `false`.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `EventHub` and `SessionEventPublisher`, the in-process `DocumentEventStream` both engines publish their document events on, are exported from `@embedpdf/engine-core/runtime`, next to the stream they implement.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A widget's actions can be written: `doc.forms.updateWidget()` takes `actions` (`WidgetActionsPatch`: `activate` and the widget's other events, each a `PdfActionWrite` or `null` to remove it; an event left out keeps its action; `actions: null` removes them all), and so does each widget placement of `create()` and `addWidget()`. A read's `actions` passed back unchanged keeps them. Undo puts them back. Destinations are in page space, as everywhere.

  An action that runs a script, submits or opens a URI takes `doc.forms.script` too; go-to, named, hide and reset-form need `doc.forms.modify` alone. `writesScripts()` takes a widget patch, and a read's trees count as none; new `draftWritesScripts()` covers a draft's field and widget actions. New `widgetActionsOf()` (a widget's read actions as a patch), `WIDGET_ACTION_EVENTS`, `WidgetActionEvent`, and the schemas `PdfActionWriteSchema` and `WidgetActionsPatchSchema` (named components `PdfActionWrite`, `WidgetActionsPatch`). `runFormScriptConformance` covers widget actions.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Widgets turn. A widget reads like every kind that turns: `box` (the frame its contents are laid out in), `rotation` (a clockwise quarter turn, `/MK /R`; `null` upright) and `rect` (where it stands, worked out). A placement takes `rotation` and its `rect` or its `box` (`placedWidgetOf` works out the rect; with both, `box` is the shape); an update takes `box`, `rotation` or `rect`. Every kind that turns as a box (square, circle, free text, stamp, caret, widget) can be created by its `rect` with a quarter turn instead of its `box` (`rect` at another angle is refused), and an update's `rect` now resizes a box at a quarter turn along its own sides. New `quarterTurnOf()`, `pdfQuarterTurnBox()`, `PlacedDraft`; `pdfRectTurnedBounds()` is exact at quarter turns; a create's `rect` is typed as a box. New conformance suite `runWidgetRotationConformance` with `TURNED_FIELDS_PDF`; the rotation suite covers create by `rect`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add `AnnotationAuthority`, with `authorizeAnnotationUpdate` and `authorizeAnnotationDelete`: an annotation update or delete carries who it acts for and the caller's grants, and the engine checks them against the annotations the write finds, inside the write. The `annotations.update` and `annotations.delete` worker requests take `authority` in place of `actor` and `checked`.

  Remove `SessionKind`: every document opens as an immutable base with an editable layer.

  `PageFlattenResult` and `RedactionApplyResult` report each page as `'applied'` or `'unchanged'` only: the `'failed'` and `'skipped'` statuses and the per-page `error` are gone, because a page that fails now fails the whole call.

  An annotation's ref is its name for life, in one of two kinds: `{ kind: 'objectNumber', page, objectNumber }`, or `{ kind: 'baseIndex', page, baseIndex }` for an annotation the uploaded file stores inline, named by the position it was born at in its page's `/Annots`. Remove the `index` and `nm` ref kinds; an annotation's `nm` is data only. `AnnotationRef` replaces `AnnotationStableId` everywhere: `meta.changed` and the `annotations.deleted` event's `deleted` are `AnnotationRef[]`, `annotationKey(ref)` is the one string key (`obj:42`, `base:<page>:<i>`), and `encodeAnnotKey`/`decodeAnnotKey` give a route's `:annotKey` (`obj:42`, `base:2`).

  Remove page revisions and weak annotations: `PageState`, `identityQuality`, `weakRefsInvalidated`, `shouldRefetch`, weak edit sessions (`doc.annotations.beginEdit`, `DocumentHandle.capabilities`) and the `InvalidReference` and `WeakAnnotationSessionConflict` error codes. `meta.affectedPages`, `AnnotationList.pages` and an appearance result's `page` are `PageRef`s; a manifest page is `{ page, cache }`.

  Every write takes its options last: `WriteOptions`, with an `opId` that names the write. Every event a write publishes carries it as `origin.tx`, `{ id, index, count }`; without one the engine makes one up. An `opId` is 1 to 255 visible ASCII characters (`opIdOf` checks it), on every engine. A create's bytes move into the options: `page.annotations.create(data, { resources, objectNumber, opId })` and `update(ref, patch, { resources, opId })`, in place of a positional `resources`.

  Name objects before they exist. `DocumentHandle.objectNumbers` is the session's `ObjectNumberPool` (`take()`, `held`, `reserve(count)`, `onLost(listener)`). A create that names one of its numbers makes its object at exactly that number: `page.annotations.create(data, { objectNumber })`, `pages.insertBlank(spec, toIndex, { objectNumbers })`, `forms.create(draft, { objectNumber, widgetObjectNumbers })` and `forms.addWidget(ref, placement, { objectNumber, splitObjectNumber })`. Add the `ObjectNumberUnavailable` error (`details.reason` `'not-held'` or `'taken'`) and `LayerFull`, past `OBJECT_NUMBER_CEILING`; `ObjectNumberRange`, `objectNumbersIn` and `OBJECT_NUMBER_ISSUE_LIMIT`; the `objectNumbers.reserve` worker request, and the open requests' `objectNumbers` and `reserveObjectNumbers`.

  Add `generateUuidV7`. A prediction (`annotationOfDraft`) takes the engine's `nm` from its context, like the ref. Add `runObjectNumberConformance`.

  Add the cloud editing session to the wire: `formatObjectNumberRanges` and `parseObjectNumberRanges` (the `EmbedPDF-Object-Numbers` header), `EditSessionAccess` (`DocumentAccessInfo.edit`), `EditSessionStatus` (the event stream's `session` event), the access request's `objectNumbers`, and the bulk reservation's schemas and `wirePaths.objectNumbers`. Worker write requests take `objectNumberFloor`; opens, saved layer artifacts and `signatures.finalizeCandidate` report `lastObjectNumber`.

### Patch Changes

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) –
  - `widgetAfterPatch` works out where a widget stands after a move, a resize or a turn (`rect`: its box, with the sides swapped under a quarter turn), as the engine reads it back.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The redaction apply conformance suite checks that a mark's label is part of the page after apply, at a set size and fitted to its region.

  It also checks that several marks of a page applied together leave the page's other marks in place.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `origin.sessionId` names the open document (the handle) that made a change, not the engine: every open is its own session. `runPermissionConformance`'s `openSameDocument` receives the suite's engine.

## 3.0.0-next.14

### Minor Changes

- [#827](https://github.com/embedpdf/embed-pdf-viewer/pull/827) by [@bobsingor](https://github.com/bobsingor) – Add measurement DTOs, page calibration contracts, and shared distance, perimeter, area, and number-format helpers. Caption positions use PDF coordinates and support partial updates and explicit resets.

  Report invalid geometry for crossing, overlapping, or degenerate area boundaries while accepting either winding and an explicit closing vertex.

- [#800](https://github.com/embedpdf/embed-pdf-viewer/pull/800) by [@LazyCompiler](https://github.com/LazyCompiler) – Add the `ignoreWhitespace` flag to `SearchQuery`. A literal query folded with it drops whitespace on both sides instead of collapsing it, so `invoice` finds the letter-spaced `i n v o i c e` that OCR'd scans and tracked-out headings produce, and `total amount` finds `totalamount`. Hits still span the original text including the dropped whitespace, and `wholeWord` boundaries are checked on the original text. The flag is literal-only — `validateSearchQuery` rejects it together with `regex` (`ignore-whitespace-with-regex`) — and it round-trips through search tokens. `foldText` gains the matching `dropWhitespace` option, and the shared search conformance suite covers the flag.

## 3.0.0-next.13

### Minor Changes

- [#812](https://github.com/embedpdf/embed-pdf-viewer/pull/812) by [@bobsingor](https://github.com/bobsingor) – Add digital signature and document version types, signing permissions, events,
  wire schemas, and the optional `DocumentSignaturesService` API. Support
  signature-field authoring and appearances, file-backed layer inputs, file
  downloads, and configurable session and signed-document policies.

  Add revision change analysis and protection helpers that distinguish declared
  editing restrictions from the rules used to judge later modifications.

  Prevent excessive processing time when decoding malformed base64 containing long
  runs of padding characters.

- [#817](https://github.com/embedpdf/embed-pdf-viewer/pull/817) by [@bobsingor](https://github.com/bobsingor) – Add rich-text document types and schemas for FreeText annotation reads, drafts, and patches, including paragraph settings and per-run style overrides. FreeText reads now include a rich-text representation even for plain text, and custom font keys are accepted in response schemas.

  Add optional document font settings for embedding policy and typographic features, font identity and embedding-permission metadata, and explicit editing authorization for registered fonts.

## 3.0.0-next.12

### Minor Changes

- [#803](https://github.com/embedpdf/embed-pdf-viewer/pull/803) by [@bobsingor](https://github.com/bobsingor) – Selective annotation flatten and appearance export. `page(pon).annotations.flatten(refs, usage?)` is `pages.flatten` for a chosen set: painted annotations are removed from the page, ineligible ones (hidden for the usage, popups, no appearance) stay and report `skipped`, and the result (`AnnotationFlattenResult`) carries that page's new pins plus an `annotations.flattened` event. `page(pon).annotations.exportAppearance(refs)` returns the chosen annotations' normal appearances as one single-page PDF sized to their union rect — vector, positions preserved, the source untouched; all-or-nothing. Both are optional service members; `runAnnotationFlattenConformance` and `runAnnotationAppearanceExportConformance` lock the shared behavior.

  Named pages join the page list. `PageListSnapshot.namedPages` carries the catalog's `/Names /Pages` and `/Names /Templates` registrations in tree order — `NamedPageEntry` is the decoded key plus a target classified as `page` (a page in `pages`), `template` (a hidden `/Type /Template` page that is never listed or rendered), or `dangling`. Because a registration only means something against the page set that contains its target, it is layout data like `label` and shares the layout version rather than a plane of its own.

  `DocumentPagesService` gains two optional page-structure mutations: `setName({ name, pageObjectNumber, replace? })` registers a key, replaces what an existing key points at, or renames in one job; `removeName({ name })` drops a registration and keeps the page. Both return the fresh layout as `PageNameResult` (layout plus the docVersion/layoutVersion pins) and publish a `pages.named` event. Deleting a page removes every registration pointing at it. `runNamedPagesConformance` locks these invariants for every engine. The engine never interprets key text.

  Stamp `/Name` accepts any non-empty name — a standard stamp name or a custom identifier such as an Acrobat library's `#…` key — and a stamp patch may clear it with `name: null`.

## 3.0.0-next.11

### Minor Changes

- [#793](https://github.com/embedpdf/embed-pdf-viewer/pull/793) by [@bobsingor](https://github.com/bobsingor) – The SubmitForm intent and the document's-home submit contract (Phase 4). The `submit-form` node grows an ATOMIC optional `payload` (`url` + `fields` + decoded `SubmitFormFlags` + `charSet?`; absent = older-runtime extraction, the node stays recognized-inert — partial states are unrepresentable). `decodeSubmitFormFlags` is the ONE ISO Table-240 decode (`exclude` derived from bit 1, never duplicated; bit 12 is `ExclFKey`, bit 13 reserved, `EmbedForm` is bit 14; bit 9 SubmitPDF dominates format with GetMethod kept alive). NEW: `doc.forms.submit?(request)` — the optional delivery-to-the-document's-HOME capability (present only where a home exists; the local engine truthfully lacks it), gated by the NEW grant-minted `doc.forms.submit` scope (no PDF permission bit exists for submission, so `pdf.permissions` never expands it); `FormSubmissionRequest`/`Receipt` DTOs + wire schemas fix the record shape (dataset entries + declared intent as METADATA — the home derives WHO submitted from its own verified session, and never fetches the PDF's URL). Conformance pins the payload extraction (`/UF` precedence, flag decode, both degrade shapes) in both flavors.

- [#793](https://github.com/embedpdf/embed-pdf-viewer/pull/793) by [@bobsingor](https://github.com/bobsingor) – `PdfActionNode` is now a discriminated union carrying full interpreter payloads — a `goto` without its destination or a `uri` without its URI is unrepresentable. Executable arms: `javascript` (script), `goto` (destination), `uri` (+ `isMap`), `named`, `hide` (targets + `/H`), `reset-form` (`fields: PdfActionTargetRef[] | null` — null means `/Fields` was absent and every field resets — plus the exclude flag), the file-spec arms, and `rendition` with its optional `/JS`. Unreadable payloads degrade that node to `unknown` with the new `payload-dropped` tree warning. `DocumentActionsSnapshot` gains `openDestination` (the destination-form `/OpenAction`, schema-defaulted and mutually exclusive with `openAction`), `ActionReadBudget` gains target-entry and payload-text limits, and `PdfDestinationSchema` moved to a neutral `dto/` module (re-exported from its old home). The wire entry now also exposes `PdfActionWireComponents`, the stable named-schema registry used by API generators. This is a breaking source-level contract for code that constructed or narrowed action nodes, recorded as minor only because the `3.0.0-next` train is prerelease.

## 3.0.0-next.10

### Minor Changes

- [#788](https://github.com/embedpdf/embed-pdf-viewer/pull/788) by [@bobsingor](https://github.com/bobsingor) – Add annotation subjects, text review states, comment-thread composition, and
  coherent whole-document annotation snapshots. Extend document security with
  per-record collaboration checks, add versioned annotation wire resources and
  the public whole-document annotation path, and surface unrecoverable event
  gaps through `stream.desynced`.

## 3.0.0-next.9

### Minor Changes

- [#772](https://github.com/embedpdf/embed-pdf-viewer/pull/772) by [@bobsingor](https://github.com/bobsingor) – Add the required `pages.insertBlank(spec, destIndex?)` document operation
  and make `pages.insert` and `pages.extract` required across engine
  implementations. Add the blank-page input types, wire protocol, HTTP paths
  and schemas, conformance coverage, and `pages.inserted` event assertions.

## 3.0.0-next.8

### Minor Changes

- [#783](https://github.com/embedpdf/embed-pdf-viewer/pull/783) by [@bobsingor](https://github.com/bobsingor) – Add the `*.renderEncoded` wire kinds (`pages.renderEncoded`,
  `document.renderPageFileEncoded`, `annotations.renderAppearancesEncoded`)
  plus their `RenderEncode` / `EncodedImageWire` shapes — cloud-server
  surface (types only): the raster is encoded where it is produced and only
  the compressed image crosses the engine boundary.

  Make document access endpoints document-scoped by changing
  `wirePaths.access` to a `wirePaths.access(docId)` builder. Keep
  `wirePaths.accessLegacy` for transitional clients and allow the scoped
  endpoint to omit `docId` from the request body.

## 3.0.0-next.7

## 3.0.0-next.6

## 3.0.0-next.5

### Minor Changes

- [#759](https://github.com/embedpdf/embed-pdf-viewer/pull/759) by [@bobsingor](https://github.com/bobsingor) – Add an explicit character-to-text map to page text snapshots, with shared helpers for translating boundaries, converting text offsets to character ranges, slicing selected text, and validating the wire representation. Search hits are now defined in character space, and reusable conformance coverage verifies non-printing characters, supplementary-plane text, and exact search-to-selection round trips.

## 3.0.0-next.4

### Minor Changes

- [#755](https://github.com/embedpdf/embed-pdf-viewer/pull/755) by [@bobsingor](https://github.com/bobsingor) – Add the canonical affine-aware text layout engine under `text/layout`: `buildPageTextLayout`, `textGlyphAt`, `expandTextRangeToWord`/`Line`, `textGlyphQuad`, and `textSegmentsForRange`, producing `PdfTextSegment { quad, rect, advance }`.

  Orientation frames are derived from the semantic edges of glyph quads and keyed by baseline direction and ascent handedness. Rotated and mirrored text become upright inside their frame, while shear remains an in-frame variation so mixed roman and italic text stays in one segment. Every run in a cluster uses the same canonical frame, and upright documents retain a byte-identical fast path.

- [#755](https://github.com/embedpdf/embed-pdf-viewer/pull/755) by [@bobsingor](https://github.com/bobsingor) – Extend the caret annotation contract with box-family rotation metadata.

  Caret DTOs, drafts, patches, and schemas now carry optional `rotation` and `unrotatedRect` fields with the same tri-state semantics as other box-family annotations. Rotation-stripped appearance documentation now includes carets.

- [#749](https://github.com/embedpdf/embed-pdf-viewer/pull/749) by [@bobsingor](https://github.com/bobsingor) – Adds `share` to the `OpenInput` union and a `SharePasswordRequired` engine error code.
  - `OpenInputShare` (`{ kind: 'share', shareToken, sharePassword?, password? }`) is the third cloud reference form, alongside `id` and `token`: a public share token from the dashboard's embed snippet, resolved by the cloud engine itself. Rejected by `@embedpdf/engine`, like the other cloud kinds.
  - `sharePassword` is the grant's passphrase (checked at exchange); `password` stays the PDF's own encryption password, same slot as every other kind.
  - `EngineErrorCode.SharePasswordRequired` is the prompt-and-retry signal for protected grants — the share sibling of `DocPasswordRequired`.

- [#755](https://github.com/embedpdf/embed-pdf-viewer/pull/755) by [@bobsingor](https://github.com/bobsingor) – Extends page geometry snapshots with an upright/rotated run union, oriented glyph cells, rotation and ascent-flip metadata, uniform quad and bounds helpers, wire schemas, and orientation conformance coverage.

## 3.0.0-next.3

## 3.0.0-next.2

## 3.0.0-next.1

### Minor Changes

- [#720](https://github.com/embedpdf/embed-pdf-viewer/pull/720) by [@bobsingor](https://github.com/bobsingor) – Exports `wireTemplates`, the canonical Fastify-style path templates for backend-callable, unversioned document-plane routes. The templates let `@cloudpdf/contract` and server route-conformance checks share one source of truth without exposing the viewer-only immutable URL variants.

## 3.0.0-next.0

### Major Changes

- [#711](https://github.com/embedpdf/embed-pdf-viewer/pull/711) by [@bobsingor](https://github.com/bobsingor) – Introduces the transport-independent Engine v3 contract. It includes engine and document interfaces, DTOs, wire schemas, error handling, abortable operations, and a conformance harness shared by local and cloud implementations.
