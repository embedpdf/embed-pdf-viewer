---
'@cloudpdf/server': minor
---

`POST …/changes` takes the new op `forms.repeat`: a form field shown at the same place on every page (`pages: 'all'`) or on the pages named, as one more widget of the field or as a new field on each page. It is one op whatever the number of pages, so the limit of 512 ops in a change plays no part. It needs `doc.forms.modify`, and `doc.forms.script` to keep scripts, submits and links. A field the form doesn't have, or a page the document doesn't, refuses the change with `NotFound`, and a signature field with `InvalidArg`. A repeat stays within the server's `bundleLimits`: more pages than `pages`, or more widgets and fields than `items`, refuses its change with `PayloadTooLarge`. On the event stream, a client that says a version before 3.5 gets `full-refresh` in place of a change with this op.
