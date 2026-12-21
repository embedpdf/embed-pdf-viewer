<!-- Generated from docs/content/engine/forms/trust-lists.mdx by docs/content/scripts/readmes.mjs. Edit there, then run `pnpm readme:sync`. -->

# @embedpdf/core-trust-lists

Trusted lists for EmbedPDF's signature checks: the European Union's own lists and Adobe's, read and checked from the source, and a relay for a browser that can't fetch them.

## Trusted lists

Every member state of the European Union publishes a list of the trust services it supervises:
the certificate authorities that issue qualified certificates, the timestamp authorities, and
when each of them was granted that status. The European Commission publishes the list of those
lists. `@embedpdf/core-trust-lists` reads them, checks who signed each one, and answers
[`trust`](https://www.embedpdf.com/docs/engine/forms/signatures#whom-you-trust) with the services on them:

```ts
import { combineTrust, validateSignatures } from '@embedpdf/core-signature';
import { euTrustedLists } from '@embedpdf/core-trust-lists/eu';

const trust = combineTrust(own, euTrustedLists({ fetch: fetchTrustList }));

const [result] = await validateSignatures(doc, { trust });
result.trust; // 'trusted'
result.trustedThrough;
// { kind: 'eu-trusted-list', name: 'SK ID Solutions AS (EU trusted list, EE)',
//   country: 'EE', provider: 'SK ID Solutions AS', service: 'EID-SK 2016', … }
```

It reads the two lists Acrobat trusts as well, which Adobe publishes: see
[Adobe's lists](https://www.embedpdf.com/docs/engine/forms/trust-lists#adobes-lists).

Nothing is trusted until you add a list: the engine, the plugin and the viewer ship none. A list
is fetched while your app runs and never comes inside a release, because it changes on any day.
A release carries only the certificates allowed to sign the lists.

## Documentation

- [Trusted lists](https://www.embedpdf.com/docs/engine/forms/trust-lists): Trust the signers and timestamp authorities the European Union's member states supervise, and those Adobe lists for Acrobat, from the lists they publish, checked where they come from, kept fresh, and loaded only for what a signature needs.

## License

Apache-2.0
