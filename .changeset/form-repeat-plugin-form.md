---
'@embedpdf/plugin-form': minor
---

`form.repeat(ref, { pages, as })` shows a field at the same place on more pages, as one change and one step to undo. It is the engine's `doc.forms.repeat()`: one write, whatever the number of pages. `pages` is `'all'` or a list of pages, each a ref or an index. What a page gets follows from what the field holds, unless `as` says otherwise:

- **A value is one answer** (`'boxes'`). A text field, a checkbox, a dropdown, a list, a radio group and a plain push button get one more widget of the same field on each page, with the look, the flags and the actions of the one it repeats, so every page shows the field's one value. A page the field already shows on is left as it is. A radio group's buttons on the other pages keep their values, and the group gets `radiosInUnison`, so the buttons of one value go on and off together.
- **A mark is made on each page** (`'fields'`). An image field, such as initials, becomes a new field on each page but its own, as `duplicate()` makes one: named after the original (`initials_2`), with its settings, its look and its scripts, and with no value and no picture.
- **A signature field isn't repeated.** It rejects with `invalid-input`, and so does a field that shows on no page. The new `form.canRepeat(ref)` says beforehand whether a field can be repeated.

What is repeated is what the field shows on the page of its first widget, every widget it has there. A place is measured from the top-left corner of its page as the page is shown: on a page shown turned another way a copy stands where its original is seen and reads the same way, and a copy that would stand past the edge of a smaller page is moved in to stand on it.

It resolves `{ fields, widgets, dropped }` (`FormRepeatResult`): the new fields in the pages' order, or for widgets the field as it is now; the new widgets; and what was left out, such as a script without `doc.forms.script`. It needs `doc.forms.modify`. The copies show when the engine answers, and it fires `onFieldUpdated` once for the field, or `onFieldCreated` for each new field. One call reaches at most as many pages as the engine takes (2,000 by default): more is rejected with `invalid-input`, `details.limit` is `'pages'`, and nothing is made. Against a server older than the verb it rejects with `unsupported`.

`canRepeat()` is false for a checkbox or radio group whose values a list in the field names (`/Opt`): it takes no new widget. `repeat(ref, { pages, as: 'fields' })` still gives each page a group of its own.

The form's mirror now drops the row of a widget whose adding was undone: after an undo of `addWidget()`, or of a repeat, `getWidget()` no longer answers the widget that went.
