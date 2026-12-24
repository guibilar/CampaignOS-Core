import { describe, expect, it, vi, beforeEach } from "vitest";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join, resolve } from "node:path";

const campaignMemberFindUnique = vi.fn();
const entityFindFirst = vi.fn();
const userFindById = vi.fn();
vi.mock("@campaignos/database", () => ({
  prisma: {
    entity: { findFirst: (...a: unknown[]) => entityFindFirst(...a) },
    note: { findFirst: vi.fn() },
    event: { findUnique: vi.fn() },
    map: { findUnique: vi.fn(), findFirst: vi.fn() },
    campaign: { findUnique: vi.fn() },
    campaignMember: {
      findUnique: (...a: unknown[]) => campaignMemberFindUnique(...a),
    },
    user: { findFirst: vi.fn() },
  },
  PrismaUserRepository: class {
    findById(...a: unknown[]) {
      return userFindById(...a);
    }
  },
}));

const JWT_SECRET = "test-secret-test-secret-test-secret";
vi.mock("../config/env", () => ({ JWT_SECRET }));

const existsSync = vi.fn();
const statSync = vi.fn();
const pipe = vi.fn();
const createReadStream = vi.fn(() => ({ pipe, on: vi.fn() }));
vi.mock("node:fs", () => ({
  existsSync: (...a: unknown[]) => existsSync(...a),
  statSync: (...a: unknown[]) => statSync(...a),
  createReadStream: (...a: unknown[]) => createReadStream(...a),
}));

// Real jsonwebtoken on both sides here, unlike uploadsStaticHandler.test.ts:
// the point of most of these cases is what a *genuine* signature does and does
// not authorize, and a stubbed verify would assert nothing about that.
const jwt = (await import("jsonwebtoken")).default;
const { isSharedImageRequest, serveSharedImage } =
  await import("./sharedImageHandler");
const { signSharedImageToken } =
  await import("../modules/sharedImages/application/sharedImageToken");

// Resolved, so the root is absolute on Windows too.
const uploadsDir = resolve("/srv/campaignos/uploads");
const NOW_SECONDS = Math.floor(Date.now() / 1000);
const IMAGE_PATH = "/uploads/entity-1/portrait.png";

/**
 * Structural stand-in for a domain User — resolveSessionUser reads these
 * three members and nothing else.
 */
function activeUser(overrides: { banned?: boolean; deleted?: boolean } = {}) {
  return {
    isBanned: () => overrides.banned ?? false,
    isDeleted: () => overrides.deleted ?? false,
    SessionsValidFrom: new Date(0),
  };
}

function sessionCookie(): string {
  return `token=${jwt.sign({ sub: "user-1", iat: NOW_SECONDS }, JWT_SECRET, { algorithm: "HS256" })}`;
}

function makeReq(url: string, cookie?: string): IncomingMessage {
  return { url, headers: { cookie } } as unknown as IncomingMessage;
}

function makeRes(): ServerResponse & {
  writeHead: ReturnType<typeof vi.fn>;
  end: ReturnType<typeof vi.fn>;
} {
  return {
    writeHead: vi.fn(),
    end: vi.fn(),
    on: vi.fn(),
  } as unknown as ServerResponse & {
    writeHead: ReturnType<typeof vi.fn>;
    end: ReturnType<typeof vi.fn>;
  };
}

function urlFor(path = IMAGE_PATH, campaignId = "campaign-1"): string {
  return `/shared-images/${signSharedImageToken({ path, campaignId })}`;
}

describe("isSharedImageRequest", () => {
  it("matches paths under /shared-images/", () => {
    expect(isSharedImageRequest("/shared-images/abc.def.ghi")).toBe(true);
  });

  it("rejects other paths", () => {
    expect(isSharedImageRequest("/uploads/entity-1/a.png")).toBe(false);
    expect(isSharedImageRequest("/graphql")).toBe(false);
  });
});

describe("serveSharedImage", () => {
  beforeEach(() => {
    existsSync.mockReset().mockReturnValue(true);
    statSync.mockReset().mockReturnValue({ isFile: () => true, size: 4096 });
    createReadStream.mockClear();
    pipe.mockClear();
    campaignMemberFindUnique.mockReset().mockResolvedValue({ id: "m-1" });
    // A Storyteller-only NPC: sharing is how its portrait reaches players, so
    // the entity's own visibility must not apply on this route.
    entityFindFirst.mockReset().mockResolvedValue({
      campaignId: "campaign-1",
      visibility: "STORYTELLER",
      ownerUserId: null,
    });
    userFindById.mockReset().mockResolvedValue(activeUser());
  });

  it("serves the file the grant names, to a member of its campaign", async () => {
    const res = makeRes();

    await serveSharedImage(makeReq(urlFor(), sessionCookie()), res, uploadsDir);

    expect(res.writeHead).toHaveBeenCalledWith(200, {
      "Content-Type": "image/png",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    });
    expect(createReadStream).toHaveBeenCalledWith(
      join(uploadsDir, "entity-1", "portrait.png"),
    );
    expect(pipe).toHaveBeenCalledWith(res);
  });

  it("returns 401 without a session, before touching the disk", async () => {
    const res = makeRes();

    await serveSharedImage(makeReq(urlFor()), res, uploadsDir);

    expect(res.writeHead).toHaveBeenCalledWith(401);
    expect(existsSync).not.toHaveBeenCalled();
  });

  // The token is not a capability. Someone who leaves the campaign — or who
  // was handed the URL and was never in it — gets nothing, whatever the
  // signature says and however long it has left to run.
  it("returns 403 for an authenticated non-member", async () => {
    campaignMemberFindUnique.mockResolvedValue(null);
    const res = makeRes();

    await serveSharedImage(makeReq(urlFor(), sessionCookie()), res, uploadsDir);

    expect(res.writeHead).toHaveBeenCalledWith(403);
    expect(createReadStream).not.toHaveBeenCalled();
  });

  it("returns 401 for a banned account holding a valid token", async () => {
    userFindById.mockResolvedValue(activeUser({ banned: true }));
    const res = makeRes();

    await serveSharedImage(makeReq(urlFor(), sessionCookie()), res, uploadsDir);

    expect(res.writeHead).toHaveBeenCalledWith(401);
  });

  it.each([
    ["a forged token", "/shared-images/not.a.token"],
    ["an empty token", "/shared-images/"],
    [
      "a session JWT presented as one",
      `/shared-images/${jwt.sign({ sub: "user-1", path: IMAGE_PATH, campaignId: "campaign-1" }, JWT_SECRET, { algorithm: "HS256" })}`,
    ],
  ])("returns 404 for %s", async (_label, url) => {
    const res = makeRes();

    await serveSharedImage(makeReq(url, sessionCookie()), res, uploadsDir);

    expect(res.writeHead).toHaveBeenCalledWith(404);
    expect(createReadStream).not.toHaveBeenCalled();
  });

  it("returns 404 when the file is gone from disk", async () => {
    existsSync.mockReturnValue(false);
    const res = makeRes();

    await serveSharedImage(makeReq(urlFor(), sessionCookie()), res, uploadsDir);

    expect(res.writeHead).toHaveBeenCalledWith(404);
  });

  // The grants this API mints are validated before signing, so this can only
  // fire if a future caller mints one from somewhere else — which is exactly
  // why the escape check is repeated here rather than assumed.
  it("refuses a grant whose path escapes the uploads directory", async () => {
    const res = makeRes();

    await serveSharedImage(
      makeReq(urlFor("/uploads/../../etc/passwd"), sessionCookie()),
      res,
      uploadsDir,
    );

    expect(res.writeHead).toHaveBeenCalledWith(404);
    expect(createReadStream).not.toHaveBeenCalled();
  });

  it("checks membership of the campaign in the grant, not one the caller picked", async () => {
    const res = makeRes();

    await serveSharedImage(
      makeReq(urlFor(IMAGE_PATH, "campaign-9"), sessionCookie()),
      res,
      uploadsDir,
    );

    expect(campaignMemberFindUnique).toHaveBeenCalledWith({
      where: {
        campaignId_userId: { campaignId: "campaign-9", userId: "user-1" },
      },
    });
  });

  // A grant lives for hours; the record it was minted from may not. Once the
  // NPC is deleted (its portrait stays on disk) or the file belongs to some
  // other campaign's record, the grant must stop working.
  it("returns 404 once the file's owner no longer exists", async () => {
    entityFindFirst.mockResolvedValue(null);
    const res = makeRes();

    await serveSharedImage(makeReq(urlFor(), sessionCookie()), res, uploadsDir);

    expect(res.writeHead).toHaveBeenCalledWith(404);
    expect(createReadStream).not.toHaveBeenCalled();
  });

  it("returns 404 when the file's owner belongs to another campaign", async () => {
    entityFindFirst.mockResolvedValue({
      campaignId: "campaign-2",
      visibility: "PUBLIC",
      ownerUserId: null,
    });
    const res = makeRes();

    await serveSharedImage(makeReq(urlFor(), sessionCookie()), res, uploadsDir);

    expect(res.writeHead).toHaveBeenCalledWith(404);
    expect(createReadStream).not.toHaveBeenCalled();
  });

  it("ignores a query string appended to the URL", async () => {
    const res = makeRes();

    await serveSharedImage(
      makeReq(`${urlFor()}?cachebust=1`, sessionCookie()),
      res,
      uploadsDir,
    );

    expect(res.writeHead).toHaveBeenCalledWith(200, expect.anything());
  });
});
