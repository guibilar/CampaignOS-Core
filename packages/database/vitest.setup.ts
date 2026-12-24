import crypto from "node:crypto";

// Throwaway values for the secrets emailCrypto.ts requires, so the suite
// runs without a local .env — same reasoning as apps/api/vitest.setup.ts.
// Freshly generated per test run rather than a fixed string: nothing here
// needs to be stable across runs, and a real-shaped key (32 random bytes,
// base64) exercises the same length/decoding path production traffic does.
process.env.EMAIL_ENCRYPTION_KEY ??= crypto.randomBytes(32).toString("base64");
process.env.EMAIL_HASH_KEY ??= crypto.randomBytes(32).toString("base64");
