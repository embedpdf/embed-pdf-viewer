---
'@embedpdf/engine-core': minor
---

`fieldHoldsValue(facts)` is the one rule for whether a form field holds a value, with `fieldValueFactsOf(field)` and the type `FieldValueFacts`: text that isn't empty (a text field, a dropdown), a checkbox or a radio button that is on, a selected option (a list), a picture (a push button). A signature field holds none, signed or with a mark drawn in it.

- **The rule reads a kind and one fact,** so the engine answers it from its own reads and a viewer from a field it has read: `fieldHoldsValue(fieldValueFactsOf(field))`. A radio group is judged by its buttons, not by the value it exports.
- **The engine's default lock asks it.** A signing with no lock of its own locks the fields anyone fills in that hold a value, as it did: the answer for every kind is the one it was.
- **Conformance.** `runSigningFlowConformance()` holds an engine to signing as a person's last step: a mark drawn into a signature field seals and locks nothing, a signing with no `appearance` keeps the mark the field shows (and shows nothing for a field that holds none), what was written before the signing is inside the signed revision, the signature locks its signer's group and leaves the next signer's fields open, once a signing is prepared the form reads as it will be sealed and takes no change until the signing is completed or cancelled, and after the next signer finished the same way the changes since the first signature are permitted. It also pins the rule kind by kind against what the default lock locks. It is exported from `@embedpdf/engine-core/conformance` with `SigningFlowConformanceOptions` and `SigningFlowSigning`.

No engine behavior changed.
