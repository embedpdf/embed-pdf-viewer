---
'@embedpdf/engine': minor
---

Use `doc.sync.apply(change, { author })` to check a remote writer’s permissions and stamp accepted annotation edits with the identity your app supplies. Both checked and trusted imports require `doc.annotate.modify` and `doc.annotate.import` on the receiving handle. Omit `author` for a trusted restore. An explicit `undefined` author is rejected.

For peers that can receive changes out of order, open with `annotationNamePrefix` and pass the same prefix as `author.namePrefix` when applying that writer’s changes. Give each author a distinct prefix that is never the start of another author’s prefix.
