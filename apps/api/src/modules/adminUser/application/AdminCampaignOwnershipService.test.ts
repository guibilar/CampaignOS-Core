import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  Campaign,
  CampaignMember,
  User,
  UserId,
  ValidationError,
} from "@campaignos/domain";

import { AdminCampaignOwnershipService } from "./AdminCampaignOwnershipService";

function makeUser(email: string): User {
  return User.create({ email, password: "hashed-password-placeholder" });
}

describe("AdminCampaignOwnershipService", () => {
  const campaignId = "campaign-1";
  let owner: User;
  let storyteller: User;
  let bannedPlayer: User;
  let members: CampaignMember[];
  const campaignMemberRepository = {
    listByUser: vi.fn(),
    listByCampaign: vi.fn(),
  };
  const campaignRepository = { findById: vi.fn() };
  const userRepository = { findById: vi.fn(), findByIds: vi.fn() };
  const campaignMemberService = { transferOwnership: vi.fn() };
  const auditRepository = { record: vi.fn() };
  let service: AdminCampaignOwnershipService;

  beforeEach(() => {
    vi.resetAllMocks();
    owner = makeUser("owner@example.com");
    storyteller = makeUser("st@example.com");
    bannedPlayer = makeUser("banned@example.com");
    bannedPlayer.ban();
    members = [
      CampaignMember.create({ campaignId, userId: owner.Id, role: "OWNER" }),
      CampaignMember.create({
        campaignId,
        userId: storyteller.Id,
        role: "STORYTELLER",
      }),
      CampaignMember.create({
        campaignId,
        userId: bannedPlayer.Id,
        role: "PLAYER",
      }),
    ];
    campaignMemberRepository.listByCampaign.mockResolvedValue(members);
    campaignMemberRepository.listByUser.mockResolvedValue([members[0]]);
    campaignRepository.findById.mockResolvedValue(
      Campaign.create({ name: "The Haunting" }),
    );
    const all = new Map(
      [owner, storyteller, bannedPlayer].map((u) => [u.Id.toString(), u]),
    );
    userRepository.findById.mockImplementation(
      async (id: UserId) => all.get(id.toString()) ?? null,
    );
    userRepository.findByIds.mockImplementation(async (ids: UserId[]) =>
      ids.flatMap((id) => all.get(id.toString()) ?? []),
    );
    service = new AdminCampaignOwnershipService(
      campaignMemberRepository,
      campaignRepository,
      userRepository,
      campaignMemberService,
      auditRepository,
    );
  });

  it("lists owned campaigns with only members who can sign in as candidates", async () => {
    const owned = await service.listOwnedCampaigns(owner.Id.toString());

    expect(owned).toEqual([
      {
        id: campaignId,
        name: "The Haunting",
        candidates: [
          {
            userId: storyteller.Id.toString(),
            displayName: storyteller.DisplayName,
            role: "STORYTELLER",
          },
        ],
      },
    ]);
  });

  it("refuses while the owner can still sign in", async () => {
    await expect(
      service.transferOwnership(
        campaignId,
        storyteller.Id.toString(),
        "admin-1",
      ),
    ).rejects.toThrow(ValidationError);
    expect(campaignMemberService.transferOwnership).not.toHaveBeenCalled();
    expect(auditRepository.record).not.toHaveBeenCalled();
  });

  it("transfers and audits once the owner is banned", async () => {
    owner.ban();
    const adminId = UserId.create().toString();

    await service.transferOwnership(
      campaignId,
      storyteller.Id.toString(),
      adminId,
      "192.0.2.10",
    );

    expect(campaignMemberService.transferOwnership).toHaveBeenCalledWith(
      campaignId,
      storyteller.Id.toString(),
      { onlyIfOwnerCannotSignIn: true, audit: expect.any(Function) },
    );
    // Built by the repository inside the transfer's transaction, from the
    // owner that transaction demoted — never recorded separately after it.
    expect(auditRepository.record).not.toHaveBeenCalled();
    const buildAudit =
      campaignMemberService.transferOwnership.mock.calls[0][2].audit;
    const entry = buildAudit(owner.Id.toString());
    expect(entry.Action).toBe("TRANSFER_CAMPAIGN_OWNERSHIP");
    expect(entry.TargetId).toBe(campaignId);
    expect(entry.Ip).toBe("192.0.2.10");
    expect(entry.Metadata).toEqual({ fromUserId: owner.Id.toString() });
  });
});
