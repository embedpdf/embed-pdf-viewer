---
'@embedpdf/engine-core': minor
---

`doc.forms.repeat(ref, { pages, as })` shows a form field at the same place on more pages, as one change: on every page (`pages: 'all'`) or on the pages named. It is the new change op `forms.repeat` (`field`, `pages`, `as`, `objectNumbers`), so it works on the local and the cloud engine, goes in a change with other ops, and one undo takes all of it away.

- **What a page gets** follows from what the field holds, unless `as` says: one more widget of the field (`'boxes'`) for a field with a value, a new field (`'fields'`) for an image field. A signature field is refused with `InvalidArg`.
- **What is repeated** is every widget the field has on the page of its first one. The place is measured from the top-left corner of the page as it is shown, so a copy on a page shown turned stands where a reader sees the original and reads the same way, and a copy that would stand past the edge of a smaller page is moved in.
- **As boxes** a page the field already shows on is left as it is, and a radio group gets `radiosInUnison` in the same op. **As fields** each page but the field's own gets a field named as a copy is (`initials_2`), with no value.
- **It resolves** `FormRepeatResult`: `as`, `fields` (the field as it is now, or the new fields), `widgets` (the new widgets' rows), `dropped` and `meta`. Its result item has the same members, and an undo of a repeat answers the same item with `undone: true`.
- **Events.** As boxes one `forms.widgetAdded` for the field, with every new widget's row; as fields one `forms.created` per field. An undo is one item too, with `undone: true`: as boxes it fires one `forms.widgetRemoved`, whose `meta.changedWidgets` names the widgets that went, and as fields one `forms.deleted` per field, its item's `fields` holding the fields that went.
- **Limits.** A repeat reaches at most `BundleLimits.pages` pages and makes at most `BundleLimits.items` widgets and fields; more is refused with `PayloadTooLarge` before anything is written.
- **Versions.** `forms.repeat` arrived in 3.5 (`CHANGE_KIND_SINCE`): a client holds it back from an older server, and a server sends an older client `full-refresh` in its place.

The rule is one pure function, which the engine applies and a viewer can use: `planFormRepeats` (with `formRepeatPlaceOf`, `formRepeatRefusalOf`, `formRepeatDefaultOf` and the types `FormRepeatAs`, `FormRepeatOptions`, `FormRepeatPage`, `FormRepeatPlan`, `PlannedRepeatWidget`), and `planFormRepeat` in `@embedpdf/engine-core/validation`, which also checks each new field against the create schema. `addedWidgetChecked` says whether a widget added to a checkbox or a radio group shows checked.

`runFormRepeatConformance` in `@embedpdf/engine-core/conformance` checks all of it on any engine. Its fixture is `REPEAT_PAGES_PDF`, four pages with one shown turned and one smaller, and its options are `FormRepeatConformanceOptions`.

A checkbox or radio group whose values a list in the field names (`/Opt`) is repeated as fields only: as boxes it is refused with `InvalidArg`, since a new widget has no entry in the list (`valuesNamedByList`). `planFormRepeats` takes `limits` (`FormRepeatLimits`) and refuses past them with `PayloadTooLarge` before it plans anything. `formRepeatScopeOf` says what a repeat would reach (`FormRepeatScope`: the pages that get something and how many widgets and fields it makes) without planning any of it, for a viewer to check a repeat before it sends it.
