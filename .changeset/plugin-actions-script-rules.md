---
'@embedpdf/plugin-actions': minor
---

A PDF's scripts follow the `policy` setting, like its buttons and links. When a script prints, submits the form, shows a message or goes to a page, the rule for that decides. Before, a script the user started could print, go to a page or move the cursor when the rule said no, and one that ran by itself could never print.

- **A new rule, `alert`,** decides when a script's message shows. By default it shows when the user did something, and `onDiagnosticReported` reports one that is left out.
- **To hear of a print that is left out,** set its rule to `'report'`. `onScriptDiagnosticReported` no longer says it.
- **To let a PDF print itself and show messages as it opens,** as Acrobat does, register `actionsPlugin({ policy: { print: { lifecycle: 'allow' }, alert: { lifecycle: 'allow' } } })`.
- **A document's start-up scripts run as it opens,** once its first page shows. Before, they waited for the user's first click or value, so a field they fill in stayed empty until then. They run only with JavaScript on. One that fills in a field gives the document unsaved changes as it opens. To leave them out, set `policy: { javascript: { lifecycle: 'block' } }` or `openSequence: 'off'`: other scripts can still use the functions they define.
- **What a start-up script changes happens once.** Before, it happened again after a script that was stopped for running too long, and could overwrite what the user had filled in since.
- **`this.pageNum` is the page that shows.** Before, the script of a button, a link or a page always read the first page, so a "next page" button never got past the second one. A script finds the annotations of that page with `getAnnot()`, beside those of its own page. The page a button is on is `event.target.page`.
- **The result of an action lists what its script was stopped from doing,** as `onDiagnosticReported` reports it. The result of the opening says whether the start-up scripts ran.
- **`'allow'` works for every rule,** and is now the default where `'adapter'` was. `'adapter'` means the same and goes in 4.0.

A UI adapter still gets every request of a script and decides for itself.
