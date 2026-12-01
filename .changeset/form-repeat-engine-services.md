---
'@embedpdf/engine-services': minor
---

The engine applies the new change op `forms.repeat`: a form field shown at the same place on more pages, in one pass. The form is read once, every copy is written, and the field is read back once, so the work grows with the number of pages and not with its square. Its undo and its redo are one step each, as quick as the repeat: as boxes the new widgets leave their pages and the field's dictionary goes back, and only that dictionary is kept for the undo; as fields the new fields are deleted together, with the form read once. On the local engine 2,000 pages take about 0.3 s to add as boxes and 0.1 s to undo, and about 3 s each way as fields.

- `FormMutator.addWidgets()` adds several widgets to a field as one write, and `addWidget()` is that with one widget. `FormMutator.deleteFields()` deletes several fields as one write.
- A widget added to a checked checkbox now shows checked, and so does a button added to a radio group with `radiosInUnison` whose value is on. Before, a new checkbox or radio widget always started off, whatever the field held.
- A copy of fields (`forms.copy`) and a design import no longer read each new field back as they make it: the fields are read once at the end. Copying 400 fields took about 1.1 s on the local engine and takes about 0.2 s.
- **Undoing `addWidget()`** is now that same one step. Each new widget leaves its field's own list of widgets and its page's list of annotations, wherever the file keeps them: a field whose `/Kids` is an object of its own kept a reference to the deleted widget in the saved file, and a page whose `/Annots` is one kept the widget on the page, out of its field. A field stored as one object with its widget goes back where its split widget stands now, so a reorder since stays. Its redo answers `forms.addWidget` (it answered `forms.removeWidget`). It captures the field's dictionary only, not every widget the field has.
- **`addWidget()` refuses a checkbox or radio group whose values a list in the field names** (`/Opt`) with `InvalidArg`: the new widget read back `Yes` and never went on with its value.
- **An undo leaves what someone changed since:** a create's, a copy's, an import's or a repeat's field whose widget was moved or restyled since stays, and so does an `addWidget()` or repeat whose new widget was.
- **A deleted field's undo, and a repeat's redo,** leave out a field whose name another field now sits under or above (`billing` beside `billing.name`); they checked the exact name only.
