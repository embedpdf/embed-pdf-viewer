-- Keep active sessions by reinterpreting the same 32 bits as a signed integer.
ALTER TABLE pdf_password_sessions
  ALTER COLUMN pdf_permissions_bits TYPE INTEGER
  USING pdf_permissions_bits::bit(32)::integer;
