---
'@embedpdf/core-annotation': minor
---

A small box shows its four corner handles only, outside its corners, and is moved by its inside. `ChromeGeometry` has an optional `handleSize` and `chrome()` takes the same size as an optional sixth argument: with it, a box with a side shorter than six handles (a checkbox, a one-line text field, any box on a zoomed-out page) gets four corner handles, each half a handle outside its corner, where eight on its outline covered it and took every press. `hitTest()` gives the inside of such a box to the box, so a drag there moves it, and gives a handle a press on it or outward from it. A handle that would leave the page stays on it. The box around a multi-selection follows the same rule, and the layout follows a box while it is resized, with the handle being dragged always drawn. Without a handle size, as from a `ChromeGeometry` built for 3.4 or a `chrome()` call with five arguments, every box keeps all eight handles on its outline.

`geomHandleLayout(shape, handleSize, page?)` gives that layout as a `HandleLayout` (`small`, and a `HandleSpread` saying how far the handles stand out from each side). `geomHandles(shape, layout?)` and a `ShapeFamily`'s `handles(shape, layout?)` take it, and a family may answer the new optional `handleLayout()` for its own boxes.

A handle drag moves a box's corner or side, or a line's or polygon's point, as far as the pointer has travelled since the press: the `handle` and `group` drafts carry the press as an optional `start`. It went to the pointer, so a press beside a handle made the box jump by up to the grab size. Where the grab zones of two handles meet, `hitTest()` takes the nearer handle; it took the first in the list.
