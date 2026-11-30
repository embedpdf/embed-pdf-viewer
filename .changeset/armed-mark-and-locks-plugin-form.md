---
'@embedpdf/plugin-form': minor
---

A box says who fills its field in. Each entry of `listWidgets()` has `assignment` beside `groupId`: `{ kind: 'group', groupId }`, `{ kind: 'anyone' }` or `{ kind: 'unassigned' }`, as its field has it. `groupId` alone is `null` for the last two.

A box shows no placeholder while an armed stamp's preview sits in it: `placeholder` is `null` for the box the annotation plugin's `getImageGhost(page).into` names, the field's own placeholder and its purpose's label alike, and comes back when the preview leaves. Before, "Signature" or "Initials" showed through a signature mark's preview. The layers draw what the box says, so nothing changes in them.

A field a signed signature locked is nobody's to fill in: `canFill(ref)` is `false` for it, its box is `disabled`, not `yours` and has `canFill: false`, `validate()` leaves it out and a write to it rejects `permission-denied`, also when the lock leaves the field's read-only flag off, and right after a signing in the same session. The engine finds the lock by the field's name, and the plugin hands it the whole field.
