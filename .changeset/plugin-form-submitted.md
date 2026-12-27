---
'@embedpdf/plugin-form': minor
---

A new event, `onSubmitted`, gives you the answers when the user submits the form, with a button or a script in the PDF: `{ entries, url, method, format }`. It needs the actions plugin. The viewer sends nothing by itself, and `url` is an address whoever made the PDF wrote: check it before you send the answers there.

```ts
form.onSubmitted(({ entries }) => sendAnswers(entries));
```
