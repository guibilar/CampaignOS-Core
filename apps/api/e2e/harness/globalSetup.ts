import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import pg from "pg";

import { E2E_ADMIN_DATABASE_URL, E2E_DATABASE_URL, E2E_DB_NAME } from "./env";

const DATABASE_PACKAGE = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "..",
  "packages",
  "database",
);

async function admin<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: E2E_ADMIN_DATABASE_URL });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/**
 * Creates the suite's own database (if missing) and brings it to the current
 * migration, so `pnpm test:e2e` needs nothing but a reachable Postgres.
 * Dropped again afterwards unless E2E_KEEP_DB is set.
 */
export async function setup(): Promise<void> {
  if (!/^[a-z0-9_]+$/.test(E2E_DB_NAME)) {
    throw new Error(`Refusing odd database name: ${E2E_DB_NAME}`);
  }

  await admin(async (client) => {
    const { rowCount } = await client.query(
      "SELECT 1 FROM pg_database WHERE datname = $1",
      [E2E_DB_NAME],
    );
    if (!rowCount) {
      await client.query(`CREATE DATABASE ${E2E_DB_NAME}`);
    }
  });

  execFileSync("pnpm", ["exec", "prisma", "migrate", "deploy"], {
    cwd: DATABASE_PACKAGE,
    env: { ...process.env, DATABASE_URL: E2E_DATABASE_URL },
    stdio: "pipe",
  });
}

export async function teardown(): Promise<void> {
  if (process.env.E2E_KEEP_DB) {
    return;
  }
  await admin((client) =>
    client.query(`DROP DATABASE IF EXISTS ${E2E_DB_NAME} WITH (FORCE)`),
  );
}
