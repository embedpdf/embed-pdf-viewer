---
'@embedpdf/engine': patch
---

The engine starts in a sandboxed frame (`<iframe sandbox="allow-scripts">`). It took its worker file for one the page may start, because the frame's address is still your site's, and every browser refused it. Now it starts both workers from `blob:` URLs there, so the page's policy needs `worker-src blob:`, and the WebAssembly, like your scripts, needs an `Access-Control-Allow-Origin` header.

In a frame written with `srcdoc` and no `sandbox`, the workers start from their files, so `worker-src 'self'` is enough.

`worker: 'inline'` and `encoderWorker: 'inline'` work in a sandboxed frame in Chrome and Edge too. If you start the engine's worker source yourself for this, you can remove that.
