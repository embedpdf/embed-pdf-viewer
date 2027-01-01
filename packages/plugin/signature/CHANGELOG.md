# @embedpdf/plugin-signature

## 3.12.0

## 3.11.0

### Minor Changes

- [#1330](https://github.com/embedpdf/embed-pdf-viewer/pull/1330) by [@bobsingor](https://github.com/bobsingor) – `reveal(field)` scrolls to a signature field, signed or not, for a list of a document's signatures of your own.

## 3.10.0

## 3.9.0

### Minor Changes

- [#1281](https://github.com/embedpdf/embed-pdf-viewer/pull/1281) by [@bobsingor](https://github.com/bobsingor) – Read the current document verdict with `getDocumentVerdict()`, the `documentVerdict`
  state field or `onValidated`. A check of the opened file still returns its own results
  without replacing warnings about unsaved edits.

- [#1282](https://github.com/embedpdf/embed-pdf-viewer/pull/1282) by [@bobsingor](https://github.com/bobsingor) – Set `validationRevocation` alongside `trust` to fetch missing issuer certificates and revocation answers during signature checks. This is off by default and leaves the PDF unchanged. The existing `revocation` setting still controls storing evidence when signing.

- [#1273](https://github.com/embedpdf/embed-pdf-viewer/pull/1273) by [@bobsingor](https://github.com/bobsingor) – Edits and changes to `trust` immediately mark signature verdicts pending. A manual `validate()` still returns its result to the caller. Only a check of the current document and trust can update the published verdicts or fire `onValidated`.

  `hasPendingVerdicts()` and `verdictsPending` indicate that a replacement result is needed, even if the first check failed. Keep earlier verdicts hidden until the new check succeeds. If `hasValidationFailed()` or `validationFailed` is true, offer `validate()` again. Include the new methods and state fields in complete test doubles.

  `timestampTrust` is optional, including on `SignatureSettings`. Omitting it or setting it to `null` uses `trust` when sealing a timestamp. Set a separate port to restrict the authorities allowed to timestamp your own seals.

  `trustedCertificates()`, `combineTrust()` and `certificateSubject()` are re-exported with the signers, and the trust types (`TrustAnchor`, `TrustedCertificate`, `TrustProblem`, `TrustSource`, `TrustSourceGap` and the rest) with the contract.

### Patch Changes

- [#1271](https://github.com/embedpdf/embed-pdf-viewer/pull/1271) by [@bobsingor](https://github.com/bobsingor) – Fix `onInvalidationPredicted` firing for a signature that is already invalid in the opened file. The event now fires only when unsaved edits are why a signature reads invalid, which the verdict's new `invalidationPredicted` says.

## 3.8.0

## 3.7.0

### Patch Changes

- [#1227](https://github.com/embedpdf/embed-pdf-viewer/pull/1227) by [@bobsingor](https://github.com/bobsingor) – `sign()`, `finish()`, `completeSignature()` and `addValidationInfo()` stay busy through the signature and form reads of a signed version. Successful reads show the new locks and timestamps. Closing or cancelling from `onSigned` preserves the confirmed result. A failed read preserves it too. Check the affected plugin’s `getStatus()` for `'error'` and retry with `refresh()`.

## 3.6.0

### Minor Changes

- [#1207](https://github.com/embedpdf/embed-pdf-viewer/pull/1207) by [@bobsingor](https://github.com/bobsingor) – `sign()`, `finish()` and `prepareSignature()` take `contentsSizeBytes`: the room the file reserves for the signature, in bytes, from 256 to 4 MiB, as the engine's `prepare()` takes it. Left out, `sign()` and `finish()` work it out from the key as `sign()` of `@embedpdf/core-signature` does, and `prepareSignature()` reserves 8192, or 16384 with a timestamp authority, as before. A signature larger than its room is refused after the key signed, and a signature made for one room fits no other, so a signing service whose signatures may be larger, such as one that adds its own timestamp, can now be given room with a margin. The refusal's message names a room to ask for, which the plugin now takes.

### Patch Changes

- [#1211](https://github.com/embedpdf/embed-pdf-viewer/pull/1211) by [@bobsingor](https://github.com/bobsingor) – A document closed while its signatures are being checked no longer reports an error. Before, closing a document moments after `sign()`, or after an edit to a signed document, made the kernel report `a state update after the instance closed … dropped`, and a close while the engine was still reading the signatures logged `[signature] validation failed`. A check that ends after the close now publishes nothing: no verdicts and no `onValidated`.
  - **`validate()` and `validateField()` reject `instance-closed` the moment the document closes**, without waiting for what their check is waiting for, such as the trust anchors. Before, they waited for it, then resolved and wrote their verdicts into the closed document. Once a call has published its verdicts it resolves, even when an `onValidated` listener closes the document.
  - **No `onValidated` after the close starts.** A store subscriber that closes the document as the verdicts land no longer hears an `onValidated` for them.
  - **The newer of two overlapping checks wins.** The plugin checks again by itself after the signatures load and after an edit; when a new check starts while one is running, the older one is cancelled. Before, whichever ended last was kept, which could be the older one.
  - **`validateField()` resolves its own check's verdict.** Before, it read the field's verdict from the last published verdicts, so a check the plugin started by itself, ending at the same moment, could answer in its place: with the working copy's verdict when `until: 'persisted'` was asked for.

## 3.5.0

### Minor Changes

- [#1169](https://github.com/embedpdf/embed-pdf-viewer/pull/1169) by [@bobsingor](https://github.com/bobsingor) – `placeMark(mark, { field })` on an image field (a push button with `takesImage: true`) puts the mark in as its picture through the form plugin's `setButtonImage()`, whatever the mode: filling in, with the right to fill the field in, one step to undo. It never signs or asks, resolves `'filled'` and fires `onFilled`. It rejects `invalid-input` for any other push button, one that only shows a picture among them. An image field can be the target, as the form layer makes it on a press.

  A mark armed from a `signatures` library and clicked over an image field the user fills in now goes into the field as its picture, in place of one it holds, and the tool disarms; before, it was placed as a stamp on the page. Over an image field that isn't theirs (read-only, another group's, or left out by the form's `fillable` setting) the click does nothing. Over any other push button, such as an action button or a button that only shows a logo, it is still placed as a stamp.

- [#1170](https://github.com/embedpdf/embed-pdf-viewer/pull/1170) by [@bobsingor](https://github.com/bobsingor) – A mark armed from a `signatures` library and clicked over another person's signature field now does nothing and stays armed, as over an image field that isn't theirs: one rule for both, a box whose fill control is `disabled` takes no mark. Before, it tried to sign the field, the write was refused and the console logged "placing the mark failed". A mark that goes into a field now returns the user to the tool they had before arming it, so the fields take input again.

  A mark armed from a `signatures` library shows what a click does while it hovers. Over a field it goes into, its preview sits in the field as the fill will draw it: fitted whole and centred, inside an image field's border, turned with a turned field. Over a field that isn't the user's there's no preview and the cursor is `not-allowed`. Anywhere else the preview follows the pointer, as before, when it used to vanish under the field's tint even over the field it fills.

- [#1187](https://github.com/embedpdf/embed-pdf-viewer/pull/1187) by [@bobsingor](https://github.com/bobsingor) – A signer can sign as their last step: the new `'finish'` mode draws a mark into a signature field without sealing, and `signature.finish()` checks their fields, writes the day of signing and seals their part with one signature.
  - **`mode: 'finish'`.** A mark placed in a signature field is drawn in and nothing seals, as in `'visual'`: `placeMark()` resolves `'filled'`, a click with an armed mark fills the field, and the signer replaces the mark or takes it out with `clearField()` until they finish. `getMode()` answers `'finish'`, so an app can tell a signing flow from a flow where a mark is all there is. The default is as it was: `'sign'` with a key, else `'visual'`. `SignatureMode` has the new member, so a `switch` over every mode needs a case for it.
  - **`finish(options?)`**, in this order: picks the signature field the user may sign and hasn't signed (the first in document order, or `options.field`); writes today's date into their `date-signed` fields, as one change, since a rule of the form may read that date; writes the text still being typed into a box, as leaving the box would; checks their fields as the form plugin's `validateValues()` does, and that the signature field holds a mark; asks for the key; writes what was typed meanwhile (and the date again, when the day turned) and has the engine prepare the signing, from where the engine takes no change from anyone; checks the form the engine prepared, as the engine holds it, since the form may have changed while the key was asked for; signs the field with the key, keeping the mark that is in it; adds the validation data and the document timestamp as `sign()` does. So what is sealed is what the last check saw: a change made while `finish()` runs is part of that check, or the engine refuses it with `conflict`. A form found incomplete at that check has its prepared signing cancelled before the key signs. It resolves `{ status: 'signed', field, result }`, `result` being everything `sign()` resolves, or `{ status: 'incomplete', missing, invalid }` in the shapes `validateValues()` resolves, with nothing signed. An incomplete form has today's date written. `signer`, `certify`, `signingKey` and `timestampAuthority` are passed as for `sign()`. It works in every mode, and writes no other value: a name or an email address is `prefill()`'s when the signer starts.
  - **Typed text the form refuses makes `finish()` resolve `incomplete`,** with the field in `invalid` and no message: the field kept the value it had, and the person meant another. It resolves `incomplete` again, also when the box was left before the call, such as by the press on a Finish button, until the person types something else, gives the edit up, or the field takes another value. Put the cursor back in that field: a box that shows the field's value again gives the edit up when it is left.
  - **Typed text that can't be written stays typed.** When its write fails, `finish()`, `sign()` and `prepareSignature()` reject as the form plugin's `setValue()` does, and the next call writes the text again: what is signed is what the box shows.
  - **What `finish()` locks.** A field in a group locks its group, as `sign()` does. A field in no group locks every field in no group that holds a value (text that isn't empty, a box that is on, a selected option, a picture), the day of signing among them, by the engine's own rule (`fieldHoldsValue()` of `@embedpdf/engine-core`): what the person signed stays as they signed it, and the empty fields and the other signature fields stay open for whoever comes next. A signature field that carries a lock of its own keeps it. `options.lock` names another lock, and `lock: null` adds none of `finish()`'s own. The fields are those of the form that is signed: the lock is compared with the form the engine prepared, and when a field was filled in or emptied right as it was prepared, the signing is prepared again with the lock of that form. `sign()` locks what it locked.
  - **What `finish()` rejects with,** before anything is checked or written: `not-found` when there is no signature field for the user to sign, `permission-denied` for a field that isn't theirs, `conflict` for a signed field, while another `finish()` runs or while a signature prepared in two steps is pending, and `invalid-input` without a key. It passes on what `validateValues()` rejects with, and what a `signingKey` function rejects with when it hands over no key: nothing is signed then. When the key refuses to sign or the timestamp authority fails it rejects as `sign()` does. In each of these the date is written by then and stays, nothing is signed or locked, and `finish()` can be called again. It rejects `conflict` when the fields a signature in no group locks changed right as the signing was prepared, three times in a row.
  - **`isBusy()` stays `true` until every overlapping signing or fill has ended.** Before, the first one to end cleared it: a mark replaced while a signing waited for its key set `busy` to `false` with the signing still running.
  - **`sign()` and `prepareSignature()` write what is still being typed.** Text typed into a form field's box that the cursor hasn't left is written right before the signing is prepared, as leaving the box would, with every change still held back. Before, the signature covered the value the field had, and the typed text was written after it as a change to a signed document, or refused where the signature locked the field. Typed text the form's own rules refuse rejects `invalid-input`, with the fields in `details.fields` and nothing signed. It rejects the same way again, also when the box was left before the call, until the person types something else, gives the edit up, or the field takes another value. So after an edit the form refused, a signing is refused until its person has been back to that box, where before it signed the value the field kept.
  - **A cancelled `sign()` stops at once.** A signal that fires while a `signingKey` function is waited for, or while the mark's bytes load, rejects `operation-cancelled` right then, and nothing is written or prepared after it. One that fires while the engine prepares the signing gives the signing up before the key signs. Before, `sign()` waited for the key, had the engine prepare the signing and the key sign once, and only then rejected, with nothing signed. `prepareSignature()` with a signal that fired before the call rejects before anything is written or prepared.
  - **`canFinish()`** says whether `finish()` has a field to sign: a signature field the user may sign that isn't signed yet.
  - **`sign()` without a mark.** `SignFieldInput.mark` is optional: left out, with no `appearance` either, the field keeps what it shows, a mark drawn into it earlier or nothing. Before, the type asked for a mark.
  - **A placed and a removed mark are one step of the history each.** `fillField()` and `clearField()`, and `placeMark()` in `'visual'` and `'finish'` mode, write through the document's change queue: an undo takes a placed mark out again, and brings back one that was cleared or replaced. Before, the history had no step for them. An undo fires neither `onFilled` nor `onCleared`. An app with the history plugin sees one more step to undo after a mark is drawn into a signature field.

  New types: `SignatureFinishOptions` and `SignatureFinishResult`; `FormField` and `FormInvalidValue` are re-exported for them.

### Patch Changes

- [#1180](https://github.com/embedpdf/embed-pdf-viewer/pull/1180) by [@bobsingor](https://github.com/bobsingor) – An armed mark's preview in a field names the box it sits in (`into` on the annotation plugin's `hoverGhostIn()`), so the form plugin shows no placeholder under it. Before, the field's "Signature" or "Initials" showed through the preview.

  `canSign(field)` and `canFill(field)` are `false` for a signature field an earlier signature locked, `sign()` and `fillField()` reject `permission-denied` for it before anything starts, and an armed mark over it does nothing and stays armed.

## 3.4.0

### Minor Changes

- [#1145](https://github.com/embedpdf/embed-pdf-viewer/pull/1145) by [@bobsingor](https://github.com/bobsingor) – A mark whose `source` is a PNG or a JPEG works in a signature field. `fillField()`, `sign()`, `prepareSignature()` and `placeMark()` on a field failed with `the appearance PDF could not be opened` for an image, although a mark's `source` is a PNG, a JPEG or a one-page PDF; only a free placement took one. The `appearance` of `sign()` and `prepareSignature()`, given instead of the mark, takes a PNG or a JPEG as well, beside a one-page PDF.

  `clearField()` now empties the field. It used to draw a blank page in, so the field kept reading as having a mark, showed nothing at all, and refused a change of its style. A cleared field shows its own box again, and undo brings the mark back.

### Patch Changes

- [#1102](https://github.com/embedpdf/embed-pdf-viewer/pull/1102) by [@bobsingor](https://github.com/bobsingor) – `canFill()`, `fillField()` and `clearField()` now ask for the right the engine has always asked for: the right to sign the field (`doc.sign`, or `fields:sign` for its group), not the right to fill fields in. A mark in a signature field is its signer's to place. Before, a session that could only fill fields in was told `canFill()` and then refused by the engine, and a session that could only sign was refused by the plugin although the engine allowed it.

## 3.3.0

### Minor Changes

- [#1088](https://github.com/embedpdf/embed-pdf-viewer/pull/1088) by [@bobsingor](https://github.com/bobsingor) – Verdicts say whether a certificate was withdrawn and whether the file is "LTV enabled", and a signature is judged at its timestamp by default.
  - Every verdict from `validate()` and `validateField()` carries `revocation` (`'good'`, `'revoked'` or `'unknown'`, with `revocationReason`) and `longTerm` (`{ enabled, provenAt, expiresAt, documentTimestampedAt, missing }`), read from the answers the file holds. A signer you trust whose certificate is proven withdrawn reads `'invalid'`.
  - `validate()` and `validateField()` judge each certificate at the earliest trusted timestamp that covers what it signed, and as of now when there is none. A signature whose signer's certificate expired after it was signed, and that carries a timestamp from an authority you trust, reads `'valid'` where it read `'valid-untrusted'`. Pass `validationTime: { kind: 'now' }` to judge every certificate as of now.
  - A verdict's `validationTime` names a timestamp's time `stampedAt`. `genTime`, its name until now, is there beside it and is still taken by `validate()`, until 4.0. `AppliedValidationTime`, the type of what a verdict reports, comes with the plugin's exports.

  **Signatures that stay checkable.** Two settings and two methods keep what the plugin seals checkable with no network.
  - `revocation` is where revocation answers come from, such as `httpRevocationSource({ url })`. With it, every signature the plugin seals gets its validation data right after: the answers that say its certificates were good at its timestamp, stored in the file. It needs `trust`. `documentTimestamp: true` then adds a document timestamp from `timestampAuthority`.
  - The signature is sealed first, so a failure afterwards can't undo it. `sign()`, `completeSignature()` and `placeMark()` still resolve, and the result says what happened: `validationInfo` is `{ added, documentTimestamp }`, or `null` when nothing was to be added, and `validationInfoError` is the error that kept the data or the document timestamp out, or `null`.
  - Only the signature just made is covered. A session without `doc.sign`, such as a signer of one group's fields, signs without the follow-up.
  - `addValidationInfo(field?)` does the same for a signed field, or for every signature, and rejects when one can't be covered. `canAddValidationInfo()` says whether it can: the `revocation` and `trust` settings, and `doc.sign`.
  - The verdicts are read again when anyone adds validation data to the document. Checking asks nobody: only what the file holds counts.
  - `httpRevocationSource` and `createTestCertificateAuthority` come with the plugin's exports, beside the signers.

- [#1087](https://github.com/embedpdf/embed-pdf-viewer/pull/1087) by [@bobsingor](https://github.com/bobsingor) – The `timestampAuthority` setting: every signature the plugin seals then carries a timestamp from that authority, in one step and in two, and a timestamp that can't be had fails the signing. `sign()` and `prepareSignature()` take a per-call `timestampAuthority`; `null` seals that one without a timestamp. With the `trust` setting set, a timestamp from an authority it doesn't cover is not sealed.

  `completeSignature()` checks the CMS against what was prepared before it seals anything, where it handed it to the engine as it was: a CMS that doesn't sign the prepared digest is refused instead of written. When it fails, the signing stays prepared, to complete again or to cancel.

  `validate()` takes `validationTime: { kind: 'earliest-timestamp' }`, and a verdict carries its signature's timestamp in `timestamp`. `httpTimestampAuthority` and `createTestTimestampAuthority` come with the plugin's exports, beside the signers.

### Patch Changes

- [#1090](https://github.com/embedpdf/embed-pdf-viewer/pull/1090) by [@bobsingor](https://github.com/bobsingor) – A PKCS#7 signature's signed attributes are in DER order. With `subFilter: 'adbe.pkcs7.detached'` the signing time was written after the message digest, where DER puts it before. A reader that encodes the attributes again before it checks the signature now gets the bytes that were signed. Signatures made before still verify.

## 3.2.0

## 3.1.0

## 3.0.0

### Minor Changes

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A free placement in `placeMark()` puts the mark's middle on `center` (was `at`), and takes a page as a ref or an index; it places through the annotation plugin's `stamps.place()`.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – The signature plugin now follows the 3.0 public contract.
  - Reads are `getSnapshot`, `getStatus`, `listSignatures`, `listUnsignedFields`, `getSignature` (was `signatureOf`), `listVerdicts` (was `verdicts`), `getVerdict` (was `verdictOf`), `getProtection`, `getPending`, `isBusy`, `getMode` and `getTarget`.
  - `sign` replaces `signField`; it takes a per-call `key` and the signature facts as `signer` (the configured key is `key` too); `prepareSignature` / `completeSignature` / `cancelPending` expose two-phase signing; `placeMark` returns a `PlaceMarkResult`; `validateField`, `analyzeChanges` (was `analyze`) and `readRevision` (was `revisionBytes`, by field or revision index) are new or renamed; `requestInspection` replaces `inspect`.
  - `onChanged` is replaced by `onSigned`, `onFilled`, `onCleared`, `onValidated`, `onProtectionChanged`, `onInvalidating`, `onTargetChanged`, `onSignRequested` and `onInspectionRequested`.
  - Refusals are `PluginError`s (`not-ready`, `unsupported`, `invalid-input`, `not-found`, `conflict`).
  - `createArmedMarkHandler` moved to `@embedpdf/plugin-signature/internal`; the package gains `./contract/host` and `./internal` entries. React's `useSignatureEvent` takes a hook selector.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Rights per field: `canSign(field)` and `canFill(field)` take the field, and signing, filling and clearing a field are refused for a field the user may not sign or fill in (`fields:sign:group=seller`). The annotation plugin is optional: placing a mark as a stamp without it is refused as `unsupported`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The signature capability has the shared plugin contract. Settings: `signaturePlugin({ key, mode, trust, allowCertify })` with `getSettings`, `updateSettings`, `resetSettings` and `onSettingsChanged`; a change applies at once (a new `key` or `trust` port replaces the old one whole), and `getMode()` follows it. `signatureState` declares the State table (`signatures`, `protection`, `target`, `busy`, `pending`, `status`), and `listSignatures()` gives each signed field with its `verdict` from the last check (`SignatureInfo`).

  `onInvalidating` is `onInvalidationPredicted`, and `onFilled` and `onCleared` carry `SignatureFilledEvent` and `SignatureClearedEvent`. `canSign()` is the `doc.sign` permission alone (a per-call key or two-step signing needs no `key` setting), and the new `canReadRevision()` is `doc.download`. `sign`, `prepareSignature` and `completeSignature` are refused up front without `doc.sign` (and `doc.sign.certify` to certify), `fillField` and `clearField` without `doc.forms.fill`, `readRevision` without `doc.download`, each naming the permission. Every async verb takes a `signal`: a signal that fires before `sign()` seals leaves nothing signed. A target set with one kind of field ref is cleared when the field is signed through the other.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `onSigned` carries the engine's `origin` as it is (`kind`, `sessionId`, `sub`, `ts`, `serverId`, `tx`), in place of `locality`, `sessionId` and `actorId`.

- [#812](https://github.com/embedpdf/embed-pdf-viewer/pull/812) by [@bobsingor](https://github.com/bobsingor) – Introduce a headless signature plugin with digital signing, visual-only filling, and application-controlled confirmation modes. Place marks into signature fields or as free stamps, support certification and field locks, and configure external signers and trust anchors.

  Expose signature snapshots, validation verdicts, document protection, signed revision downloads, and events for signing, inspection, and edits that would invalidate a signature. Reuse stamp libraries for signature and initials artwork.

- [#902](https://github.com/embedpdf/embed-pdf-viewer/pull/902) by [@bobsingor](https://github.com/bobsingor) – A named type for the state: `SignatureState`, what `signatureState` reads and `useSignatureState()` returns, the State table of the signatures page with a comment on each field. Published types now name it instead of spelling out its fields. The plugin's model, from `/internal` and `/contract/host`, is now `SignatureModel`, made by `initialSignatureModel()`, so `SignatureState` has one meaning.

- [#1003](https://github.com/embedpdf/embed-pdf-viewer/pull/1003) by [@bobsingor](https://github.com/bobsingor) – `getSignature()` returns `SignatureInfo`, as `listSignatures()` does: the field's facts and its `verdict` (`null` until checked, or for an unsigned field). The `PreparedSignature` alias is gone: `prepareSignature()` resolves `SignaturePrepared`.

- [#1000](https://github.com/embedpdf/embed-pdf-viewer/pull/1000) by [@bobsingor](https://github.com/bobsingor) – `refresh()` resolves nothing, as every plugin's does. The signing key is `signingKey` (setting and `sign()` option) and its type `SigningKey` (were `key` and `SignatureKey`: in naming.md a key is a lookup key). `PlaceMarkResult` is tagged `status`, as every call result is (was `kind`). `validate()` takes `validationTime` (was `at`).

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A signature field is addressed by its field ref, or by its widget: the widget's annotation ref or the `FormWidget` a signature names (`signature.widget`). A bare `{ objectNumber }` is no longer accepted.

### Patch Changes

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A parked two-phase signing that the engine no longer knows (its abort answers `unknown`) is dropped from `getPending()` instead of staying parked forever.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – New: `signerRowsOf(libraries, assets)` and its `SignerRow` type, the people in a signatures picker (one row per stamp library of kind `signatures`, with the person's signatures and initials), derived from the stamp plugin's lists. Every framework's `useSignerRows()` is built on it.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The token lists the methods that return a promise, so without a document they reject with `not-ready` in every framework instead of throwing.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – Follows the interaction and annotation contracts (host priorities from `/contract/host`). Signature resolves widgets through `getFieldForWidget` / `getWidgetAt`. Signature reads stamps through `getArmedAsset`, `getLibrary` and `readAssetBytes`.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – Internal: the controller composes through the kernel's `composeApi`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Follows the removal of `forms.imported`: a form import now fires one `forms.created` or `forms.valueSet` per field.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – Adapt the armed-mark handler to the form plugin's `PageRef`-addressed widget lookup.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – An annotation reorder counts as an edit of the working copy (`annotations.reordered`).

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A free placement of a mark goes through the stamp plugin's `placeAsset(assetId, placement, { documentId })`.

- [#1002](https://github.com/embedpdf/embed-pdf-viewer/pull/1002) by [@bobsingor](https://github.com/bobsingor) – Follows engine-core: form fields are tagged `kind`.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The signature cryptography (`@embedpdf/core-signature`, with PKI.js) loads the first time a signature is checked or a document is signed, instead of with the plugin, so an app that registers the plugin pays for it only when a document carries signatures or someone signs.

## 3.0.0-next.23

### Minor Changes

- [#1003](https://github.com/embedpdf/embed-pdf-viewer/pull/1003) by [@bobsingor](https://github.com/bobsingor) – `getSignature()` returns `SignatureInfo`, as `listSignatures()` does: the field's facts and its `verdict` (`null` until checked, or for an unsigned field). The `PreparedSignature` alias is gone: `prepareSignature()` resolves `SignaturePrepared`.

- [#1000](https://github.com/embedpdf/embed-pdf-viewer/pull/1000) by [@bobsingor](https://github.com/bobsingor) – `refresh()` resolves nothing, as every plugin's does. The signing key is `signingKey` (setting and `sign()` option) and its type `SigningKey` (were `key` and `SignatureKey`: in naming.md a key is a lookup key). `PlaceMarkResult` is tagged `status`, as every call result is (was `kind`). `validate()` takes `validationTime` (was `at`).

### Patch Changes

- [#1002](https://github.com/embedpdf/embed-pdf-viewer/pull/1002) by [@bobsingor](https://github.com/bobsingor) – Follows engine-core: form fields are tagged `kind`.

## 3.0.0-next.22

## 3.0.0-next.21

## 3.0.0-next.20

## 3.0.0-next.19

## 3.0.0-next.18

## 3.0.0-next.17

### Minor Changes

- [#902](https://github.com/embedpdf/embed-pdf-viewer/pull/902) by [@bobsingor](https://github.com/bobsingor) – A named type for the state: `SignatureState`, what `signatureState` reads and `useSignatureState()` returns, the State table of the signatures page with a comment on each field. Published types now name it instead of spelling out its fields. The plugin's model, from `/internal` and `/contract/host`, is now `SignatureModel`, made by `initialSignatureModel()`, so `SignatureState` has one meaning.

## 3.0.0-next.16

## 3.0.0-next.15

### Minor Changes

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A free placement in `placeMark()` puts the mark's middle on `center` (was `at`), and takes a page as a ref or an index; it places through the annotation plugin's `stamps.place()`.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – The signature plugin now follows the 3.0 public contract.
  - Reads are `getSnapshot`, `getStatus`, `listSignatures`, `listUnsignedFields`, `getSignature` (was `signatureOf`), `listVerdicts` (was `verdicts`), `getVerdict` (was `verdictOf`), `getProtection`, `getPending`, `isBusy`, `getMode` and `getTarget`.
  - `sign` replaces `signField`; it takes a per-call `key` and the signature facts as `signer` (the configured key is `key` too); `prepareSignature` / `completeSignature` / `cancelPending` expose two-phase signing; `placeMark` returns a `PlaceMarkResult`; `validateField`, `analyzeChanges` (was `analyze`) and `readRevision` (was `revisionBytes`, by field or revision index) are new or renamed; `requestInspection` replaces `inspect`.
  - `onChanged` is replaced by `onSigned`, `onFilled`, `onCleared`, `onValidated`, `onProtectionChanged`, `onInvalidating`, `onTargetChanged`, `onSignRequested` and `onInspectionRequested`.
  - Refusals are `PluginError`s (`not-ready`, `unsupported`, `invalid-input`, `not-found`, `conflict`).
  - `createArmedMarkHandler` moved to `@embedpdf/plugin-signature/internal`; the package gains `./contract/host` and `./internal` entries. React's `useSignatureEvent` takes a hook selector.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Rights per field: `canSign(field)` and `canFill(field)` take the field, and signing, filling and clearing a field are refused for a field the user may not sign or fill in (`fields:sign:group=seller`). The annotation plugin is optional: placing a mark as a stamp without it is refused as `unsupported`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The signature capability has the shared plugin contract. Settings: `signaturePlugin({ key, mode, trust, allowCertify })` with `getSettings`, `updateSettings`, `resetSettings` and `onSettingsChanged`; a change applies at once (a new `key` or `trust` port replaces the old one whole), and `getMode()` follows it. `signatureState` declares the State table (`signatures`, `protection`, `target`, `busy`, `pending`, `status`), and `listSignatures()` gives each signed field with its `verdict` from the last check (`SignatureInfo`).

  `onInvalidating` is `onInvalidationPredicted`, and `onFilled` and `onCleared` carry `SignatureFilledEvent` and `SignatureClearedEvent`. `canSign()` is the `doc.sign` permission alone (a per-call key or two-step signing needs no `key` setting), and the new `canReadRevision()` is `doc.download`. `sign`, `prepareSignature` and `completeSignature` are refused up front without `doc.sign` (and `doc.sign.certify` to certify), `fillField` and `clearField` without `doc.forms.fill`, `readRevision` without `doc.download`, each naming the permission. Every async verb takes a `signal`: a signal that fires before `sign()` seals leaves nothing signed. A target set with one kind of field ref is cleared when the field is signed through the other.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `onSigned` carries the engine's `origin` as it is (`kind`, `sessionId`, `sub`, `ts`, `serverId`, `tx`), in place of `locality`, `sessionId` and `actorId`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A signature field is addressed by its field ref, or by its widget: the widget's annotation ref or the `FormWidget` a signature names (`signature.widget`). A bare `{ objectNumber }` is no longer accepted.

### Patch Changes

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A parked two-phase signing that the engine no longer knows (its abort answers `unknown`) is dropped from `getPending()` instead of staying parked forever.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – New: `signerRowsOf(libraries, assets)` and its `SignerRow` type, the people in a signatures picker (one row per stamp library of kind `signatures`, with the person's signatures and initials), derived from the stamp plugin's lists. Every framework's `useSignerRows()` is built on it.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The token lists the methods that return a promise, so without a document they reject with `not-ready` in every framework instead of throwing.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – Follows the interaction and annotation contracts (host priorities from `/contract/host`). Signature resolves widgets through `getFieldForWidget` / `getWidgetAt`. Signature reads stamps through `getArmedAsset`, `getLibrary` and `readAssetBytes`.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – Internal: the controller composes through the kernel's `composeApi`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Follows the removal of `forms.imported`: a form import now fires one `forms.created` or `forms.valueSet` per field.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – Adapt the armed-mark handler to the form plugin's `PageRef`-addressed widget lookup.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – An annotation reorder counts as an edit of the working copy (`annotations.reordered`).

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A free placement of a mark goes through the stamp plugin's `placeAsset(assetId, placement, { documentId })`.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The signature cryptography (`@embedpdf/core-signature`, with PKI.js) loads the first time a signature is checked or a document is signed, instead of with the plugin, so an app that registers the plugin pays for it only when a document carries signatures or someone signs.

## 3.0.0-next.14

## 3.0.0-next.13

### Minor Changes

- [#812](https://github.com/embedpdf/embed-pdf-viewer/pull/812) by [@bobsingor](https://github.com/bobsingor) – Introduce a headless signature plugin with digital signing, visual-only filling, and application-controlled confirmation modes. Place marks into signature fields or as free stamps, support certification and field locks, and configure external signers and trust anchors.

  Expose signature snapshots, validation verdicts, document protection, signed revision downloads, and events for signing, inspection, and edits that would invalidate a signature. Reuse stamp libraries for signature and initials artwork.
