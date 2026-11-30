---
'@embedpdf/plugin-annotation': minor
---

A selected box that is small on screen shows four corner handles outside its corners and moves when its inside is dragged. With eight handles on its outline, a checkbox or radio button in the form builder was covered by its own handles, and every press on it resized it. A box with a side under six times `chrome.handles.size` (48 px by default, measured on screen, so zooming in brings the side handles back) now shows its corner handles only, each just outside its corner. Its outline stays on its own edge, a drag of its inside moves it, and its handles are grabbed on themselves and outward, with a mouse and with a finger alike. `listChromeNodes()` lists those four `handle` nodes at their places, so a custom handle component draws them there unchanged. The box around several selected annotations follows the same rule, the layout follows a box while it is resized, and a box with both sides of 48 px or more looks as it did.

A handle moves as far as the pointer travels from the press: a press beside a handle no longer makes a box's corner or a line's end jump to the pointer. Where the grab zones of two handles meet, the nearer one is taken.
