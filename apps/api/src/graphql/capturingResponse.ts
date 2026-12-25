import { Writable } from "node:stream";

/** Statuses a Response may not carry a body with. */
const BODILESS_STATUSES = new Set([204, 205, 304]);

/**
 * A ServerResponse-shaped sink that hands what is written to it on as a web
 * Response instead of sending it.
 *
 * The uploads route is a node:http handler: it answers by calling writeHead
 * and piping a file into a ServerResponse, and there is no version of it that
 * returns a value. Rather than fork it — two copies of a route that decides
 * who may read campaign images is exactly the kind of duplication this whole
 * design avoids — the response is captured and turned into a Response.
 *
 * Streamed, not collected: a write is only acknowledged once the reader asks
 * for more, so the file is read at the pace it is consumed and a reader that
 * cancels (it had a size limit, and this file is past it) stops the read.
 * Collecting first put every file in memory whole before that limit was ever
 * looked at.
 */
export class CapturingResponse extends Writable {
  statusCode = 200;
  headersSent = false;
  private readonly headers: Record<string, string> = {};
  private controller!: ReadableStreamDefaultController<Uint8Array>;
  /** The write waiting for the reader, if any. */
  private release: (() => void) | null = null;
  private bodyDone = false;
  private readonly body: ReadableStream<Uint8Array>;

  constructor() {
    super();
    this.body = new ReadableStream<Uint8Array>(
      {
        start: (controller) => {
          this.controller = controller;
        },
        pull: () => {
          const release = this.release;
          this.release = null;
          release?.();
        },
        cancel: () => {
          this.bodyDone = true;
          // Emits `close`, which is what streamFile closes the file on.
          this.destroy();
        },
      },
      { highWaterMark: 0 },
    );
  }

  writeHead(status: number, headers?: Record<string, string>): this {
    this.statusCode = status;
    this.headersSent = true;
    Object.assign(this.headers, headers ?? {});

    return this;
  }

  override _write(
    chunk: Buffer | string,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    this.release = callback;
    this.controller.enqueue(new Uint8Array(Buffer.from(chunk)));
  }

  override _final(callback: (error?: Error | null) => void): void {
    if (!this.bodyDone) {
      this.bodyDone = true;
      this.controller.close();
    }
    callback();
  }

  override _destroy(
    error: Error | null,
    callback: (error?: Error | null) => void,
  ): void {
    // Destroyed before its end: the file could not be read to the end. The
    // reader must see that rather than a short file that looks complete.
    if (!this.bodyDone) {
      this.bodyDone = true;
      this.controller.error(
        error ?? new Error("The upload could not be read to its end."),
      );
    }
    this.release = null;
    callback(error);
  }

  /** Call once the headers are written; the body follows as it is read. */
  toResponse(): Response {
    return new Response(
      BODILESS_STATUSES.has(this.statusCode) ? null : this.body,
      { status: this.statusCode, headers: this.headers },
    );
  }
}
