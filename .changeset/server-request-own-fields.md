---
'@cloudpdf/server': patch
---

A render or appearance request whose query holds a `__proto__`, `constructor` or `prototype` key now answers `400 InvalidArg`, as does a query with conflicting paths, which used to answer `500`. The server reads `apiAuth` and the request's other facts only from the request itself, and the engine host child's environment takes no key from `Object.prototype`.
