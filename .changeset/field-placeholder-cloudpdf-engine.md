---
'@cloudpdf/engine': minor
---

A form field's `placeholder` is the text its author wants shown while the field is empty. `doc.forms.create()`, `doc.forms.update()` and the `forms.create` and `forms.update` ops of `doc.apply()` take it, and every read returns `field.placeholder`, in an exported bundle too.

A server older than 3.5 keeps no placeholder, so one is never sent to it: a create, an update or a change that names `placeholder` (`null` too, and in what an op expects) fails with `NotImplemented` before anything goes out, and `details.needs` and `details.serverVersion` say which side to update. So does an import (`doc.forms.import()`) of a bundle with a field that holds one, which an older server would make without it. Reading works against an older server: each field reads `placeholder: null`.
