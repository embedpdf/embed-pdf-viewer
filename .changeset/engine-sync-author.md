---
'@embedpdf/engine': minor
---

Use `doc.sync.apply(change, { author })` to check a remote writer’s permissions and stamp accepted annotation edits with the identity your app supplies. Both checked and trusted imports require `doc.annotate.modify` and `doc.annotate.import` on the receiving handle. Omit `author` for a trusted restore. An explicit `undefined` author is rejected. To limit a reviewer to their own edits, add `annotations:create:self`, `annotations:update:self` and `annotations:delete:self` to the receiving handle’s scope.

For peers that can receive changes out of order, open with `annotationNamePrefix` and pass the same prefix as `author.namePrefix` when applying that writer’s changes. Give each author a distinct prefix that is never the start of another author’s prefix.

Creating a popup that opens or closes a note now sends both records in the same sync change. This requires permission to edit the note. Linking a popup without changing the open flag sends only the popup.

After a peer undoes an edit, a difference in `modifiedBy` alone no longer blocks undoing the creation or redoing a deletion. A remaining edit or reply still protects the annotation.
