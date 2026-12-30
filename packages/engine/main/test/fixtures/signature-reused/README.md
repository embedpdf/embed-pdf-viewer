# One signature in more than one field, judged by Acrobat

Eleven signed PDFs, every one opened and judged in Acrobat. `observations.json` holds Acrobat's
verdict for every signature in every file, with how the file was made. It was compiled from
Acrobat's own output and nothing in it was typed by hand.

`packages/core/signature/test/acrobat-reused-signature.test.ts` holds the engine to it.

- Acrobat Pro 26.003.22210 on macOS, Dec 30 2026, through Acrobat JavaScript:
  `signatureValidate()` and `signatureInfo()`.
- The test root was trusted for signed and certified documents.
- Every file starts from the same page with four signature fields: `buyer`, `initials`, `seller`
  and `sender`.
- The signatures are EmbedPDF's own. The updates without a signature were written by hand.

A signature signs the fields that hold it in the revision it seals:

| The buyer's signature                          | `buyer`     | The other field |
| :--------------------------------------------- | :---------- | :-------------- |
| Made for `buyer`, given to `initials` later    | **Invalid** | **Invalid**     |
| Made for `buyer`, given to a new field later   | **Invalid** | **Invalid**     |
| Made for `buyer`, copied to `initials` later   | **Invalid** | **Invalid**     |
| Set in `buyer` and `initials` before it signed | Valid       | Valid           |
| One in each field                              | Valid       | Valid           |
| One field with two widgets                     | Valid       |                 |

The signatures of the others stay valid in every one of them.

A later signature that is itself malformed (`buyer+range-too-short+sender.pdf`) is invalid, and the
signatures before it stay valid.

## Where the engine is stricter

In `certified-p2+reused-in-empty-field+seller.pdf` Acrobat keeps the sender's certification valid.
The engine judges every revision after a certification, not only the last one, so it reports the
certification as invalid too. The document is invalid either way.
