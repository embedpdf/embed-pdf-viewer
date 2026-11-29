---
'@cloudpdf/server': minor
---

The change op `forms.setButtonImage` puts a push button's image in (its `image` part) or takes it out (`null`), and a widget's `layout` is read and written. The op `forms.addWidget` gives a push button's new widget the field's image. A push button reads `takesImage`, whether it is an image field, and a create and an update write it (`POST` and `PATCH` of a field, and the ops `forms.create` and `forms.update`): the server writes Acrobat's import-icon script on each widget's press with `doc.forms.modify` alone, and `forms.addWidget` gives an image field's new widget the script. The change analysis counts a push button's image as filling in, as Acrobat does. A mark in a signature field is stored once however many fields show it. The `form` and `formExport` engine values are raised: their answers carry `hasImage`, `takesImage`, `layout`, and a push button's image in a bundle.
