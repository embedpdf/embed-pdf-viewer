# @cloudpdf/engine

## 3.12.0

## 3.11.0

### Patch Changes

- [#1315](https://github.com/embedpdf/embed-pdf-viewer/pull/1315) by [@bobsingor](https://github.com/bobsingor) – Cancelling `engine.open()` just as the document opened closes the document. Before, the engine kept it until `destroy()`, and one opened from a grant went on renewing its session. Calling `destroy()` while a document opens stops the renewing too, and refuses an open that still waits for the document's first answer.

## 3.10.0

### Minor Changes

- [#1285](https://github.com/embedpdf/embed-pdf-viewer/pull/1285) by [@bobsingor](https://github.com/bobsingor) – A signature needs no `field` on the cloud engine either: `sign(doc, { key })` and `prepare({})` seal or certify the document, and the server makes a field that shows nowhere.

  It needs a server of version 3.10. An older one is never asked: the call fails with `NotImplemented`, with `details.needs` and `details.serverVersion`. A document timestamp with no `field` still needs 3.3.

## 3.9.0

## 3.8.0

### Minor Changes

- [#1253](https://github.com/embedpdf/embed-pdf-viewer/pull/1253) by [@bobsingor](https://github.com/bobsingor) – Export `SyncAuthor`, `ResourceId`, `AnnotationResourceRole`, `AnnotationReplyType`, `BundleLimits`, `SyncCheckpointHeader` and `BaseVersionInfo` from `@cloudpdf/engine` for code that shares annotation sync types across both engines.

- [#1251](https://github.com/embedpdf/embed-pdf-viewer/pull/1251) by [@bobsingor](https://github.com/bobsingor) – Use `splitSyncSnapshot` to split large annotation snapshots before encoding them. Each part preserves record order and includes the files and images it needs.

## 3.7.0

### Patch Changes

- [#1239](https://github.com/embedpdf/embed-pdf-viewer/pull/1239) by [@bobsingor](https://github.com/bobsingor) – Warn in development when `open()` receives `annotationNamePrefix`, which only the local engine uses.

- [#1217](https://github.com/embedpdf/embed-pdf-viewer/pull/1217) by [@bobsingor](https://github.com/bobsingor) – Warn once in development when a token or grant opens a cloud document with either local annotation sync option, `sync: 'client'` or `sync: 'server'`. Omit the option or pass `null` on CloudPDF documents.

- [#1244](https://github.com/embedpdf/embed-pdf-viewer/pull/1244) by [@bobsingor](https://github.com/bobsingor) – Warn in development if a cloud document receives the local-only `syncStorage` option. Cloud documents never open a local recovery store.

## 3.6.0

## 3.5.0

### Minor Changes

- [#1163](https://github.com/embedpdf/embed-pdf-viewer/pull/1163) by [@bobsingor](https://github.com/bobsingor) – A form field's `assignment` says who fills it in: one group's signers, anyone, or no one in particular. `doc.forms.create()`, `doc.forms.update()` and the `forms.create` and `forms.update` ops of `doc.apply()` take it beside `groupId`, every read returns `field.assignment` (a `FieldAssignment`, which this package exports), and `doc.security.allowsField('fill', field)` answers for a field anyone fills in.

  A server older than 3.5 knows only `groupId`: a group's or an unassigned field's assignment goes to it as that, in what an update expects too, and any other assignment goes as it is, for that server to refuse. A field anyone fills in is never sent to it: such a create, update or change fails with `NotImplemented`, and `details.needs` and `details.serverVersion` say which side to update. So does an import (`doc.forms.import()`) of a bundle with such a field, which an older server would make an unassigned one. Reading works against an older server: each field reads its assignment from its group, in an exported bundle too.

- [#1168](https://github.com/embedpdf/embed-pdf-viewer/pull/1168) by [@bobsingor](https://github.com/bobsingor) – A form field says which signed signature locked it: `field.lockedBy` is `{ signatureIndex, source }`, or `null`. `doc.security.allowsField('fill' | 'sign', field)` answers `false` for a locked field, as the server refuses the write, and follows a signing at once. A server older than 3.5 names no lock: each of its fields reads `lockedBy: null`, in an exported bundle too.

- [#1173](https://github.com/embedpdf/embed-pdf-viewer/pull/1173) by [@bobsingor](https://github.com/bobsingor) – A form field's `placeholder` is the text its author wants shown while the field is empty. `doc.forms.create()`, `doc.forms.update()` and the `forms.create` and `forms.update` ops of `doc.apply()` take it, and every read returns `field.placeholder`, in an exported bundle too.

  A server older than 3.5 keeps no placeholder, so one is never sent to it: a create, an update or a change that names `placeholder` (`null` too, and in what an op expects) fails with `NotImplemented` before anything goes out, and `details.needs` and `details.serverVersion` say which side to update. So does an import (`doc.forms.import()`) of a bundle with a field that holds one, which an older server would make without it. Reading works against an older server: each field reads `placeholder: null`.

- [#1165](https://github.com/embedpdf/embed-pdf-viewer/pull/1165) by [@bobsingor](https://github.com/bobsingor) – `doc.forms.setButtonImage(field, image | null)` puts a PNG, a JPEG or a one-page PDF in every widget of a push button, or takes it out, and the image travels as a part of the change, as a stamp's does. A push button reads `hasImage`, and its widgets a `layout` that a create, `addWidget()` and `updateWidget()` write. It also reads `takesImage`, whether it is an image field, which a create and an update write: the server then writes Acrobat's import-icon script on each widget's press, with no `doc.forms.script`.

  They need a server of version 3.5. An older one is never sent them: `setButtonImage()`, the op `forms.setButtonImage`, a write that names a `layout` or `takesImage` (in a draft, a patch or what an op expects), and an import of a bundle with a button that shows an image or with an image field fail with `NotImplemented` before anything is sent, and `details.needs` and `details.serverVersion` say which side to update. Reading works against an older server: its push buttons read `hasImage: false` and `takesImage: false`, and its widgets `layout: 'caption'` for a push button's and `null` for the rest.

## 3.4.0

### Minor Changes

- [#1147](https://github.com/embedpdf/embed-pdf-viewer/pull/1147) by [@bobsingor](https://github.com/bobsingor) – A form field has a `purpose` (what its value means, such as `'email'`), and a text field or a dropdown a `format` (`{ kind: 'date', pattern }`, `{ kind: 'time', pattern }`): `doc.forms.create()` and `doc.forms.update()` take both, and every read returns them. `isDatePattern()` and `isTimePattern()` say whether a string is a pattern a date or a time format is written with, and `STANDARD_DATE_PATTERNS` and `STANDARD_TIME_PATTERNS` are Acrobat's own lists of them.

  Writing either needs a server of version 3.4. An older one is never sent them: a create, an update or a change that names a `purpose` or a `format` fails with `NotImplemented`, and `details.needs` and `details.serverVersion` say which side to update. An import (`doc.forms.import()`) of a bundle in which a field has a purpose fails the same way, since such a server would make the field without it and report nothing left out. Reading works against an older server: `format` is read from the field's scripts, and `purpose` reads `null`, in the fields of an exported bundle too.

- [#1145](https://github.com/embedpdf/embed-pdf-viewer/pull/1145) by [@bobsingor](https://github.com/bobsingor) – `doc.forms.setSignatureAppearance()` and `doc.signatures.prepare()` take a PNG or a JPEG as the mark, as a `Uint8Array` or a `Blob`, beside a one-page PDF: pass the bytes themselves. `doc.forms.setSignatureAppearance(field, null)` takes a drawn mark out. `{ pdf }` works as before, for a one-page PDF only: an image under it is refused before anything is sent.

  An image and `null` need a server of version 3.4. An older one is never sent them: the call fails with `NotImplemented`, and `details.needs` and `details.serverVersion` say which side to update. A one-page PDF works against it.

## 3.3.0

### Minor Changes

- [#1088](https://github.com/embedpdf/embed-pdf-viewer/pull/1088) by [@bobsingor](https://github.com/bobsingor) – Long-term validation works on the cloud engine.
  - `doc.signatures.getValidationInfo()` reads the validation data the layer's file holds, pinned at the document version like the signature list. `doc.signatures.addValidationInfo()` stores more through a route of its own, publishes `signatures.validationInfoAdded`, and everyone else with the layer open receives the same event. So `addValidationInfo()` from `@embedpdf/core-signature` runs over the cloud engine as it does locally: the app collects the answers and the server stores them.
  - A document timestamp needs no `field`: `sign(doc, { kind: 'timestamp', key })` and `prepare({ kind: 'timestamp' })` work, and the server makes the field.
  - All three need a server of version 3.3. An older one is never sent them: they fail with `NotImplemented`, with `details.needs` and `details.serverVersion`. Checking signatures against an older server still works.

### Patch Changes

- [#1093](https://github.com/embedpdf/embed-pdf-viewer/pull/1093) by [@bobsingor](https://github.com/bobsingor) – `doc.signatures.analyze()` no longer sends the number of its judging rules (`policy`), which a server on other rules refused: the verdict then read `'indeterminate'`. It sends the server's `analysis` engine value instead, so the answer for a saved version is still cached. It works with a server of 3.0 to 3.2 as it does with a newer one.

## 3.2.0

### Minor Changes

- [#1071](https://github.com/embedpdf/embed-pdf-viewer/pull/1071) by [@bobsingor](https://github.com/bobsingor) – The cloud engine has `doc.annotations.copy(refs, { page?, offset?, objectNumbers? })`, and `doc.apply` takes the op `annotations.copy`. The copies are made on the server in one request, so nothing is downloaded. Against a server older than 3.2 the change is refused with `NotImplemented` before anything is sent.

- [#1056](https://github.com/embedpdf/embed-pdf-viewer/pull/1056) by [@bobsingor](https://github.com/bobsingor) – The cloud engine works with a server that is older or newer than it for change kinds. A change with a kind of op the server doesn't have yet is refused on its own, before anything is sent, with `NotImplemented`; its `details` name the op (`kind`), the version that has it (`needs`) and the server's (`serverVersion`). The changes called beside it still go out. A change from another session of a kind this version doesn't know now reads as `stream.desynced` with `reason: 'unknown-change'`, so everything is read again; before, it became an event without a type and reads stayed stale.

- [#1075](https://github.com/embedpdf/embed-pdf-viewer/pull/1075) by [@bobsingor](https://github.com/bobsingor) – The cloud engine has `doc.forms.copy(fields, { page?, offset?, values?, widgets?, objectNumbers? })`, and `doc.apply` takes the op `forms.copy`. The copies are made on the server in one request. Against a server older than 3.2 the change is refused with `NotImplemented` before anything is sent.

## 3.1.0

### Minor Changes

- [#1030](https://github.com/embedpdf/embed-pdf-viewer/pull/1030) by [@bobsingor](https://github.com/bobsingor) – The layout is read at the manifest's `viewportsVersion` as well as its `layoutVersion`, so it carries the pages' scales and a scale change reaches every client. `page.measure.setScale()` is a one-page `doc.pages.setScale` change.

- [#1033](https://github.com/embedpdf/embed-pdf-viewer/pull/1033) by [@bobsingor](https://github.com/bobsingor) – A token function now runs once per token, not once per request. The engine keeps the token it gives, and calls the function again in the background a minute before that token expires, so no request waits for the renewal and a long session never runs out. Requests that arrive together share one call; a renewal that fails is tried again 5 seconds later while the kept token still works. When CloudPDF refuses a kept token, the engine asks the function once more and sends the request again. A literal token works as before.

## 3.0.0

### Major Changes

- [#711](https://github.com/embedpdf/embed-pdf-viewer/pull/711) by [@bobsingor](https://github.com/bobsingor) – Introduces the CloudPDF implementation of the Engine v3 interface. It gives browser applications the same document API as the local engine while executing PDF operations remotely through CloudPDF over HTTPS.

### Minor Changes

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Address annotations by their life-long ref on every call: updates, deletes and resource reads go to `obj:N` or `base:N`. Remove weak edit sessions (`doc.annotations.beginEdit`) and `capabilities`; a bare HTTP 409 maps to `LayerVersionConflict`.

  Every write takes its options last, with an `opId`; the events of this session's writes carry it as `origin.tx`, and every event from another session carries one too. A create's bytes go in the options (`{ resources }`).

  A document's writes go out one at a time, in the order they were called, each with its `opId` as `Idempotency-Key`; a write lost on the network is sent again under the same key, and the server applies it once. `X-Engine-Session-Id` goes only where the server reads it: writes, `/access`, the event stream and the bulk reservation, so other reads stay plain requests a CDN can answer without a preflight. Only reads (`GET`, `HEAD`) go to the CDN: a write whose path matches a read the CDN serves now reaches the server.

  `doc.objectNumbers` holds this editing session's object numbers. An open that may create calls `/access` for the first 8; a write tops the pool up when it runs low; the event stream's `session` events keep it in step with the server, and `reserve(n)` calls `POST …/object-numbers`. Creates send the numbers they name (`objectNumber`, `objectNumbers`, `widgetObjectNumbers`, `splitObjectNumber`). `onLost` reports numbers the session can no longer use: `'reclaimed'` when the server took them back after the session expired, `'versioned'` after a signature published a new version.

- [#788](https://github.com/embedpdf/embed-pdf-viewer/pull/788) by [@bobsingor](https://github.com/bobsingor) – Add coherent whole-document annotation snapshots using annotation versions
  and audit heads, including stale-version retries and desync-safe hydration.
  Expose per-record annotation creation, mutation, and group-assignment
  permission checks through the cloud document security service.

- [#803](https://github.com/embedpdf/embed-pdf-viewer/pull/803) by [@bobsingor](https://github.com/bobsingor) – The cloud engine implements `page(pon).annotations.flatten` over `POST …/annotations/pages/{pon}/items/flatten` (content and annotation planes patched in place, `annotations.flattened` published) and `page(pon).annotations.exportAppearance` over `POST …/items/appearance` (PDF bytes; a read).

  It also implements `pages.setName` and `pages.removeName` over `POST …/pages/names` and `POST …/pages/names/delete`. Both advance only `docVersion` and `layoutVersion`, so the cached manifest is patched in place, per-page render/text/annotation leaves stay valid, and the result carries the fresh layout including `namedPages`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `renderAppearances()` returns every look an annotation has, each image labelled with its `mode` and `state`, and takes `modes` as a filter. Page renders show form fields with the annotations unless `includeFormFields` is `false`.

- [#891](https://github.com/embedpdf/embed-pdf-viewer/pull/891) by [@bobsingor](https://github.com/bobsingor) – On the cloud engine, `doc.attachments.create()` and `delete()` are changes that can be undone, sent through `POST …/changes`, and `download()` returns the bytes. Another session follows `attachments.restored`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add `doc.apply(change, options)` to the cloud engine: each change takes its place in the document's line of writes, and changes called while an earlier write is in flight go out together as one `POST …/changes` (one request in flight per document, at most 64 changes each; a change carrying bytes goes in a request of its own). Each call resolves with its own answer, and a change and its undo can share a request. A change is checked against what a request may hold before it joins one, so a malformed change is refused alone. A request lost on the network goes again with the same `opId`s, and a change asked again gets the first answer without publishing its events twice.

  Another session's changes arrive as the events of their items, and an undo's events carry `origin.undoOf`. Results' `meta` carry `opId` and `undoable`.

- [#926](https://github.com/embedpdf/embed-pdf-viewer/pull/926) by [@bobsingor](https://github.com/bobsingor) – Add the `renderRaw` option: where raw page pixels come from when the engine runs inside the server it talks to, as a server module's own document does. With it, `page(ref).render.raw()` gives the pixels and their transform, as on the local engine. Without it, which is everywhere else, `raw()` is refused with `NotImplemented`: over the network the cloud API serves images, through `image()`.

  Add the `cdn` option: `cdn: false` reads everything from the server itself, even when the server offers a CDN, and skips the `/access` call that only fetched CDN credentials. For code running next to the server (a server module, a backend in the same network), where the CDN only adds a hop.

- [#793](https://github.com/embedpdf/embed-pdf-viewer/pull/793) by [@bobsingor](https://github.com/bobsingor) – Action trees parsed from the hosted engine now carry full interpreter payloads (the discriminated `PdfActionNode` union) and `DocumentActionsSnapshot.openDestination`; the snapshot schema defaults `openDestination` so responses from older deployments still parse. Cloud actions conformance now gates the payload matrix and the destination-form `/OpenAction` on the HTTP + native-runtime path.

- [#783](https://github.com/embedpdf/embed-pdf-viewer/pull/783) by [@bobsingor](https://github.com/bobsingor) – Unlock requests use the layer-tier access endpoint
  (`POST /v1/docs/:docId/layers/:layerName/access`) — identity rides the
  path like every layer route. The `X-CloudPDF-Doc` affinity header is now
  sent BY DEFAULT on origin-bound document requests (routing hints are
  client behavior; whether a load balancer uses them is the operator's
  choice) — `docAffinityHeader: false` remains as an escape hatch for
  servers whose CORS allowlist predates the header or proxies that reject
  unknown headers. Bounded transport retries for server `EngineBusy` and
  `EngineRestarting` responses, including `Retry-After` handling and an
  `onRetry` callback.

- [#749](https://github.com/embedpdf/embed-pdf-viewer/pull/749) by [@bobsingor](https://github.com/bobsingor) – `open({ kind: 'share' })`: the engine resolves public share tokens itself.
  - The share arm exchanges `shr_…` for a session JWT on the engine's own transport (`baseUrl` + configured `fetch`) and delegates to the `token` arm, so the handle binds to a self-renewing source — revoking or editing the share retargets the open at the next renewal. Works on an engine constructed with no engine-level token at all.
  - Exchange failures surface as `EngineError`s — on `open()` and on every later renewal (RPCs, SSE reconnects) — never as raw `ShareExchangeError`s. Protected grants reject with the new `EngineErrorCode.SharePasswordRequired`; the wire code and HTTP status ride in `details`, the original error in `cause`. The mapping is exported as `engineErrorFromShareExchange`.
  - `shareSessionSource` now declares its concrete return type (`() => Promise<string>`) instead of the `TokenSource` union; `HttpClient` exposes `baseUrl` and `fetchImpl` getters.

- [#730](https://github.com/embedpdf/embed-pdf-viewer/pull/730) by [@bobsingor](https://github.com/bobsingor) – Adds share-session support, the client half of the no-backend embed flow.
  - Adds `exchangeShareToken`, which trades a public share token for a short-lived document session, and `ShareExchangeError`, whose `code` names the outcome (`SharePasswordRequired`, `OriginNotAllowed`, `ShareExpired`, `NotFound`).
  - Adds `shareSessionSource`, a caching token source that re-exchanges shortly before expiry and shares one in-flight exchange between concurrent callers. Because the transport resolves its token source on every request and on stream reconnect, renewal needs no timers and no listeners.
  - Requires no change to `open()`: an exchanged session is an ordinary document-scoped JWT, so a share source feeds `open({ kind: 'token' })` unchanged, and each open keeps its own credential.

- [#991](https://github.com/embedpdf/embed-pdf-viewer/pull/991) by [@bobsingor](https://github.com/bobsingor) – Searches pin the manifest's `contentsVersion` and `layoutVersion`, copied rather than computed, and a write's `contentsVersion` is absorbed into the cached manifest.

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – `doc.fonts` on a cloud document: `list()` (at the manifest's `fontsVersion` and the server's fonts, refreshed on a stale pin), `resolve(request)`, `getProgram(displayHash)` and `downloadProgram(displayHash)`, which fetches a served server font from its one URL for every document. A write that changes the fonts the document's list shows ends its events with `fonts.changed`, own writes and other sessions' alike. Every picture's URL carries the server's fonts (`serverFonts`).

- [#885](https://github.com/embedpdf/embed-pdf-viewer/pull/885) by [@bobsingor](https://github.com/bobsingor) – `doc.outline` on the cloud engine: the outline is read from the shared URL while the layer inherits it, from the layer's otherwise, and its edits are undoable changes.

- [#989](https://github.com/embedpdf/embed-pdf-viewer/pull/989) by [@bobsingor](https://github.com/bobsingor) – Cached reads copy each kind's engine value from `/head` into their URLs, with the shape this client reads. An answer that names another engine value (`EmbedPDF-Engine`) makes the next cached read learn `/head` again.

- [#994](https://github.com/embedpdf/embed-pdf-viewer/pull/994) by [@bobsingor](https://github.com/bobsingor) – Every server error reads as an `EngineError` with the server's code: `GrantExpired`, `OriginNotAllowed`, `OriginRequired`, `EngineBusy` and the rest of the codes the server sends are the error's code, not `Forbidden` or `Unknown`. A code this client doesn't know falls back to the HTTP status.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Field groups on the cloud engine:
  - `doc.security.allowsField(...)` answers per field, from the token's scope.
  - The token's `identity` no longer carries `groups`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `doc.forms.reorderCalculations()`, and `forms.calculationsReordered` from other sessions.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `doc.forms.export`, `doc.forms.import` and `doc.forms.importValues` over HTTP: the export read at the manifest's pins with the stale-pin retry, the imports as one multipart request each, checked against the server's limits first. Audit rows `form.import` and `form.importValues` become one `forms.created` or `forms.valueSet` event per field.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `doc.forms.list()` reads the immutable `form@formsVersion` leaf (the base's while the layer inherits the `forms` plane); `page.forms.renderAppearances()` reads `form/pages/{p}/appearances@`. `doc.forms.updateWidget()`. Form writes absorb the form's pins and own the `forms` plane, so a fill leaves every annotation URL shared.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `doc.forms.deleteWidget()` on the cloud engine (`DELETE …/form/widgets/{pageKey}/{annotKey}`); remote `form.deleteWidget` rows become `forms.widgetDeleted`, and widget restores move the form's pins.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) –
  - `doc.security.fieldRights()`: the groups the handle may fill in, sign and assign.
  - `doc.forms.applyEffects` is removed: write a script run's effects as one change with `doc.apply`. The `forms.effectsApplied` event is gone with it.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) –
  - `PageLayout.tabOrder` and a list box's `topIndex`.
  - A widget's `fontFamily` reads back as a free text's does. Changing a widget's colour or size keeps its font.
  - Setting a field to the value it holds writes nothing and can't be undone.

- [#918](https://github.com/embedpdf/embed-pdf-viewer/pull/918) by [@bobsingor](https://github.com/bobsingor) – Opens a grant with `open({ kind: 'grant', grant, passphrase })`, and the
  document's grant is `doc.grant`. The client half is `exchangeGrant`,
  `grantSessionSource`, `GrantSessionSource` and `GrantExchangeError`, and it
  exchanges at `/v1/grant-sessions`.

- [#996](https://github.com/embedpdf/embed-pdf-viewer/pull/996) by [@bobsingor](https://github.com/bobsingor) – A grant session's `expiresAt` is an ISO 8601 string, and renewal works from it.

- [#827](https://github.com/embedpdf/embed-pdf-viewer/pull/827) by [@bobsingor](https://github.com/bobsingor) – Expose page measurement calibration and viewport reads in the cloud engine, and deliver viewport change events with document version coherence.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `baseUrl` is optional: an engine that names no server connects to CloudPDF SaaS, `https://engine.cloudpdf.com` (exported as `CLOUDPDF_SAAS_URL`). `cloudEngine()` takes no options at all for the SaaS; your own `@cloudpdf/server` still names itself, `cloudEngine({ baseUrl })`.

- [#940](https://github.com/embedpdf/embed-pdf-viewer/pull/940) by [@bobsingor](https://github.com/bobsingor) – Support `doc.pages.copy` and numbered `doc.pages.insert` against a CloudPDF server, and read the page label sections (`labels`) the page list now carries.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `page.render.image()` draws form fields, as the local engine does. A left-out option draws what the token may read, and the picture is fetched from its family's path (`render/pages`, `render/annotations`, `render/fields` or `render/all`), shared from the base while the layer inherits every plane it draws.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – Page handles and page services take `PageRef` addresses, request pages as `/pages/obj:N/…`, and surface the new page-identity record shapes and events.

- [#890](https://github.com/embedpdf/embed-pdf-viewer/pull/890) by [@bobsingor](https://github.com/bobsingor) – On the cloud engine, `doc.pages.rotate()`, `reorder()`, `delete()`, `insert()` and `insertBlank()` are changes that can be undone, sent through `POST …/changes`.

- [#772](https://github.com/embedpdf/embed-pdf-viewer/pull/772) by [@bobsingor](https://github.com/bobsingor) – Implement page insertion, blank-page creation, and page extraction in the
  cloud document pages service. Insertions invalidate stale manifest rows and
  publish local or realtime `pages.inserted` events with the updated layout.

- [#931](https://github.com/embedpdf/embed-pdf-viewer/pull/931) by [@bobsingor](https://github.com/bobsingor) – Thumbnails: `page.render.image({ viewport: { kind: 'thumbnail' } })` asks the server for the page's thumbnail at its own address, so a session with only `doc.render.thumbnail` gets thumbnails, and a CDN serves them apart from full pictures. Print pictures no longer need `doc.render`, and each picture is checked against its own permission before the request when the session's rights are known.

- [#936](https://github.com/embedpdf/embed-pdf-viewer/pull/936) by [@bobsingor](https://github.com/bobsingor) – Reach a server module from the browser: `cloudDocument(doc)?.module(id).fetch(path, init)` calls the module's routes on the document's layer with the document's token, always on the server itself and never through a CDN, and answers a plain `Response`, whatever its status. `cloudDocument()` is `null` for a document that isn't open on the cloud engine. `doc.security.allows()` answers for a plugin's own permission: once `/access` answered, from the server's `effectiveScope`, which knows the installed plugins; before, from whether the token names it, or `*`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Align cloud document operations with the revised engine API, including durable
  page references, annotation transfer and drawing data, form and signature
  operations, and page-space coordinates. Add custom metadata operations and
  keep cloud document handles and event delivery in sync with these contracts.

- [#883](https://github.com/embedpdf/embed-pdf-viewer/pull/883) by [@bobsingor](https://github.com/bobsingor) – `pages.extract(pages, options)` sends its options to the server, so a cloud document makes flattened copies too: `{ flatten: { usage: 'print' } }` returns the pages as they print.

- [#883](https://github.com/embedpdf/embed-pdf-viewer/pull/883) by [@bobsingor](https://github.com/bobsingor) – `page.render.image()` makes print pictures (`usage: 'print'`, `viewport: { kind: 'dpi', dpi: 150 | 300 }`), fetched from the print family's path at its tier (`render/print/…` or `render/print-high/…`). A session whose rights the client knows is refused before the request without `doc.print`, or `doc.print.high` at 300 DPI.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The cloud engine's `pages.reorder()`, `annotations.reorder()` and `forms.reorderWidgets()`, with positions on insert. A reorder moves only its own family's pins; remote `annot.reorder`, `pages.reorder` and `form.reorderWidgets` rows become the same events as locally.

- [#800](https://github.com/embedpdf/embed-pdf-viewer/pull/800) by [@LazyCompiler](https://github.com/LazyCompiler) – Cloud-backed search honours the `ignoreWhitespace` query flag, which travels inside the search token, and search cursors are pinned to it: replaying a cursor minted with the flag against a query without it (or vice versa) is rejected with `InvalidArg`, matching the local engine.

- [#902](https://github.com/embedpdf/embed-pdf-viewer/pull/902) by [@bobsingor](https://github.com/bobsingor) – Share links keep their visitor. Every renewal sends the handle the last exchange answered, so the visitor and, on a per-visitor link, their layer stay the same; an open document also renews on a timer, so a visitor who only reads still counts as seen. When the link keeps visitors' layers, the handle waits in the engine's `visitorStore` for the next open: the browser's `localStorage` by default, none outside a browser (`browserVisitorStore()`, or a store of your own). `open({ kind: 'share', shareToken, restart: true })` deletes the kept layer and starts a new visitor, and `doc.share` says whether the layer is shared or the visitor's own and whether it is kept. An open whose layer was deleted under it (another tab started over) refuses with `Forbidden` (`details.reason: 'layer-changed'`); opening again picks up the new layer.

- [#812](https://github.com/embedpdf/embed-pdf-viewer/pull/812) by [@bobsingor](https://github.com/bobsingor) – Add `doc.signatures` for cloud-backed signature inspection, revision analysis, and two-phase signing. Read signed bytes from immutable document versions and refresh the manifest after preparing or completing a signature.

  Support visual appearances on unsigned signature fields and publish their form update events.

- [#759](https://github.com/embedpdf/embed-pdf-viewer/pull/759) by [@bobsingor](https://github.com/bobsingor) – Support full-fidelity page text snapshots and character-space search ranges through the cloud engine transport. Remote text extraction now preserves the same character-to-text mapping and search-to-selection semantics as the local engine.

- [#992](https://github.com/embedpdf/embed-pdf-viewer/pull/992) by [@bobsingor](https://github.com/bobsingor) – Every request to the server says which version the client speaks, in `EmbedPDF-Version`. A read through a CDN leaves it out: its answer never depends on it.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The cloud engine says `canOpenFiles: false`: it opens the documents your server holds (`'id'`, `'token'`, `'share'`), never a file's bytes, so a viewer on it offers no way to open a file from the user's computer.

- [#902](https://github.com/embedpdf/embed-pdf-viewer/pull/902) by [@bobsingor](https://github.com/bobsingor) – Share links that ask who the visitor is. `open({ kind: 'share', shareToken, visitor })` sends the answers; without the required ones, a link that asks on open fails the open with `VisitorIdentityRequired`, whose `details` are the questions. A link that asks before the first change opens at once: its changes wait in the document's write line while something listens (`doc.share.onIdentityRequest`), and go out as they were once `doc.share.identify(answers)` succeeds; `doc.share.decline()` fails them, and with nothing listening they fail at once. A change the server refuses for the answers waits the same way and is sent again with the same `opId`. A passphrase or answer the exchange refuses keeps its details on the `EngineError`.

### Patch Changes

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Reads the import limits from `/v1/access`'s `bundleLimits`. Bundle exports and imports share one multipart reader and writer.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `forms.attachWidget` and `forms.detachWidget` send the widget's `AnnotationRef` as `body.widget`; widget records on the wire carry `ref`.

- [#910](https://github.com/embedpdf/embed-pdf-viewer/pull/910) by [@bobsingor](https://github.com/bobsingor) – A document's signed bytes (`signatures.getContents`, `getDigest`, `downloadRevision` and history `analyze`) are read through its layer's version paths.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Sends and reads every multipart message in the one envelope: a `body` part naming each file by role, and `resource:<key>` file parts. A single-file write keys its file by its role's name.

- [#997](https://github.com/embedpdf/embed-pdf-viewer/pull/997) by [@bobsingor](https://github.com/bobsingor) – Reads the renamed engine fields (`displaySha256`, `contentsSizeBytes`, `baseSha256`, and the editing session's `expiresInSeconds`).

- [#995](https://github.com/embedpdf/embed-pdf-viewer/pull/995) by [@bobsingor](https://github.com/bobsingor) – `GrantSessionOptions.visitorStore` is a `VisitorStore`, left out for none.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Page renders draw annotations only when a document token's scope (or `/access`) says the caller may read them; without either, the server decides. `includeFormFields: true` is refused: cloud pictures don't draw form fields yet. `security.allowsAnnotation` treats widgets as form design. Rows the server withholds from the event stream advance the cached manifest's pins and publish no events.

- [#1005](https://github.com/embedpdf/embed-pdf-viewer/pull/1005) by [@bobsingor](https://github.com/bobsingor) – Reads the head's named permission flags; follows engine-core's names.

- [#998](https://github.com/embedpdf/embed-pdf-viewer/pull/998) by [@bobsingor](https://github.com/bobsingor) – A document opened with a token that may not read another client's write, its annotations or its form fields, now hears `fonts.changed` when that write changed the document's fonts, as one that may read the write does.

- [#930](https://github.com/embedpdf/embed-pdf-viewer/pull/930) by [@bobsingor](https://github.com/bobsingor) – A redaction applied in another session now reaches every other open document on its layer as `redaction.applied`, as flattening already does. Before, the event never arrived there: the document kept its pins from before the redaction, and the viewer kept showing the page, its marks, its text and its links as they were until its next refresh.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Every open document is its own editing session, with its own session id and HTTP client, even when one engine opens the same document twice. Before, an engine's opens shared one session: two opens of one document could be handed the same object numbers, so one of their creates was refused, and each dropped the other's changes as its own echo. Documents opened by id with the engine's token also shared one CDN binding, so all but the last read from the origin. A document opened with its own token now keeps the engine's `docAffinityHeader` and `onRetry`.

- [#909](https://github.com/embedpdf/embed-pdf-viewer/pull/909) by [@bobsingor](https://github.com/bobsingor) – A share link takes the page's `identity` (the `open()` option, or the viewer's `identity`) as the visitor's answers, the same as the visitor typing them: only the fields the link asks, never `userId` or `groupId`. The share input's `visitor` is gone.

  Nothing the page passes is ignored silently: in development the engine warns once when it doesn't use `scope` (the document's token says what the session may do), or when the session doesn't act for the `identity` passed, and says why.

- [#907](https://github.com/embedpdf/embed-pdf-viewer/pull/907) by [@bobsingor](https://github.com/bobsingor) – A renewal the share link refuses for a passphrase, or for questions asked on open, no longer retries on every request. The document asks once (`doc.share.openRequest`, `onOpenRequest`), reads on with its session until it runs out, then waits for `resume()`; with nothing listening, a request fails with the refusal. A shared link's visitor is now kept in the visitor store for the next visit, as the server says (`visitor.keep`).

- [#1003](https://github.com/embedpdf/embed-pdf-viewer/pull/1003) by [@bobsingor](https://github.com/bobsingor) – Follows engine-core's names; exported functions take `options`.

- [#891](https://github.com/embedpdf/embed-pdf-viewer/pull/891) by [@bobsingor](https://github.com/bobsingor) – Another session's outline edits, and its undos of annotation deletes, move this session's cached pins, so it never reads the old outline or annotations from a cached URL. Every remote event kind is named where they are absorbed, so a new one can't be forgotten.

- [#1000](https://github.com/embedpdf/embed-pdf-viewer/pull/1000) by [@bobsingor](https://github.com/bobsingor) – Follows engine-core: an event's `origin` says `subject`, `at` (ISO 8601), `serverSequence` and `transaction`; the grant's callbacks are `onIdentityRequested` and `onOpenRequested`, and its `resume()` takes `visitorIdentity`.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The cloud engine takes its document event stream and its ids from `@embedpdf/engine-core`, so it no longer imports `@embedpdf/engine-services`, the local engine's host.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Widgets turn by `rotation` (quarter turns, clockwise), and a box kind can be created by its `rect` with a quarter turn.

## 3.0.0-next.23

### Minor Changes

- [#991](https://github.com/embedpdf/embed-pdf-viewer/pull/991) by [@bobsingor](https://github.com/bobsingor) – Searches pin the manifest's `contentsVersion` and `layoutVersion`, copied rather than computed, and a write's `contentsVersion` is absorbed into the cached manifest.

- [#989](https://github.com/embedpdf/embed-pdf-viewer/pull/989) by [@bobsingor](https://github.com/bobsingor) – Cached reads copy each kind's engine value from `/head` into their URLs, with the shape this client reads. An answer that names another engine value (`EmbedPDF-Engine`) makes the next cached read learn `/head` again.

- [#994](https://github.com/embedpdf/embed-pdf-viewer/pull/994) by [@bobsingor](https://github.com/bobsingor) – Every server error reads as an `EngineError` with the server's code: `GrantExpired`, `OriginNotAllowed`, `OriginRequired`, `EngineBusy` and the rest of the codes the server sends are the error's code, not `Forbidden` or `Unknown`. A code this client doesn't know falls back to the HTTP status.

- [#996](https://github.com/embedpdf/embed-pdf-viewer/pull/996) by [@bobsingor](https://github.com/bobsingor) – A grant session's `expiresAt` is an ISO 8601 string, and renewal works from it.

- [#992](https://github.com/embedpdf/embed-pdf-viewer/pull/992) by [@bobsingor](https://github.com/bobsingor) – Every request to the server says which version the client speaks, in `EmbedPDF-Version`. A read through a CDN leaves it out: its answer never depends on it.

### Patch Changes

- [#997](https://github.com/embedpdf/embed-pdf-viewer/pull/997) by [@bobsingor](https://github.com/bobsingor) – Reads the renamed engine fields (`displaySha256`, `contentsSizeBytes`, `baseSha256`, and the editing session's `expiresInSeconds`).

- [#995](https://github.com/embedpdf/embed-pdf-viewer/pull/995) by [@bobsingor](https://github.com/bobsingor) – `GrantSessionOptions.visitorStore` is a `VisitorStore`, left out for none.

- [#1005](https://github.com/embedpdf/embed-pdf-viewer/pull/1005) by [@bobsingor](https://github.com/bobsingor) – Reads the head's named permission flags; follows engine-core's names.

- [#998](https://github.com/embedpdf/embed-pdf-viewer/pull/998) by [@bobsingor](https://github.com/bobsingor) – A document opened with a token that may not read another client's write, its annotations or its form fields, now hears `fonts.changed` when that write changed the document's fonts, as one that may read the write does.

- [#1003](https://github.com/embedpdf/embed-pdf-viewer/pull/1003) by [@bobsingor](https://github.com/bobsingor) – Follows engine-core's names; exported functions take `options`.

- [#1000](https://github.com/embedpdf/embed-pdf-viewer/pull/1000) by [@bobsingor](https://github.com/bobsingor) – Follows engine-core: an event's `origin` says `subject`, `at` (ISO 8601), `serverSequence` and `transaction`; the grant's callbacks are `onIdentityRequested` and `onOpenRequested`, and its `resume()` takes `visitorIdentity`.

## 3.0.0-next.22

## 3.0.0-next.21

## 3.0.0-next.20

### Minor Changes

- [#926](https://github.com/embedpdf/embed-pdf-viewer/pull/926) by [@bobsingor](https://github.com/bobsingor) – Add the `renderRaw` option: where raw page pixels come from when the engine runs inside the server it talks to, as a server module's own document does. With it, `page(ref).render.raw()` gives the pixels and their transform, as on the local engine. Without it, which is everywhere else, `raw()` is refused with `NotImplemented`: over the network the cloud API serves images, through `image()`.

  Add the `cdn` option: `cdn: false` reads everything from the server itself, even when the server offers a CDN, and skips the `/access` call that only fetched CDN credentials. For code running next to the server (a server module, a backend in the same network), where the CDN only adds a hop.

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – `doc.fonts` on a cloud document: `list()` (at the manifest's `fontsVersion` and the server's fonts, refreshed on a stale pin), `resolve(request)`, `getProgram(displayHash)` and `downloadProgram(displayHash)`, which fetches a served server font from its one URL for every document. A write that changes the fonts the document's list shows ends its events with `fonts.changed`, own writes and other sessions' alike. Every picture's URL carries the server's fonts (`serverFonts`).

- [#940](https://github.com/embedpdf/embed-pdf-viewer/pull/940) by [@bobsingor](https://github.com/bobsingor) – Support `doc.pages.copy` and numbered `doc.pages.insert` against a CloudPDF server, and read the page label sections (`labels`) the page list now carries.

- [#931](https://github.com/embedpdf/embed-pdf-viewer/pull/931) by [@bobsingor](https://github.com/bobsingor) – Thumbnails: `page.render.image({ viewport: { kind: 'thumbnail' } })` asks the server for the page's thumbnail at its own address, so a session with only `doc.render.thumbnail` gets thumbnails, and a CDN serves them apart from full pictures. Print pictures no longer need `doc.render`, and each picture is checked against its own permission before the request when the session's rights are known.

- [#936](https://github.com/embedpdf/embed-pdf-viewer/pull/936) by [@bobsingor](https://github.com/bobsingor) – Reach a server module from the browser: `cloudDocument(doc)?.module(id).fetch(path, init)` calls the module's routes on the document's layer with the document's token, always on the server itself and never through a CDN, and answers a plain `Response`, whatever its status. `cloudDocument()` is `null` for a document that isn't open on the cloud engine. `doc.security.allows()` answers for a plugin's own permission: once `/access` answered, from the server's `effectiveScope`, which knows the installed plugins; before, from whether the token names it, or `*`.

### Patch Changes

- [#930](https://github.com/embedpdf/embed-pdf-viewer/pull/930) by [@bobsingor](https://github.com/bobsingor) – A redaction applied in another session now reaches every other open document on its layer as `redaction.applied`, as flattening already does. Before, the event never arrived there: the document kept its pins from before the redaction, and the viewer kept showing the page, its marks, its text and its links as they were until its next refresh.

## 3.0.0-next.19

### Minor Changes

- [#918](https://github.com/embedpdf/embed-pdf-viewer/pull/918) by [@bobsingor](https://github.com/bobsingor) – Opens a grant with `open({ kind: 'grant', grant, passphrase })`, and the
  document's grant is `doc.grant`. The client half is `exchangeGrant`,
  `grantSessionSource`, `GrantSessionSource` and `GrantExchangeError`, and it
  exchanges at `/v1/grant-sessions`.

## 3.0.0-next.18

### Patch Changes

- [#910](https://github.com/embedpdf/embed-pdf-viewer/pull/910) by [@bobsingor](https://github.com/bobsingor) – A document's signed bytes (`signatures.getContents`, `getDigest`, `downloadRevision` and history `analyze`) are read through its layer's version paths.

- [#909](https://github.com/embedpdf/embed-pdf-viewer/pull/909) by [@bobsingor](https://github.com/bobsingor) – A share link takes the page's `identity` (the `open()` option, or the viewer's `identity`) as the visitor's answers, the same as the visitor typing them: only the fields the link asks, never `userId` or `groupId`. The share input's `visitor` is gone.

  Nothing the page passes is ignored silently: in development the engine warns once when it doesn't use `scope` (the document's token says what the session may do), or when the session doesn't act for the `identity` passed, and says why.

- [#907](https://github.com/embedpdf/embed-pdf-viewer/pull/907) by [@bobsingor](https://github.com/bobsingor) – A renewal the share link refuses for a passphrase, or for questions asked on open, no longer retries on every request. The document asks once (`doc.share.openRequest`, `onOpenRequest`), reads on with its session until it runs out, then waits for `resume()`; with nothing listening, a request fails with the refusal. A shared link's visitor is now kept in the visitor store for the next visit, as the server says (`visitor.keep`).

## 3.0.0-next.17

### Minor Changes

- [#902](https://github.com/embedpdf/embed-pdf-viewer/pull/902) by [@bobsingor](https://github.com/bobsingor) – Share links keep their visitor. Every renewal sends the handle the last exchange answered, so the visitor and, on a per-visitor link, their layer stay the same; an open document also renews on a timer, so a visitor who only reads still counts as seen. When the link keeps visitors' layers, the handle waits in the engine's `visitorStore` for the next open: the browser's `localStorage` by default, none outside a browser (`browserVisitorStore()`, or a store of your own). `open({ kind: 'share', shareToken, restart: true })` deletes the kept layer and starts a new visitor, and `doc.share` says whether the layer is shared or the visitor's own and whether it is kept. An open whose layer was deleted under it (another tab started over) refuses with `Forbidden` (`details.reason: 'layer-changed'`); opening again picks up the new layer.

- [#902](https://github.com/embedpdf/embed-pdf-viewer/pull/902) by [@bobsingor](https://github.com/bobsingor) – Share links that ask who the visitor is. `open({ kind: 'share', shareToken, visitor })` sends the answers; without the required ones, a link that asks on open fails the open with `VisitorIdentityRequired`, whose `details` are the questions. A link that asks before the first change opens at once: its changes wait in the document's write line while something listens (`doc.share.onIdentityRequest`), and go out as they were once `doc.share.identify(answers)` succeeds; `doc.share.decline()` fails them, and with nothing listening they fail at once. A change the server refuses for the answers waits the same way and is sent again with the same `opId`. A passphrase or answer the exchange refuses keeps its details on the `EngineError`.

## 3.0.0-next.16

### Minor Changes

- [#891](https://github.com/embedpdf/embed-pdf-viewer/pull/891) by [@bobsingor](https://github.com/bobsingor) – On the cloud engine, `doc.attachments.create()` and `delete()` are changes that can be undone, sent through `POST …/changes`, and `download()` returns the bytes. Another session follows `attachments.restored`.

- [#885](https://github.com/embedpdf/embed-pdf-viewer/pull/885) by [@bobsingor](https://github.com/bobsingor) – `doc.outline` on the cloud engine: the outline is read from the shared URL while the layer inherits it, from the layer's otherwise, and its edits are undoable changes.

- [#890](https://github.com/embedpdf/embed-pdf-viewer/pull/890) by [@bobsingor](https://github.com/bobsingor) – On the cloud engine, `doc.pages.rotate()`, `reorder()`, `delete()`, `insert()` and `insertBlank()` are changes that can be undone, sent through `POST …/changes`.

- [#883](https://github.com/embedpdf/embed-pdf-viewer/pull/883) by [@bobsingor](https://github.com/bobsingor) – `pages.extract(pages, options)` sends its options to the server, so a cloud document makes flattened copies too: `{ flatten: { usage: 'print' } }` returns the pages as they print.

- [#883](https://github.com/embedpdf/embed-pdf-viewer/pull/883) by [@bobsingor](https://github.com/bobsingor) – `page.render.image()` makes print pictures (`usage: 'print'`, `viewport: { kind: 'dpi', dpi: 150 | 300 }`), fetched from the print family's path at its tier (`render/print/…` or `render/print-high/…`). A session whose rights the client knows is refused before the request without `doc.print`, or `doc.print.high` at 300 DPI.

### Patch Changes

- [#891](https://github.com/embedpdf/embed-pdf-viewer/pull/891) by [@bobsingor](https://github.com/bobsingor) – Another session's outline edits, and its undos of annotation deletes, move this session's cached pins, so it never reads the old outline or annotations from a cached URL. Every remote event kind is named where they are absorbed, so a new one can't be forgotten.

## 3.0.0-next.15

### Minor Changes

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Address annotations by their life-long ref on every call: updates, deletes and resource reads go to `obj:N` or `base:N`. Remove weak edit sessions (`doc.annotations.beginEdit`) and `capabilities`; a bare HTTP 409 maps to `LayerVersionConflict`.

  Every write takes its options last, with an `opId`; the events of this session's writes carry it as `origin.tx`, and every event from another session carries one too. A create's bytes go in the options (`{ resources }`).

  A document's writes go out one at a time, in the order they were called, each with its `opId` as `Idempotency-Key`; a write lost on the network is sent again under the same key, and the server applies it once. `X-Engine-Session-Id` goes only where the server reads it: writes, `/access`, the event stream and the bulk reservation, so other reads stay plain requests a CDN can answer without a preflight. Only reads (`GET`, `HEAD`) go to the CDN: a write whose path matches a read the CDN serves now reaches the server.

  `doc.objectNumbers` holds this editing session's object numbers. An open that may create calls `/access` for the first 8; a write tops the pool up when it runs low; the event stream's `session` events keep it in step with the server, and `reserve(n)` calls `POST …/object-numbers`. Creates send the numbers they name (`objectNumber`, `objectNumbers`, `widgetObjectNumbers`, `splitObjectNumber`). `onLost` reports numbers the session can no longer use: `'reclaimed'` when the server took them back after the session expired, `'versioned'` after a signature published a new version.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `renderAppearances()` returns every look an annotation has, each image labelled with its `mode` and `state`, and takes `modes` as a filter. Page renders show form fields with the annotations unless `includeFormFields` is `false`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add `doc.apply(change, options)` to the cloud engine: each change takes its place in the document's line of writes, and changes called while an earlier write is in flight go out together as one `POST …/changes` (one request in flight per document, at most 64 changes each; a change carrying bytes goes in a request of its own). Each call resolves with its own answer, and a change and its undo can share a request. A change is checked against what a request may hold before it joins one, so a malformed change is refused alone. A request lost on the network goes again with the same `opId`s, and a change asked again gets the first answer without publishing its events twice.

  Another session's changes arrive as the events of their items, and an undo's events carry `origin.undoOf`. Results' `meta` carry `opId` and `undoable`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Field groups on the cloud engine:
  - `doc.security.allowsField(...)` answers per field, from the token's scope.
  - The token's `identity` no longer carries `groups`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `doc.forms.reorderCalculations()`, and `forms.calculationsReordered` from other sessions.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `doc.forms.export`, `doc.forms.import` and `doc.forms.importValues` over HTTP: the export read at the manifest's pins with the stale-pin retry, the imports as one multipart request each, checked against the server's limits first. Audit rows `form.import` and `form.importValues` become one `forms.created` or `forms.valueSet` event per field.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `doc.forms.list()` reads the immutable `form@formsVersion` leaf (the base's while the layer inherits the `forms` plane); `page.forms.renderAppearances()` reads `form/pages/{p}/appearances@`. `doc.forms.updateWidget()`. Form writes absorb the form's pins and own the `forms` plane, so a fill leaves every annotation URL shared.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `doc.forms.deleteWidget()` on the cloud engine (`DELETE …/form/widgets/{pageKey}/{annotKey}`); remote `form.deleteWidget` rows become `forms.widgetDeleted`, and widget restores move the form's pins.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) –
  - `doc.security.fieldRights()`: the groups the handle may fill in, sign and assign.
  - `doc.forms.applyEffects` is removed: write a script run's effects as one change with `doc.apply`. The `forms.effectsApplied` event is gone with it.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) –
  - `PageLayout.tabOrder` and a list box's `topIndex`.
  - A widget's `fontFamily` reads back as a free text's does. Changing a widget's colour or size keeps its font.
  - Setting a field to the value it holds writes nothing and can't be undone.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `baseUrl` is optional: an engine that names no server connects to CloudPDF SaaS, `https://engine.cloudpdf.com` (exported as `CLOUDPDF_SAAS_URL`). `cloudEngine()` takes no options at all for the SaaS; your own `@cloudpdf/server` still names itself, `cloudEngine({ baseUrl })`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `page.render.image()` draws form fields, as the local engine does. A left-out option draws what the token may read, and the picture is fetched from its family's path (`render/pages`, `render/annotations`, `render/fields` or `render/all`), shared from the base while the layer inherits every plane it draws.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – Page handles and page services take `PageRef` addresses, request pages as `/pages/obj:N/…`, and surface the new page-identity record shapes and events.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Align cloud document operations with the revised engine API, including durable
  page references, annotation transfer and drawing data, form and signature
  operations, and page-space coordinates. Add custom metadata operations and
  keep cloud document handles and event delivery in sync with these contracts.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The cloud engine's `pages.reorder()`, `annotations.reorder()` and `forms.reorderWidgets()`, with positions on insert. A reorder moves only its own family's pins; remote `annot.reorder`, `pages.reorder` and `form.reorderWidgets` rows become the same events as locally.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The cloud engine says `canOpenFiles: false`: it opens the documents your server holds (`'id'`, `'token'`, `'share'`), never a file's bytes, so a viewer on it offers no way to open a file from the user's computer.

### Patch Changes

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Reads the import limits from `/v1/access`'s `bundleLimits`. Bundle exports and imports share one multipart reader and writer.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `forms.attachWidget` and `forms.detachWidget` send the widget's `AnnotationRef` as `body.widget`; widget records on the wire carry `ref`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Sends and reads every multipart message in the one envelope: a `body` part naming each file by role, and `resource:<key>` file parts. A single-file write keys its file by its role's name.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Page renders draw annotations only when a document token's scope (or `/access`) says the caller may read them; without either, the server decides. `includeFormFields: true` is refused: cloud pictures don't draw form fields yet. `security.allowsAnnotation` treats widgets as form design. Rows the server withholds from the event stream advance the cached manifest's pins and publish no events.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Every open document is its own editing session, with its own session id and HTTP client, even when one engine opens the same document twice. Before, an engine's opens shared one session: two opens of one document could be handed the same object numbers, so one of their creates was refused, and each dropped the other's changes as its own echo. Documents opened by id with the engine's token also shared one CDN binding, so all but the last read from the origin. A document opened with its own token now keeps the engine's `docAffinityHeader` and `onRetry`.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The cloud engine takes its document event stream and its ids from `@embedpdf/engine-core`, so it no longer imports `@embedpdf/engine-services`, the local engine's host.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Widgets turn by `rotation` (quarter turns, clockwise), and a box kind can be created by its `rect` with a quarter turn.

## 3.0.0-next.14

### Minor Changes

- [#827](https://github.com/embedpdf/embed-pdf-viewer/pull/827) by [@bobsingor](https://github.com/bobsingor) – Expose page measurement calibration and viewport reads in the cloud engine, and deliver viewport change events with document version coherence.

- [#800](https://github.com/embedpdf/embed-pdf-viewer/pull/800) by [@LazyCompiler](https://github.com/LazyCompiler) – Cloud-backed search honours the `ignoreWhitespace` query flag, which travels inside the search token, and search cursors are pinned to it: replaying a cursor minted with the flag against a query without it (or vice versa) is rejected with `InvalidArg`, matching the local engine.

## 3.0.0-next.13

### Minor Changes

- [#812](https://github.com/embedpdf/embed-pdf-viewer/pull/812) by [@bobsingor](https://github.com/bobsingor) – Add `doc.signatures` for cloud-backed signature inspection, revision analysis, and two-phase signing. Read signed bytes from immutable document versions and refresh the manifest after preparing or completing a signature.

  Support visual appearances on unsigned signature fields and publish their form update events.

## 3.0.0-next.12

### Minor Changes

- [#803](https://github.com/embedpdf/embed-pdf-viewer/pull/803) by [@bobsingor](https://github.com/bobsingor) – The cloud engine implements `page(pon).annotations.flatten` over `POST …/annotations/pages/{pon}/items/flatten` (content and annotation planes patched in place, `annotations.flattened` published) and `page(pon).annotations.exportAppearance` over `POST …/items/appearance` (PDF bytes; a read).

  It also implements `pages.setName` and `pages.removeName` over `POST …/pages/names` and `POST …/pages/names/delete`. Both advance only `docVersion` and `layoutVersion`, so the cached manifest is patched in place, per-page render/text/annotation leaves stay valid, and the result carries the fresh layout including `namedPages`.

## 3.0.0-next.11

### Minor Changes

- [#793](https://github.com/embedpdf/embed-pdf-viewer/pull/793) by [@bobsingor](https://github.com/bobsingor) – Action trees parsed from the hosted engine now carry full interpreter payloads (the discriminated `PdfActionNode` union) and `DocumentActionsSnapshot.openDestination`; the snapshot schema defaults `openDestination` so responses from older deployments still parse. Cloud actions conformance now gates the payload matrix and the destination-form `/OpenAction` on the HTTP + native-runtime path.

## 3.0.0-next.10

### Minor Changes

- [#788](https://github.com/embedpdf/embed-pdf-viewer/pull/788) by [@bobsingor](https://github.com/bobsingor) – Add coherent whole-document annotation snapshots using annotation versions
  and audit heads, including stale-version retries and desync-safe hydration.
  Expose per-record annotation creation, mutation, and group-assignment
  permission checks through the cloud document security service.

## 3.0.0-next.9

### Minor Changes

- [#772](https://github.com/embedpdf/embed-pdf-viewer/pull/772) by [@bobsingor](https://github.com/bobsingor) – Implement page insertion, blank-page creation, and page extraction in the
  cloud document pages service. Insertions invalidate stale manifest rows and
  publish local or realtime `pages.inserted` events with the updated layout.

## 3.0.0-next.8

### Minor Changes

- [#783](https://github.com/embedpdf/embed-pdf-viewer/pull/783) by [@bobsingor](https://github.com/bobsingor) – Use the document-scoped access endpoint for unlock requests. Add an
  opt-in `docAffinityHeader` option for routing document requests and
  bounded retries for server `EngineBusy` and `EngineRestarting`
  responses, including `Retry-After` handling and an `onRetry` callback.

## 3.0.0-next.7

## 3.0.0-next.6

## 3.0.0-next.5

### Minor Changes

- [#759](https://github.com/embedpdf/embed-pdf-viewer/pull/759) by [@bobsingor](https://github.com/bobsingor) – Support full-fidelity page text snapshots and character-space search ranges through the cloud engine transport. Remote text extraction now preserves the same character-to-text mapping and search-to-selection semantics as the local engine.

## 3.0.0-next.4

### Minor Changes

- [#749](https://github.com/embedpdf/embed-pdf-viewer/pull/749) by [@bobsingor](https://github.com/bobsingor) – `open({ kind: 'share' })`: the engine resolves public share tokens itself.
  - The share arm exchanges `shr_…` for a session JWT on the engine's own transport (`baseUrl` + configured `fetch`) and delegates to the `token` arm, so the handle binds to a self-renewing source — revoking or editing the share retargets the open at the next renewal. Works on an engine constructed with no engine-level token at all.
  - Exchange failures surface as `EngineError`s — on `open()` and on every later renewal (RPCs, SSE reconnects) — never as raw `ShareExchangeError`s. Protected grants reject with the new `EngineErrorCode.SharePasswordRequired`; the wire code and HTTP status ride in `details`, the original error in `cause`. The mapping is exported as `engineErrorFromShareExchange`.
  - `shareSessionSource` now declares its concrete return type (`() => Promise<string>`) instead of the `TokenSource` union; `HttpClient` exposes `baseUrl` and `fetchImpl` getters.

## 3.0.0-next.3

## 3.0.0-next.2

### Minor Changes

- [#730](https://github.com/embedpdf/embed-pdf-viewer/pull/730) by [@bobsingor](https://github.com/bobsingor) – Adds share-session support, the client half of the no-backend embed flow.
  - Adds `exchangeShareToken`, which trades a public share token for a short-lived document session, and `ShareExchangeError`, whose `code` names the outcome (`SharePasswordRequired`, `OriginNotAllowed`, `ShareExpired`, `NotFound`).
  - Adds `shareSessionSource`, a caching token source that re-exchanges shortly before expiry and shares one in-flight exchange between concurrent callers. Because the transport resolves its token source on every request and on stream reconnect, renewal needs no timers and no listeners.
  - Requires no change to `open()`: an exchanged session is an ordinary document-scoped JWT, so a share source feeds `open({ kind: 'token' })` unchanged, and each open keeps its own credential.

## 3.0.0-next.1

## 3.0.0-next.0

### Major Changes

- [#711](https://github.com/embedpdf/embed-pdf-viewer/pull/711) by [@bobsingor](https://github.com/bobsingor) – Introduces the CloudPDF implementation of the Engine v3 interface. It gives browser applications the same document API as the local engine while executing PDF operations remotely through CloudPDF over HTTPS.
