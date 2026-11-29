---
'@embedpdf/plugin-form': minor
---

Signing tools: a second family of built-in field tools, `signer-…`, for preparing a document for signing, beside the form tools, `form-…`.

- A signing tool places a field with no border and no background of its own (`color: null` and `interiorColor: null` in the tool's `defaults`), and required. The PDF draws nothing for an empty one, so nothing prints; the viewer shows it by its paint: its tint, else an edge in `fields.border`, and what it is for.
- The seven: `signer-signature` (the signature field `form-signature` places), `signer-initials` (an image field), `signer-date-signed` (a read-only date field, and the one that isn't required: nobody types the day of signing), `signer-name`, `signer-email`, `signer-organization` and `signer-organization-title` (text fields). Each is `signer-` and the purpose its field has.
- The form tools keep their look and stay not required: a box with a border and a background. They are `form-text`, `form-checkbox`, `form-radio`, `form-combobox`, `form-listbox`, `form-button`, `form-signature` and the new `form-image`.
- Both families are there from the start. `FORM_TOOLS` and the tools the annotation plugin lists have eight entries more than in 3.4, the seven signing tools and `form-image`, so a palette drawn from either shows eight more tools.
