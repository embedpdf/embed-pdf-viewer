---
'@embedpdf/viewer-chrome': patch
---

The standard stamps and your own stamp libraries (`plugins.stamp.libraries`) load when the browser refuses the page its storage: for a person who blocks site data or cookies, and in a sandboxed frame. The stamps panel said the built-in stamps could not be loaded, and your own libraries never came in. Stamps and signatures people make there last until the page closes.

A read of the stored libraries that fails once is tried again when the stamps or signatures panel opens and before anything is saved, so the stored ones still come in. A new "My stamps" library could replace the stored one.
