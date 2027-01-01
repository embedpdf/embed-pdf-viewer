# @embedpdf/engine

## 3.12.0

## 3.11.0

### Patch Changes

- [#1315](https://github.com/embedpdf/embed-pdf-viewer/pull/1315) by [@bobsingor](https://github.com/bobsingor) – Cancelling `engine.open()` just as the document opened no longer leaves it open inside the engine, where its id could not be opened again ("document session already open"). `abort()` now either cancels the open, and the id is free, or comes too late, and the call gives you the document to close.

  The same goes for `doc.signatures.prepare()`: cancelling it could leave a signing pending that nobody had the id of, and every later edit was refused with `SigningPending`. An open refused for its options, such as a scope that needs an `identity`, leaves its id free too.

- [#1322](https://github.com/embedpdf/embed-pdf-viewer/pull/1322) by [@moyangmu](https://github.com/moyangmu) – Reduce memory spikes when scrolling quickly through a PDF by releasing page pixels and canvases as soon as the image encoder finishes with them.

- [#1305](https://github.com/embedpdf/embed-pdf-viewer/pull/1305) by [@bobsingor](https://github.com/bobsingor) – The engine starts in a sandboxed frame (`<iframe sandbox="allow-scripts">`). It took its worker file for one the page may start, because the frame's address is still your site's, and every browser refused it. Now it starts both workers from `blob:` URLs there, so the page's policy needs `worker-src blob:`, and the WebAssembly, like your scripts, needs an `Access-Control-Allow-Origin` header.

  In a frame written with `srcdoc` and no `sandbox`, the workers start from their files, so `worker-src 'self'` is enough.

  `worker: 'inline'` and `encoderWorker: 'inline'` work in a sandboxed frame in Chrome and Edge too. If you start the engine's worker source yourself for this, you can remove that.

## 3.10.0

## 3.9.0

## 3.8.0

### Minor Changes

- [#1253](https://github.com/embedpdf/embed-pdf-viewer/pull/1253) by [@bobsingor](https://github.com/bobsingor) – Import `SyncAuthor` directly from `@embedpdf/engine` when passing a writer to `sync.apply()`. The package also exports `ResourceId`, `AnnotationResourceRole`, `AnnotationReplyType`, `BundleLimits`, `SyncCheckpointHeader` and `BaseVersionInfo`.

- [#1251](https://github.com/embedpdf/embed-pdf-viewer/pull/1251) by [@bobsingor](https://github.com/bobsingor) – Use `splitSyncSnapshot` to split large annotation snapshots before encoding or applying them. Each part preserves record order and includes the files and images it needs. Trusted client snapshot objects passed directly to `sync.apply` now have a limit of 2,000 distinct resources and 50 MiB of resource bytes per call.

### Patch Changes

- [#1254](https://github.com/embedpdf/embed-pdf-viewer/pull/1254) by [@bobsingor](https://github.com/bobsingor) – Send an annotation change to its `sync.onChange` handler when the handler stops, or the document closes, while the change is still running. A handler now gets every change asked for while it listened, and `close()` resolves after the last one is handed over.

  A handler can be called after its stop function, for a change asked for before. Each call still comes before the change's own promise resolves.

  Every `close()` of a document now shares one close: a second call resolves when the first does, and a caller that stops waiting leaves the close running, so the changes asked for before it are still handed over. The stop function `onChange` returns ends its own call alone: called again it does nothing, also when the same function listens again by then.

## 3.7.0

### Minor Changes

- [#1217](https://github.com/embedpdf/embed-pdf-viewer/pull/1217) by [@bobsingor](https://github.com/bobsingor) – Add local annotation synchronization with `sync: 'client'` for peers and save-and-load apps or `sync: 'server'` for edits confirmed by a server. An edit and its sync records commit together even before the first listener subscribes. Omit `sync` or pass `null` to skip tracking and reopen to change the order. JavaScript calls made with tracking disabled or with the wrong order report `sync-disabled` or `wrong-sync-order` respectively.

  In client order, `onChange` delivers local writes requested after subscription. In server order, use `onPending`, `pending()` and `answer()` to deliver and settle submissions. The confirmed snapshot excludes pending edits. Persist outstanding submissions before closing to retry them after a restart. Both orders support `apply`, `snapshot`, `keyOf` and `refOf`. Remote changes create no local undo entry.

  Server writers need annotation read, modify, import and download rights. A full queue refuses new edits with reason `pending-full`. Page layout changes, flattening and applied redactions pause exchange until save and reopen. A completed signature starts over on the signed file. Settle pending submissions before any of these operations.

- [#1239](https://github.com/embedpdf/embed-pdf-viewer/pull/1239) by [@bobsingor](https://github.com/bobsingor) – Use `doc.sync.apply(change, { author })` to check a remote writer’s permissions and stamp accepted annotation edits with the identity your app supplies. Both checked and trusted imports require `doc.annotate.modify` and `doc.annotate.import` on the receiving handle. Omit `author` for a trusted restore. An explicit `undefined` author is rejected. To limit a reviewer to their own edits, add `annotations:create:self`, `annotations:update:self` and `annotations:delete:self` to the receiving handle’s scope.

  For peers that can receive changes out of order, open with `annotationNamePrefix` and pass the same prefix as `author.namePrefix` when applying that writer’s changes. Give each author a distinct prefix that is never the start of another author’s prefix.

  Creating a popup that opens or closes a note now sends both records in the same sync change. This requires permission to edit the note. Linking a popup without changing the open flag sends only the popup.

  After a peer undoes an edit, a difference in `modifiedBy` alone no longer blocks undoing the creation or redoing a deletion. A remaining edit or reply still protects the annotation.

- [#1244](https://github.com/embedpdf/embed-pdf-viewer/pull/1244) by [@bobsingor](https://github.com/bobsingor) – Open a local document with `sync: 'server'`, `identity.userId` and `syncStorage` to restore annotations and outstanding submissions offline. Use `indexedDBSyncStorage` in browsers or supply your own storage. Keep the original PDF and layer available. Recovery respects the same PDF permissions as an ordinary open. A successful edit waits for storage before the sender wakes, while other documents can continue working.

  TypeScript infers the sync methods from the order you pass to `open()`. A document opened with `sync: 'server'` exposes `doc.sync.pending()` directly. Views created with `doc.with()` preserve that choice.

  Send confirmed rows or a full snapshot as versioned JSON with `stringifySyncSnapshot`. Use `parseSyncSnapshot` before `doc.sync.apply()` to check the version and verify attachment bytes.

  All views share `doc.sync.recovery`. The engine retries a storage failure once. Subscribe to `onFailure` before editing to offer a manual retry while the edit is pending. A successful retry resumes the document. Once the operation has rejected, a retry can still save the batch when available, then reopen the document. Signing or changing the base requires a fresh open. A second editor cannot take over an active IndexedDB slot.

  When storage fails after the worker finishes, `doc.sync.recovery.downloadCopy()` can save a separate PDF with unsaved fields and unconfirmed edits. Check `canDownloadCopy` before offering it. Keep the original file and checkpoint for synchronization.

  By default each storage call has 30 seconds, worker writes, restores and recovery copies have 120 seconds, and users have 5 minutes to request a retry. Adjust these independently with `storageTimeoutMs`, `workerTimeoutMs` and `retryDecisionTimeoutMs`. A `restore-timeout` leaves the previous generation intact.

### Patch Changes

- [#1234](https://github.com/embedpdf/embed-pdf-viewer/pull/1234) by [@bobsingor](https://github.com/bobsingor) – A request that fails to reach the worker now rejects without blocking subsequent calls, including during startup. Clone errors identify the operation and explain how to supply plain data.

## 3.6.0

## 3.5.0

### Minor Changes

- [#1163](https://github.com/embedpdf/embed-pdf-viewer/pull/1163) by [@bobsingor](https://github.com/bobsingor) – A form field's `assignment` says who fills it in: one group's signers, anyone, or no one in particular. `doc.forms.create()` and `doc.forms.update()` take it, every read returns `field.assignment` (a `FieldAssignment`, which this package exports), and `doc.security.allowsField('fill', field)` answers for it. Every signer may fill in a field anyone fills in, whatever group their permission names.

  ```ts
  await doc.forms.create({
    kind: 'text',
    name: 'delivery.date',
    assignment: { kind: 'anyone' },
    widgets,
  });
  await doc.forms.update(field.ref, {
    assignment: { kind: 'group', groupId: 'buyer' },
  });
  ```

  `groupId` stays: it reads the group's id (`null` for anyone and unassigned), and writing it works from any assignment, a group id for that group and `null` for unassigned. A write names one of the two: both, or anyone on a signature field, fail with `InvalidArg`. Giving a field to anyone takes `fields:set-group:all`. A signature without a `lock` of its own locks every field anyone fills in that holds a value at that signing, beside the rest of the signer's group; one still empty stays open for the next signer. A document in which no field is anyone's behaves as before.

- [#1168](https://github.com/embedpdf/embed-pdf-viewer/pull/1168) by [@bobsingor](https://github.com/bobsingor) – A form field says which signed signature locked it: `field.lockedBy` is `{ signatureIndex, source }`, or `null`, whether or not the field is marked read-only. `doc.security.allowsField('fill', field)` now answers `false` for such a field, as a write fails with `ProtectedDocument`, and `allowsField('sign', field)` for a locked signature field, which can't be signed. Both follow a signing in the same session at once, also for a field read before it.

  Under `signedDocumentPolicy: 'permit'`, a field still names its lock and `allowsField('fill', field)` answers `true`; a locked signature field still can't be signed, so `allowsField('sign', field)` stays `false`. An app that passed `allowsField()` the whole field gets the new answer; one that passed only `{ groupId }` gets the old one.

- [#1173](https://github.com/embedpdf/embed-pdf-viewer/pull/1173) by [@bobsingor](https://github.com/bobsingor) – A form field holds a placeholder: the text its author wants shown while the field is empty, such as an example of what to type. `doc.forms.create()` and `doc.forms.update()` take `placeholder`, every read returns `field.placeholder`, and it stays with the field through a save, an undo, a copy and an import.

  ```ts
  const { field } = await doc.forms.create({
    kind: 'text',
    name: 'iban',
    placeholder: 'NL12 ABCD 0123 4567 89',
    widgets,
  });
  field.placeholder; // 'NL12 ABCD 0123 4567 89'
  await doc.forms.update(field.ref, { placeholder: null }); // none
  ```

  It is the author's text and never the field's value: a fill leaves it alone, and it is kept in the field's own private entry, not in the tooltip or the default value. It takes 1 to 256 characters in any language, with no white space at its start or end; anything else fails with `InvalidArg`. Every kind of field holds one, and setting it takes `doc.forms.modify`. The engine reads nothing into it: what shows it is up to your app, or to the viewer.

- [#1165](https://github.com/embedpdf/embed-pdf-viewer/pull/1165) by [@bobsingor](https://github.com/bobsingor) – `doc.forms.setButtonImage(field, image | null)` puts a PNG, a JPEG or a one-page PDF in every widget of a push button, or takes it out: an image field, as Acrobat makes one. A push button reads `hasImage`, and its widgets a `layout` (`'caption'`, `'image'`, `'caption-below'` and four more) that a create and `updateWidget()` write. It is filling in, one change with one undo step (the op `forms.setButtonImage`): a field anyone fills in takes any signer's image, and a signing locks it once it holds one. A field marked `noExport` exports without its image. A widget added later with `addWidget()` gets the field's image too, shown as its `layout` says. The change analysis counts the image as filling in, as Acrobat does: after an approval signature or a certification for form filling, `analyze()` reads it as `permitted`.

  A push button reads `takesImage`, whether it is an image field, which a person fills with a picture: every one of its widgets runs Acrobat's import-icon script (`event.target.buttonImportIcon()`) on a press, and nothing else. `takesImage: true` in `create()` or `update()` writes that script on each widget, so a click on the field in Acrobat asks for a picture, and `false` takes it off; neither takes `doc.forms.script`, and an action a widget's press already runs is never overwritten (`InvalidArg`). A button that only shows an image, a logo say, reads `false`. A widget added later, a copy and an import keep the fact.

  A picture shown in many places is stored once: a mark in ten signature fields now saves as one image, as ten stamps already did.

### Patch Changes

- [#1162](https://github.com/embedpdf/embed-pdf-viewer/pull/1162) by [@bobsingor](https://github.com/bobsingor) – Fill in a field, or draw a mark into a signature field and sign it, after another signature, and that signature now stays valid in Acrobat and in `analyze()`. A fill records nobody now, so `importValues()` needs only what a fill needs, no longer `doc.forms.import`.

## 3.4.0

### Minor Changes

- [#1147](https://github.com/embedpdf/embed-pdf-viewer/pull/1147) by [@bobsingor](https://github.com/bobsingor) – A form field has a `purpose` (what its value means, such as `'email'`), and a text field or a dropdown a `format`: `doc.forms.create()` and `doc.forms.update()` take both, and every read returns them.

  ```ts
  await doc.forms.create({
    kind: 'text',
    name: 'signed_on',
    purpose: 'date-signed',
    format: { kind: 'date', pattern: 'dd/mm/yyyy' },
  });
  ```

  A date or a time format is written as the scripts Acrobat writes for one, so Acrobat offers its date picker on the field, and a date field made in Acrobat reads as `{ kind: 'date', pattern }` here. It needs `doc.forms.modify` and no `doc.forms.script`. `isDatePattern()` and `isTimePattern()` say whether a string is a pattern a date or a time format is written with, and `STANDARD_DATE_PATTERNS` and `STANDARD_TIME_PATTERNS` are Acrobat's own lists of them.

- [#1145](https://github.com/embedpdf/embed-pdf-viewer/pull/1145) by [@bobsingor](https://github.com/bobsingor) – `doc.forms.setSignatureAppearance()` and `doc.signatures.prepare()` take a PNG or a JPEG as the mark, as a `Uint8Array` or a `Blob`, beside a one-page PDF: pass the bytes themselves. `doc.forms.setSignatureAppearance(field, null)` takes a drawn mark out, so the field shows its own box again and its style can change. `{ pdf }` works as before, for a one-page PDF only.

### Patch Changes

- [#1150](https://github.com/embedpdf/embed-pdf-viewer/pull/1150) by [@draarivpatel-ui](https://github.com/draarivpatel-ui) – `engine.open({ kind: 'layerBytes', baseSha256 })` forwards the hash to the worker the way `layerFile` always has, so a caller that already verified the base's SHA-256 saves the runtime a full pass over the file on the first layer mutation.

- [#1152](https://github.com/embedpdf/embed-pdf-viewer/pull/1152) by [@bobsingor](https://github.com/bobsingor) – The engine worker is less than half the download it was: `embedpdf-worker.js` takes 243 KB gzipped instead of 523 KB. It held the files of the 14 standard fonts, which it never reads: PDFium draws with its own copies. The inline worker and the build that runs without a worker shrink by as much. No API change.

- [#1155](https://github.com/embedpdf/embed-pdf-viewer/pull/1155) by [@bobsingor](https://github.com/bobsingor) – The engine worker is about 12 KB smaller to download, 5% of its gzipped size: the worker, the inline worker and the build that runs without a worker are minified with swc. No API change.

## 3.3.0

### Minor Changes

- [#1088](https://github.com/embedpdf/embed-pdf-viewer/pull/1088) by [@bobsingor](https://github.com/bobsingor) – Add `doc.signatures.getValidationInfo()` and `doc.signatures.addValidationInfo()`.

  A PDF keeps what a reader needs to check its signatures later with no network in its document security store: certificates, OCSP responses and CRLs. Acrobat calls a signature whose data is there "LTV enabled".

  ```ts
  const stored = await doc.signatures.getValidationInfo();
  stored.certificates; // DER bytes, one per certificate

  const result = await doc.signatures.addValidationInfo({
    ocspResponses: [answer],
  });
  result.added; // { certificates: 0, ocspResponses: 1, crls: 0 }
  ```

  - `addValidationInfo()` stores nothing the document already holds, and nothing at all when an entry is not one DER object (`InvalidArg`).
  - What it stores is in the file at the next save, as a revision after the signatures, so they still verify. A signature made after it seals it in. It has no undo.
  - It needs `doc.sign`, and fails with `ProtectedDocument` after a certification that allows no changes.
  - It fires `signatures.validationInfoAdded` when it stored something.

  A document timestamp needs no field: `doc.signatures.prepare({ kind: 'timestamp' })` with no `field` makes one for it, with no size, so it shows nowhere on the page. The field is added in the same revision as the timestamp, and `prepared.field` names it.

  A signature field or document timestamp that Acrobat adds to a page whose annotation list is an object of its own now reads `permitted` for the earlier signatures, as Acrobat reads it.

### Patch Changes

- [#1079](https://github.com/embedpdf/embed-pdf-viewer/pull/1079) by [@bobsingor](https://github.com/bobsingor) – `localEngine()` starts under a dev server that prebundles packages without their files: Vite 7 and older, which includes `ng serve` in Angular 20 and 21. The engine's worker URL pointed into the dev server's cache folder, where nothing is, so the document never opened. There the engine now starts from `blob:` workers and a copy of the WebAssembly that only a dev build carries (`@embedpdf/engine/dev-wasm`). A production build is unchanged. An engine that cannot start now also says so in the console, with the URL it tried.

## 3.2.0

### Minor Changes

- [#1071](https://github.com/embedpdf/embed-pdf-viewer/pull/1071) by [@bobsingor](https://github.com/bobsingor) – The local engine has `doc.annotations.copy(refs, { page?, offset?, objectNumbers? })`: copies of annotations in the same document, as one change that one undo takes away. In a change of your own it is the op `annotations.copy`.

- [#1075](https://github.com/embedpdf/embed-pdf-viewer/pull/1075) by [@bobsingor](https://github.com/bobsingor) – The local engine has `doc.forms.copy(fields, { page?, offset?, values?, widgets?, objectNumbers? })`: a new field from each field named, as one change that one undo takes away. In a change of your own it is the op `forms.copy`.

## 3.1.0

### Minor Changes

- [#1030](https://github.com/embedpdf/embed-pdf-viewer/pull/1030) by [@bobsingor](https://github.com/bobsingor) – `doc.pages.setScale(pages, measure)` sets the scale of many pages in one change, and `page.measure.setScale()` is a one-page change, so a scale change can be undone. `pages.list()` returns each page's measurement viewports, read without loading any page.

## 3.0.0

### Major Changes

- [#711](https://github.com/embedpdf/embed-pdf-viewer/pull/711) by [@bobsingor](https://github.com/bobsingor) – Introduces the rebuilt local Engine v3 implementation. It runs the EmbedPDF Runtime in a Web Worker for browsers or inline for Node.js and exposes the same abortable document interface as the CloudPDF engine.

### Minor Changes

- [#788](https://github.com/embedpdf/embed-pdf-viewer/pull/788) by [@bobsingor](https://github.com/bobsingor) – Implement local per-record collaboration permission checks for annotation
  creation, mutation, and group assignment. Update scope guards and the local
  runtime integration to support the new annotation and security contracts.

- [#803](https://github.com/embedpdf/embed-pdf-viewer/pull/803) by [@bobsingor](https://github.com/bobsingor) – The local engine implements `page(pon).annotations.flatten` (gated like `pages.flatten`, publishes `annotations.flattened`) and `page(pon).annotations.exportAppearance` (gated by `doc.download` like `pages.extract`).

  It also implements `pages.setName` and `pages.removeName`: register, rename, or remove a `/Names /Pages` entry as a page-structure mutation gated by `doc.pages.assemble`, with the fresh layout returned and a `pages.named` event published. `pages.list()` includes `namedPages`.

  The local engine never contacts a CDN. The zero-config default is the `embedpdf.wasm` your bundler emits beside your code (`@embedpdf/engine-runtime-wasm32/wasm-url`, which webpack, Vite, Rspack, Parcel, and Turbopack all resolve), and it is now streamed and compiled by the worker as it downloads — the previous fetch-then-fallback path had given up streaming. When a toolchain cannot carry that asset (Angular's application builder, plain esbuild), boot fails with the fix named instead of silently fetching a possibly mismatched binary from jsDelivr: `DEFAULT_WASM_URL` and the fetch-failure fallback are gone.

  New `@embedpdf/engine/portable`: the same `localEngine()` with the wasm delivered through the module graph — a lazy chunk of your own build, gzipped and inflated in the browser — so it works with every bundler at the same cost over the wire, with no asset to copy. `wasmLoader` joins `wasmUrl`, `assetsUrl`, and `wasmBinary` as an explicit source (bytes produced on demand at boot). Explicit sources never fall back.

  Angular needs neither: the package's export map routes the `es2020` condition Angular's application builder resolves with to the portable build, so the plain `@embedpdf/engine` import is zero-config under Angular too. Other bundlers do not declare that condition and keep the streamed asset.

- [#973](https://github.com/embedpdf/embed-pdf-viewer/pull/973) by [@bobsingor](https://github.com/bobsingor) – `page.annotations.update()` changes an annotation's kind to a sibling: a highlight, underline, squiggly line or strikeout into another of the four, a square into a circle and back. It stays the same annotation, with its ref, replies, popup, group and author, and undo turns it back. Any other subtype is refused with `InvalidArg`, and so is a value the new kind has no field for: clear it first, in the same change.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `renderAppearances()` returns every look an annotation has, each image labelled with its `mode` and `state`, and page renders show form fields with the annotations unless `includeFormFields` is `false`.

- [#891](https://github.com/embedpdf/embed-pdf-viewer/pull/891) by [@bobsingor](https://github.com/bobsingor) – On the local engine, `doc.attachments.create()` and `delete()` are changes that can be undone, and a download of a file (an attachment, or an annotation's `file`) that decodes to more than 256 MB is refused with `PayloadTooLarge`, so a small compressed file can't take the tab down.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Aborting a page render now stops it in the worker, usually within a few milliseconds, instead of letting it finish first, so the renders queued behind it, such as the tiles of a page the user scrolled to, start right away.

  The local engine implements the revised document API for page-space geometry, object-number page references, annotation creation and transfer, form fields, signatures, metadata, and render targets. Annotation writes return the engine's confirmed record and drawing geometry.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add `doc.apply(change, options)` to the local engine: one change as one worker job, its events published once the worker confirms, all sharing the change's `opId`. Every write request carries its `opId` to the worker.

  `doc.apply({ undoOf: opId })` undoes a change, and the undo of an undo redoes it; every single verb's `opId` can be undone the same way. A retry under the same `opId` answers what the first call answered and publishes nothing again.

  An undo's events carry `origin.undoOf`, the change it undid.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – A document opened without a `scope` allows what the file allows, as in Acrobat: everything for an unprotected PDF, and a protected PDF keeps its own restrictions (no printing, no copying…) until its owner password lifts them. The default is `pdf.permissions` plus what no PDF flag governs: `doc.download`, `doc.download.flattened`, `doc.annotate.import`, `doc.forms.import`, `doc.forms.script`, `doc.forms.submit`, `doc.sign.certify`, and putting annotations and fields in any group. It was `['*']`, which ignored the file's restrictions, with a console warning, now gone. `scope: ['*']` still allows everything.

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – `doc.fonts` on a local document lists, resolves and serves the document's fonts: `list()`, `resolve(request)`, `getProgram(displayHash)` and `downloadProgram(displayHash)`. The standard fonts and the last resort are served from `@embedpdf/core-fonts`, loaded the first time a document's fonts are asked for. Once a document's fonts have been listed, `fonts.changed` says when a write adds a font to it, and every document says so when the engine's fonts are registered, cleared or given fallbacks.

  A form field font a browser can't load as it is (Type 1 or bare CFF) is listed with a display program, which `downloadProgram()` returns: the same glyphs at the same advances as the engine draws them, so a field typed in such a font shows in it.

  Hebrew and Arabic work with no setup: `localEngine()` loads Noto Sans Hebrew and Noto Naskh Arabic (`@embedpdf/default-fallback-fonts`, about 320 KB as lazy chunks of your build) while it starts and adds them as fallback fonts, tried after your `fallbackFonts` whatever their style. `localEngine({ defaultFallbackFonts: false })` leaves them out, and `engine.fonts.clearFallbacks()` removes them with yours. A character no font has is drawn with the last-resort font, as a box, on every engine. Filling in a form field and drawing a redaction label report the characters they drew with no font in `meta.missingCharacters`.

  A write that changes the fonts the document's list shows ends its own events with `fonts.changed`, published before the write settles, once the document's fonts were listed; the engine no longer lists them again after every write to find out.

- [#885](https://github.com/embedpdf/embed-pdf-viewer/pull/885) by [@bobsingor](https://github.com/bobsingor) – `doc.outline` on the local engine: read the document's outline and create, update, move and delete its items as undoable changes.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Form writes act for the handle's identity: a created field names its creator, and a fill its filler (`createdBy`, `filledBy`, `filledByName`, …).

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Field groups on the local engine:
  - The form and signing verbs send the handle's grants with the write, which checks each field. Filling in and signing need `doc.forms.fill` / `doc.sign` or a `fields:` scope for some group.
  - `doc.security.allowsField(...)` answers per field.
  - `open()` no longer asks for `identity.groups` with a `:group=` scope.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `doc.forms.reorderCalculations()`; `create()` and `update()` write field scripts, refused without `doc.forms.script`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `doc.forms.export(selection)`, `doc.forms.import(bundle, options)` and `doc.forms.importValues(bundle, options)` replace the FDF/XFDF `export(format)` and `import(bytes)`, with the permission checks of each (`doc.forms.import` to restore attribution; without `doc.forms.script`, scripts, submits and links are left out). An import fires one `forms.created` or `forms.valueSet` per field. `FormTransfer` stores a bundle as one JSON file.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `doc.forms.updateWidget()`, `page.forms.renderAppearances()` and `renderAppearancesRaw()` on the local engine.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `doc.forms.deleteWidget()` on the local engine, publishing `forms.widgetDeleted`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) –
  - `doc.security.fieldRights()`: the groups the handle may fill in, sign and assign.
  - `doc.forms.applyEffects` is removed: write a script run's effects as one change with `doc.apply`.
  - A reset of fields already at their defaults, or hiding a field that's already hidden, can't be undone: nothing was written.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) –
  - `PageLayout.tabOrder` and a list box's `topIndex`.
  - A widget's `fontFamily` can be a registered font's key, and reads back as one. Changing a widget's colour or size keeps its font; changing a free text's border colour keeps its font.
  - Setting a field to the value it holds writes nothing and can't be undone.
  - A checkbox's or radio group's value is written as the checked widget's on-state name.

- [#827](https://github.com/embedpdf/embed-pdf-viewer/pull/827) by [@bobsingor](https://github.com/bobsingor) – Support distance, perimeter, and area measurements through the local engine. Add page measurement viewport reads and calibration writes, with persistence in saved PDFs and layers and viewport change events.

- [#755](https://github.com/embedpdf/embed-pdf-viewer/pull/755) by [@bobsingor](https://github.com/bobsingor) – Returns orientation-aware page text geometry from the local engine so consumers can select and annotate rotated, sheared, and mirrored text without collapsing glyph cells into axis-aligned boxes.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – Page handles, page services and weak-edit sessions take and expose `PageRef` addresses; local document events carry `page`/`pages` refs instead of bare page object numbers.

- [#890](https://github.com/embedpdf/embed-pdf-viewer/pull/890) by [@bobsingor](https://github.com/bobsingor) – On the local engine, `doc.pages.rotate()`, `reorder()`, `delete()`, `insert()` and `insertBlank()` are changes that can be undone.

- [#772](https://github.com/embedpdf/embed-pdf-viewer/pull/772) by [@bobsingor](https://github.com/bobsingor) – Implement `pages.insertBlank` in the local document pages service. Blank-page
  requests use the worker protocol, enforce the page-assembly capability, and
  publish the resulting `pages.inserted` document event.

- [#931](https://github.com/embedpdf/embed-pdf-viewer/pull/931) by [@bobsingor](https://github.com/bobsingor) – Pages render thumbnails: `page.render.image({ viewport: { kind: 'thumbnail' } })` is the whole page at 512 pixels on its long side, and needs only `doc.render.thumbnail`, which `doc.render` includes. Each picture now needs only its own permission: print pictures need `doc.print` (and `doc.print.high` at 300 DPI) without `doc.render`, and a scope without `doc.render` is refused screen pictures, as on a CloudPDF server.

- [#936](https://github.com/embedpdf/embed-pdf-viewer/pull/936) by [@bobsingor](https://github.com/bobsingor) – `doc.security.allows()` answers for a plugin's own permission: it holds when the document's scope names it, or `*`. The core never grants one.

- [#883](https://github.com/embedpdf/embed-pdf-viewer/pull/883) by [@bobsingor](https://github.com/bobsingor) – The local engine's `pages.extract(pages, options)` makes flattened copies: `{ flatten: { usage: 'print' } }` returns the pages as they print, painted in, with nothing interactive left. It needs `doc.download` or `doc.download.flattened`, and paints only what the caller may read.

- [#883](https://github.com/embedpdf/embed-pdf-viewer/pull/883) by [@bobsingor](https://github.com/bobsingor) – `page.render.image()` and `render.raw()` make print pictures (`usage: 'print'`, `viewport: { kind: 'dpi', dpi: 150 | 300 }`): drawn by the print rules, sized for the paper, refused without `doc.print` (or `doc.print.high` at 300 DPI). Print pictures are off the render lattice, so an enforced lattice doesn't refuse them.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `doc.forms.create()` makes push buttons, each widget with its `caption`; `updateWidget()` changes the caption. Moving a widget or changing its actions keeps its appearance.

- [#926](https://github.com/embedpdf/embed-pdf-viewer/pull/926) by [@bobsingor](https://github.com/bobsingor) – `LocalPageRenderService` is renamed `RawPageRenderService`: the page rendering that also gives the raw pixels (`raw()`). The local engine's pages have it, as before.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `doc.pages.reorder()`, `page.annotations.reorder()` and `doc.forms.reorderWidgets()` on the local engine, publishing `pages.reordered`, `annotations.reordered` and `forms.widgetsReordered`; `pages.insert()` and `pages.insertBlank()` take a position (default `'end'`).

- [#817](https://github.com/embedpdf/embed-pdf-viewer/pull/817) by [@bobsingor](https://github.com/bobsingor) – Support reading and authoring rich-text FreeText annotations through the local engine. Expose document-level font embedding and typographic settings through `doc.fonts`.

  Return resolved font identities and embedding permissions from registration, and add `engine.fonts.authorizeEditing()` for applications authorized to edit with preview-and-print fonts.

- [#812](https://github.com/embedpdf/embed-pdf-viewer/pull/812) by [@bobsingor](https://github.com/bobsingor) – Add `doc.signatures` for signature inspection, revision analysis, and two-phase signing with externally supplied CMS data. Support signature-field creation and visual appearances, expose the saved document version, and update the same document handle after signing.

  Open every document as an immutable base with an editable layer. Preserve the loaded bytes on unchanged incremental downloads and add Node file-backed layer opens and `downloadToFile()`.

  Enforce declared signature restrictions by default, distinguish them from modification verdicts, and expose `signedDocumentPolicy` for applications that need to permit invalidating edits.

- [#945](https://github.com/embedpdf/embed-pdf-viewer/pull/945) by [@bobsingor](https://github.com/bobsingor) – Annotations, form widgets included, have `structurePosition`, their place in a tagged document's structure, and `tabOrderOf()` puts annotations in the order Tab visits them, following each page's `tabOrder`, the tags' reading order included.

- [#759](https://github.com/embedpdf/embed-pdf-viewer/pull/759) by [@bobsingor](https://github.com/bobsingor) – Return full-fidelity page text snapshots and character-space search ranges from the local engine. Non-printing and supplementary-plane text now round-trip consistently through extraction, search geometry, selection ranges, and text slicing.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The local engine says `canOpenFiles: true`: it opens a file's own bytes, wherever they come from.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The engine's workers start from files of your build by default: `localEngine()` points your bundler at `workers/embedpdf-worker.js` and `workers/encoder-worker.js`, which webpack 5, Vite, Rspack, Parcel and Turbopack emit beside your code, so `worker-src 'self'` covers them and no `blob:` URL is needed. Next.js, which gives the files URLs relative to the page, gets them the same way. Where the engine's scripts are on another origin than the page (loaded from a CDN), the workers start from `blob:` URLs, since a browser starts a worker only from the page's own origin. `worker: 'inline'` and `encoderWorker: 'inline'` still ask for the `blob:` delivery; `@embedpdf/engine/portable` uses it, as its toolchains cannot emit the files.

  Every worker URL goes through one Trusted Types policy named `embedpdf`, which passes only the engine's own worker files, the `blob:` URLs it makes and the `worker` / `encoderWorker` URLs you configure, so a page with `require-trusted-types-for 'script'` adds only `embedpdf` to the policies its bundler needs. Two copies of the engine on one page share the policy.

  The worker files are exported as `@embedpdf/engine/workers/embedpdf-worker.js` and `@embedpdf/engine/workers/encoder-worker.js`, and `embedpdf-worker.js` no longer contains `import.meta`, so it runs as a module or a classic script alike. `resolveInlineWasmSource` is renamed `resolveDefaultWasmSource`.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – Where the engine runs in its worker, the page's main thread no longer downloads the engine host and PDFium's runtime: they load, as a chunk of their own, only when an engine boots in the page itself (no `Worker`, as in Node, or `createLocalEngine()`). The same engine, the same fallback and the same errors; in a minimal Vite app with the viewer, the main thread's first download of JavaScript is a third smaller (a fifth gzipped). `InlineTransport` is no longer exported: `createLocalEngine()` runs PDFium in the current thread.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `doc.forms.updateWidget()`, and the widget placements of `create()` and `addWidget()`, write a widget's actions; a script, submit or URI action is refused without `doc.forms.script`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Make every document write all-or-nothing: a write that fails changes nothing.

  Annotation updates and deletes no longer read the page before they write: the engine checks the caller's authority against the annotation, and against everything a delete takes with it, inside the write. A refusal names the annotations it refused.

  Remove the `sessionKind` open option: every document opens as an immutable base with an editable layer.

  `doc.pages.flatten()` and `doc.redaction.apply()` are all or nothing: when a page fails, or the call is cancelled, no page changes and the promise rejects with the error. Their results no longer have `'failed'` or `'skipped'` pages.

  An annotation's ref no longer changes: an annotation the file stores inline is named `{ kind: 'baseIndex', page, baseIndex }` by the position it was born at, through every write, and every other annotation by its object number. The `index` and `nm` ref kinds, `identityQuality`, page revisions, `shouldRefetch`, weak edit sessions (`doc.annotations.beginEdit`) and the `InvalidReference` and `WeakAnnotationSessionConflict` errors are gone. `meta.changed` and the `annotations.deleted` event's `deleted` list `AnnotationRef`s.

  Every write takes its options last, with an `opId` that names the write; each event it fires carries it as `origin.tx`. A create's bytes go in the options: `page.annotations.create(data, { resources })` and `update(ref, patch, { resources })`.

  Name a new annotation, page, field or widget before it exists: take a number from `doc.objectNumbers` and pass it as the create's `objectNumber` (`objectNumbers` for `pages.insertBlank`, `widgetObjectNumbers` and `splitObjectNumber` for forms). The ref is final at once. The pool holds 64 numbers from the moment the document opens and refills in the background; a number the session doesn't hold is refused with `ObjectNumberUnavailable`.

  Writes apply in the order they are made, a create with bytes to read included: an update made right after a create runs after it.

  Every annotation the engine creates without an `nm` gets a fresh UUIDv7 name, widgets included; a copy made by an import with `attribution: 'stamp'` gets a new one, so pasting onto the same page no longer drops a named annotation.

### Patch Changes

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The local engine's annotation reads are typed `Annotation` (was `AnnotationDTO`).

- [#751](https://github.com/embedpdf/embed-pdf-viewer/pull/751) by [@bobsingor](https://github.com/bobsingor) – Export the shared document types (`OpenInput`, `OpenOptions`, `DocumentHandle`, `PageHandle`, `DocumentCapabilities`, `TokenSource`, …) from the package root, mirroring `@cloudpdf/engine`, so code driving the engine directly can name them without importing from the transitive `@embedpdf/engine-core` dependency.

- [#868](https://github.com/embedpdf/embed-pdf-viewer/pull/868) by [@bobsingor](https://github.com/bobsingor) – zod never reaches the page or an app's bundler. The engine's client imports only engine-core's zod-free entries, and the schemas run where the engine does. An engine with no `Worker` (a browser without one, or `createLocalEngine()` in a page) now loads one self-contained file the package ships, `workers/inline-transport.js` (1043 KB, 203 KB gzipped): the engine host, PDFium's runtime, the schemas and the one copy of zod, with nothing left for a bundler to resolve, so Parcel 2 builds and runs the viewer with its defaults. A page with a worker never fetches it. In Node the engine imports the host and runtime as packages, whatever conditions the resolver asks for: a test run that asks for `browser` (as a Svelte app's does) still boots the Node build, and so does a DOM environment that asks for `browser` alone. That fallback now takes the wasm location the engine resolves for its worker, so `wasmUrl`, `assetsUrl`, `wasmBinary` and the portable entry's inline wasm apply to it too.

  The worker refuses an annotation create or update whose rect has `Infinity` or `NaN` in it, with `InvalidArg` on `rect`.

- [#1019](https://github.com/embedpdf/embed-pdf-viewer/pull/1019) by [@bobsingor](https://github.com/bobsingor) – The default Hebrew and Arabic fallback fonts are listed with `builtIn: true`, the fonts you give `localEngine()` with `builtIn: false`. A font listed in both `fonts` and `fallbackFonts` is registered once, and fills in characters where `fallbackFonts` lists it.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – `forms.attachWidget` and `forms.detachWidget` take the widget's annotation address (`AnnotationRef`) and resolve the widget from it.

- [#775](https://github.com/embedpdf/embed-pdf-viewer/pull/775) by [@bobsingor](https://github.com/bobsingor) – Update the generated default WASM URL to use the current engine runtime release instead of the previous prerelease.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `doc.annotations.import` can be undone and redone with `doc.apply({ undoOf })`, and a retry under the same `opId` answers again without writing.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – An attachment's bytes travel under the key its `resources.file` names.

- [#997](https://github.com/embedpdf/embed-pdf-viewer/pull/997) by [@bobsingor](https://github.com/bobsingor) – Asks the worker for a font program by its `displaySha256`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Page renders draw the annotations and form fields the caller may read, and refuse asking for more. Moving annotations checks each one inside the write, so moving a widget takes `doc.forms.modify`. `security.allowsAnnotation` treats widgets as form design.

- [#1005](https://github.com/embedpdf/embed-pdf-viewer/pull/1005) by [@bobsingor](https://github.com/bobsingor) – Follows engine-core: permissions are named flags.

- [#878](https://github.com/embedpdf/embed-pdf-viewer/pull/878) by [@bobsingor](https://github.com/bobsingor) – The local engine no longer stalls when a call that every job waits for, such as `engine.fonts.register()`, is queued while a page read runs: a running read now gives way only to work that is more urgent than what waits behind it, so every queued call still gets its answer.

- [#768](https://github.com/embedpdf/embed-pdf-viewer/pull/768) by [@bobsingor](https://github.com/bobsingor) – Fix the default inline image-encoder worker path so it creates the bundled blob worker instead of attempting to fetch `/inline` and silently falling back to main-thread encoding. Tile rendering now keeps encoding work off the main thread under the default configuration.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Every open document has its own `origin.sessionId`, as on the cloud engine.

- [#1003](https://github.com/embedpdf/embed-pdf-viewer/pull/1003) by [@bobsingor](https://github.com/bobsingor) – Follows engine-core's names. `createLocalEngine(options)` and the other factories take `options`.

- [#1000](https://github.com/embedpdf/embed-pdf-viewer/pull/1000) by [@bobsingor](https://github.com/bobsingor) – Follows engine-core: encoded pictures say `mimeType`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Widgets turn by `rotation` (quarter turns, clockwise), and a box kind can be created by its `rect` with a quarter turn.

- [#884](https://github.com/embedpdf/embed-pdf-viewer/pull/884) by [@bobsingor](https://github.com/bobsingor) – The engine's workers now start under `next dev` when Next.js compiles them, as it does for a package in `transpilePackages` or a linked copy outside `node_modules`. React Fast Refresh used to add `$RefreshReg$` calls to `workers/embedpdf-worker.js`, which don't exist in a worker, so the viewer reported that the engine worker did not start. The worker is now a self-contained IIFE that Fast Refresh leaves alone, and the build checks that it stays that way. The image encoder worker now starts as a module worker, like the engine worker: Next.js appends `import.meta` code to it, which a classic worker can't parse, so encoding fell back to the main thread with a warning.

## 3.0.0-next.23

### Patch Changes

- [#997](https://github.com/embedpdf/embed-pdf-viewer/pull/997) by [@bobsingor](https://github.com/bobsingor) – Asks the worker for a font program by its `displaySha256`.

- [#1005](https://github.com/embedpdf/embed-pdf-viewer/pull/1005) by [@bobsingor](https://github.com/bobsingor) – Follows engine-core: permissions are named flags.

- [#1003](https://github.com/embedpdf/embed-pdf-viewer/pull/1003) by [@bobsingor](https://github.com/bobsingor) – Follows engine-core's names. `createLocalEngine(options)` and the other factories take `options`.

- [#1000](https://github.com/embedpdf/embed-pdf-viewer/pull/1000) by [@bobsingor](https://github.com/bobsingor) – Follows engine-core: encoded pictures say `mimeType`.

## 3.0.0-next.22

### Minor Changes

- [#973](https://github.com/embedpdf/embed-pdf-viewer/pull/973) by [@bobsingor](https://github.com/bobsingor) – `page.annotations.update()` changes an annotation's kind to a sibling: a highlight, underline, squiggly line or strikeout into another of the four, a square into a circle and back. It stays the same annotation, with its ref, replies, popup, group and author, and undo turns it back. Any other subtype is refused with `InvalidArg`, and so is a value the new kind has no field for: clear it first, in the same change.

## 3.0.0-next.21

## 3.0.0-next.20

### Minor Changes

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – `doc.fonts` on a local document lists, resolves and serves the document's fonts: `list()`, `resolve(request)`, `getProgram(displayHash)` and `downloadProgram(displayHash)`. The standard fonts and the last resort are served from `@embedpdf/core-fonts`, loaded the first time a document's fonts are asked for. Once a document's fonts have been listed, `fonts.changed` says when a write adds a font to it, and every document says so when the engine's fonts are registered, cleared or given fallbacks.

  A form field font a browser can't load as it is (Type 1 or bare CFF) is listed with a display program, which `downloadProgram()` returns: the same glyphs at the same advances as the engine draws them, so a field typed in such a font shows in it.

  Hebrew and Arabic work with no setup: `localEngine()` loads Noto Sans Hebrew and Noto Naskh Arabic (`@embedpdf/default-fallback-fonts`, about 320 KB as lazy chunks of your build) while it starts and adds them as fallback fonts, tried after your `fallbackFonts` whatever their style. `localEngine({ defaultFallbackFonts: false })` leaves them out, and `engine.fonts.clearFallbacks()` removes them with yours. A character no font has is drawn with the last-resort font, as a box, on every engine. Filling in a form field and drawing a redaction label report the characters they drew with no font in `meta.missingCharacters`.

  A write that changes the fonts the document's list shows ends its own events with `fonts.changed`, published before the write settles, once the document's fonts were listed; the engine no longer lists them again after every write to find out.

- [#931](https://github.com/embedpdf/embed-pdf-viewer/pull/931) by [@bobsingor](https://github.com/bobsingor) – Pages render thumbnails: `page.render.image({ viewport: { kind: 'thumbnail' } })` is the whole page at 512 pixels on its long side, and needs only `doc.render.thumbnail`, which `doc.render` includes. Each picture now needs only its own permission: print pictures need `doc.print` (and `doc.print.high` at 300 DPI) without `doc.render`, and a scope without `doc.render` is refused screen pictures, as on a CloudPDF server.

- [#936](https://github.com/embedpdf/embed-pdf-viewer/pull/936) by [@bobsingor](https://github.com/bobsingor) – `doc.security.allows()` answers for a plugin's own permission: it holds when the document's scope names it, or `*`. The core never grants one.

- [#926](https://github.com/embedpdf/embed-pdf-viewer/pull/926) by [@bobsingor](https://github.com/bobsingor) – `LocalPageRenderService` is renamed `RawPageRenderService`: the page rendering that also gives the raw pixels (`raw()`). The local engine's pages have it, as before.

- [#945](https://github.com/embedpdf/embed-pdf-viewer/pull/945) by [@bobsingor](https://github.com/bobsingor) – Annotations, form widgets included, have `structurePosition`, their place in a tagged document's structure, and `tabOrderOf()` puts annotations in the order Tab visits them, following each page's `tabOrder`, the tags' reading order included.

## 3.0.0-next.19

## 3.0.0-next.18

## 3.0.0-next.17

## 3.0.0-next.16

### Minor Changes

- [#891](https://github.com/embedpdf/embed-pdf-viewer/pull/891) by [@bobsingor](https://github.com/bobsingor) – On the local engine, `doc.attachments.create()` and `delete()` are changes that can be undone, and a download of a file (an attachment, or an annotation's `file`) that decodes to more than 256 MB is refused with `PayloadTooLarge`, so a small compressed file can't take the tab down.

- [#885](https://github.com/embedpdf/embed-pdf-viewer/pull/885) by [@bobsingor](https://github.com/bobsingor) – `doc.outline` on the local engine: read the document's outline and create, update, move and delete its items as undoable changes.

- [#890](https://github.com/embedpdf/embed-pdf-viewer/pull/890) by [@bobsingor](https://github.com/bobsingor) – On the local engine, `doc.pages.rotate()`, `reorder()`, `delete()`, `insert()` and `insertBlank()` are changes that can be undone.

- [#883](https://github.com/embedpdf/embed-pdf-viewer/pull/883) by [@bobsingor](https://github.com/bobsingor) – The local engine's `pages.extract(pages, options)` makes flattened copies: `{ flatten: { usage: 'print' } }` returns the pages as they print, painted in, with nothing interactive left. It needs `doc.download` or `doc.download.flattened`, and paints only what the caller may read.

- [#883](https://github.com/embedpdf/embed-pdf-viewer/pull/883) by [@bobsingor](https://github.com/bobsingor) – `page.render.image()` and `render.raw()` make print pictures (`usage: 'print'`, `viewport: { kind: 'dpi', dpi: 150 | 300 }`): drawn by the print rules, sized for the paper, refused without `doc.print` (or `doc.print.high` at 300 DPI). Print pictures are off the render lattice, so an enforced lattice doesn't refuse them.

### Patch Changes

- [#878](https://github.com/embedpdf/embed-pdf-viewer/pull/878) by [@bobsingor](https://github.com/bobsingor) – The local engine no longer stalls when a call that every job waits for, such as `engine.fonts.register()`, is queued while a page read runs: a running read now gives way only to work that is more urgent than what waits behind it, so every queued call still gets its answer.

- [#884](https://github.com/embedpdf/embed-pdf-viewer/pull/884) by [@bobsingor](https://github.com/bobsingor) – The engine's workers now start under `next dev` when Next.js compiles them, as it does for a package in `transpilePackages` or a linked copy outside `node_modules`. React Fast Refresh used to add `$RefreshReg$` calls to `workers/embedpdf-worker.js`, which don't exist in a worker, so the viewer reported that the engine worker did not start. The worker is now a self-contained IIFE that Fast Refresh leaves alone, and the build checks that it stays that way. The image encoder worker now starts as a module worker, like the engine worker: Next.js appends `import.meta` code to it, which a classic worker can't parse, so encoding fell back to the main thread with a warning.

## 3.0.0-next.15

### Minor Changes

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `renderAppearances()` returns every look an annotation has, each image labelled with its `mode` and `state`, and page renders show form fields with the annotations unless `includeFormFields` is `false`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Aborting a page render now stops it in the worker, usually within a few milliseconds, instead of letting it finish first, so the renders queued behind it, such as the tiles of a page the user scrolled to, start right away.

  The local engine implements the revised document API for page-space geometry, object-number page references, annotation creation and transfer, form fields, signatures, metadata, and render targets. Annotation writes return the engine's confirmed record and drawing geometry.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add `doc.apply(change, options)` to the local engine: one change as one worker job, its events published once the worker confirms, all sharing the change's `opId`. Every write request carries its `opId` to the worker.

  `doc.apply({ undoOf: opId })` undoes a change, and the undo of an undo redoes it; every single verb's `opId` can be undone the same way. A retry under the same `opId` answers what the first call answered and publishes nothing again.

  An undo's events carry `origin.undoOf`, the change it undid.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – A document opened without a `scope` allows what the file allows, as in Acrobat: everything for an unprotected PDF, and a protected PDF keeps its own restrictions (no printing, no copying…) until its owner password lifts them. The default is `pdf.permissions` plus what no PDF flag governs: `doc.download`, `doc.download.flattened`, `doc.annotate.import`, `doc.forms.import`, `doc.forms.script`, `doc.forms.submit`, `doc.sign.certify`, and putting annotations and fields in any group. It was `['*']`, which ignored the file's restrictions, with a console warning, now gone. `scope: ['*']` still allows everything.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Form writes act for the handle's identity: a created field names its creator, and a fill its filler (`createdBy`, `filledBy`, `filledByName`, …).

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Field groups on the local engine:
  - The form and signing verbs send the handle's grants with the write, which checks each field. Filling in and signing need `doc.forms.fill` / `doc.sign` or a `fields:` scope for some group.
  - `doc.security.allowsField(...)` answers per field.
  - `open()` no longer asks for `identity.groups` with a `:group=` scope.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `doc.forms.reorderCalculations()`; `create()` and `update()` write field scripts, refused without `doc.forms.script`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `doc.forms.export(selection)`, `doc.forms.import(bundle, options)` and `doc.forms.importValues(bundle, options)` replace the FDF/XFDF `export(format)` and `import(bytes)`, with the permission checks of each (`doc.forms.import` to restore attribution; without `doc.forms.script`, scripts, submits and links are left out). An import fires one `forms.created` or `forms.valueSet` per field. `FormTransfer` stores a bundle as one JSON file.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `doc.forms.updateWidget()`, `page.forms.renderAppearances()` and `renderAppearancesRaw()` on the local engine.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `doc.forms.deleteWidget()` on the local engine, publishing `forms.widgetDeleted`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) –
  - `doc.security.fieldRights()`: the groups the handle may fill in, sign and assign.
  - `doc.forms.applyEffects` is removed: write a script run's effects as one change with `doc.apply`.
  - A reset of fields already at their defaults, or hiding a field that's already hidden, can't be undone: nothing was written.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) –
  - `PageLayout.tabOrder` and a list box's `topIndex`.
  - A widget's `fontFamily` can be a registered font's key, and reads back as one. Changing a widget's colour or size keeps its font; changing a free text's border colour keeps its font.
  - Setting a field to the value it holds writes nothing and can't be undone.
  - A checkbox's or radio group's value is written as the checked widget's on-state name.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – Page handles, page services and weak-edit sessions take and expose `PageRef` addresses; local document events carry `page`/`pages` refs instead of bare page object numbers.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `doc.forms.create()` makes push buttons, each widget with its `caption`; `updateWidget()` changes the caption. Moving a widget or changing its actions keeps its appearance.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `doc.pages.reorder()`, `page.annotations.reorder()` and `doc.forms.reorderWidgets()` on the local engine, publishing `pages.reordered`, `annotations.reordered` and `forms.widgetsReordered`; `pages.insert()` and `pages.insertBlank()` take a position (default `'end'`).

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The local engine says `canOpenFiles: true`: it opens a file's own bytes, wherever they come from.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The engine's workers start from files of your build by default: `localEngine()` points your bundler at `workers/embedpdf-worker.js` and `workers/encoder-worker.js`, which webpack 5, Vite, Rspack, Parcel and Turbopack emit beside your code, so `worker-src 'self'` covers them and no `blob:` URL is needed. Next.js, which gives the files URLs relative to the page, gets them the same way. Where the engine's scripts are on another origin than the page (loaded from a CDN), the workers start from `blob:` URLs, since a browser starts a worker only from the page's own origin. `worker: 'inline'` and `encoderWorker: 'inline'` still ask for the `blob:` delivery; `@embedpdf/engine/portable` uses it, as its toolchains cannot emit the files.

  Every worker URL goes through one Trusted Types policy named `embedpdf`, which passes only the engine's own worker files, the `blob:` URLs it makes and the `worker` / `encoderWorker` URLs you configure, so a page with `require-trusted-types-for 'script'` adds only `embedpdf` to the policies its bundler needs. Two copies of the engine on one page share the policy.

  The worker files are exported as `@embedpdf/engine/workers/embedpdf-worker.js` and `@embedpdf/engine/workers/encoder-worker.js`, and `embedpdf-worker.js` no longer contains `import.meta`, so it runs as a module or a classic script alike. `resolveInlineWasmSource` is renamed `resolveDefaultWasmSource`.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – Where the engine runs in its worker, the page's main thread no longer downloads the engine host and PDFium's runtime: they load, as a chunk of their own, only when an engine boots in the page itself (no `Worker`, as in Node, or `createLocalEngine()`). The same engine, the same fallback and the same errors; in a minimal Vite app with the viewer, the main thread's first download of JavaScript is a third smaller (a fifth gzipped). `InlineTransport` is no longer exported: `createLocalEngine()` runs PDFium in the current thread.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `doc.forms.updateWidget()`, and the widget placements of `create()` and `addWidget()`, write a widget's actions; a script, submit or URI action is refused without `doc.forms.script`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Make every document write all-or-nothing: a write that fails changes nothing.

  Annotation updates and deletes no longer read the page before they write: the engine checks the caller's authority against the annotation, and against everything a delete takes with it, inside the write. A refusal names the annotations it refused.

  Remove the `sessionKind` open option: every document opens as an immutable base with an editable layer.

  `doc.pages.flatten()` and `doc.redaction.apply()` are all or nothing: when a page fails, or the call is cancelled, no page changes and the promise rejects with the error. Their results no longer have `'failed'` or `'skipped'` pages.

  An annotation's ref no longer changes: an annotation the file stores inline is named `{ kind: 'baseIndex', page, baseIndex }` by the position it was born at, through every write, and every other annotation by its object number. The `index` and `nm` ref kinds, `identityQuality`, page revisions, `shouldRefetch`, weak edit sessions (`doc.annotations.beginEdit`) and the `InvalidReference` and `WeakAnnotationSessionConflict` errors are gone. `meta.changed` and the `annotations.deleted` event's `deleted` list `AnnotationRef`s.

  Every write takes its options last, with an `opId` that names the write; each event it fires carries it as `origin.tx`. A create's bytes go in the options: `page.annotations.create(data, { resources })` and `update(ref, patch, { resources })`.

  Name a new annotation, page, field or widget before it exists: take a number from `doc.objectNumbers` and pass it as the create's `objectNumber` (`objectNumbers` for `pages.insertBlank`, `widgetObjectNumbers` and `splitObjectNumber` for forms). The ref is final at once. The pool holds 64 numbers from the moment the document opens and refills in the background; a number the session doesn't hold is refused with `ObjectNumberUnavailable`.

  Writes apply in the order they are made, a create with bytes to read included: an update made right after a create runs after it.

  Every annotation the engine creates without an `nm` gets a fresh UUIDv7 name, widgets included; a copy made by an import with `attribution: 'stamp'` gets a new one, so pasting onto the same page no longer drops a named annotation.

### Patch Changes

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The local engine's annotation reads are typed `Annotation` (was `AnnotationDTO`).

- [#868](https://github.com/embedpdf/embed-pdf-viewer/pull/868) by [@bobsingor](https://github.com/bobsingor) – zod never reaches the page or an app's bundler. The engine's client imports only engine-core's zod-free entries, and the schemas run where the engine does. An engine with no `Worker` (a browser without one, or `createLocalEngine()` in a page) now loads one self-contained file the package ships, `workers/inline-transport.js` (1043 KB, 203 KB gzipped): the engine host, PDFium's runtime, the schemas and the one copy of zod, with nothing left for a bundler to resolve, so Parcel 2 builds and runs the viewer with its defaults. A page with a worker never fetches it. In Node the engine imports the host and runtime as packages, whatever conditions the resolver asks for: a test run that asks for `browser` (as a Svelte app's does) still boots the Node build, and so does a DOM environment that asks for `browser` alone. That fallback now takes the wasm location the engine resolves for its worker, so `wasmUrl`, `assetsUrl`, `wasmBinary` and the portable entry's inline wasm apply to it too.

  The worker refuses an annotation create or update whose rect has `Infinity` or `NaN` in it, with `InvalidArg` on `rect`.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – `forms.attachWidget` and `forms.detachWidget` take the widget's annotation address (`AnnotationRef`) and resolve the widget from it.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `doc.annotations.import` can be undone and redone with `doc.apply({ undoOf })`, and a retry under the same `opId` answers again without writing.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – An attachment's bytes travel under the key its `resources.file` names.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Page renders draw the annotations and form fields the caller may read, and refuse asking for more. Moving annotations checks each one inside the write, so moving a widget takes `doc.forms.modify`. `security.allowsAnnotation` treats widgets as form design.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Every open document has its own `origin.sessionId`, as on the cloud engine.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Widgets turn by `rotation` (quarter turns, clockwise), and a box kind can be created by its `rect` with a quarter turn.

## 3.0.0-next.14

### Minor Changes

- [#827](https://github.com/embedpdf/embed-pdf-viewer/pull/827) by [@bobsingor](https://github.com/bobsingor) – Support distance, perimeter, and area measurements through the local engine. Add page measurement viewport reads and calibration writes, with persistence in saved PDFs and layers and viewport change events.

## 3.0.0-next.13

### Minor Changes

- [#817](https://github.com/embedpdf/embed-pdf-viewer/pull/817) by [@bobsingor](https://github.com/bobsingor) – Support reading and authoring rich-text FreeText annotations through the local engine. Expose document-level font embedding and typographic settings through `doc.fonts`.

  Return resolved font identities and embedding permissions from registration, and add `engine.fonts.authorizeEditing()` for applications authorized to edit with preview-and-print fonts.

- [#812](https://github.com/embedpdf/embed-pdf-viewer/pull/812) by [@bobsingor](https://github.com/bobsingor) – Add `doc.signatures` for signature inspection, revision analysis, and two-phase signing with externally supplied CMS data. Support signature-field creation and visual appearances, expose the saved document version, and update the same document handle after signing.

  Open documents as immutable bases with editable layers by default, with `sessionKind: 'plain'` available for unsigned documents. Preserve the loaded bytes on unchanged incremental downloads and add Node file-backed layer opens and `downloadToFile()`.

  Enforce declared signature restrictions by default, distinguish them from modification verdicts, and expose `signedDocumentPolicy` for applications that need to permit invalidating edits.

## 3.0.0-next.12

### Minor Changes

- [#803](https://github.com/embedpdf/embed-pdf-viewer/pull/803) by [@bobsingor](https://github.com/bobsingor) – The local engine implements `page(pon).annotations.flatten` (gated like `pages.flatten`, publishes `annotations.flattened`) and `page(pon).annotations.exportAppearance` (gated by `doc.download` like `pages.extract`).

  It also implements `pages.setName` and `pages.removeName`: register, rename, or remove a `/Names /Pages` entry as a page-structure mutation gated by `doc.pages.assemble`, with the fresh layout returned and a `pages.named` event published. `pages.list()` includes `namedPages`.

  The local engine never contacts a CDN. The zero-config default is the `embedpdf.wasm` your bundler emits beside your code (`@embedpdf/engine-runtime-wasm32/wasm-url`, which webpack, Vite, Rspack, Parcel, and Turbopack all resolve), and it is now streamed and compiled by the worker as it downloads — the previous fetch-then-fallback path had given up streaming. When a toolchain cannot carry that asset (Angular's application builder, plain esbuild), boot fails with the fix named instead of silently fetching a possibly mismatched binary from jsDelivr: `DEFAULT_WASM_URL` and the fetch-failure fallback are gone.

  New `@embedpdf/engine/portable`: the same `localEngine()` with the wasm delivered through the module graph — a lazy chunk of your own build, gzipped and inflated in the browser — so it works with every bundler at the same cost over the wire, with no asset to copy. `wasmLoader` joins `wasmUrl`, `assetsUrl`, and `wasmBinary` as an explicit source (bytes produced on demand at boot). Explicit sources never fall back.

  Angular needs neither: the package's export map routes the `es2020` condition Angular's application builder resolves with to the portable build, so the plain `@embedpdf/engine` import is zero-config under Angular too. Other bundlers do not declare that condition and keep the streamed asset.

## 3.0.0-next.11

## 3.0.0-next.10

### Minor Changes

- [#788](https://github.com/embedpdf/embed-pdf-viewer/pull/788) by [@bobsingor](https://github.com/bobsingor) – Implement local per-record collaboration permission checks for annotation
  creation, mutation, and group assignment. Update scope guards and the local
  runtime integration to support the new annotation and security contracts.

## 3.0.0-next.9

### Minor Changes

- [#772](https://github.com/embedpdf/embed-pdf-viewer/pull/772) by [@bobsingor](https://github.com/bobsingor) – Implement `pages.insertBlank` in the local document pages service. Blank-page
  requests use the worker protocol, enforce the page-assembly capability, and
  publish the resulting `pages.inserted` document event.

## 3.0.0-next.8

## 3.0.0-next.7

### Patch Changes

- [#775](https://github.com/embedpdf/embed-pdf-viewer/pull/775) by [@bobsingor](https://github.com/bobsingor) – Update the generated default WASM URL to use the current engine runtime release instead of the previous prerelease.

## 3.0.0-next.6

### Patch Changes

- [#768](https://github.com/embedpdf/embed-pdf-viewer/pull/768) by [@bobsingor](https://github.com/bobsingor) – Fix the default inline image-encoder worker path so it creates the bundled blob worker instead of attempting to fetch `/inline` and silently falling back to main-thread encoding. Tile rendering now keeps encoding work off the main thread under the default configuration.

## 3.0.0-next.5

### Minor Changes

- [#759](https://github.com/embedpdf/embed-pdf-viewer/pull/759) by [@bobsingor](https://github.com/bobsingor) – Return full-fidelity page text snapshots and character-space search ranges from the local engine. Non-printing and supplementary-plane text now round-trip consistently through extraction, search geometry, selection ranges, and text slicing.

## 3.0.0-next.4

### Minor Changes

- [#755](https://github.com/embedpdf/embed-pdf-viewer/pull/755) by [@bobsingor](https://github.com/bobsingor) – Returns orientation-aware page text geometry from the local engine so consumers can select and annotate rotated, sheared, and mirrored text without collapsing glyph cells into axis-aligned boxes.

### Patch Changes

- [#751](https://github.com/embedpdf/embed-pdf-viewer/pull/751) by [@bobsingor](https://github.com/bobsingor) – Export the shared document types (`OpenInput`, `OpenOptions`, `DocumentHandle`, `PageHandle`, `DocumentCapabilities`, `TokenSource`, …) from the package root, mirroring `@cloudpdf/engine`, so code driving the engine directly can name them without importing from the transitive `@embedpdf/engine-core` dependency.

## 3.0.0-next.3

## 3.0.0-next.2

## 3.0.0-next.1

## 3.0.0-next.0

### Major Changes

- [#711](https://github.com/embedpdf/embed-pdf-viewer/pull/711) by [@bobsingor](https://github.com/bobsingor) – Introduces the rebuilt local Engine v3 implementation. It runs the EmbedPDF Runtime in a Web Worker for browsers or inline for Node.js and exposes the same abortable document interface as the CloudPDF engine.
