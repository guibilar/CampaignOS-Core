import { mkdtemp, mkdir, open, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, parse } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";

import {
  isAllowedImageHost,
  resolveImage,
  resolveLocalImage,
  resolveRemoteImage,
} from "./resolveImage";

// Pin DNS so the remote-fetch tests never depend on the network the suite
// happens to run on: example.com resolves to its documented public address,
// anything else falls through to the real resolver.
vi.mock("node:dns/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:dns/promises")>();
  return {
    ...actual,
    lookup: vi.fn((hostname: string, options?: unknown) =>
      hostname === "example.com"
        ? Promise.resolve([{ address: "93.184.215.14", family: 4 }])
        : actual.lookup(hostname, options as never),
    ),
  };
});

const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

let root: string;
let outside: string;
let imagePath: string;
let secretPath: string;

beforeAll(async () => {
  const base = await mkdtemp(join(tmpdir(), "mcp-images-"));

  root = join(base, "pictures");
  outside = join(base, "private");
  await mkdir(root);
  await mkdir(outside);

  imagePath = join(root, "armitage.png");
  await writeFile(imagePath, PNG);

  secretPath = join(outside, "id_rsa");
  await writeFile(secretPath, "-----BEGIN OPENSSH PRIVATE KEY-----");
});

describe("resolveLocalImage", () => {
  it("reads an image inside an allowed root", async () => {
    const image = await resolveLocalImage(imagePath, { allowedRoots: [root] });

    expect(image.mimeType).toBe("image/png");
    expect(image.filename).toBe("armitage.png");
    expect(image.bytes).toEqual(PNG);
  });

  it("refuses every local path when no roots are configured", async () => {
    // Deny by default: a model-chosen path plus an outbound upload is a file
    // exfiltration primitive, so it stays off until someone opts in.
    await expect(
      resolveLocalImage(imagePath, { allowedRoots: [] }),
    ).rejects.toThrow(/CAMPAIGNOS_UPLOAD_ROOTS/);
  });

  it("refuses a path outside the allowed roots", async () => {
    await expect(
      resolveLocalImage(secretPath, { allowedRoots: [root] }),
    ).rejects.toThrow(/outside the directories/);
  });

  it("refuses a traversal that climbs out of an allowed root", async () => {
    await expect(
      resolveLocalImage(join(root, "..", "private", "id_rsa"), {
        allowedRoots: [root],
      }),
    ).rejects.toThrow(/outside the directories/);
  });

  it("refuses a symlink inside a root that points outside it", async () => {
    // realpath runs before containment for exactly this: the link's own path
    // is inside the root, so a naive prefix check would let it through.
    const link = join(root, "sneaky.png");
    await symlink(secretPath, link);

    await expect(
      resolveLocalImage(link, { allowedRoots: [root] }),
    ).rejects.toThrow(/outside the directories/);
  });

  it("refuses a non-image even when it sits inside an allowed root", async () => {
    const notAnImage = join(root, "notes.txt");
    await writeFile(notAnImage, "just text");

    await expect(
      resolveLocalImage(notAnImage, { allowedRoots: [root] }),
    ).rejects.toThrow(/not a JPEG, PNG, GIF or WEBP/);
  });

  it("refuses a relative path", async () => {
    await expect(
      resolveLocalImage("pictures/armitage.png", { allowedRoots: [root] }),
    ).rejects.toThrow(/absolute path/);
  });

  it("answers the same for a missing and an existing path outside the roots", async () => {
    // Outside the roots, whether a file exists must not be observable — the
    // refusal comes before the filesystem is touched.
    const existing = resolveLocalImage(secretPath, { allowedRoots: [root] });
    const missing = resolveLocalImage(join(outside, "no-such-file"), {
      allowedRoots: [root],
    });

    // Awaited together: awaiting `existing` alone left `missing` rejecting
    // with no handler attached yet, which vitest reported as an unhandled
    // rejection whenever it settled first.
    await Promise.all([
      expect(existing).rejects.toThrow(/outside the directories/),
      expect(missing).rejects.toThrow(/outside the directories/),
    ]);
  });

  it("reports a missing file plainly", async () => {
    await expect(
      resolveLocalImage(join(root, "nope.png"), { allowedRoots: [root] }),
    ).rejects.toThrow(/No file at/);
  });

  it("accepts the filesystem root itself as an allowed root", async () => {
    // "/" on POSIX, the drive root ("C:\\") on Windows.
    const image = await resolveLocalImage(imagePath, {
      allowedRoots: [parse(imagePath).root],
    });

    expect(image.mimeType).toBe("image/png");
  });

  it("refuses an oversize file by its size on disk", async () => {
    const huge = join(root, "huge.png");
    const handle = await open(huge, "w");
    // Sparse: 6MB on paper, nothing actually written.
    await handle.truncate(6 * 1024 * 1024);
    await handle.close();

    await expect(
      resolveLocalImage(huge, { allowedRoots: [root] }),
    ).rejects.toThrow("the limit is 5MB");
  });

  it("refuses a directory", async () => {
    await expect(
      resolveLocalImage(root, { allowedRoots: [root] }),
    ).rejects.toThrow("is not a file");
  });

  it("renames by the real format, not the given extension", async () => {
    // A JPEG saved as .png is common. Sending it as image/png would trip
    // LocalImageStore's content-vs-type check server-side.
    const misnamed = join(root, "portrait.png");
    await writeFile(
      misnamed,
      new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]),
    );

    const image = await resolveLocalImage(misnamed, { allowedRoots: [root] });

    expect(image.mimeType).toBe("image/jpeg");
    expect(image.filename).toBe("portrait.jpg");
  });
});

function respondWith(
  body: Uint8Array,
  init: { status?: number; headers?: Record<string, string> } = {},
) {
  return new Response(body.slice().buffer as ArrayBuffer, {
    status: init.status ?? 200,
    headers: init.headers,
  });
}

describe("resolveRemoteImage", () => {
  it("fetches an image from a public host", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(respondWith(PNG));

    const image = await resolveRemoteImage(
      "https://example.com/portraits/armitage.png",
      { allowedRoots: [], fetchImpl: fetchImpl as unknown as typeof fetch },
    );

    expect(image.mimeType).toBe("image/png");
    expect(image.filename).toBe("armitage.png");
  });

  it("refuses a host outside the configured allowlist, on every hop", async () => {
    const offList = vi.fn().mockResolvedValue(respondWith(PNG));
    await expect(
      resolveRemoteImage("https://example.com/a.png?d=secret", {
        allowedRoots: [],
        allowedImageHosts: ["art.example.org"],
        fetchImpl: offList as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/isn't one of the hosts/);
    // The request itself is the leak, so it must never be sent.
    expect(offList).not.toHaveBeenCalled();
  });

  it("fetches from an allowlisted host", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(respondWith(PNG));

    const image = await resolveRemoteImage("https://example.com/a.png", {
      allowedRoots: [],
      allowedImageHosts: ["example.com"],
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(image.mimeType).toBe("image/png");
  });

  it("refuses a URL pointing straight at cloud metadata", async () => {
    await expect(
      resolveRemoteImage("http://169.254.169.254/latest/meta-data/", {
        allowedRoots: [],
        fetchImpl: vi.fn() as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/internal/);
  });

  it("fetches from a public IPv6 literal without a DNS lookup", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(respondWith(PNG));

    const image = await resolveRemoteImage("http://[2606:4700::1111]/a.png", {
      allowedRoots: [],
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(image.mimeType).toBe("image/png");
  });

  it("refuses an internal IPv6 literal", async () => {
    await expect(
      resolveRemoteImage("http://[::1]/a.png", {
        allowedRoots: [],
        fetchImpl: vi.fn() as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/internal/);
  });

  it("refuses a redirect into an internal address", async () => {
    // The whole reason redirects are followed by hand: automatic following
    // would validate only the URL the model supplied.
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: "http://169.254.169.254/latest/meta-data/" },
        }),
      )
      .mockResolvedValue(respondWith(PNG));

    await expect(
      resolveRemoteImage("https://example.com/a.png", {
        allowedRoots: [],
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/internal/);
  });

  it("cancels a redirect's body before following it", async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      cancel() {
        cancelled = true;
      },
    });
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(body, {
          status: 302,
          headers: { location: "https://example.com/b.png" },
        }),
      )
      .mockResolvedValue(respondWith(PNG));

    await resolveRemoteImage("https://example.com/a.png", {
      allowedRoots: [],
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(cancelled).toBe(true);
  });

  it("sends every hop the same abort signal", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, {
          status: 302,
          headers: { location: "https://example.com/b.png" },
        }),
      )
      .mockResolvedValue(respondWith(PNG));

    await resolveRemoteImage("https://example.com/a.png", {
      allowedRoots: [],
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const signals = fetchImpl.mock.calls.map(
      ([, init]) => (init as RequestInit).signal,
    );
    expect(signals[0]).toBeInstanceOf(AbortSignal);
    expect(signals[1]).toBe(signals[0]);
  });

  it("gives up on a server that never finishes responding", async () => {
    // A host that accepts the connection and then sends nothing. The size cap
    // cannot help — nothing arrives — so only a deadline ends it.
    const fetchImpl = vi.fn(
      (_url: URL, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () =>
            reject(init.signal?.reason),
          );
        }),
    );

    await expect(
      resolveRemoteImage("https://example.com/a.png", {
        allowedRoots: [],
        fetchImpl: fetchImpl as unknown as typeof fetch,
        timeoutMs: 20,
      }),
    ).rejects.toThrow(/Gave up fetching/);
  });

  it("gives up on a body that trickles past the deadline", async () => {
    const trickle = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(PNG);
      },
    });
    const fetchImpl = vi.fn(async (_url: URL, init: RequestInit) => {
      // Mirror fetch: the body errors once the request's signal aborts.
      const reader = trickle.getReader();
      const body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          const next = await Promise.race([
            reader.read(),
            new Promise<never>((_resolve, reject) =>
              init.signal?.addEventListener("abort", () =>
                reject(init.signal?.reason),
              ),
            ),
          ]);
          if (next.done) {
            controller.close();
          } else {
            controller.enqueue(next.value);
          }
        },
      });
      return new Response(body, { status: 200 });
    });

    await expect(
      resolveRemoteImage("https://example.com/a.png", {
        allowedRoots: [],
        fetchImpl: fetchImpl as unknown as typeof fetch,
        timeoutMs: 20,
      }),
    ).rejects.toThrow(/Gave up fetching/);
  });

  it("gives up on a redirect loop", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { location: "https://example.com/again.png" },
      }),
    );

    await expect(
      resolveRemoteImage("https://example.com/a.png", {
        allowedRoots: [],
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/redirected more than/);
  });

  it("refuses an oversize image on its declared length, before reading it", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      respondWith(PNG, {
        headers: { "content-length": String(6 * 1024 * 1024) },
      }),
    );

    await expect(
      resolveRemoteImage("https://example.com/huge.png", {
        allowedRoots: [],
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/the limit is 5MB/);
  });

  it("refuses an oversize body that declared no length", async () => {
    // Content-Length is a claim, and a chunked response makes none.
    const huge = new Uint8Array(6 * 1024 * 1024);
    huge.set(PNG);

    const fetchImpl = vi.fn().mockResolvedValue(respondWith(huge));

    await expect(
      resolveRemoteImage("https://example.com/huge.png", {
        allowedRoots: [],
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/the limit is 5MB/);
  });

  it("abandons an endless chunked body instead of buffering it", async () => {
    // The failure this prevents: a URL the model was talked into fetching
    // streams without end, declares no Content-Length, and arrayBuffer()
    // holds all of it in memory. Counting as it arrives makes the 5MB cap
    // real rather than advisory.
    let produced = 0;
    let cancelled = false;

    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        produced += 64 * 1024;
        controller.enqueue(new Uint8Array(64 * 1024));
      },
      cancel() {
        cancelled = true;
      },
    });

    const fetchImpl = vi
      .fn()
      .mockResolvedValue(new Response(endless, { status: 200 }));

    await expect(
      resolveRemoteImage("https://example.com/endless", {
        allowedRoots: [],
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/the limit is 5MB/);

    expect(cancelled).toBe(true);
    // Stopped near the cap rather than running away with it.
    expect(produced).toBeLessThan(6 * 1024 * 1024);
  });

  it("refuses a response that is not an image", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(
        respondWith(new TextEncoder().encode("<!doctype html>")),
      );

    await expect(
      resolveRemoteImage("https://example.com/page", {
        allowedRoots: [],
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/not a JPEG, PNG, GIF or WEBP/);
  });

  it("surfaces a fetch failure", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(respondWith(PNG, { status: 404 }));

    await expect(
      resolveRemoteImage("https://example.com/missing.png", {
        allowedRoots: [],
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/HTTP 404/);
  });
});

describe("resolveImage", () => {
  it("refuses both a path and a URL at once", async () => {
    await expect(
      resolveImage(
        { path: imagePath, url: "https://example.com/a.png" },
        { allowedRoots: [root], allowRemote: true },
      ),
    ).rejects.toThrow(/not both/);
  });

  it("refuses neither", async () => {
    await expect(
      resolveImage({}, { allowedRoots: [root], allowRemote: true }),
    ).rejects.toThrow(/local file path or an image URL/);
  });

  it("refuses a URL outright when remote fetching is off", async () => {
    // What a shared process passes. The fetch would originate inside the
    // deployment's network rather than on the caller's machine, and the
    // check-then-fetch gap in the SSRF guards is not something to hand a
    // model that reads campaign text other people wrote.
    const fetchImpl = vi.fn();

    await expect(
      resolveImage(
        { url: "https://example.com/a.png" },
        { allowedRoots: [], allowRemote: false, fetchImpl },
      ),
    ).rejects.toThrow(/does not fetch images from URLs/);

    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("still reads a local path when remote fetching is off", async () => {
    // The two switches are independent: a deployment that allows one is not
    // thereby allowing the other.
    const image = await resolveImage(
      { path: imagePath },
      { allowedRoots: [root], allowRemote: false },
    );

    expect(image.mimeType).toBe("image/png");
  });
});

describe("isAllowedImageHost", () => {
  it("allows any host when no allowlist is configured", () => {
    expect(isAllowedImageHost("anything.example", undefined)).toBe(true);
    expect(isAllowedImageHost("anything.example", [])).toBe(true);
  });

  it("matches exact names and wildcard subdomains, case-insensitively", () => {
    const hosts = ["art.example.com", "*.cdn.example"];
    expect(isAllowedImageHost("ART.example.com", hosts)).toBe(true);
    expect(isAllowedImageHost("img.cdn.example", hosts)).toBe(true);
    expect(isAllowedImageHost("cdn.example", hosts)).toBe(false);
    expect(isAllowedImageHost("evilcdn.example", hosts)).toBe(false);
    expect(isAllowedImageHost("art.example.com.evil", hosts)).toBe(false);
  });
});
