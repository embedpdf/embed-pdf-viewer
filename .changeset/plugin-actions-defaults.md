---
'@embedpdf/plugin-actions': minor
---

The actions of a PDF work without a UI adapter: a website opens in a new tab, a script's message shows in the browser's alert, a script can go to a page, and the document's opening actions run once its first page shows. Before, all of it waited for `useActionsUiAdapter()`, or `withActionsUi()` in Angular.

- **Opening page fixed.** A PDF that opens on a page of its own went there at the user's first click, away from what they were looking at. It goes there as the document opens, and stays put when your app or the user already moved the view.
- **To turn one off,** give the viewer an `openUri` or an `alert` that does nothing, `() => {}`, or register `actionsPlugin({ openSequence: 'off' })`. `setUiAdapter(null)` turns off the new tabs, the messages and a script's page moves for one document.
- **A message shows only when the user did something.** One from a script that runs by itself, as a document or a page opens or before it's saved or printed, doesn't reach the browser's alert or your `alert`. An `alert` in a UI adapter still gets it.
- **A script that runs by itself no longer counts as the user.** When a page shows, a pointer passes over a field or the document opens, a script can change a field. The calculations that follow could then submit the form or print, as if the user had asked. The same goes for the scripts of a field the cursor goes into or leaves because another script moved it, and for the document's start-up scripts, which the user's first click or value starts. Those start-up scripts no longer move the view or the cursor either.
- **`triggers: { document: false }`** leaves out the document's opening actions too.
- **A kernel you create yourself** opens websites and shows messages with `platform: browserPlatform()` from `@embedpdf/web`.

`setUiAdapter()` is deprecated in favor of the viewer's `openUri` and `alert`, and `setSubmitHandler()` in favor of the form plugin's `onSubmitted`. Both work until 4.0.
