-- The empty tenant is reserved for existing system revocations with no
-- recorded owner. No authenticated tenant can write into that namespace.
LOCK TABLE revoked_jtis IN ACCESS EXCLUSIVE MODE;

CREATE TABLE revoked_jtis_next (
  jti        TEXT NOT NULL,
  tenant_id  TEXT NOT NULL,
  reason     TEXT,
  revoked_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  PRIMARY KEY (tenant_id, jti)
);

-- A shared jti can represent multiple revocations. Recover each tenant's
-- longest recorded block from the audit trail for ids still on the denylist.
WITH candidates AS (
  SELECT jti, COALESCE(tenant_id, '') AS tenant_id, reason, revoked_at, expires_at
  FROM revoked_jtis
  UNION ALL
  SELECT e.jti, e.tenant_id, e.reason, e.created_at, e.expires_at
  FROM security_events e JOIN revoked_jtis r ON r.jti = e.jti
  WHERE e.kind = 'token.revoked' AND e.expires_at IS NOT NULL
), ranked AS (
  SELECT *, ROW_NUMBER() OVER (
    PARTITION BY tenant_id, jti ORDER BY expires_at DESC, revoked_at DESC
  ) AS position
  FROM candidates
)
INSERT INTO revoked_jtis_next (jti, tenant_id, reason, revoked_at, expires_at)
SELECT jti, tenant_id, reason, revoked_at, expires_at FROM ranked WHERE position = 1;

DROP TABLE revoked_jtis;
ALTER TABLE revoked_jtis_next RENAME TO revoked_jtis;
CREATE INDEX idx_revoked_jtis_expires_at ON revoked_jtis(expires_at);
