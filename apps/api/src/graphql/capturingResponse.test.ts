import { describe, expect, it } from "vitest";
import { Readable } from "node:stream";

import { CapturingResponse } from "./capturingResponse";

/**
 * Kept in its own module, away from inProcessFetch, so this file imports a
 * stream subclass rather than the API's entire service graph. The behaviour
 * below is worth testing on its own and does not need yoga, Prisma or a
 * plugin registry to do it.
 */
describe("CapturingResponse", () => {
  it("keeps every byte piped into it", async () => {
    // The uploads route answers by piping a file into the response, and its
    // own promise resolves long before that pipe drains. The first version of
    // this code ended the stream as soon as serveUpload returned, and a
    // portrait came back as a zero-byte image — so this asserts the whole
    // body survives, not merely that a response comes back.
    const capture = new CapturingResponse();
    const bytes = Buffer.alloc(64 * 1024, 7);

    capture.writeHead(200, { "Content-Type": "image/png" });
    Readable.from([bytes.subarray(0, 32768), bytes.subarray(32768)]).pipe(
      capture,
    );

    const response = capture.toResponse();

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await response.arrayBuffer())).toHaveLength(
      bytes.length,
    );
  });

  it("carries a status and body written without a stream", async () => {
    const capture = new CapturingResponse();

    capture.writeHead(403);
    capture.end("Forbidden");

    const response = capture.toResponse();

    expect(response.status).toBe(403);
    expect(await response.text()).toBe("Forbidden");
  });

  it("produces an empty-bodied response rather than hanging on 204", async () => {
    const capture = new CapturingResponse();

    capture.writeHead(204);
    capture.end();

    expect(capture.toResponse().status).toBe(204);
  });

  it("reads no further than the reader has asked", async () => {
    // Collecting the file first is what let one oversized upload fill memory.
    const capture = new CapturingResponse();
    let produced = 0;
    const source = new Readable({
      highWaterMark: 1024,
      read() {
        produced += 1024;
        this.push(produced > 1024 * 1024 ? null : Buffer.alloc(1024));
      },
    });

    capture.writeHead(200);
    source.pipe(capture);
    const reader = capture.toResponse().body!.getReader();
    await reader.read();
    await new Promise((resolve) => setImmediate(resolve));

    // What the stream buffers, and not the megabyte.
    expect(produced).toBeLessThan(256 * 1024);

    // Cancelling closes the response, which streamFile closes the file on.
    const closed = new Promise((resolve) => capture.on("close", resolve));
    await reader.cancel();
    await closed;
    expect(capture.destroyed).toBe(true);
  });

  it("fails the body when the file cannot be read to its end", async () => {
    const capture = new CapturingResponse();

    capture.writeHead(200);
    capture.write("half");
    const reading = capture.toResponse().text();
    capture.destroy();

    await expect(reading).rejects.toThrow();
  });
});
