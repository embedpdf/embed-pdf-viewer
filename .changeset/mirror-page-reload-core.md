---
'@embedpdf/core': patch
---

A mirror's page reload no longer undoes a change that was confirmed while it ran: an annotation deleted, restored by an undo and deleted again by a quick redo stays deleted on screen. A page reload (`reload({ pages })`, read through `loadPages`) wrote the pages as the engine held them when it made the read, over events that had been folded since. Now the events that arrive while a page reload runs are folded again over the pages it read. A mirror also runs one read at a time, a full load or a page reload, so a read never lands after one that started later: the pages requested while a read runs are read after it, together, and a change that made several page reloads stays in `view()` until the last one lands. A failed page reload is reported and followed by a full load, instead of leaving the mirror in `error` with the change it kept drawn over everything that came after; the status is `error` only when that full load fails too.
