import { describe, expect, it, vi } from "vitest";

import {
  CampaignOSClient,
  MAX_UPLOAD_READ_BYTES,
  UploadTooLargeError,
} from "./CampaignOSClient";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);

function makeClient(fetchImpl: ReturnType<typeof vi.fn>) {
  return new CampaignOSClient({
    apiUrl: "http://campaignos.internal:4000/graphql",
    token: "sfp_secret",
    fetchImpl: fetchImpl as unknown as typeof fetch,
  });
}

function okResponse() {
  return new Response(PNG.slice().buffer as ArrayBuffer, {
    status: 200,
    headers: { "content-type": "image/png" },
  });
}

/**
 * Entity.image is a plain String that anyone with EDIT_ENTITY can set, and
 * fetchUpload attaches the caller's API token to whatever it reads. So every
 * one of these is a token-exfiltration attempt, not a formatting quirk.
 */
describe("fetchUpload path validation", () => {
  it("fetches a legitimate upload path", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(okResponse());

    const result = await makeClient(fetchImpl).fetchUpload(
      "/uploads/entity-1/portrait.png",
    );

    expect(result.mimeType).toBe("image/png");
    expect(String(fetchImpl.mock.calls[0][0])).toBe(
      "http://campaignos.internal:4000/uploads/entity-1/portrait.png",
    );
  });

  it("sends the token only to the configured origin", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(okResponse());
    await makeClient(fetchImpl).fetchUpload("/uploads/e/p.png");

    expect(fetchImpl.mock.calls[0][1].headers.authorization).toBe(
      "Bearer sfp_secret",
    );
    expect(String(fetchImpl.mock.calls[0][0])).toContain(
      "campaignos.internal:4000",
    );
  });

  it("neutralizes the userinfo payload that reparsed the host", async () => {
    // The original exploit was string concatenation: appending
    // "@evil.example/steal" to the origin made "campaignos.internal:4000"
    // the userinfo and evil.example the host, delivering the Bearer token to
    // the attacker.
    //
    // Resolving against a base instead is what defuses it — the same string
    // is now just a relative path — so the request stays on this origin and
    // is then refused for being outside /uploads/. Both halves are asserted
    // because either one alone would let it through.
    const fetchImpl = vi.fn();
    const client = makeClient(fetchImpl);

    expect(
      new URL("@evil.example/steal", "http://campaignos.internal:4000/").origin,
    ).toBe("http://campaignos.internal:4000");

    await expect(client.fetchUpload("@evil.example/steal")).rejects.toThrow(
      /only files under \/uploads\//,
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses a protocol-relative URL", async () => {
    const fetchImpl = vi.fn();

    await expect(
      makeClient(fetchImpl).fetchUpload("//evil.example/steal.png"),
    ).rejects.toThrow(/points at http:\/\/evil\.example/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses an absolute URL to another host", async () => {
    const fetchImpl = vi.fn();

    await expect(
      makeClient(fetchImpl).fetchUpload("https://evil.example/steal.png"),
    ).rejects.toThrow(/points at https:\/\/evil\.example/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses a path outside /uploads/ on the right origin", async () => {
    // Same-origin, so not exfiltration — but this method has no business
    // reading anything else, and /graphql with a bearer token is not a GET
    // worth making by accident.
    const fetchImpl = vi.fn();

    await expect(makeClient(fetchImpl).fetchUpload("/graphql")).rejects.toThrow(
      /only files under \/uploads\//,
    );
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses a traversal that climbs out of /uploads/", async () => {
    const fetchImpl = vi.fn();

    await expect(
      makeClient(fetchImpl).fetchUpload("/uploads/../graphql"),
    ).rejects.toThrow(/only files under \/uploads\//);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("refuses to follow a redirect off the pinned origin", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(okResponse());

    await makeClient(fetchImpl).fetchUpload("/uploads/e/p.png");

    // Pinning the origin is pointless if a 302 can unpin it with the token
    // still attached.
    expect(fetchImpl.mock.calls[0][1].redirect).toBe("error");
  });

  it("maps a 403 to FORBIDDEN so the model stops rather than retries", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(new Response(null, { status: 403 }));

    await expect(
      makeClient(fetchImpl).fetchUpload("/uploads/e/p.png"),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("fetchUpload size cap", () => {
  it("refuses a body whose declared length is over the cap, without reading it", async () => {
    let pulled = false;
    // highWaterMark 0: nothing is pulled until someone actually reads.
    const body = new ReadableStream<Uint8Array>(
      {
        pull() {
          pulled = true;
        },
      },
      { highWaterMark: 0 },
    );
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(body, {
        status: 200,
        headers: { "content-length": String(10 * 1024 * 1024) },
      }),
    );

    await expect(
      makeClient(fetchImpl).fetchUpload("/uploads/c/rain.mp3", {
        maxBytes: 1024,
      }),
    ).rejects.toBeInstanceOf(UploadTooLargeError);
    expect(pulled).toBe(false);
  });

  it("abandons an undeclared body once it passes the cap", async () => {
    let produced = 0;
    let cancelled = false;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        produced += 1024;
        controller.enqueue(new Uint8Array(1024));
      },
      cancel() {
        cancelled = true;
      },
    });
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(new Response(endless, { status: 200 }));

    await expect(
      makeClient(fetchImpl).fetchUpload("/uploads/c/rain.mp3", {
        maxBytes: 8 * 1024,
      }),
    ).rejects.toBeInstanceOf(UploadTooLargeError);
    expect(cancelled).toBe(true);
    expect(produced).toBeLessThan(64 * 1024);
  });

  it("caps an uncapped read at MAX_UPLOAD_READ_BYTES", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(null, {
        status: 200,
        headers: {
          "content-length": String(MAX_UPLOAD_READ_BYTES + 1),
        },
      }),
    );

    await expect(
      makeClient(fetchImpl).fetchUpload("/uploads/c/huge.png"),
    ).rejects.toBeInstanceOf(UploadTooLargeError);
  });
});
