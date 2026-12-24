/**
 * Boots the whole CampaignOS stack for the browser e2e suite, isolated from
 * `pnpm dev`: its own Postgres database, the real API (tsx, from source) and
 * the real web app (vite dev), on ports nothing else in the repo uses.
 *
 * It also runs one small "control" HTTP server, which does two jobs a test
 * worker cannot do for itself:
 *
 *  - stands in for Resend (via the SDK's own RESEND_BASE_URL), so the suite
 *    goes through the *real* invite-only account flow: SysAdmin bootstrap ->
 *    admin invite email -> registerUser, and campaign invite email ->
 *    acceptCampaignInvite. The token is read back out of the captured email.
 *  - owns the API child process, so a test can stop/restart it mid-session
 *    (Playwright workers are separate processes and cannot signal a child of
 *    the global setup directly).
 */
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
import {
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export const E2E_DB = process.env.E2E_DB ?? "campaignos_e2e_ui";
export const API_PORT = Number(process.env.E2E_API_PORT ?? 4200);
export const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 5273);
export const CONTROL_PORT = Number(process.env.E2E_CONTROL_PORT ?? 4299);
const PG_SOCKET = process.env.E2E_PG_HOST ?? "/var/run/postgresql";
const PG_USER = process.env.E2E_PG_USER ?? "root";

export const API_URL = `http://localhost:${API_PORT}/graphql`;
export const WEB_URL = `http://localhost:${WEB_PORT}`;
export const CONTROL_URL = `http://localhost:${CONTROL_PORT}`;

export const ADMIN_EMAIL = "storyteller@e2e.test";
export const PASSWORD = "e2e-Password-123";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "../../../..");
const apiDir = join(repoRoot, "apps/api");
const webDir = join(repoRoot, "apps/web");
const databaseDir = join(repoRoot, "packages/database");

function dbUrl(db: string): string {
  return `postgresql://${PG_USER}@localhost/${db}?host=${encodeURIComponent(PG_SOCKET).replace(/%2F/g, "/")}`;
}

export const DATABASE_URL = dbUrl(E2E_DB);

let uploadsDir = "";
// The scripted-dice queue (apps/api's diceRolls/infrastructure/scriptedDice.ts):
// one array of die faces per upcoming roll, written by POST /_dice below.
let diceDir = "";
const diceFile = () => join(diceDir, "dice-script.json");

function apiEnv(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    NODE_ENV: "development",
    PORT: String(API_PORT),
    DATABASE_URL,
    // Throwaway, test-only secrets. Long enough for env.ts's length floors
    // and nothing like the placeholders it refuses.
    JWT_SECRET: "e2e-ui-jwt-secret-0123456789abcdefghijklmnop",
    // base64 of a fixed 32-byte string: an AES-256 key, test-only.
    EMAIL_ENCRYPTION_KEY: "ZTJlLXVpLWVtYWlsLWVuY3J5cHRpb24ta2V5LTAxMjM=",
    EMAIL_HASH_KEY: "e2e-ui-email-hash-key-0123456789abcdefghij",
    RESEND_API_KEY: "re_e2e_ui_fake",
    RESEND_BASE_URL: CONTROL_URL,
    WEB_ORIGIN: WEB_URL,
    UPLOADS_DIR: uploadsDir,
    // TEST-ONLY scripted dice. Honoured only because NODE_ENV above is
    // "development"; a production-mode API ignores it outright.
    CAMPAIGNOS_E2E_DICE_SCRIPT_FILE: diceFile(),
    PUBSUB_DRIVER: "memory",
    // Every browser context logs in from 127.0.0.1, and a suite logs in
    // dozens of times; the production limits would lock the suite out.
    AUTH_RATE_LIMIT: "10000",
    AUTH_EMAIL_RATE_LIMIT: "10000",
    EMAIL_RATE_LIMIT: "10000",
    UPLOAD_RATE_LIMIT: "10000",
    DICE_ROLL_RATE_LIMIT: "10000",
    CHAT_MESSAGE_RATE_LIMIT: "10000",
    LOGIN_LOCKOUT_ATTEMPTS: "10000",
    NO_PROXY: "localhost,127.0.0.1",
    no_proxy: "localhost,127.0.0.1",
  };
}

// ---------------------------------------------------------------------------
// Process helpers

const children = new Set<ChildProcess>();
const log = (msg: string) => {
  if (process.env.E2E_VERBOSE) console.log(`[e2e-stack] ${msg}`);
};

function spawnLogged(
  name: string,
  cmd: string,
  args: string[],
  opts: { cwd: string; env: NodeJS.ProcessEnv },
): ChildProcess {
  const child = spawn(cmd, args, {
    ...opts,
    stdio: ["ignore", "pipe", "pipe"],
    detached: true,
  });
  children.add(child);
  child.on("exit", () => children.delete(child));
  const tail: string[] = [];
  const onData = (chunk: Buffer) => {
    const text = chunk.toString();
    tail.push(text);
    if (tail.length > 50) tail.shift();
    if (process.env.E2E_VERBOSE) process.stdout.write(`[${name}] ${text}`);
  };
  child.stdout?.on("data", onData);
  child.stderr?.on("data", onData);
  (child as ChildProcess & { tail: string[] }).tail = tail;
  return child;
}

async function waitFor(
  what: string,
  check: () => Promise<boolean>,
  timeoutMs: number,
  child?: ChildProcess,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child && child.exitCode !== null) {
      const tail = (child as ChildProcess & { tail?: string[] }).tail ?? [];
      throw new Error(`${what} exited early:\n${tail.join("")}`);
    }
    try {
      if (await check()) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

function killTree(child: ChildProcess, signal: NodeJS.Signals = "SIGTERM") {
  if (child.pid && child.exitCode === null) {
    try {
      process.kill(-child.pid, signal);
    } catch {
      // already gone
    }
  }
}

async function waitExit(child: ChildProcess, timeoutMs = 10_000) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await Promise.race([
    new Promise((r) => child.once("exit", r)),
    new Promise((r) => setTimeout(r, timeoutMs)),
  ]);
  if (child.exitCode === null && child.signalCode === null) {
    killTree(child, "SIGKILL");
  }
}

// ---------------------------------------------------------------------------
// Database

function psql(sql: string) {
  execFileSync(
    "psql",
    [dbUrl("postgres"), "-v", "ON_ERROR_STOP=1", "-qc", sql],
    {
      stdio: "pipe",
    },
  );
}

export function resetDatabase() {
  psql(`DROP DATABASE IF EXISTS "${E2E_DB}" WITH (FORCE)`);
  psql(`CREATE DATABASE "${E2E_DB}"`);
  execFileSync("pnpm", ["exec", "prisma", "migrate", "deploy"], {
    cwd: databaseDir,
    env: { ...process.env, DATABASE_URL },
    stdio: "pipe",
  });
}

export function dropDatabase() {
  psql(`DROP DATABASE IF EXISTS "${E2E_DB}" WITH (FORCE)`);
}

export function bootstrapAdmin() {
  execFileSync("pnpm", ["exec", "tsx", "scripts/bootstrapSysAdmin.ts"], {
    cwd: databaseDir,
    env: { ...apiEnv(), ADMIN_EMAIL, ADMIN_PASSWORD: PASSWORD },
    stdio: "pipe",
  });
}

// ---------------------------------------------------------------------------
// API

let api: ChildProcess | null = null;

async function apiUp(): Promise<boolean> {
  const res = await fetch(API_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: "{ __typename }" }),
  });
  return res.ok;
}

export async function startApi() {
  if (api && api.exitCode === null) return;
  api = spawnLogged("api", "pnpm", ["exec", "tsx", "src/index.ts"], {
    cwd: apiDir,
    env: apiEnv(),
  });
  await waitFor("API", apiUp, 60_000, api);
  log("API up");
}

export async function stopApi() {
  if (!api) return;
  const child = api;
  api = null;
  killTree(child, "SIGTERM");
  await waitExit(child);
  log("API stopped");
}

// ---------------------------------------------------------------------------
// Web

let web: ChildProcess | null = null;

export async function startWeb() {
  web = spawnLogged(
    "web",
    "pnpm",
    ["exec", "vite", "--port", String(WEB_PORT), "--strictPort"],
    {
      cwd: webDir,
      env: {
        ...process.env,
        VITE_API_URL: API_URL,
        VITE_DEV_API_TARGET: `http://localhost:${API_PORT}`,
      },
    },
  );
  await waitFor("web", async () => (await fetch(WEB_URL)).ok, 60_000, web);
  log("web up");
}

// ---------------------------------------------------------------------------
// Control server (Resend stand-in + API lifecycle)

type CapturedEmail = { to: string; subject: string; text: string; at: number };
const emails: CapturedEmail[] = [];
let control: Server | null = null;

function readBody(req: import("node:http").IncomingMessage): Promise<string> {
  return new Promise((res, rej) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => res(body));
    req.on("error", rej);
  });
}

function readDiceQueue(): number[][] {
  try {
    return JSON.parse(readFileSync(diceFile(), "utf8")) as number[][];
  } catch {
    return [];
  }
}

function writeDiceQueue(queue: number[][]) {
  // Atomic replace: the API reads this file on every roll.
  const tmp = `${diceFile()}.control.tmp`;
  writeFileSync(tmp, JSON.stringify(queue));
  renameSync(tmp, diceFile());
}

export async function startControl() {
  control = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", CONTROL_URL);
    const json = (status: number, value: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(value));
    };
    try {
      if (req.method === "POST" && url.pathname === "/emails") {
        const body = JSON.parse(await readBody(req));
        const to = Array.isArray(body.to) ? body.to[0] : body.to;
        emails.push({
          to,
          subject: body.subject,
          text: body.text,
          at: Date.now(),
        });
        return json(200, { id: `e2e-${emails.length}` });
      }
      if (req.method === "GET" && url.pathname === "/_emails") {
        const to = url.searchParams.get("to");
        return json(
          200,
          emails.filter((e) => !to || e.to === to),
        );
      }
      // Scripted dice. POST appends rolls ({ rolls: number[][] }), DELETE
      // empties the queue, GET returns what is still queued (a spec checks
      // it drained, i.e. no roll it did not expect consumed its faces).
      if (url.pathname === "/_dice") {
        if (req.method === "GET") return json(200, readDiceQueue());
        if (req.method === "DELETE") {
          writeDiceQueue([]);
          return json(200, { ok: true });
        }
        if (req.method === "POST") {
          const body = JSON.parse(await readBody(req)) as {
            rolls: number[][];
          };
          writeDiceQueue([...readDiceQueue(), ...body.rolls]);
          return json(200, { ok: true });
        }
      }
      if (req.method === "POST" && url.pathname === "/_api/stop") {
        await stopApi();
        return json(200, { ok: true });
      }
      if (req.method === "POST" && url.pathname === "/_api/start") {
        await startApi();
        return json(200, { ok: true });
      }
      json(404, { error: "not found" });
    } catch (error) {
      json(500, { error: String(error) });
    }
  });
  await new Promise<void>((r) => control!.listen(CONTROL_PORT, r));
}

// ---------------------------------------------------------------------------

export async function startStack() {
  uploadsDir = mkdtempSync(join(tmpdir(), "campaignos-e2e-uploads-"));
  diceDir = mkdtempSync(join(tmpdir(), "campaignos-e2e-dice-"));
  writeDiceQueue([]);
  await startControl();
  resetDatabase();
  bootstrapAdmin();
  await startApi();
  await startWeb();
}

export async function stopStack() {
  await stopApi();
  if (web) {
    killTree(web);
    await waitExit(web);
  }
  for (const child of children) killTree(child, "SIGKILL");
  await new Promise<void>((r) => (control ? control.close(() => r()) : r()));
  if (!process.env.E2E_KEEP_DB) dropDatabase();
  if (uploadsDir) rmSync(uploadsDir, { recursive: true, force: true });
  if (diceDir) rmSync(diceDir, { recursive: true, force: true });
}
