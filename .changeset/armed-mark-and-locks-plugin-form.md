---
'@embedpdf/plugin-form': minor
---

A box says who fills its field in. Each entry of `listWidgets()` has `assignment` beside `groupId`: `{ kind: 'group', groupId }`, `{ kind: 'anyone' }` or `{ kind: 'unassigned' }`, as its field has it. `groupId` alone is `null` for the last two.
