# @embedpdf/core-acrojs

## 3.12.0

## 3.11.0

### Minor Changes

- [#1324](https://github.com/embedpdf/embed-pdf-viewer/pull/1324) by [@bobsingor](https://github.com/bobsingor) – A PDF's script can read the page a field is on with `page`, as in `event.target.page`. It is a zero-based number, or an array of them when the field has more than one box, as in Acrobat. To give your own scripts the pages, pass the document's to `scriptFieldsFromSnapshot(snapshot, pages)`.

  `getAnnot()` without a page finds nothing. Before, it searched every page it had, and could return an annotation of another page. `getAnnots(0)` now gives the annotations of that page, like `getAnnots({ nPage: 0 })`.

## 3.10.0

## 3.9.0

## 3.8.0

## 3.7.0

## 3.6.0

## 3.5.0

## 3.4.0

### Minor Changes

- [#1147](https://github.com/embedpdf/embed-pdf-viewer/pull/1147) by [@bobsingor](https://github.com/bobsingor) – `formatDate(date, pattern)` and `parseDate(text, pattern, today)` write and read a date by a pattern (`'dd/mm/yyyy'`, `'h:MM tt'`) without running a script.
  - `formatDate({ year: 2026, month: 3, day: 5 }, 'dd/mm/yyyy')` is `'05/03/2026'`. It is `util.printd`, so the text is what a field's format script writes for the same date.
  - `parseDate('5/3/26', 'dd/mm/yyyy', today)` gives the date's parts, or `null`. It reads what a field's keystroke script accepts and nothing more: text the pattern can't read gives `null`, where a format script would try JavaScript's own date reading. `today` is required and gives the year and the month the text leaves out; neither function reads a clock.
  - A date is its parts (`DateParts`, `DatePartsInput`), with no time zone.

  The prelude installs one more internal entry beside `__acrojsRun` and `__acrojsBoot`: `__acrojsParseDate(text, pattern, today)`, the same parse with today passed in. A script cannot replace it, and what scripts do is unchanged.

## 3.3.0

## 3.2.0

## 3.1.0

## 3.0.0

### Major Changes

- [#711](https://github.com/embedpdf/embed-pdf-viewer/pull/711) by [@bobsingor](https://github.com/bobsingor) – Introduces the pure Acrobat JavaScript compatibility core. It defines deterministic document-script contracts, security policy, and the VM prelude used to execute supported PDF form scripts consistently.

### Minor Changes

- [#793](https://github.com/embedpdf/embed-pdf-viewer/pull/793) by [@bobsingor](https://github.com/bobsingor) – Complete the Acrobat AF forms support library in the scripting prelude: `AFNumber_Keystroke`, `AFPercent_Keystroke`, `AFDate_Format`/`AFDate_Keystroke`(`Ex`), `AFTime_Format`(`Ex`)/`AFTime_Keystroke`, `AFSpecial_Format`/`AFSpecial_Keystroke`, `AFRange_Validate`, `AFMergeChange`, `AFMakeNumber`, and `AFExtractNums`, with Acrobat-compatible rejection alerts, a lenient scand-style date parser, and new `h`/`hh`/`tt` 12-hour tokens in `util.printd`. Forms built with Acrobat's standard number/date/time/special formats (for example the Apryse demo form) now validate, format, and auto-calculate instead of failing on missing globals.

  `javaScriptSourcesFromActionTree` now narrows on the payload-carrying action-node union and collects only `javascript` arms; rendition `/JS` remains represented but is deliberately not executed. A new `ui-effect-suppressed` diagnostic also makes permission-withheld script UI effects observable.

- [#793](https://github.com/embedpdf/embed-pdf-viewer/pull/793) by [@bobsingor](https://github.com/bobsingor) – `doc.submitForm(...)` emits a submit INTENT (Phase 4): both Acrobat forms — positional `(cURL, bFDF, bEmpty, aFields)` and the argument object (`cURL/aFields/bEmpty/cSubmitAs/bGet`) — become a `{kind:'submitForm'}` UI effect (include-mode field names; `cSubmitAs` beats `bFDF`; nothing in the VM ever touches a network — resolution and the sink chain live outside). Doc-typed events now carry `event.target = the Doc object` (Acrobat's WillSave boilerplate does `event.target.getField(...)`). The v1-frozen posture constants are honest again: `submitForm: 'sink-chain'`, `catalogLifecycleActions: 'execute-on-verb'`, page/annotation events `execute-*` — the actions plugin's policy is the live authority these document.

- [#942](https://github.com/embedpdf/embed-pdf-viewer/pull/942) by [@bobsingor](https://github.com/bobsingor) – `field.setFocus()` works: it asks for the cursor in that field (a `focusField` UI effect, by the field's full name), where it used to report an unsupported API.

- [#999](https://github.com/embedpdf/embed-pdf-viewer/pull/999) by [@bobsingor](https://github.com/bobsingor) – `cssToScriptColor(css)` takes `string | null`; `null` is transparent.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Align Acrobat JavaScript form and annotation objects with the revised engine
  field, page, and annotation references. Checkbox and radio scripts now read
  widget export values in widget order and preserve the expected off value.

- [#793](https://github.com/embedpdf/embed-pdf-viewer/pull/793) by [@bobsingor](https://github.com/bobsingor) – The ScriptHost and the annots plane. `createScriptHost` owns the ONE realm per document (its own serialized transaction port; lazy name-tree boot delivered exactly once to the first transaction; resource faults poison and lazily rebuild the realm; per-run and caller-sliced budgets). The script world grows the curated annotation plane: `this.getAnnots({nPage})` / `getAnnot(nPage, name)` over a caller-prefetched, page-scoped input (null when nothing matches — Acrobat parity; unfetched pages are a NAMED compatibility deviation), `Annot` wrappers with a per-subtype validity matrix (`ANNOT_WRITABLE_KEYS`, drift-guarded against the kind registry; no dictionary access — the Acrobat model), `setProps`/`getProps`, and diff-derived canonical `annotEffects` beside `formEffects` (declared cross-plane commit order: form first, then annot). Ships the standard `color` object (constants + `convert`/`equal` with the documented G/RGB/CMYK vectors), Acrobat `{type, name}` event overrides, and — cycle fix — the `ScriptSandbox`/`ScriptSandboxFactory` structural contract now lives HERE (`core-js-sandbox` implements and re-exports it).

- [#1003](https://github.com/embedpdf/embed-pdf-viewer/pull/1003) by [@bobsingor](https://github.com/bobsingor) – A script's page move is the effect `{ type: 'goToPage', pageIndex }` (was `gotoPage` with `page`).

- [#1002](https://github.com/embedpdf/embed-pdf-viewer/pull/1002) by [@bobsingor](https://github.com/bobsingor) – A script's field input says `kind` (was `family`), as engine-core's form fields do.

- [#1000](https://github.com/embedpdf/embed-pdf-viewer/pull/1000) by [@bobsingor](https://github.com/bobsingor) – `ScriptUiEffect` is tagged `type`, as effects are things that happen (was `kind`). The script host ends with `destroy()` and says `destroyed`.

### Patch Changes

- [#895](https://github.com/embedpdf/embed-pdf-viewer/pull/895) by [@bobsingor](https://github.com/bobsingor) – `AFDate_FormatEx` reads a date in the field's own format before trying a JavaScript date, as
  Acrobat does. A `dd/mm/yyyy` field showing `12/02/2027` stays 12 February instead of turning
  into `02/12/2027`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) –
  - A script reads a field's `display` as its first widget shows (`hidden`, `noPrint`, `noView` or `visible`), as Acrobat's `field.display` does. Every field read as visible, so a script that showed a hidden field changed nothing.

## 3.0.0-next.23

### Minor Changes

- [#999](https://github.com/embedpdf/embed-pdf-viewer/pull/999) by [@bobsingor](https://github.com/bobsingor) – `cssToScriptColor(css)` takes `string | null`; `null` is transparent.

- [#1003](https://github.com/embedpdf/embed-pdf-viewer/pull/1003) by [@bobsingor](https://github.com/bobsingor) – A script's page move is the effect `{ type: 'goToPage', pageIndex }` (was `gotoPage` with `page`).

- [#1002](https://github.com/embedpdf/embed-pdf-viewer/pull/1002) by [@bobsingor](https://github.com/bobsingor) – A script's field input says `kind` (was `family`), as engine-core's form fields do.

- [#1000](https://github.com/embedpdf/embed-pdf-viewer/pull/1000) by [@bobsingor](https://github.com/bobsingor) – `ScriptUiEffect` is tagged `type`, as effects are things that happen (was `kind`). The script host ends with `destroy()` and says `destroyed`.

## 3.0.0-next.22

## 3.0.0-next.21

## 3.0.0-next.20

### Minor Changes

- [#942](https://github.com/embedpdf/embed-pdf-viewer/pull/942) by [@bobsingor](https://github.com/bobsingor) – `field.setFocus()` works: it asks for the cursor in that field (a `focusField` UI effect, by the field's full name), where it used to report an unsupported API.

## 3.0.0-next.19

## 3.0.0-next.18

## 3.0.0-next.17

## 3.0.0-next.16

### Patch Changes

- [#895](https://github.com/embedpdf/embed-pdf-viewer/pull/895) by [@bobsingor](https://github.com/bobsingor) – `AFDate_FormatEx` reads a date in the field's own format before trying a JavaScript date, as
  Acrobat does. A `dd/mm/yyyy` field showing `12/02/2027` stays 12 February instead of turning
  into `02/12/2027`.

## 3.0.0-next.15

### Minor Changes

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Align Acrobat JavaScript form and annotation objects with the revised engine
  field, page, and annotation references. Checkbox and radio scripts now read
  widget export values in widget order and preserve the expected off value.

### Patch Changes

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) –
  - A script reads a field's `display` as its first widget shows (`hidden`, `noPrint`, `noView` or `visible`), as Acrobat's `field.display` does. Every field read as visible, so a script that showed a hidden field changed nothing.

## 3.0.0-next.14

## 3.0.0-next.13

## 3.0.0-next.12

## 3.0.0-next.11

### Minor Changes

- [#793](https://github.com/embedpdf/embed-pdf-viewer/pull/793) by [@bobsingor](https://github.com/bobsingor) – Complete the Acrobat AF forms support library in the scripting prelude: `AFNumber_Keystroke`, `AFPercent_Keystroke`, `AFDate_Format`/`AFDate_Keystroke`(`Ex`), `AFTime_Format`(`Ex`)/`AFTime_Keystroke`, `AFSpecial_Format`/`AFSpecial_Keystroke`, `AFRange_Validate`, `AFMergeChange`, `AFMakeNumber`, and `AFExtractNums`, with Acrobat-compatible rejection alerts, a lenient scand-style date parser, and new `h`/`hh`/`tt` 12-hour tokens in `util.printd`. Forms built with Acrobat's standard number/date/time/special formats (for example the Apryse demo form) now validate, format, and auto-calculate instead of failing on missing globals.

  `javaScriptSourcesFromActionTree` now narrows on the payload-carrying action-node union and collects only `javascript` arms; rendition `/JS` remains represented but is deliberately not executed. A new `ui-effect-suppressed` diagnostic also makes permission-withheld script UI effects observable.

- [#793](https://github.com/embedpdf/embed-pdf-viewer/pull/793) by [@bobsingor](https://github.com/bobsingor) – `doc.submitForm(...)` emits a submit INTENT (Phase 4): both Acrobat forms — positional `(cURL, bFDF, bEmpty, aFields)` and the argument object (`cURL/aFields/bEmpty/cSubmitAs/bGet`) — become a `{kind:'submitForm'}` UI effect (include-mode field names; `cSubmitAs` beats `bFDF`; nothing in the VM ever touches a network — resolution and the sink chain live outside). Doc-typed events now carry `event.target = the Doc object` (Acrobat's WillSave boilerplate does `event.target.getField(...)`). The v1-frozen posture constants are honest again: `submitForm: 'sink-chain'`, `catalogLifecycleActions: 'execute-on-verb'`, page/annotation events `execute-*` — the actions plugin's policy is the live authority these document.

- [#793](https://github.com/embedpdf/embed-pdf-viewer/pull/793) by [@bobsingor](https://github.com/bobsingor) – The ScriptHost and the annots plane. `createScriptHost` owns the ONE realm per document (its own serialized transaction port; lazy name-tree boot delivered exactly once to the first transaction; resource faults poison and lazily rebuild the realm; per-run and caller-sliced budgets). The script world grows the curated annotation plane: `this.getAnnots({nPage})` / `getAnnot(nPage, name)` over a caller-prefetched, page-scoped input (null when nothing matches — Acrobat parity; unfetched pages are a NAMED compatibility deviation), `Annot` wrappers with a per-subtype validity matrix (`ANNOT_WRITABLE_KEYS`, drift-guarded against the kind registry; no dictionary access — the Acrobat model), `setProps`/`getProps`, and diff-derived canonical `annotEffects` beside `formEffects` (declared cross-plane commit order: form first, then annot). Ships the standard `color` object (constants + `convert`/`equal` with the documented G/RGB/CMYK vectors), Acrobat `{type, name}` event overrides, and — cycle fix — the `ScriptSandbox`/`ScriptSandboxFactory` structural contract now lives HERE (`core-js-sandbox` implements and re-exports it).

## 3.0.0-next.10

## 3.0.0-next.9

## 3.0.0-next.8

## 3.0.0-next.7

## 3.0.0-next.6

## 3.0.0-next.5

## 3.0.0-next.4

## 3.0.0-next.3

## 3.0.0-next.2

## 3.0.0-next.1

## 3.0.0-next.0

### Major Changes

- [#711](https://github.com/embedpdf/embed-pdf-viewer/pull/711) by [@bobsingor](https://github.com/bobsingor) – Introduces the pure Acrobat JavaScript compatibility core. It defines deterministic document-script contracts, security policy, and the VM prelude used to execute supported PDF form scripts consistently.
