---
'@embedpdf/plugin-annotation': minor
---

An armed stamp's preview in a box says what it sits in. `hoverGhostIn({ page, box, rot, into })` takes the address of what a click puts the stamp into (the signature plugin's mark into a form field's box), and `getImageGhost(page).into` gives it, so the plugin that draws that box can leave out what the stamp will cover. `ImageGhost` and `ImageGhostPlace` gain the optional `into`; a preview at the pointer has none.
