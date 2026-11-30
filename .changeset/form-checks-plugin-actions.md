---
'@embedpdf/plugin-actions': minor
---

A plugin can ask for a scratch script realm of the open document: `createScratchScriptRealm()` on the host contract (`@embedpdf/plugin-actions/contract/host`).

It is a realm with the policy, environment and name-tree scripts of the document's own, and a sandbox of its own, so nothing a script does in it reaches the document's realm. The caller owns its lifetime and destroys it. It is there only when JavaScript is on, like `scriptRealm`. The form plugin runs `validateValues()` in one, so a check of a form leaves the form's scripts as they were.
