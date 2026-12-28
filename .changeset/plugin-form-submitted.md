---
'@embedpdf/plugin-form': minor
---

A new event, `onSubmitted`, gives you the answers when the user submits the form, with a button or a script in the PDF: `{ entries, url, method, format }`. It needs the actions plugin. The viewer sends nothing by itself, and `url` is an address whoever made the PDF wrote: check it before you send the answers there.

```ts
form.onSubmitted(({ entries }) => sendAnswers(entries));
```

By default it fires only for what the user did. When a script changes a field or moves the cursor by itself, as a page shows or a pointer passes, the scripts that follow can't submit the form, print it or move the document's opening page anymore.
