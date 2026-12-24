import { describe, expect, it, vi } from "vitest";
import {
  ApiTokenRepository,
  AuthenticationError,
  UserId,
} from "@campaignos/domain";

import { ApiTokenService } from "./ApiTokenService";

function repository(
  overrides: Partial<ApiTokenRepository> = {},
): ApiTokenRepository {
  return {
    findById: vi.fn(),
    findByTokenHash: vi.fn(),
    listLiveByUser: vi.fn(),
    revokeAllForUser: vi.fn(),
    revokeAllForClient: vi.fn(),
    create: vi.fn(),
    createForCurrentOwner: vi.fn().mockResolvedValue(true),
    update: vi.fn(),
    touchLastUsedAt: vi.fn(),
    ...overrides,
  };
}

const userId = UserId.create().toString();
const dto = { name: "Laptop", scope: "READ_ONLY" as const };

describe("ApiTokenService.createToken", () => {
  // The mint re-checks the owner under a row lock as it inserts, so a reset
  // or ban landing mid-request cannot leave behind a token its revocation
  // already ran past.
  it("inserts through the owner re-check when given the session's stamp", async () => {
    const repo = repository();
    const stamp = new Date("2026-11-01T00:00:00.000Z");

    const created = await new ApiTokenService(repo).createToken(
      userId,
      dto,
      stamp,
    );

    expect(repo.createForCurrentOwner).toHaveBeenCalledWith(
      created.apiToken,
      stamp,
    );
    expect(repo.create).not.toHaveBeenCalled();
  });

  it("refuses, returning no plaintext, when the owner moved meanwhile", async () => {
    const repo = repository({
      createForCurrentOwner: vi.fn().mockResolvedValue(false),
    });

    await expect(
      new ApiTokenService(repo).createToken(userId, dto, new Date()),
    ).rejects.toBeInstanceOf(AuthenticationError);
  });
});
