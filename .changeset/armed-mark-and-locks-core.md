---
'@embedpdf/core': minor
---

`AssignedField`, what `ctx.allowsField()` and `ctx.assertAllowedField()` take, has the field's `name`. The engine finds a signed signature's lock on a field by that name, so a plugin passes the whole field: a field a signature locked is then refused, whatever the session's permissions. A caller that passes `{ groupId }` or `{ groupId, assignment }` alone is answered by the permissions, as before.
