---
'@embedpdf/web': patch
---

Your own `openUri` handler gets only addresses that are safe to open: `http`, `https`, `mailto` and `tel`, as when the viewer opens a link itself. A PDF can carry any address, and a handler that navigated the page to a `javascript:` one ran the PDF's script in your app. This goes for the handler you give `useActionsUiAdapter()`, or `withActionsUi()` in Angular.

One that starts with `www.` or `//` arrives with `https` in front, and one relative to the document, such as `/account`, doesn't arrive. If your handler opened addresses of your own, such as `acme:invoice/42`, read them from the actions plugin's `onExecuted` event (`executed$` in Angular): its `tree` has the address.
