import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { serverEnv } from "./env";

const API_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const TSX = join(API_DIR, "node_modules", ".bin", "tsx");

/**
 * One real API process — the same `src/index.ts` `pnpm dev` runs, under tsx,
 * on its own port — that the suite can stop gracefully, kill outright, and
 * start again on the same port.
 *
 * Spawned detached so it leads its own process group: tsx runs the server in
 * a child of its own, and killing only the tsx wrapper with SIGKILL would
 * leave that child holding the port.
 */
export class ApiServer {
  private child: ChildProcess | null = null;
  private output = "";

  constructor(
    readonly port: number,
    readonly pubsub: "memory" | "postgres",
    readonly name = `api:${port}`,
  ) {}

  get httpUrl(): string {
    return `http://localhost:${this.port}/graphql`;
  }

  get wsUrl(): string {
    return `ws://localhost:${this.port}/graphql`;
  }

  get origin(): string {
    return `http://localhost:${this.port}`;
  }

  /** Recent stdout/stderr, for a failing assertion's message. */
  log(): string {
    return this.output.slice(-8000);
  }

  async start(timeoutMs = 60_000): Promise<void> {
    if (this.child) {
      throw new Error(`${this.name} is already running`);
    }

    this.output = "";
    const child = spawn(TSX, ["src/index.ts"], {
      cwd: API_DIR,
      env: serverEnv({ port: this.port, pubsub: this.pubsub }),
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.child = child;

    const capture = (chunk: Buffer) => {
      this.output += chunk.toString();
      if (process.env.E2E_SERVER_LOGS) {
        process.stderr.write(`[${this.name}] ${chunk}`);
      }
    };
    child.stdout?.on("data", capture);
    child.stderr?.on("data", capture);

    const exited = new Promise<never>((_, reject) => {
      child.once("exit", (code, signal) =>
        reject(
          new Error(
            `${this.name} exited during startup (${code ?? signal}):\n${this.log()}`,
          ),
        ),
      );
    });

    const ready = (async () => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        if (await this.isReady()) {
          return;
        }
        await new Promise((r) => setTimeout(r, 150));
      }
      throw new Error(
        `${this.name} not ready after ${timeoutMs}ms:\n${this.log()}`,
      );
    })();

    await Promise.race([ready, exited]);
    child.removeAllListeners("exit");
  }

  private async isReady(): Promise<boolean> {
    try {
      const response = await fetch(this.httpUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: "{ __typename }" }),
      });
      return response.ok;
    } catch {
      return false;
    }
  }

  /** SIGTERM: the graceful path (sockets closed, pub/sub closed). */
  async stop(): Promise<void> {
    await this.signal("SIGTERM", 10_000);
  }

  /** SIGKILL: the process vanishes, no close frames, no cleanup. */
  async kill(): Promise<void> {
    await this.signal("SIGKILL", 5_000);
  }

  private async signal(signal: NodeJS.Signals, timeoutMs: number) {
    const child = this.child;
    if (!child || child.exitCode !== null || child.signalCode !== null) {
      this.child = null;
      return;
    }

    const exited = new Promise<void>((resolve) =>
      child.once("exit", () => resolve()),
    );
    try {
      process.kill(-child.pid!, signal);
    } catch {
      // Already gone.
    }
    const timer = setTimeout(() => {
      try {
        process.kill(-child.pid!, "SIGKILL");
      } catch {
        // Already gone.
      }
    }, timeoutMs);
    await exited;
    clearTimeout(timer);
    // The group may still hold tsx's inner node for a moment after the
    // wrapper exits; make sure the port is free before anyone restarts.
    try {
      process.kill(-child.pid!, "SIGKILL");
    } catch {
      // Already gone.
    }
    await this.waitForPortFree();
    this.child = null;
  }

  private async waitForPortFree(): Promise<void> {
    for (let i = 0; i < 100; i += 1) {
      if (!(await this.isReady())) {
        return;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
  }
}
