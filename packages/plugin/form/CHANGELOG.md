# @embedpdf/plugin-form

## 3.12.0

## 3.11.0

### Minor Changes

- [#1317](https://github.com/embedpdf/embed-pdf-viewer/pull/1317) by [@bobsingor](https://github.com/bobsingor) – A new event, `onSubmitted`, gives you the answers when the user submits the form, with a button or a script in the PDF: `{ entries, url, method, format }`. It needs the actions plugin. The viewer sends nothing by itself, and `url` is an address whoever made the PDF wrote: check it before you send the answers there.

  ```ts
  form.onSubmitted(({ entries }) => sendAnswers(entries));
  ```

  By default it fires only for what the user did. When a script changes a field or moves the cursor by itself, as a page shows or a pointer passes, the scripts that follow can't submit the form, print it or move the document's opening page anymore.

  A field on a page that takes a moment to show no longer takes the cursor once the user or your app went to another page. Before, `focus()` or a script could leave the cursor in a field nobody sees.

### Patch Changes

- [#1324](https://github.com/embedpdf/embed-pdf-viewer/pull/1324) by [@bobsingor](https://github.com/bobsingor) – A script can no longer move the view by putting the cursor in a field when the actions plugin's `goto` rule doesn't let it go to a page. A field that is in view still gets the cursor.

## 3.10.0

## 3.9.0

## 3.8.0

## 3.7.0

### Minor Changes

- [#1227](https://github.com/embedpdf/embed-pdf-viewer/pull/1227) by [@bobsingor](https://github.com/bobsingor) – `repair()` waits for the form read. On success `list()` shows the repaired fields and `onResynced` has fired. The host lens gains `whenSynced()` to wait for reads already in progress. A failed read preserves the repair counts. Check `getStatus()` for `'error'` and retry with `refresh()`.

## 3.6.0

## 3.5.0

### Minor Changes

- [#1180](https://github.com/embedpdf/embed-pdf-viewer/pull/1180) by [@bobsingor](https://github.com/bobsingor) – A box says who fills its field in. Each entry of `listWidgets()` has `assignment` beside `groupId`: `{ kind: 'group', groupId }`, `{ kind: 'anyone' }` or `{ kind: 'unassigned' }`, as its field has it. `groupId` alone is `null` for the last two.

  A box shows no placeholder while an armed stamp's preview sits in it: `placeholder` is `null` for the box the annotation plugin's `getImageGhost(page).into` names, the field's own placeholder and its purpose's label alike, and comes back when the preview leaves. Before, "Signature" or "Initials" showed through a signature mark's preview. The layers draw what the box says, so nothing changes in them.

  A field a signed signature locked is nobody's to fill in: `canFill(ref)` is `false` for it, its box is `disabled`, not `yours` and has `canFill: false`, `validate()` leaves it out and a write to it rejects `permission-denied`, also when the lock leaves the field's read-only flag off, and right after a signing in the same session. The engine finds the lock by the field's name, and the plugin hands it the whole field.

- [#1174](https://github.com/embedpdf/embed-pdf-viewer/pull/1174) by [@bobsingor](https://github.com/bobsingor) – An empty field shows its own placeholder, the text its author wrote, before its purpose's label. What `listWidgets()` gives as a box's `placeholder` now follows one rule, while filling, in design mode and in a field tool's ghost: the field's own `placeholder`, shown as written and never translated; else the label of its purpose, in the viewer's language; else nothing. The conditions are the ones a label had: a text field, a dropdown, a signature field and an image field show it, while the field is empty, a signature box holds no drawn mark, and, while filling, the field is the user's.
  - `form.update(ref, { placeholder })` and `form.create({ placeholder })` write it, and `null` takes it away. One the engine would refuse (an empty string, white space at an end, more than 256 characters) is rejected with `invalid-input` before anything shows or is sent, and never trimmed. A CloudPDF server older than placeholders refuses the change itself, which the verb rejects as `unsupported` with the engine's details.
  - `getFieldSettings()` lists `placeholder` after the tooltip for the four kinds that show one: a `text` setting with `trimmed: true` and `maxLength`, the most characters a placeholder takes (the engine's `FIELD_PLACEHOLDER_MAX_LENGTH`). A panel writes a `trimmed` text without the white space typed at its ends, and `null` when nothing is left, and gives its input the setting's `maxLength`, so typing stops there and a longer paste is cut to it. `FormFieldSetting` has the new variant.
  - A field tool gives its fields one: `formPlugin({ tools: [{ id: 'form-iban', extends: 'form-text', field: { placeholder: 'NL12 ABCD 0123 4567 89' } }] })`. The ghost shows it before the click, and a tool whose placeholder no field can have is refused when the document opens.
  - A copy keeps it, and an undo puts it back in one step.

  A field with a purpose and no placeholder of its own shows what it showed.

- [#1167](https://github.com/embedpdf/embed-pdf-viewer/pull/1167) by [@bobsingor](https://github.com/bobsingor) – Fields say what they are for, and dates work without JavaScript.
  - Each box of `listWidgets()` has its field's `purpose` and `format`, and a `placeholder`: the label of the purpose while a text field, a dropdown or a signature field is empty, and a signature box holds no drawn mark. Its color is the new `fields.placeholder` setting.
  - `form.prefill()` writes the user's name, email address, organization and job title into their own empty fields by purpose, and today's date into a `date-signed` field (in its date pattern, else `yyyy-mm-dd`), as one change and one step to undo. It resolves what it wrote and what it left, with the reason. A date field read with JavaScript off takes today from `ctx.clock` too.
  - New field tools, five of the signing tools, place a text field with a purpose: `signer-name`, `signer-email`, `signer-organization`, `signer-organization-title` and `signer-date-signed` (a read-only date field). `formPlugin({ tools })` changes a field tool or adds your own from an existing one: `{ id, extends, field, defaults, clickCreate }`.
  - `getFieldSettings()` describes a field's `purpose` (a choice; `listPurposes()` has the labels) and, for a text field and a dropdown, its `format` (a new `format` control with the kinds and Acrobat's patterns).
  - With JavaScript off, what is typed into a date or a time field is still checked against the field's pattern and shown the way the pattern writes it, as the field's own scripts do. Before, such a field took any text. `validation: 'none'` still accepts everything.
  - `setValue()` called before the form's fields are read waits for them, as `setValues()` does, so the value is checked: by the form's scripts, or by a date or time field's own pattern. Before, a value written right after `documents.open()` skipped both and was saved as typed.
  - `formatDate()`, `parseDate()`, `isDatePattern()`, `isTimePattern()`, `STANDARD_DATE_PATTERNS` and `STANDARD_TIME_PATTERNS` are exported for a date picker of your own.
  - With the i18n plugin, a purpose's label is in the viewer's language, and so is the day of signing's `hint`, "Filled in when you sign", which a box gives the person whose date it is.
  - One tint per field, the viewer's paint, never saved: a box's `accent` is its group's color, else the new `fields.tintColor` (`null`, off, by default), which the accent then names as its `setting`, and a box says whether it's `yours` to fill in. A box that isn't yours (another person's field, a read-only one, a signed signature) has no accent and no placeholder. In design mode a lent field with no border of its own and no tint gets an outline in `fields.border`, and a field tool's ghost is the field it places: its look, its tint, its outline and its placeholder.
  - Who a field is for is its `assignment`: a group, anyone or nobody. `setDesignAssignment()` and `getDesignAssignment()` say who fields placed with a tool are for (the state's `designAssignment`; `onDesignGroupChanged` carries `assignment`), `assign()` gives fields an assignment as one step to undo, and `canAssign()` says whether the user may give one: anyone takes `fields:set-group:all`. `setDesignGroup()`, `getDesignGroup()` and `moveToGroup()` stay, as the shorthand for a group or nobody. An assignment goes to the engine as it is, and what is no assignment, such as a misspelt `kind`, is refused with `invalid-input` before anything changes (`assign()`, `update()`, `create()`, `setDesignAssignment()`); `canAssign()` answers `false` for it. `getFieldSettings()` describes an `assignment` setting (a new `assignment` control) beside `groupId`.
  - A field anyone fills in shows in the new `fields.anyoneTintColor` (`'#0891b2'`), read as "Anyone" after its name, in the viewer's language. The signature tools, `form-signature` and `signer-signature`, place nothing while fields are placed for anyone, and `prefill()` leaves such a field (`'for-anyone'`).
  - The day of signing is one signer's, as a signature is. The `signer-date-signed` tool (and a tool of your own with the purpose `date-signed`) places nothing while fields are placed for anyone; `assign()`, `update()` and `create()` refuse `{ kind: 'anyone' }` on a `date-signed` field with `invalid-input`, and `update()` refuses that purpose on a field anyone fills in; the settings offer neither. A group's and nobody's both work, so a form without groups has its date. `validate()` never lists a `date-signed` field, required or not: nobody types it, so a signer is never asked for one.
  - A box is `yours` only while it takes input: the `fillable` setting counts too, so a box it leaves out has no tint and no placeholder, and neither has a field a signature locked.

- [#1181](https://github.com/embedpdf/embed-pdf-viewer/pull/1181) by [@bobsingor](https://github.com/bobsingor) – `form.validateValues()` checks the whole form against its own rules without writing, `validate()` also lists every required field, and a signature field with a mark drawn in it counts as filled in.
  - **A signature field is filled in once it is signed or a mark is drawn in it.** Before, it stayed empty until it was signed, so a required signature field could never be completed where marks are drawn without signing (the signature plugin's `'visual'` mode). A box's `empty`, `validate()`, `focusNext({ empty: true })` and the placeholder all follow the one rule. Taking the mark out makes the field empty again.
  - **`validate()` returns `required` too:** every required field the user fills in, empty or not, in page order, so "2 of 5" is `required.length - missing.length` of `required.length`. For a signature field it asks the right to sign the field, where it asked the right to fill it in: a signer whose scope has `fields:sign` for their group and no fill right for it now has their signature field counted, and a user who may fill in every field but sign only some is no longer asked for the others' signatures.
  - **`validateValues()`** resolves what `validate()` returns, and `invalid`: each field of the user's whose value one of the field's own rules refuses, as `{ field, message }` with the rule's message (`null` when it gives none). It runs the keystroke and validate scripts of each field that holds a value, as entering that value would, whatever the `validation` setting says; without JavaScript, a date or a time is checked against its field's `format`. It changes no value, runs no calculation or format script, raises no alert and fires no event. It finds what a batch (`setValues()`, `importValues()`), the file itself, `validation: 'none'` or a rule that reads another field let through. The scripts run in an engine started for the check and thrown away after it, with the document's own scripts run afresh, so the form's scripts are as they were, the next edit is told what it would have been told, and a check's answer doesn't depend on the checks and the edits before it (a rule that reads the clock can still answer differently later). Its whole answer is of the form as it shows when the check's turn comes. A form that could not be read, or whose last read failed, is read again and never called valid: the check rejects with that read's error, and `permission-denied` without `doc.forms.read`.
  - **A dropdown with a date or a time format is checked with JavaScript on too.** Text that is no date is refused, as it already was with JavaScript off: with the default `validation`, `setValue(ref, { value: 'next week' })` on such a dropdown now resolves `rejected` where it resolved `applied`, and `validateValues()` names such a value. The form plugin makes the check itself, since a dropdown's keystroke script is not run, and only where that script is the one the format goes with, as it is for a format set here or in Acrobat. A date goes on to the dropdown's validate script. What is checked, and what the field then shows as a date, is what the dropdown shows: the label of the option that is chosen, not the value it exports, with JavaScript on and off. With JavaScript on, a dropdown's format script is given that label too, as in Acrobat, where it was given the export value; the field keeps the export value. `validation: 'none'` still lets any text through.
  - **`focusNext({ required: true })`** goes only to the fields `validate()` counts as required.
  - **`fields.required`**, a CSS color, is the edge of a required field of the user's that is still empty. It is `null` at first, which shows no such edge, and `--epdf-form-field-required` wins over the color once it is given.

  An app that compares the whole result of `validate()` with what it expects sees the new member, and one that keeps a whole `FormSettings` object has a new `fields.required` to give.

- [#1183](https://github.com/embedpdf/embed-pdf-viewer/pull/1183) by [@bobsingor](https://github.com/bobsingor) – `form.isDesigning()` says whether the form is being designed now, and the form's state has it as `designing`: the active tool is one of the form's design tools (`form-edit`, a field tool, or a tool of your own that carries `form-design`), the user may design, and the annotation plugin is there. Read it for a Design switch of your own, where comparing tool ids misses a tool you add.

- [#1190](https://github.com/embedpdf/embed-pdf-viewer/pull/1190) by [@bobsingor](https://github.com/bobsingor) – `form.repeat(ref, { pages, as })` shows a field at the same place on more pages, as one change and one step to undo. It is the engine's `doc.forms.repeat()`: one write, whatever the number of pages. `pages` is `'all'` or a list of pages, each a ref or an index. What a page gets follows from what the field holds, unless `as` says otherwise:
  - **A value is one answer** (`'boxes'`). A text field, a checkbox, a dropdown, a list, a radio group and a plain push button get one more widget of the same field on each page, with the look, the flags and the actions of the one it repeats, so every page shows the field's one value. A page the field already shows on is left as it is. A radio group's buttons on the other pages keep their values, and the group gets `radiosInUnison`, so the buttons of one value go on and off together.
  - **A mark is made on each page** (`'fields'`). An image field, such as initials, becomes a new field on each page but its own, as `duplicate()` makes one: named after the original (`initials_2`), with its settings, its look and its scripts, and with no value and no picture.
  - **A signature field isn't repeated.** It rejects with `invalid-input`, and so does a field that shows on no page. The new `form.canRepeat(ref)` says beforehand whether a field can be repeated.

  What is repeated is what the field shows on the page of its first widget, every widget it has there. A place is measured from the top-left corner of its page as the page is shown: on a page shown turned another way a copy stands where its original is seen and reads the same way, and a copy that would stand past the edge of a smaller page is moved in to stand on it.

  It resolves `{ fields, widgets, dropped }` (`FormRepeatResult`): the new fields in the pages' order, or for widgets the field as it is now; the new widgets; and what was left out, such as a script without `doc.forms.script`. It needs `doc.forms.modify`. The copies show when the engine answers, and it fires `onFieldUpdated` once for the field, or `onFieldCreated` for each new field. One call reaches at most as many pages as the engine takes (2,000 by default): more is rejected with `invalid-input`, `details.limit` is `'pages'`, and nothing is made. Against a server older than the verb it rejects with `unsupported`.

  The form's mirror now drops the row of a widget whose adding was undone: after an undo of `addWidget()`, or of a repeat, `getWidget()` no longer answers the widget that went.

- [#1169](https://github.com/embedpdf/embed-pdf-viewer/pull/1169) by [@bobsingor](https://github.com/bobsingor) – Image fields: a push button that takes an image (`takesImage`) is an image field, filled with a picture. The engine reads that fact from the press Acrobat's own image fields have, and the plugin follows it alone.
  - `form.setButtonImage(field, { source } | null)` puts a PNG, a JPEG or a one-page PDF in, or takes it out, as one change and one step to undo. It is filling in, gated by `canFill()`; the box says it holds a picture at once. It rejects `invalid-input` for a push button that is no image field, and a call cancelled while its picture loads writes nothing.
  - Its box is a new `control: 'image'`, with `hasImage`: every box of a push button with `takesImage: true`, and no other. A button that only shows a picture, such as a logo in a box with `layout: 'image'`, stays `control: 'button'`, and so does an icon-only print or submit button. Never by the field's name, its layout or its picture.
  - **Upgrading from 3.4:** a box that was `control: 'button'` is `control: 'image'` when its field is an Acrobat image field, a push button whose press runs `event.target.buttonImportIcon()`. An app that draws its own controls gets the new kind there, and typed code that covers every `control` needs a case for it. No other button changes.
  - An image field takes a value: it is `empty` while it holds no picture, so a required one is listed by `validate()`, it shows its purpose's placeholder, its tint and counts as `yours` like any field that takes a value. `prefill()` leaves it.
  - Two tools place one, with `takesImage: true` and `layout: 'image'`: `signer-initials` (purpose `initials`, 72 × 36), a signing tool, and `form-image` (120 × 90), a form tool. `form-signature` places its field with the purpose `signature`, so an empty one shows "Signature". A tool's `field` takes `takesImage` on a push button's tool.
  - `addWidget()` copies the last box's `layout` with its look, and an image field's new box is an image box.
  - `getWidgetAt()` says whether the box under the point is an image field's, with `imageBox`, by the same rule.
  - A box's press, changed with `updateWidget()`, and a box added or deleted change what its button is at once: the field's `takesImage` and each box's `control` follow without a reload.

- [#1170](https://github.com/embedpdf/embed-pdf-viewer/pull/1170) by [@bobsingor](https://github.com/bobsingor) – Design mode is now the form's own tools only: the widgets are lent to the annotation plugin while the active tool carries the new `form-design` tag, which `form-edit` and every field tool carry. Before, any tool that didn't fill forms (a stamp, a pen, a highlight, zoom) lent them to whoever may design, so a click with a stamp selected a field and showed its handles. A tool of an app's own that should design the form carries `form-design` too.
  - Under any other tool that doesn't fill forms, the form layer shows the fields as it does while filling, with their tints, edges and placeholders, but they take no input and no pointer, so the tool works over them. The host lens says which with `getLayerMode()`: `'fill'`, `'design'` or `'show'`.
  - A box's placeholder sits where its value will: `placeholderAlign` on every box says where. A text field and a dropdown keep their own alignment; a signature field and an image field centre it, where the mark and the picture go. A lent field's placeholder carries the same as `align`.

- [#1182](https://github.com/embedpdf/embed-pdf-viewer/pull/1182) by [@bobsingor](https://github.com/bobsingor) – Signing tools: a second family of built-in field tools, `signer-…`, for preparing a document for signing, beside the form tools, `form-…`.
  - A signing tool places a field with no border and no background of its own (`color: null` and `interiorColor: null` in the tool's `defaults`), and required. The PDF draws nothing for an empty one, so nothing prints; the viewer shows it by its paint: its tint, else an edge in `fields.border`, and what it is for.
  - The seven: `signer-signature` (the signature field `form-signature` places), `signer-initials` (an image field), `signer-date-signed` (a read-only date field, and the one that isn't required: nobody types the day of signing), `signer-name`, `signer-email`, `signer-organization` and `signer-organization-title` (text fields). Each is `signer-` and the purpose its field has.
  - The form tools keep their look and stay not required: a box with a border and a background. They are `form-text`, `form-checkbox`, `form-radio`, `form-combobox`, `form-listbox`, `form-button`, `form-signature` and the new `form-image`.
  - Both families are there from the start. `FORM_TOOLS` and the tools the annotation plugin lists have eight entries more than in 3.4, the seven signing tools and `form-image`, so a palette drawn from either shows eight more tools.

- [#1187](https://github.com/embedpdf/embed-pdf-viewer/pull/1187) by [@bobsingor](https://github.com/bobsingor) – The form plugin's host lens can write the day of signing again: `setSigningDate()` writes today's date into the session's own `date-signed` fields whatever they hold, as one change and one step to undo, in each field's date pattern, else `yyyy-mm-dd`. The signature plugin's `finish()` calls it before it checks the form, so a rule of the form that reads the day of signing is asked with the day that is signed, and the signed revision holds that day, not the day `prefill()` ran. A field anyone fills in is skipped, as `prefill()` skips it, and so is one that holds today's date already. It resolves `{ applied, skipped, failed }`, as `setValues()` does.

  `commitDraftTexts()`, also on the host lens, writes every field's draft at once and resolves each draft's result. The signature plugin calls it before a signing, so the text someone is still typing is what gets checked and signed.

  A draft now leaves in these ways and no other: the form takes it; text is typed in its place; `discardDraftText()` gives it up; or, once its box was left, its field takes another value. Before, any write of a draft took it, whatever the form said. What an app with its own text boxes sees:
  - **`commitDraftText()` keeps a draft the form's own rules refuse.** Called again for it, it asks the form again and resolves that result, where it resolved `null`. `commitDraftTexts()` tells that draft as `rejected` each time without writing it, so a signing is refused until the person has dealt with it. Call `discardDraftText()` when a box that was left shows its field's value again and is left once more; the form layer's own text box does.
  - **A download asks the form about a draft once,** as before, and leaves a refused one in its box: leaving that box afterwards asks the form again, and `onValidationRejected` fires again.
  - **A draft whose write fails stays** when a download or `commitDraftTexts()` wrote it, and the next one writes it again. When `commitDraftText()` rejects, the draft is gone, as before: the box puts the field's value back.
  - **A draft is written once while its write is on its way.** `commitDraftText()` for a draft a download is writing resolves that write's result, where it resolved `null`.

  `validateConfirmed()`, also on the host lens, is `validateValues()` of the form as the engine holds it: it reads the form from the engine for the check, so none of the session's pending changes is in it, and resolves what `validateValues()` resolves with the form it read (`snapshot`; the new type is `FormConfirmedValidation`). `finish()` calls it once the engine has prepared the signing and takes no change, so its last check is of exactly what the signature covers. It writes nothing and doesn't change what the form plugin shows.

## 3.4.0

### Minor Changes

- [#1140](https://github.com/embedpdf/embed-pdf-viewer/pull/1140) by [@bobsingor](https://github.com/bobsingor) – A field placed, created or copied without a group shows in no group at once, where the engine now leaves it: a new field is in no group unless its draft names one, whatever the session's own group is (`identity.groupId`). An app whose session has a group, and that relied on new fields landing in it, names the group in the draft: `form.create({ kind: 'text', name: 'note', groupId: 'legal', widgets })`. A field an update takes out of its group (`groupId: null`) shows in none at once too.

- [#1138](https://github.com/embedpdf/embed-pdf-viewer/pull/1138) by [@bobsingor](https://github.com/bobsingor) – Say more about each field box, and attach UI to one.
  - Each entry of `listWidgets()` gains `ref` (the box's own address, what `getWidget()` takes, beside `annotationRef`), `groupId` (the field's group, or `null`), `canFill` (whether the session may fill it in, or sign it for a signature field: its permissions alone, where `disabled` also counts read-only fields and the `fillable` setting), `required`, and `empty` (it holds nothing yet, by the rule `validate()` checks a required field with). The values it had are unchanged.
  - The host lens gains `getWidgetAnchor(widget)`, the page and box that UI attaches to for one box of a field, following the box while it is moved in design mode, and `isWidgetFocused(widget)`. The framework packages build `useFormWidgetAnchor()` and a control's `focused` on them. `FormWidgetAnchor` is the anchor's type.
  - The plugin lists the Stage among the plugins it may use. `focus()`, `focusNext()` and Tab between fields threw in a development build ("resolved capability stage without declaring it"), because the cursor asks the Stage to bring a field into view.

- [#1141](https://github.com/embedpdf/embed-pdf-viewer/pull/1141) by [@bobsingor](https://github.com/bobsingor) – Say who a document's groups are, place fields for each of them, and give existing fields to them.
  - `setGroups([{ id, label, color }])` names the groups of the open document: the whole list, and an empty one clears it. A group is an id in the PDF; its label and its color stay in the app, and each open document has its own list. `color` is a CSS color, so it can be `var(--yours)`. Fires `onGroupsChanged`; the same list again changes nothing.
  - Every group a document's fields are in shows in a color, named or not: the app's, else one of eight by the group's place in the list, so the first eight never share one. `fields.tint` (default `0.16`, CSS `--epdf-form-field-tint`) is how strongly it shows, and `0` turns the colors off. A document whose fields are in no group looks as it did. A document whose fields are in groups now shows them in color: set `formPlugin({ fields: { tint: 0 } })` to keep the old look.
  - `listGroups()` gives every named group, then every other group the form's fields are in, as `{ id, label, color }`. The form's state has them as `groups`.
  - Who new fields are placed for is state: `setDesignGroup(groupId)`, `getDesignGroup()`, `designGroup` in the form's state, and the event `onDesignGroupChanged`. A field placed with a form tool goes into that group; with `null`, where it starts, it is in no group.
  - `moveToGroup(fields, groupId)` puts several fields in a group, or with `null` takes them out of theirs, as one step to undo, and `listSelectedFields()` (the state's `selectedFields`) gives every field with a selected widget in design mode.
  - `canSetGroup(groupId)` says whether the user may put a field in a group: `doc.forms.modify`, and the group is their own or one a `fields:set-group` permission names. `setDesignGroup()`, `moveToGroup()`, and `create()` and `update()` with a `groupId`, refuse such a group before anything is shown, with `permission-denied`; the engine refused it before, after the field had shown. Taking a field out of its group (`groupId: null`) needs `doc.forms.modify` alone.
  - `getFieldSettings()` describes a field's group while the document has groups: a `choice` with the key `groupId`, whose options are the ids of the groups the user may put the field in; none of them (`null`) takes the field out of its group.
  - Each entry of `listWidgets()` gains `accent`: `{ color, strength }`, its group's color and the tint, while the user may fill the field in and it still takes a value, else `null`. Its `label` ends with the group's label when the group has one (`Signature, Dana Smith`), after a radio button's option (`Plan: monthly, Dana Smith`).
  - In design mode each field lent to the annotation plugin carries the same `accent`, so the annotation layer shows whose field it is. No color is written into the PDF.

- [#1136](https://github.com/embedpdf/embed-pdf-viewer/pull/1136) by [@bobsingor](https://github.com/bobsingor) – Name each radio button by its own option. `listWidgets(page)` gave every button of a radio group the same `label`, the group's tooltip, so a screen reader announced all of a group's buttons alike. A radio button's `label` now adds the option it stands for, its export value, the way screen readers read a radio button in Acrobat: `Plan: monthly`. A radio item also carries `inGroup`, `{ position, size }`: where the button comes among its group's buttons, in the order the arrow keys go round, for `aria-posinset` and `aria-setsize`. Checkboxes keep the field's label.

- [#1146](https://github.com/embedpdf/embed-pdf-viewer/pull/1146) by [@bobsingor](https://github.com/bobsingor) – Let Tab get past a signature field that nothing can sign. Without the signature plugin a signature field is only its picture, but `focusNext()` and Tab still counted it as a stop: Tab was taken and the cursor stayed where it was, so the fields after it could not be reached with the keyboard. A box on screen whose control takes no cursor is now passed over by Tab, `focusNext()` and `focus()`, which returns `false` for it; one that comes into view with nothing to focus hands the cursor on to the next field, round to the first with `wrap`. A focus target that a form layer lends through the host contract can say so with `takesCursor()`, and its `focus()` can answer `false` when nothing took the cursor after all; a target that does neither takes the cursor, as before.

- [#1118](https://github.com/embedpdf/embed-pdf-viewer/pull/1118) by [@bobsingor](https://github.com/bobsingor) – Place form fields upright on turned pages, and fill in fields that are turned.
  - The form tools place a field the way its author sees the page: on a page shown turned, a click makes the tool's size as seen and the field is turned a quarter so that what's typed reads upright there. The placement states the field's `box` and `rotation`; the ghost and the placed field agree at every quarter turn. Nothing changes on a page that isn't turned.
  - Each entry of `listWidgets()` and the result of `getWidgetAt()` now say where a field is with `box`, `rotation` and `rect`: the frame its contents are laid out in, its quarter turn, and where it stands on the page. `box` was the rect. For a field that isn't turned they are the same, so only turned fields change, and those were drawn with their controls the wrong way; this is a fix.
  - `getWidgetAt()` finds a turned field where it stands.
  - `addWidget()` without a place lines the new box up with where the field's boxes stand, for turned boxes too.

### Patch Changes

- [#1149](https://github.com/embedpdf/embed-pdf-viewer/pull/1149) by [@bobsingor](https://github.com/bobsingor) – Fix Tab and Shift+Tab around a radio group that has another field between its buttons in the page's tab order. A radio group is one stop, where its first button comes, and its checked button takes the cursor. When the checked button came after another field, `focusNext()` and Tab went on from the button instead of from the group: Tab skipped the field between, and Shift+Tab went back and forth between that field and the group and never left. The cursor now goes on from the group's place, so each field is reached once in either direction, with `empty` and `wrap` too. A form whose radio buttons follow one another in the tab order behaves as before.

## 3.3.0

### Patch Changes

- [#1088](https://github.com/embedpdf/embed-pdf-viewer/pull/1088) by [@bobsingor](https://github.com/bobsingor) – A widget whose box has no size shows nowhere, and is now treated that way. This is how a PDF keeps an invisible signature and the field of a document timestamp. Tab no longer stops at it, `focus()` answers `false` for its field, it gets no fill control, and in design mode it is not lent to the annotation tools, so a click or a marquee can no longer select it.

## 3.2.0

### Minor Changes

- [#1075](https://github.com/embedpdf/embed-pdf-viewer/pull/1075) by [@bobsingor](https://github.com/bobsingor) – New `duplicate(fields, { page?, offset?, values? })` copies whole fields: each copy is a new field named after its original (`email_2`), with its settings, scripts and widgets, and no answer unless `values` is true. New `duplicateWidgets(widgets, options)` copies widgets as Duplicate does in a form designer: a radio button's copy is another button of its group, with the next free `Choice<n>`, and any other widget's copy is a new field; widgets of one field copied together become one new field. Both show their copies at once, are one step to undo, and resolve `{ fields, widgets, dropped }`. In design mode the annotation plugin's `selection.duplicate()` copies the selected widgets through this plugin. `addWidget()` now shows its new widget before the engine answers. `getSelectedField()` is also the field when several of its widgets are selected, such as a radio group's buttons. Past the engine's item limit (10,000 fields by default) the call is refused with `invalid-input`, and nothing is copied.

- [#1054](https://github.com/embedpdf/embed-pdf-viewer/pull/1054) by [@bobsingor](https://github.com/bobsingor) – `import()` is now one step to undo: an undo takes away the fields the import added, and a redo brings them back. An app that adds fields by itself passes `history: false` to keep the import out of undo and redo: `form.import(bundle, { history: false })`.

## 3.1.0

## 3.0.0

### Major Changes

- [#711](https://github.com/embedpdf/embed-pdf-viewer/pull/711) by [@bobsingor](https://github.com/bobsingor) – Introduces the rebuilt interactive-form plugin. It provides reactive field state, fill-mode controls, form-data import and export, and sandboxed Acrobat JavaScript execution while keeping widgets integrated with the annotation plane.

### Minor Changes

- [#793](https://github.com/embedpdf/embed-pdf-viewer/pull/793) by [@bobsingor](https://github.com/bobsingor) – Widget activation joins the action engine: with `@embedpdf/plugin-actions` installed, `activateWidget` delegates the full `/A` tree to the dispatcher (return type is now `WidgetActivationResult`, discriminating the two worlds), so Hide/ResetForm push buttons work with scripting disabled. The host lens exposes the interim executors' doors: `runActivationScript` (one JS node as a widget transaction) and `resetFormAction` (three-state target resolution, one batch reset skipping non-resettable families, recalculate after). Executor-driven form mutations ride the same serial mutation queue as user commits — strictly actions-queue → form-queue, never the reverse.

  The widget DOM-event door dispatches widget `/AA` trees, including coalesced hover events. Activation now submits synchronously through the dispatcher, and script UI effects carry their dispatch origin; print requests without document permission are withheld with an observable diagnostic.

  Form scripting is fault-tolerant per event: Keystroke, Validate, Calculate, and Format exceptions degrade to diagnostics while explicit `event.rc = false` remains a rejection and resource-budget faults still fail the transaction. Keystroke actions now run Acrobat's typing and commit passes so standard AF validators and custom transforms see the expected event shape.

  Publish bundle-safe `/contract` and `/contract/host` entries over the same form token, plus a focused `/scripting` helper entry.

- [#788](https://github.com/embedpdf/embed-pdf-viewer/pull/788) by [@bobsingor](https://github.com/bobsingor) – Add `canRead()`, `canFill()`, and `canDesign()` permission helpers, replacing
  `canModify()`. Form hydration and mutations now refuse unauthorized work
  locally, and realtime desync events trigger a full form snapshot refresh.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Form fields stay in sync from the document's confirmed events (every origin) instead of re-reading after each write, and widget boxes are kept per page. `ensureLoaded(page)` returns a promise. `createSerialQueue` is no longer exported, and the `/internal` entry is removed; hosts use `/contract/host`.

  Form field and widget operations now use object-number references, flat flag values, page-space widget boxes, and the revised engine create, update, and removal results.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – The form contract, on the kernel's `create()` hook. Every method takes a `FormFieldRef` (`fieldRef.byName` / `fieldRef.byObjectNumber`) or a widget's `AnnotationRef`; the `obj:`/`fqn:` field keys leave the public surface. Reads: `getSnapshot` (was `snapshot`), new `getStatus`, `listFields(filter?)`, `getField`, `getFieldForWidget`, `getValue`, `listWidgets` (the fill items, now carrying `fieldRef` and `annotationRef`), `getWidgetAt`. Filling: `setValue` is the validated path (was `commitValue`) resolving a `SetValueResult`; `setValueRaw` is the engine passthrough (was `setValue`); `setText`, `setChecked` (was `toggle`), `setChoice` (was `choose`) resolve with the result; new `setValues`, `resetAll`, `exportValues`, `importValues`; `activateWidget(widget)` takes the widget alone. Designing: `createField({ family, page, bounds, name?, appearance?, options? })` (was `placeField`), `detachWidget(ref, widget)`. Events: `onValueChanged`, `onFieldCreated`/`onFieldUpdated`/`onFieldDeleted` (from the confirmed document events, own and remote), `onValidationRejected`, `onResynced`. `FormConfig.validation: 'scripts' | 'none'` replaces the empty options. Refusals are `PluginError`s (`permission-denied`, `not-found`, `invalid-input`, `not-ready`). A refresh that is asked for while a read is in flight now queues one follow-up read (G5).

  Host (`/contract/host`): `listFillItems`, `getFillItem`, `ensureLoaded` (was `ensureGeom`), `getPageBox`, `notifyWidgetEvent(fieldRef, widget, event)`, `resetFormAction`, `resolveSubmitDataset`, `commitScriptFormEffects`.
  - Internal layout: the plugin is `contract` / `host-contract` / `model` / `controller` with `services`, `read`, `write`, `sync`, `scripting` and `tools` areas; the `./scripting` export now resolves to `scripting/controller.ts`.

- [#793](https://github.com/embedpdf/embed-pdf-viewer/pull/793) by [@bobsingor](https://github.com/bobsingor) – The submit dataset resolver + the reset() symmetry fix (Phase 4). `resolveSubmitDataset` (registered as THE actions submit resolver) does a FRESH engine read and applies the ISO Table-239/240 semantics through the new shared `field-selection` module: include-mode NAMES select descendants by FQN dot-prefix (fixing the ResetForm exact-match conformance bug too — Tables 241/242 want subtrees), the NoExport veto is unconditional (diagnosed when explicitly listed), explicitly listed push-buttons/signatures and unsupported `/V` shapes are DIAGNOSED (`submit-entry-unsupported`), never silently dropped, and IncludeNoValueFields yields name-only entries. `resetFormAction` gains an origin parameter threaded from the executor's ActionContext — a lifecycle/hover ResetForm can no longer launder its recalculation alerts into user origin — and the public `form.reset(key)` now rides the SAME shared reset core (one effects batch → refresh → V/C/F recalculation), so a dependent calculated field can no longer go stale through the API door.

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – With the fonts plugin installed, a widget's text is drawn in the fonts the engine writes it in: the painter and the editor lay it out with the fonts plugin's `getPaintFonts()`, so Hebrew, Arabic and any other script a field's font lacks draws in the engine's fallback, in its order and place, before the engine's picture arrives. Until a widget's fonts are found its look keeps the engine's picture (`getWidgetPainting()` is `null`), and `listShownWidgets()` lists the page again once they are. Until then, a text field in a font of its own is edited in that font's program, then the fallbacks and the last resort: `getTextEditorLayout()` names them in `fontFamily` and `programs`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A download includes the text being typed in a field. The plugin keeps what is typed and commits it before the file is read, matching Acrobat, which commits the field being edited before a save. Framework adapters report typing through three new host members: `draftText(field, text)` on each keystroke, `commitDraftText(field)` on blur or Enter (the field's scripts run then; it resolves `null` when there is nothing to write), and `discardDraftText(field)` on Escape. A download also waits for value writes still on their way.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `canRestoreAttribution()` (`doc.forms.import`: an import may keep who created and filled in its fields) and `canWriteScripts()` (`doc.forms.script`: scripts, submit buttons and links may be written into fields). Fields carry who created and filled them in.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `reorderCalculations(fields, position)`. `create()` and `update()` take field scripts (`actions`), refused up front without `doc.forms.script`. The form mirror takes the calculation order from `forms.calculationsReordered` and from writes that changed it, so a script added through `update()` runs from the next fill on.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Rights per field, and what the form layer paints:
  - **`canFill(field)`** takes the field: `doc.forms.fill`, or a `fields:fill` permission for its group. Filling in a field the user may not fill in is refused naming the permission (`fields:fill:group=seller`); `setValues` fails just that entry, and `importValues` skips it.
  - **The fill controls** of a field the user may not fill in (a signature field: sign) are disabled, so Tab skips them.
  - **`validate()`** checks the required fields the user may fill in, and **`reset()`** without fields puts back those fields only. A field you name that the user may not fill in refuses the reset.
  - **Hidden widgets** (`hidden`, `noView`) get no control.
  - **For the form layer:** `listShownWidgets(page)`, the widgets a page shows with the state each one shows.
  - The tools' placement helpers come from `@embedpdf/core-annotation`.

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – `getWidgetFontCss(widget)` on the host contract: how a control the painter doesn't draw (a list box's rows) draws the widget's text, as the engine picks its font (the fonts plugin's CSS; without it, the standard font the engine falls back to), with the programs to mount.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `export(selection)` and `import(bundle, options)` replace the FDF/XFDF `export(format)` and `import(bytes)`: whole fields out as a bundle, and copied into a document as one change. Re-exports `FormTransfer`, `FormBundle` and the import types.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `addWidget(ref, placement?)` shows a field in one more place: a radio group's next choice (the next free `Choice<n>`) or a checkbox's next box, which checks together with the others. Without a place it goes next in line after the field's widgets: below them while they stand in a column, beside them while they stand in a row, the same size and step, a new column where the page ends. It looks like the field's last widget, and resolves `{ field, widget }`; a merged field splits.

  After a field tool places a field, the tool goes back to design's `form-edit` rather than the default pointer (with `afterCreate.tool: 'default'`), so design goes on and the field stays selected. The plugin looks its siblings up when it uses them, not once as it's created, so design mode finds the annotation plugin however the plugins came to be built. After a merged field splits, its old row goes from `getWidgets()` and the page's widgets.

- [#942](https://github.com/embedpdf/embed-pdf-viewer/pull/942) by [@bobsingor](https://github.com/bobsingor) – Move the cursor between fields. `focus(ref, { select })` brings a field into view, on whatever page it is, and puts the cursor in it; `focusNext({ backward, empty, wrap, from })` moves on as Tab does. Tab and Shift+Tab follow the document's order from page to page, including pages that aren't on screen, using each page's own tab order (rows, columns, or its annotations' order), skipping fields the user can't fill in, with a radio group as one stop whose buttons the arrow keys pick between. `getFocusedField()`, the `focusedField` state and `onFocusChanged` tell you which field the cursor is in. A script's `field.setFocus()` puts the cursor in that field.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The form plugin's one mirror holds the fields and every widget row, from `doc.forms.list()`, and folds the rows each form event carries; widget boxes and actions come from it. `getWidget(widget)` returns a widget's row, and `getWidgets(ref)` every row of a field, in the field's order (a radio group's buttons, or a field shown on several pages). A widget is addressed by its annotation ref or as a field names it (`FormWidget`); a field ref is no longer accepted where a widget is meant.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `form.deleteWidget(widget)` deletes a widget and resolves its field (`null` for a widget in no field); the field index folds `forms.widgetDeleted` and `forms.widgetRestored`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) –
  - Building the form is on the change queue: `create()`, `update()`, `delete()`, `deleteWidget()`, `removeWidget()` and `reorderCalculations()` each show at once, are one step to undo, and resolve with the engine's answer. A new field takes its final refs from its first frame.
  - `updateWidget(widget, patch)`: change one widget's place or look.
  - `getFieldSettings(field)`: a field's settings described for a settings panel (`{ properties, values }`), written with `update()`.
  - Design mode: the form lends its widgets to the annotation plugin, which edits them with its own tools; deleting every widget of a field deletes the field. In fill mode nothing is lent and the form layer draws every widget. `listShownWidgets()` is empty while the widgets are lent. Both modes draw the widgets' pictures from the render plugin (now an optional sibling), so switching modes fetches nothing.
  - The palette selects a field it placed at once, and gains a push button tool (`form-button`).

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) –
  - What the document's scripts change is written as one change (`doc.apply`): all of it, or none of it. A refusal throws, as a plain value write does.
  - `FormCommitResult.effectsResult` is removed: `status` says how the write ended (`unchanged` when it changed nothing).
  - A reset is one `doc.forms.reset`, then the recalculation.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) –
  - Filling in shows at once: a typed value, a click, a reset, a batch of values and what a script writes show before the engine answers, and stay unless the engine refuses them. Fields stay editable while a write is on its way: a widget is `disabled` only when its field is read-only or isn't yours to fill.
  - Every fill is one change with the calculations it causes: one request and one undo step. `setValues` and `importValues` write all their values as one change with one recalculation, without keystroke or validate scripts, as a script's `field.value` does.
  - The form's scripts read the form as you see it, so a commit reads nothing from the engine. A script's or an action's writes (JavaScript, hide and reset actions) go with the calculations they cause.
  - A fill the engine refuses leaves the form, and the calculations run again against what is left. An undo pressed while a fill's scripts still run takes the value back, and nothing worked out for it lands.
  - Undoing a fill shows the fields and their widgets as they were, at once.
  - A submit sends the form as you see it, once every fill on its way is answered.
  - The scripts' engine starts when the first field of a form with scripts takes focus, and never for a form without field scripts. A form with scripts but no script realm logs a one-time hint.
  - A field you name with `toFieldRef(name)` runs its own scripts.
  - `getValue()` returns the same object while the field's value stays the same.
  - `createFormScriptingController({ document, transaction, budget })` reads the form you give it and returns what the scripts changed (`FormScriptResult`) instead of writing it: `transaction(body)` runs the scripts and your write in one realm transaction, `commit`, `activate` and `recalculate` take the form, and `warm(form)` starts the realm.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The form capability takes the names the forms pages use. Reads: `list(filter?)` (was `listFields`), `get(ref)` (was `getField`), new `getFormKind()`, `getSelectedField()` (the field of the selected widget in design mode) and `validate()` → `{ valid, missing }` (the empty required fields, in page order). `listWidgets(page)`, `getWidgetAt(page, point)` and `list({ page })` take a page ref or an index, and each widget now carries its `look` (border, background, text color and font, `null` where the field has none of its own). A field is found by its full name too: `toFieldRef(name)` is exported from the contract (`fieldRef` is gone), and `get`, `getValue` and every write resolve it. `getValue` keeps one object per field while the field stays the same.

  Filling: `setValue(ref, { value | checked | selectedValues })` is the one value write and resolves `{ field, status }`; `setText`, `setChecked`, `setChoice` and `setValueRaw` are gone. Whether the form's scripts run is the `validation` setting, read at each write. `reset(refs?)` replaces `reset(ref)` and `resetAll()` and resolves `{ fields }`, the fields it changed. `exportValues()` gives plain values (`'Ada'`, `true`, `['a', 'b']`) and `importValues()` takes them, skipping names the form doesn't have and values a field can't take. `export(format?)` and `import(bytes)` replace `exportData` and `importData`; `import` tells FDF from XFDF by itself.

  Building: `create(draft)` takes the engine's field draft (every setting: `required`, `readOnly`, `options`, an `exportValue` per radio button) and resolves `{ field }` (was `createField({ family, page, bounds })`); `update` and `removeWidget` (was `detachWidget`) resolve `{ field }`, `delete` replaces `deleteField`. Every building verb is refused up front without `doc.forms.modify`, naming the permission. The palette tools follow the annotation plugin's `afterCreate` setting (select the new widget, stay or go back to the default tool).

  Settings: `formPlugin({ validation, focus: { color }, fields: { border, background, color } })` with `getSettings`, `updateSettings`, `resetSettings` and `onSettingsChanged`; `focus.color` and `fields.border` follow the viewer's accent while `null`. `formState` declares the State table (`fields`, `status`, `formKind`, `selectedField`). Events carry what their table lists: `onValueChanged { field, origin }`, `onFieldCreated` and `onFieldUpdated { field, origin }`, `onFieldDeleted { ref, origin }`, `onValidationRejected { field, issues }`. Every async verb takes a `signal`.

  Host (`/contract/host`): `listFillItems` and `getFillItem` are gone (`listWidgets` is public); `FillItem` is `FormWidgetItem`.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – Each setting `getFieldSettings()` describes has a `labelKey` beside its English `label` (`form.settings.tooltip`), to translate a field settings panel by, as the annotation kinds' style properties do. A choice's options stay the field's own values.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – `fillItems`, `ensureGeom`, `widgetAt` and `pageBox` take a `PageRef`; `placeField` input uses `page`; widget refs carry `page` (`null` when unplaced).

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Each widget has a picture version in the form's mirror, moved when the engine draws the widget again (a checkbox that only switches its state isn't drawn again, so nothing is fetched). New host calls, the same shape as the annotation plugin's: `getAppearanceEpoch(page)` and `renderAppearances(page, scale, signal)`. A shown widget says whether its look is `pending` and its `pictureVersion`; `getWidgetPainting(widget)` is the painter's drawing of it as the view has it, with the text this session's format scripts wrote (each run of text carries the face it draws in); in design mode the annotation plugin draws a widget with the same painter while its look is pending or its picture is older; `getTextEditorLayout(widget, text)` is where a text field's editor shows the text being typed.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `onValueChanged`, `onFieldCreated`, `onFieldUpdated` and `onFieldDeleted` carry the engine's `origin` as it is (`kind`, `sessionId`, `sub`, `ts`, `serverId`, `tx`), in place of `locality`, `sessionId` and `actorId`. A fill the session may not make rejects with `error.permission` set to `'doc.forms.fill'`.

- [#793](https://github.com/embedpdf/embed-pdf-viewer/pull/793) by [@bobsingor](https://github.com/bobsingor) – The K/V/C/F pipeline rides the shared realm: `FormScriptingController` keeps its ordering, `event.rc` semantics, two-pass keystroke, overlay, and fault ladder UNCHANGED, but acquires the realm through a transaction port (`{ transaction, budget }`) — the actions plugin's per-document host for the viewer document, or a detached realm the actions plugin mints for stamp's asset documents. The controller never owns a realm: `createFormScriptingHost`, the `{ config }` constructor arm, and `FormScriptingOptions` are REMOVED (scripting configuration lives once, on `actionsPlugin({ javascript })`). The snapshot moves INSIDE the transaction boundary (`commit(ref, value)` / `activate(ref, action)` / `recalculate()` — no snapshot parameters). `formPlugin({ scripting })` is DELETED (the switch is `actionsPlugin({ javascript })`); the interim `runActivationScript` executor and the form-side UI-effect provider (`setUiEffectProvider`/`FormUiEffectProvider`) are gone — every script surface flows through the actions port with origin/phase attached, and the new `commitScriptFormEffects` sink commits script form effects with engine write + snapshot AND annotation-plane reconciliation in one place.

- [#812](https://github.com/embedpdf/embed-pdf-viewer/pull/812) by [@bobsingor](https://github.com/bobsingor) – Add signature-field authoring and fill controls that expose whether a field is signed. Provide widget hit testing for placing marks on existing fields, and refresh form state after signing or a document version change.

- [#902](https://github.com/embedpdf/embed-pdf-viewer/pull/902) by [@bobsingor](https://github.com/bobsingor) – A named type for the state: `FormState`, what `formState` reads and `useFormState()` returns, the State table of the form page with a comment on each field. Published types now name it instead of spelling out its fields. The plugin's model, from `/internal`, is now `FormModel`, made by `initialFormModel()`, so `FormState` has one meaning.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Field tools show their ghost: the field a click places, with the tool's defaults, round for a radio button (its tool is now `widget-radio`). Placement goes through the annotation core's `gesturePlacement`, the drag previews through the annotation plugin, and a cancelled gesture places nothing.

- [#1003](https://github.com/embedpdf/embed-pdf-viewer/pull/1003) by [@bobsingor](https://github.com/bobsingor) – `FormToolDefinition` replaces `FormToolDef`, and form fields are `FormField`. Read shapes are `readonly`.

- [#1002](https://github.com/embedpdf/embed-pdf-viewer/pull/1002) by [@bobsingor](https://github.com/bobsingor) – Form fields are tagged `kind`: `list({ kind })`, the `fillable` setting's field kinds (`FormFieldKind`), a form tool's `fieldKind` and `AuthorableFormKind`.

- [#1000](https://github.com/embedpdf/embed-pdf-viewer/pull/1000) by [@bobsingor](https://github.com/bobsingor) – `WidgetActivationResult` is tagged `status`, as every call result is (was `kind`). `FormUiEffect` is tagged `type`. The scripting realm ends with `destroy()`.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – Add the `fillable` setting: which fields people may fill in by hand, `true` (the default), `false`, or a list of field families. A field it leaves out draws as a read-only field does and takes no input; `setValue()`, `importValues()` and `canFill()` are unchanged.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `create()` takes a widget's actions on its placements, refused up front without `doc.forms.script` when one runs a script, submits or opens a URI.

### Patch Changes

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Match a widget's annotation by `annotationKey`, for the two ref kinds an annotation can have.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The form tools register through the annotation plugin's `tools.register()`, read `tools.getDefaults()`, and select a placed widget with `selection.set()`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A script's form effects run under an `opId` minted for the batch, which a batch that never ran reports too.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The token lists the methods that return a promise, so without a document they reject with `not-ready` in every framework instead of throwing.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – Follows the interaction contract (`getActiveToolId`) and the annotation contract (`getRaw`, `getToolDefaults`, `listPageItems` from `/contract/host`).

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – Internal: the controller composes through the kernel's `composeApi`; page ↔ PDF conversion goes through the kernel's page geometry instead of a copy of its own.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – Uses the widget's engine-computed annotation address (`widget.ref`) instead of composing one by hand: the form place handler selects it and detach passes it.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Imports the interaction plugin's handler types and `samplePointOn` from its host contract, where they moved.

- [#997](https://github.com/embedpdf/embed-pdf-viewer/pull/997) by [@bobsingor](https://github.com/bobsingor) – A scripted submit no longer sends `flagsRaw`.

- [#890](https://github.com/embedpdf/embed-pdf-viewer/pull/890) by [@bobsingor](https://github.com/bobsingor) – The form is read again when an undo brings pages back.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `create()` makes push buttons; a button made this way draws, and runs its `activate` action when pressed.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The field index takes a page's widget order from `forms.widgetsReordered`.

- [#982](https://github.com/embedpdf/embed-pdf-viewer/pull/982) by [@bobsingor](https://github.com/bobsingor) – In design mode a restyled signature field shows its new look at once and keeps it, instead of flashing it and going back. A signature field with a mark in it is drawn only by its picture.

- [#945](https://github.com/embedpdf/embed-pdf-viewer/pull/945) by [@bobsingor](https://github.com/bobsingor) – Tab and `focusNext()` follow a tagged form's reading order on pages whose `/Tabs` says structure, as most forms from Acrobat, Word or LiveCycle do; fields the tags leave out come after the tagged ones, in the order the page lists them.

## 3.0.0-next.23

### Minor Changes

- [#1003](https://github.com/embedpdf/embed-pdf-viewer/pull/1003) by [@bobsingor](https://github.com/bobsingor) – `FormToolDefinition` replaces `FormToolDef`, and form fields are `FormField`. Read shapes are `readonly`.

- [#1002](https://github.com/embedpdf/embed-pdf-viewer/pull/1002) by [@bobsingor](https://github.com/bobsingor) – Form fields are tagged `kind`: `list({ kind })`, the `fillable` setting's field kinds (`FormFieldKind`), a form tool's `fieldKind` and `AuthorableFormKind`.

- [#1000](https://github.com/embedpdf/embed-pdf-viewer/pull/1000) by [@bobsingor](https://github.com/bobsingor) – `WidgetActivationResult` is tagged `status`, as every call result is (was `kind`). `FormUiEffect` is tagged `type`. The scripting realm ends with `destroy()`.

### Patch Changes

- [#997](https://github.com/embedpdf/embed-pdf-viewer/pull/997) by [@bobsingor](https://github.com/bobsingor) – A scripted submit no longer sends `flagsRaw`.

- [#982](https://github.com/embedpdf/embed-pdf-viewer/pull/982) by [@bobsingor](https://github.com/bobsingor) – In design mode a restyled signature field shows its new look at once and keeps it, instead of flashing it and going back. A signature field with a mark in it is drawn only by its picture.

## 3.0.0-next.22

## 3.0.0-next.21

## 3.0.0-next.20

### Minor Changes

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – With the fonts plugin installed, a widget's text is drawn in the fonts the engine writes it in: the painter and the editor lay it out with the fonts plugin's `getPaintFonts()`, so Hebrew, Arabic and any other script a field's font lacks draws in the engine's fallback, in its order and place, before the engine's picture arrives. Until a widget's fonts are found its look keeps the engine's picture (`getWidgetPainting()` is `null`), and `listShownWidgets()` lists the page again once they are. Until then, a text field in a font of its own is edited in that font's program, then the fallbacks and the last resort: `getTextEditorLayout()` names them in `fontFamily` and `programs`.

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – `getWidgetFontCss(widget)` on the host contract: how a control the painter doesn't draw (a list box's rows) draws the widget's text, as the engine picks its font (the fonts plugin's CSS; without it, the standard font the engine falls back to), with the programs to mount.

- [#942](https://github.com/embedpdf/embed-pdf-viewer/pull/942) by [@bobsingor](https://github.com/bobsingor) – Move the cursor between fields. `focus(ref, { select })` brings a field into view, on whatever page it is, and puts the cursor in it; `focusNext({ backward, empty, wrap, from })` moves on as Tab does. Tab and Shift+Tab follow the document's order from page to page, including pages that aren't on screen, using each page's own tab order (rows, columns, or its annotations' order), skipping fields the user can't fill in, with a radio group as one stop whose buttons the arrow keys pick between. `getFocusedField()`, the `focusedField` state and `onFocusChanged` tell you which field the cursor is in. A script's `field.setFocus()` puts the cursor in that field.

### Patch Changes

- [#945](https://github.com/embedpdf/embed-pdf-viewer/pull/945) by [@bobsingor](https://github.com/bobsingor) – Tab and `focusNext()` follow a tagged form's reading order on pages whose `/Tabs` says structure, as most forms from Acrobat, Word or LiveCycle do; fields the tags leave out come after the tagged ones, in the order the page lists them.

## 3.0.0-next.19

## 3.0.0-next.18

## 3.0.0-next.17

### Minor Changes

- [#902](https://github.com/embedpdf/embed-pdf-viewer/pull/902) by [@bobsingor](https://github.com/bobsingor) – A named type for the state: `FormState`, what `formState` reads and `useFormState()` returns, the State table of the form page with a comment on each field. Published types now name it instead of spelling out its fields. The plugin's model, from `/internal`, is now `FormModel`, made by `initialFormModel()`, so `FormState` has one meaning.

## 3.0.0-next.16

### Patch Changes

- [#890](https://github.com/embedpdf/embed-pdf-viewer/pull/890) by [@bobsingor](https://github.com/bobsingor) – The form is read again when an undo brings pages back.

## 3.0.0-next.15

### Minor Changes

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Form fields stay in sync from the document's confirmed events (every origin) instead of re-reading after each write, and widget boxes are kept per page. `ensureLoaded(page)` returns a promise. `createSerialQueue` is no longer exported, and the `/internal` entry is removed; hosts use `/contract/host`.

  Form field and widget operations now use object-number references, flat flag values, page-space widget boxes, and the revised engine create, update, and removal results.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – The form contract, on the kernel's `create()` hook. Every method takes a `FormFieldRef` (`fieldRef.byName` / `fieldRef.byObjectNumber`) or a widget's `AnnotationRef`; the `obj:`/`fqn:` field keys leave the public surface. Reads: `getSnapshot` (was `snapshot`), new `getStatus`, `listFields(filter?)`, `getField`, `getFieldForWidget`, `getValue`, `listWidgets` (the fill items, now carrying `fieldRef` and `annotationRef`), `getWidgetAt`. Filling: `setValue` is the validated path (was `commitValue`) resolving a `SetValueResult`; `setValueRaw` is the engine passthrough (was `setValue`); `setText`, `setChecked` (was `toggle`), `setChoice` (was `choose`) resolve with the result; new `setValues`, `resetAll`, `exportValues`, `importValues`; `activateWidget(widget)` takes the widget alone. Designing: `createField({ family, page, bounds, name?, appearance?, options? })` (was `placeField`), `detachWidget(ref, widget)`. Events: `onValueChanged`, `onFieldCreated`/`onFieldUpdated`/`onFieldDeleted` (from the confirmed document events, own and remote), `onValidationRejected`, `onResynced`. `FormConfig.validation: 'scripts' | 'none'` replaces the empty options. Refusals are `PluginError`s (`permission-denied`, `not-found`, `invalid-input`, `not-ready`). A refresh that is asked for while a read is in flight now queues one follow-up read (G5).

  Host (`/contract/host`): `listFillItems`, `getFillItem`, `ensureLoaded` (was `ensureGeom`), `getPageBox`, `notifyWidgetEvent(fieldRef, widget, event)`, `resetFormAction`, `resolveSubmitDataset`, `commitScriptFormEffects`.
  - Internal layout: the plugin is `contract` / `host-contract` / `model` / `controller` with `services`, `read`, `write`, `sync`, `scripting` and `tools` areas; the `./scripting` export now resolves to `scripting/controller.ts`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A download includes the text being typed in a field. The plugin keeps what is typed and commits it before the file is read, matching Acrobat, which commits the field being edited before a save. Framework adapters report typing through three new host members: `draftText(field, text)` on each keystroke, `commitDraftText(field)` on blur or Enter (the field's scripts run then; it resolves `null` when there is nothing to write), and `discardDraftText(field)` on Escape. A download also waits for value writes still on their way.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `canRestoreAttribution()` (`doc.forms.import`: an import may keep who created and filled in its fields) and `canWriteScripts()` (`doc.forms.script`: scripts, submit buttons and links may be written into fields). Fields carry who created and filled them in.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `reorderCalculations(fields, position)`. `create()` and `update()` take field scripts (`actions`), refused up front without `doc.forms.script`. The form mirror takes the calculation order from `forms.calculationsReordered` and from writes that changed it, so a script added through `update()` runs from the next fill on.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Rights per field, and what the form layer paints:
  - **`canFill(field)`** takes the field: `doc.forms.fill`, or a `fields:fill` permission for its group. Filling in a field the user may not fill in is refused naming the permission (`fields:fill:group=seller`); `setValues` fails just that entry, and `importValues` skips it.
  - **The fill controls** of a field the user may not fill in (a signature field: sign) are disabled, so Tab skips them.
  - **`validate()`** checks the required fields the user may fill in, and **`reset()`** without fields puts back those fields only. A field you name that the user may not fill in refuses the reset.
  - **Hidden widgets** (`hidden`, `noView`) get no control.
  - **For the form layer:** `listShownWidgets(page)`, the widgets a page shows with the state each one shows.
  - The tools' placement helpers come from `@embedpdf/core-annotation`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `export(selection)` and `import(bundle, options)` replace the FDF/XFDF `export(format)` and `import(bytes)`: whole fields out as a bundle, and copied into a document as one change. Re-exports `FormTransfer`, `FormBundle` and the import types.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `addWidget(ref, placement?)` shows a field in one more place: a radio group's next choice (the next free `Choice<n>`) or a checkbox's next box, which checks together with the others. Without a place it goes next in line after the field's widgets: below them while they stand in a column, beside them while they stand in a row, the same size and step, a new column where the page ends. It looks like the field's last widget, and resolves `{ field, widget }`; a merged field splits.

  After a field tool places a field, the tool goes back to design's `form-edit` rather than the default pointer (with `afterCreate.tool: 'default'`), so design goes on and the field stays selected. The plugin looks its siblings up when it uses them, not once as it's created, so design mode finds the annotation plugin however the plugins came to be built. After a merged field splits, its old row goes from `getWidgets()` and the page's widgets.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The form plugin's one mirror holds the fields and every widget row, from `doc.forms.list()`, and folds the rows each form event carries; widget boxes and actions come from it. `getWidget(widget)` returns a widget's row, and `getWidgets(ref)` every row of a field, in the field's order (a radio group's buttons, or a field shown on several pages). A widget is addressed by its annotation ref or as a field names it (`FormWidget`); a field ref is no longer accepted where a widget is meant.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `form.deleteWidget(widget)` deletes a widget and resolves its field (`null` for a widget in no field); the field index folds `forms.widgetDeleted` and `forms.widgetRestored`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) –
  - Building the form is on the change queue: `create()`, `update()`, `delete()`, `deleteWidget()`, `removeWidget()` and `reorderCalculations()` each show at once, are one step to undo, and resolve with the engine's answer. A new field takes its final refs from its first frame.
  - `updateWidget(widget, patch)`: change one widget's place or look.
  - `getFieldSettings(field)`: a field's settings described for a settings panel (`{ properties, values }`), written with `update()`.
  - Design mode: the form lends its widgets to the annotation plugin, which edits them with its own tools; deleting every widget of a field deletes the field. In fill mode nothing is lent and the form layer draws every widget. `listShownWidgets()` is empty while the widgets are lent. Both modes draw the widgets' pictures from the render plugin (now an optional sibling), so switching modes fetches nothing.
  - The palette selects a field it placed at once, and gains a push button tool (`form-button`).

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) –
  - What the document's scripts change is written as one change (`doc.apply`): all of it, or none of it. A refusal throws, as a plain value write does.
  - `FormCommitResult.effectsResult` is removed: `status` says how the write ended (`unchanged` when it changed nothing).
  - A reset is one `doc.forms.reset`, then the recalculation.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) –
  - Filling in shows at once: a typed value, a click, a reset, a batch of values and what a script writes show before the engine answers, and stay unless the engine refuses them. Fields stay editable while a write is on its way: a widget is `disabled` only when its field is read-only or isn't yours to fill.
  - Every fill is one change with the calculations it causes: one request and one undo step. `setValues` and `importValues` write all their values as one change with one recalculation, without keystroke or validate scripts, as a script's `field.value` does.
  - The form's scripts read the form as you see it, so a commit reads nothing from the engine. A script's or an action's writes (JavaScript, hide and reset actions) go with the calculations they cause.
  - A fill the engine refuses leaves the form, and the calculations run again against what is left. An undo pressed while a fill's scripts still run takes the value back, and nothing worked out for it lands.
  - Undoing a fill shows the fields and their widgets as they were, at once.
  - A submit sends the form as you see it, once every fill on its way is answered.
  - The scripts' engine starts when the first field of a form with scripts takes focus, and never for a form without field scripts. A form with scripts but no script realm logs a one-time hint.
  - A field you name with `toFieldRef(name)` runs its own scripts.
  - `getValue()` returns the same object while the field's value stays the same.
  - `createFormScriptingController({ document, transaction, budget })` reads the form you give it and returns what the scripts changed (`FormScriptResult`) instead of writing it: `transaction(body)` runs the scripts and your write in one realm transaction, `commit`, `activate` and `recalculate` take the form, and `warm(form)` starts the realm.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The form capability takes the names the forms pages use. Reads: `list(filter?)` (was `listFields`), `get(ref)` (was `getField`), new `getFormKind()`, `getSelectedField()` (the field of the selected widget in design mode) and `validate()` → `{ valid, missing }` (the empty required fields, in page order). `listWidgets(page)`, `getWidgetAt(page, point)` and `list({ page })` take a page ref or an index, and each widget now carries its `look` (border, background, text color and font, `null` where the field has none of its own). A field is found by its full name too: `toFieldRef(name)` is exported from the contract (`fieldRef` is gone), and `get`, `getValue` and every write resolve it. `getValue` keeps one object per field while the field stays the same.

  Filling: `setValue(ref, { value | checked | selectedValues })` is the one value write and resolves `{ field, status }`; `setText`, `setChecked`, `setChoice` and `setValueRaw` are gone. Whether the form's scripts run is the `validation` setting, read at each write. `reset(refs?)` replaces `reset(ref)` and `resetAll()` and resolves `{ fields }`, the fields it changed. `exportValues()` gives plain values (`'Ada'`, `true`, `['a', 'b']`) and `importValues()` takes them, skipping names the form doesn't have and values a field can't take. `export(format?)` and `import(bytes)` replace `exportData` and `importData`; `import` tells FDF from XFDF by itself.

  Building: `create(draft)` takes the engine's field draft (every setting: `required`, `readOnly`, `options`, an `exportValue` per radio button) and resolves `{ field }` (was `createField({ family, page, bounds })`); `update` and `removeWidget` (was `detachWidget`) resolve `{ field }`, `delete` replaces `deleteField`. Every building verb is refused up front without `doc.forms.modify`, naming the permission. The palette tools follow the annotation plugin's `afterCreate` setting (select the new widget, stay or go back to the default tool).

  Settings: `formPlugin({ validation, focus: { color }, fields: { border, background, color } })` with `getSettings`, `updateSettings`, `resetSettings` and `onSettingsChanged`; `focus.color` and `fields.border` follow the viewer's accent while `null`. `formState` declares the State table (`fields`, `status`, `formKind`, `selectedField`). Events carry what their table lists: `onValueChanged { field, origin }`, `onFieldCreated` and `onFieldUpdated { field, origin }`, `onFieldDeleted { ref, origin }`, `onValidationRejected { field, issues }`. Every async verb takes a `signal`.

  Host (`/contract/host`): `listFillItems` and `getFillItem` are gone (`listWidgets` is public); `FillItem` is `FormWidgetItem`.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – Each setting `getFieldSettings()` describes has a `labelKey` beside its English `label` (`form.settings.tooltip`), to translate a field settings panel by, as the annotation kinds' style properties do. A choice's options stay the field's own values.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – `fillItems`, `ensureGeom`, `widgetAt` and `pageBox` take a `PageRef`; `placeField` input uses `page`; widget refs carry `page` (`null` when unplaced).

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Each widget has a picture version in the form's mirror, moved when the engine draws the widget again (a checkbox that only switches its state isn't drawn again, so nothing is fetched). New host calls, the same shape as the annotation plugin's: `getAppearanceEpoch(page)` and `renderAppearances(page, scale, signal)`. A shown widget says whether its look is `pending` and its `pictureVersion`; `getWidgetPainting(widget)` is the painter's drawing of it as the view has it, with the text this session's format scripts wrote (each run of text carries the face it draws in); in design mode the annotation plugin draws a widget with the same painter while its look is pending or its picture is older; `getTextEditorLayout(widget, text)` is where a text field's editor shows the text being typed.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `onValueChanged`, `onFieldCreated`, `onFieldUpdated` and `onFieldDeleted` carry the engine's `origin` as it is (`kind`, `sessionId`, `sub`, `ts`, `serverId`, `tx`), in place of `locality`, `sessionId` and `actorId`. A fill the session may not make rejects with `error.permission` set to `'doc.forms.fill'`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Field tools show their ghost: the field a click places, with the tool's defaults, round for a radio button (its tool is now `widget-radio`). Placement goes through the annotation core's `gesturePlacement`, the drag previews through the annotation plugin, and a cancelled gesture places nothing.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – Add the `fillable` setting: which fields people may fill in by hand, `true` (the default), `false`, or a list of field families. A field it leaves out draws as a read-only field does and takes no input; `setValue()`, `importValues()` and `canFill()` are unchanged.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `create()` takes a widget's actions on its placements, refused up front without `doc.forms.script` when one runs a script, submits or opens a URI.

### Patch Changes

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Match a widget's annotation by `annotationKey`, for the two ref kinds an annotation can have.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The form tools register through the annotation plugin's `tools.register()`, read `tools.getDefaults()`, and select a placed widget with `selection.set()`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A script's form effects run under an `opId` minted for the batch, which a batch that never ran reports too.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The token lists the methods that return a promise, so without a document they reject with `not-ready` in every framework instead of throwing.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – Follows the interaction contract (`getActiveToolId`) and the annotation contract (`getRaw`, `getToolDefaults`, `listPageItems` from `/contract/host`).

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – Internal: the controller composes through the kernel's `composeApi`; page ↔ PDF conversion goes through the kernel's page geometry instead of a copy of its own.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – Uses the widget's engine-computed annotation address (`widget.ref`) instead of composing one by hand: the form place handler selects it and detach passes it.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Imports the interaction plugin's handler types and `samplePointOn` from its host contract, where they moved.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `create()` makes push buttons; a button made this way draws, and runs its `activate` action when pressed.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The field index takes a page's widget order from `forms.widgetsReordered`.

## 3.0.0-next.14

## 3.0.0-next.13

### Minor Changes

- [#812](https://github.com/embedpdf/embed-pdf-viewer/pull/812) by [@bobsingor](https://github.com/bobsingor) – Add signature-field authoring and fill controls that expose whether a field is signed. Provide widget hit testing for placing marks on existing fields, and refresh form state after signing or a document version change.

## 3.0.0-next.12

## 3.0.0-next.11

### Minor Changes

- [#793](https://github.com/embedpdf/embed-pdf-viewer/pull/793) by [@bobsingor](https://github.com/bobsingor) – Widget activation joins the action engine: with `@embedpdf/plugin-actions` installed, `activateWidget` delegates the full `/A` tree to the dispatcher (return type is now `WidgetActivationResult`, discriminating the two worlds), so Hide/ResetForm push buttons work with scripting disabled. The host lens exposes the interim executors' doors: `runActivationScript` (one JS node as a widget transaction) and `resetFormAction` (three-state target resolution, one batch reset skipping non-resettable families, recalculate after). Executor-driven form mutations ride the same serial mutation queue as user commits — strictly actions-queue → form-queue, never the reverse.

  The widget DOM-event door dispatches widget `/AA` trees, including coalesced hover events. Activation now submits synchronously through the dispatcher, and script UI effects carry their dispatch origin; print requests without document permission are withheld with an observable diagnostic.

  Form scripting is fault-tolerant per event: Keystroke, Validate, Calculate, and Format exceptions degrade to diagnostics while explicit `event.rc = false` remains a rejection and resource-budget faults still fail the transaction. Keystroke actions now run Acrobat's typing and commit passes so standard AF validators and custom transforms see the expected event shape.

  Publish bundle-safe `/contract` and `/contract/host` entries over the same form token, plus a focused `/scripting` helper entry. `/internal` remains an implementation visibility surface rather than the sibling bundle boundary.

- [#793](https://github.com/embedpdf/embed-pdf-viewer/pull/793) by [@bobsingor](https://github.com/bobsingor) – The submit dataset resolver + the reset() symmetry fix (Phase 4). `resolveSubmitDataset` (registered as THE actions submit resolver) does a FRESH engine read and applies the ISO Table-239/240 semantics through the new shared `field-selection` module: include-mode NAMES select descendants by FQN dot-prefix (fixing the ResetForm exact-match conformance bug too — Tables 241/242 want subtrees), the NoExport veto is unconditional (diagnosed when explicitly listed), explicitly listed push-buttons/signatures and unsupported `/V` shapes are DIAGNOSED (`submit-entry-unsupported`), never silently dropped, and IncludeNoValueFields yields name-only entries. `resetFormAction` gains an origin parameter threaded from the executor's ActionContext — a lifecycle/hover ResetForm can no longer launder its recalculation alerts into user origin — and the public `form.reset(key)` now rides the SAME shared reset core (one effects batch → refresh → V/C/F recalculation), so a dependent calculated field can no longer go stale through the API door.

- [#793](https://github.com/embedpdf/embed-pdf-viewer/pull/793) by [@bobsingor](https://github.com/bobsingor) – The K/V/C/F pipeline rides the shared realm: `FormScriptingController` keeps its ordering, `event.rc` semantics, two-pass keystroke, overlay, and fault ladder UNCHANGED, but acquires the realm through a transaction port — the actions plugin's per-document host in viewers, or a self-owned standalone host (`createFormScriptingHost` / the `{ config }` constructor arm) for stamp and tests. The snapshot moves INSIDE the transaction boundary (`commit(ref, value)` / `activate(ref, action)` / `recalculate()` — no snapshot parameters). `formPlugin({ scripting })` is DELETED (the switch is `actionsPlugin({ javascript })`); the interim `runActivationScript` executor and the form-side UI-effect provider (`setUiEffectProvider`/`FormUiEffectProvider`) are gone — every script surface flows through the actions port with origin/phase attached, and the new `commitScriptFormEffects` sink commits script form effects with engine write + snapshot AND annotation-plane reconciliation in one place.

## 3.0.0-next.10

### Minor Changes

- [#788](https://github.com/embedpdf/embed-pdf-viewer/pull/788) by [@bobsingor](https://github.com/bobsingor) – Add `canRead()`, `canFill()`, and `canDesign()` permission helpers, replacing
  `canModify()`. Form hydration and mutations now refuse unauthorized work
  locally, and realtime desync events trigger a full form snapshot refresh.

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

- [#711](https://github.com/embedpdf/embed-pdf-viewer/pull/711) by [@bobsingor](https://github.com/bobsingor) – Introduces the rebuilt interactive-form plugin. It provides reactive field state, fill-mode controls, form-data import and export, and sandboxed Acrobat JavaScript execution while keeping widgets integrated with the annotation plane.
