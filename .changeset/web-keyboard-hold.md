---
'@embedpdf/web': minor
---

`attachKeyboardHold(root)` brings up the on-screen keyboard of an iPhone or iPad for a field that isn't on the screen yet, such as one in a panel that's still opening. Safari shows its keyboard only for a field that takes the cursor during the press itself, so call `hold()` in the press, and put the cursor in the field with `putCursorIn()` once it's there. Text boxes on the page and `createSurfaceFocusFollower` do the second part already.

It works in a viewer that's part of a website, in a frame too, and what's typed before the cursor is in the field goes along to it. A page in a frame isn't told that the keyboard is up, so `putCursorIn()` passes your function `scroll: true` there: focus the field without `preventScroll`, and Safari brings it into view.
