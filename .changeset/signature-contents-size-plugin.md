---
'@embedpdf/plugin-signature': minor
---

`sign()`, `finish()` and `prepareSignature()` take `contentsSizeBytes`: the room the file reserves for the signature, in bytes, from 256 to 4 MiB, as the engine's `prepare()` takes it. Left out, `sign()` and `finish()` work it out from the key as `sign()` of `@embedpdf/core-signature` does, and `prepareSignature()` reserves 8192, or 16384 with a timestamp authority, as before. A signature larger than its room is refused after the key signed, and a signature made for one room fits no other, so a signing service whose signatures may be larger, such as one that adds its own timestamp, can now be given room with a margin. The refusal's message names a room to ask for, which the plugin now takes.
