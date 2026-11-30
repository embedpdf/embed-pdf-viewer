---
'@embedpdf/plugin-annotation': minor
---

A tool with fixed stamp bytes (`source: { kind: 'bytes', source }`) shows its ghost: the stamp's image, see-through, in the box a click places it in, as an armed stamp does. Before, such a tool showed no ghost at all, whatever its `ghost` setting. The bytes are read once, at the first hover or click, and bytes that aren't a picture are reported once instead of at every click.

A stamp places the bytes it was sized and previewed from. A click with a tool's fixed bytes or an armed stamp, and `stamps.place()`, send the engine a copy taken when the bytes were read, so a caller that reuses its buffer afterwards no longer gets the new picture in the old picture's box.

`ImageGhost` gains `preview`, which renders the ghost's image at a device pixel width: the same function while the ghost shows the same stamp. Each call returns bytes of its own, which the caller may keep or transfer to a worker; before, every request for a stamp's preview shared one buffer, so a transfer left later requests with no bytes. `getImageGhost(page)` covers a tool's fixed bytes as well as the armed stamp. `renderArmedStampPreview()` on the host lens is deprecated in favour of `getImageGhost(page)?.preview`.
