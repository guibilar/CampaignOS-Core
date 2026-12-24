import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * One fixed environment shared by the test process (which seeds users
 * straight through @campaignos/database) and every API child process it boots.
 * The email keys in particular have to agree: users are seeded here with
 * emails encrypted under them, and the servers decrypt with the same pair.
 *
 * Everything is overridable from the outside, so the suite can point at a
 * different Postgres or port range without editing a file.
 */
export const E2E_DB_NAME = process.env.E2E_DB_NAME ?? "campaignos_e2e_proto";

export const E2E_DATABASE_URL =
  process.env.E2E_DATABASE_URL ??
  `postgresql://root@localhost/${E2E_DB_NAME}?host=/var/run/postgresql`;

/** The maintenance database the harness connects to to CREATE/DROP its own. */
export const E2E_ADMIN_DATABASE_URL =
  process.env.E2E_ADMIN_DATABASE_URL ??
  E2E_DATABASE_URL.replace(`/${E2E_DB_NAME}`, "/postgres");

export const E2E_PORT_A = Number(process.env.E2E_PORT_A ?? 4100);
export const E2E_PORT_B = Number(process.env.E2E_PORT_B ?? 4101);

/** Nothing listens here; it only has to be a well-formed origin. */
export const E2E_WEB_ORIGIN = "http://localhost:5999";

export const E2E_SECRETS = {
  JWT_SECRET: "e2e-jwt-secret-not-for-real-use-0123456789abcdef",
  RESEND_API_KEY: "re_e2e_not_a_real_key",
  // Fixed rather than random: the seeding process and the servers must agree.
  EMAIL_ENCRYPTION_KEY: "ZTJlLWVtYWlsLWVuY3J5cHRpb24ta2V5LTMyYnl0ZXM=",
  EMAIL_HASH_KEY: "ZTJlLWVtYWlsLWhhc2gta2V5LXRoaXJ0eS10d28tYnl0ZQ==",
} as const;

let uploadsDir: string | null = null;

export function e2eUploadsDir(): string {
  uploadsDir ??=
    process.env.E2E_UPLOADS_DIR ?? mkdtempSync(join(tmpdir(), "cos-e2e-up-"));
  return uploadsDir;
}

/** Environment for an API child process. */
export function serverEnv(options: {
  port: number;
  pubsub: "memory" | "postgres";
}): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    NODE_ENV: "test",
    PORT: String(options.port),
    PUBSUB_DRIVER: options.pubsub,
    DATABASE_URL: E2E_DATABASE_URL,
    WEB_ORIGIN: E2E_WEB_ORIGIN,
    UPLOADS_DIR: e2eUploadsDir(),
    ...E2E_SECRETS,
    // The suite logs in dozens of times from one address and drives chat and
    // dice faster than a person would; the real limits are covered by unit
    // tests and would only make this suite flaky.
    AUTH_RATE_LIMIT: "100000",
    AUTH_EMAIL_RATE_LIMIT: "100000",
    LOGIN_LOCKOUT_ATTEMPTS: "100000",
    DICE_ROLL_RATE_LIMIT: "100000",
    CHAT_MESSAGE_RATE_LIMIT: "100000",
    UPLOAD_RATE_LIMIT: "100000",
    EMAIL_RATE_LIMIT: "100000",
  };
}

/** Applied to the test process itself before @campaignos/database loads. */
export function applyTestProcessEnv(): void {
  process.env.DATABASE_URL = E2E_DATABASE_URL;
  Object.assign(process.env, E2E_SECRETS);
}
