import { fileURLToPath } from "node:url";
import crypto from "node:crypto";

try {
  process.loadEnvFile(fileURLToPath(new URL("./.env", import.meta.url)));
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
    throw error;
  }
}

// Fall back to throwaway values for the secrets config/env.ts requires, so
// the suite runs without a local .env. DATABASE_URL is deliberately left
// alone — integration tests need a real Postgres and should fail loudly
// without one, not silently point at a fake connection string.
// Long enough to clear the 32-character floor config/env.ts enforces on
// JWT_SECRET — a throwaway that is obviously a throwaway, not a plausible key.
process.env.JWT_SECRET ??= "test-jwt-secret-not-for-real-use-0123456789";
process.env.RESEND_API_KEY ??= "test-resend-api-key";
process.env.WEB_ORIGIN ??= "http://localhost:5173";
// Required by packages/database's emailCrypto.ts, which every User/
// AdminInvite/EmailChangeRequest mapper call goes through. Freshly generated
// per run, same reasoning as packages/database/vitest.setup.ts.
process.env.EMAIL_ENCRYPTION_KEY ??= crypto.randomBytes(32).toString("base64");
process.env.EMAIL_HASH_KEY ??= crypto.randomBytes(32).toString("base64");
