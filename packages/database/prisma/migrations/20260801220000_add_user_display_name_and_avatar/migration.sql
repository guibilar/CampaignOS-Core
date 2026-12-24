-- Added NOT NULL in one pass: a nullable column would push a `?? email`
-- fallback into every component that renders a user, which is exactly the
-- email exposure the display name exists to remove.
ALTER TABLE "User" ADD COLUMN "displayName" TEXT;

-- Backfilled from the email's local part, matching User.displayNameFromEmail
-- so pre- and post-migration accounts read alike.
--
-- The guards around split_part are not paranoia. NOT NULL is a weaker
-- constraint than the domain's: User.normalizeDisplayName also rejects
-- blanks and anything over 60 characters, and it runs on every rehydrate.
-- A row that satisfies the column but violates those rules would load as a
-- hard error, locking that account out of the product entirely — so the
-- backfill has to satisfy the *domain* rule, not just the column.
--
-- Two cases produce such a row, and the email column is plain TEXT with no
-- database-level format check:
--   * an empty local part ("@example.com") yields '';
--   * a local part longer than 60 characters yields an over-long name.
--     RFC 5321 permits 64, and normalizeEmail only caps the whole address
--     at 255, so this is well within what an account may legitimately hold.
--
-- Fallback is 'user-' + the id prefix rather than a constant: it stays
-- non-empty, is short enough to pass, and identifies which row it came from
-- if anyone has to go looking. Display names are deliberately non-unique,
-- so collisions here are harmless.
UPDATE "User"
SET "displayName" = COALESCE(
  NULLIF(LEFT(BTRIM(split_part("email", '@', 1)), 60), ''),
  'user-' || LEFT("id", 8)
);

ALTER TABLE "User" ALTER COLUMN "displayName" SET NOT NULL;

ALTER TABLE "User" ADD COLUMN "avatarUrl" TEXT;
