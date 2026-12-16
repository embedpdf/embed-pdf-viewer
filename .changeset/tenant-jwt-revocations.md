---
'@cloudpdf/server': patch
---

Scope JWT revocations and live stream closures to the token's tenant. The server
rejects past expiry times and preserves the longest expiry on repeated revocations.

Stop older replicas before applying migration 055 with `cloudpdf-server migrate up`,
then start the updated server. Direct guard callers must pass
`isRevoked(jti, tenantId)`. Custom realtime buses now carry
`{ tenantId, jti, expiresAt }` on revocation.
