-- A single global row must cover every tenant until the last block ends.
LOCK TABLE revoked_jtis IN ACCESS EXCLUSIVE MODE;

CREATE TABLE revoked_jtis_prev (
  jti        TEXT PRIMARY KEY,
  tenant_id  TEXT,
  reason     TEXT,
  revoked_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL
);

WITH ranked AS (
  SELECT *, COUNT(*) OVER (PARTITION BY jti) AS owners,
    ROW_NUMBER() OVER (PARTITION BY jti ORDER BY expires_at DESC, revoked_at DESC, tenant_id) AS position
  FROM revoked_jtis
)
INSERT INTO revoked_jtis_prev (jti, tenant_id, reason, revoked_at, expires_at)
SELECT jti, CASE WHEN owners = 1 THEN NULLIF(tenant_id, '') END, reason, revoked_at, expires_at
FROM ranked WHERE position = 1;

DROP TABLE revoked_jtis;
ALTER TABLE revoked_jtis_prev RENAME TO revoked_jtis;
CREATE INDEX idx_revoked_jtis_expires_at ON revoked_jtis(expires_at);
