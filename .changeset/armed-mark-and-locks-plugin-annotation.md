---
'@embedpdf/plugin-annotation': minor
---

An armed stamp's preview in a box says what it sits in. `hoverGhostIn({ page, box, rot, into })` takes the address of what a click puts the stamp into (the signature plugin's mark into a form field's box), and `getImageGhost(page).into` gives it, so the plugin that draws that box can leave out what the stamp will cover. `ImageGhost` and `ImageGhostPlace` gain the optional `into`; a preview at the pointer has none.

Escape puts an armed stamp away. `createAnnotationCommands()` has a second command, `annotation:disarm-stamp` (label `commands.annotation.disarmStamp`, "Cancel stamp"), with the shortcut `Escape`. It is enabled only while a stamp is armed and calls `stamps.disarm()`, so the tool goes back to the one from before the arm, as it does when a signature mark goes into a field. Each framework's `annotationCommands` and `standardCommands` carry it: an app that uses one of them with the command shortcuts gets the key, and takes it from the page only while a stamp is armed.
