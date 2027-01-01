---
'@embedpdf/engine-core': patch
---

`analyze()` and `validateSignatures()` judge more changes made after a signature the way Acrobat does: a signature given to another field, a form that moved or changed, and a new field in a list that is an object of its own (`SIGNATURE_POLICY_VERSION` 10).

- **A signature in another field.** When an update sets a signature, or a copy of it, as the value of another signature field, both fields read `forbidden`. They read as validly signed. Signatures made after that change keep their own verdict, and one signature that was in two fields when it was made stays valid for both.
- **A form that moved.** A form that an update keeps in another object is compared with the one it replaces, and reads `unchanged` when it says the same, or `permitted` when a field is filled in or signed in the same change. It read `forbidden` in most cases. A form that moved between the document catalog and an object reads `forbidden`, and so does one that lost a field or gained anything a later change may not add. They read `permitted` in some cases.
- **How a form draws its fields.** A change of the form's default appearance (`/DA`), text alignment (`/Q`) or `/NeedAppearances` reads `forbidden`. It read `permitted`. Taking `/NeedAppearances true` away is allowed. A font of its default resources (`/DR`) may change with the form, also when they are an object of their own; that read `forbidden`.
- **A list of fields in an object of its own.** A document timestamp or another signature in a new field reads `permitted` when the form's `/Fields` list is an object of its own, as it does for a list inside the form, also when validation data follows it. It read `forbidden`. The list may only grow, at its end.
- **After a timestamp other software made.** Such a timestamp can give the page a copy of its resources, or declare an extension. The signatures before it now stay `permitted` when validation data in a new store, another timestamp or a metadata change follows it, and also when a comment follows one that declares an extension. Most of these read `forbidden`.
- **Names in a file.** A changed entry counts as a change whatever its name is. With some unusual names it was missed, and the change could read `permitted`.
