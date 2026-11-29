---
'@embedpdf/engine': minor
---

A form field holds a placeholder: the text its author wants shown while the field is empty, such as an example of what to type. `doc.forms.create()` and `doc.forms.update()` take `placeholder`, every read returns `field.placeholder`, and it stays with the field through a save, an undo, a copy and an import.

```ts
const { field } = await doc.forms.create({
  kind: 'text',
  name: 'iban',
  placeholder: 'NL12 ABCD 0123 4567 89',
  widgets,
});
field.placeholder; // 'NL12 ABCD 0123 4567 89'
await doc.forms.update(field.ref, { placeholder: null }); // none
```

It is the author's text and never the field's value: a fill leaves it alone, and it is kept in the field's own private entry, not in the tooltip or the default value. It takes 1 to 256 characters in any language, with no white space at its start or end; anything else fails with `InvalidArg`. Every kind of field holds one, and setting it takes `doc.forms.modify`. The engine reads nothing into it: what shows it is up to your app, or to the viewer.
