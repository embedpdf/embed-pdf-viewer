-- The engine returns an unsigned 32-bit mask. Preserve the bits of any
-- signed masks already stored in sessions, including /P = -4 (4294967292).
ALTER TABLE pdf_password_sessions
  ALTER COLUMN pdf_permissions_bits TYPE BIGINT
  USING pdf_permissions_bits::bit(32)::bigint;
