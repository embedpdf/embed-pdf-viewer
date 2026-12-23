---
'@embedpdf/web': minor
---

`attachKeyboardHold(root)` brings up the on-screen keyboard of an iPhone or iPad for a field that isn't on the screen yet, such as one in a panel that's still opening. Safari shows its keyboard only for a field that takes the cursor during the press itself, so call `hold()` in the press, and put the cursor in the field with `putCursorIn()` once it's there. Text boxes on the page and `createSurfaceFocusFollower` do the second part already.

It works in a viewer that's part of a website, in a frame too, and what's typed before the cursor is in the field goes along to it. `putCursorIn()` passes your function `scroll: true` when the keyboard comes up for the field: focus it without `preventScroll` then, and the browser brings it into view, also on a page that can't scroll. With the keyboard up already, the cursor moves on at once.

`windowSizeOf(document)` and `isKeyboardOver(height, visualViewport)` say how large the window is and whether the keyboard covers part of it. The menus of a page shown on its own use the first too, so on a website without a doctype they stay within the window. Before, the window counted as being as tall as the whole website there.
