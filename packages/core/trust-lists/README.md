<!-- Generated from docs/content/engine/forms/trust-lists.mdx by docs/content/scripts/readmes.mjs. Edit there, then run `pnpm readme:sync`. -->

# @embedpdf/core-trust-lists

Trusted lists for EmbedPDF's signature checks: the European Union's own lists and Adobe's, read and checked from the source, and a relay for a browser that can't fetch them.

## Trusted lists

Use `@embedpdf/core-trust-lists` to check signers and timestamp authorities against the
European Union's trusted lists or [Adobe's lists](https://www.embedpdf.com/docs/engine/forms/trust-lists#adobes-lists). This is opt-in. The viewer and engine make no list requests
until you configure a trust source.

```sh
npm install @embedpdf/core-trust-lists @embedpdf/core-signature
```

In a browser, point `fetch` at [a route on your server](https://www.embedpdf.com/docs/engine/forms/trust-lists#fetch-the-lists). Create the trust
source once and reuse it across documents so it can keep verified lists between checks.

```ts
import { validateSignatures } from '@embedpdf/core-signature';
import { euTrustedLists } from '@embedpdf/core-trust-lists/eu';

async function fetchTrustList(list: string): Promise<Uint8Array> {
  const response = await fetch(`/api/trust-list/${list}`);
  if (!response.ok) throw new Error(`${list}: ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

const trust = euTrustedLists({ fetch: fetchTrustList });
for (const result of await validateSignatures(doc, { trust })) {
  console.log(result.trust, result.trustedThrough, result.trustGaps);
}
```

To keep your own certificates as well, pass [`combineTrust(own, trust)`](https://www.embedpdf.com/docs/engine/forms/signatures#several-sources)
from `@embedpdf/core-signature`. You can also [check the lists on your server](https://www.embedpdf.com/docs/engine/forms/trust-lists#checked-on-your-server)
and send the browser a snapshot.

## Documentation

- [Trusted lists](https://www.embedpdf.com/docs/engine/forms/trust-lists): Use EU or Adobe trust lists to check PDF signatures and handle unavailable or expired lists.

## License

Apache-2.0
