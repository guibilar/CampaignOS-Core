import { mkdtemp, writeFile } from "node:fs/promises";
import { createServer, get } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { streamFile } from "./fileStream";

// Real fs, real sockets: the bug was in how two real streams are wired, which
// a mock of either end cannot show.
describe("streamFile", () => {
  async function serve(handler: Parameters<typeof createServer>[1]) {
    const server = createServer(handler);
    await new Promise<void>((resolve) => server.listen(0, resolve));
    const { port } = server.address() as AddressInfo;
    return { server, url: `http://127.0.0.1:${port}/` };
  }

  it("releases the read stream when the client aborts mid-download", async () => {
    const dir = await mkdtemp(join(tmpdir(), "file-stream-"));
    const path = join(dir, "big.bin");
    await writeFile(path, Buffer.alloc(8 * 1024 * 1024));

    let readStreamClosed: Promise<void> | null = null;
    const { server, url } = await serve((_req, res) => {
      res.writeHead(200);
      const stream = streamFile(res, path);
      readStreamClosed = new Promise((resolve) =>
        stream.on("close", () => resolve()),
      );
    });

    await new Promise<void>((resolve) => {
      const request = get(url, (response) => {
        response.once("data", () => {
          request.destroy();
          resolve();
        });
      });
      request.on("error", () => resolve());
    });

    await readStreamClosed;
    server.close();
  });

  it("ends the response instead of crashing when the file is missing", async () => {
    const { server, url } = await serve((_req, res) => {
      res.writeHead(200);
      streamFile(res, join(tmpdir(), "does-not-exist-" + Date.now()));
    });

    const outcome = await new Promise<string>((resolve) => {
      get(url, (response) => {
        response.on("error", () => resolve("aborted"));
        response.on("aborted", () => resolve("aborted"));
        response.on("end", () => resolve("ended"));
        response.resume();
      }).on("error", () => resolve("aborted"));
    });

    expect(["aborted", "ended"]).toContain(outcome);
    server.close();
  });
});
