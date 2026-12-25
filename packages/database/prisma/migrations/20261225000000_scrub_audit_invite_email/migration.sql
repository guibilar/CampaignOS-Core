-- Admin invite audit entries used to carry the invitee's address in plain
-- JSON, while every other stored email is encrypted. The entry already names
-- the invite (targetId), so the address is dropped rather than encrypted.
UPDATE "AdminAuditLog"
SET "metadata" = NULLIF("metadata" - 'email', '{}'::jsonb)
WHERE "action" IN ('CREATE_ADMIN_INVITE', 'REVOKE_ADMIN_INVITE')
  AND jsonb_typeof("metadata") = 'object'
  AND "metadata" ? 'email';
