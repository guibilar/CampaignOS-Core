import { describe, expect, it } from "vitest";
import {
  SheetChangeRequest,
  SheetChangeRequestStatus,
} from "@campaignos/domain";
import type { SheetChangeRequest as PrismaSheetChangeRequest } from "@campaignos/database";
import { SheetChangeRequestMapper } from "./SheetChangeRequestMapper";

describe("SheetChangeRequestMapper", () => {
  it("maps a persistence record to a domain request", () => {
    const record: PrismaSheetChangeRequest = {
      id: "11111111-1111-1111-1111-111111111111",
      campaignId: "22222222-2222-2222-2222-222222222222",
      entityId: "33333333-3333-3333-3333-333333333333",
      requesterUserId: "44444444-4444-4444-4444-444444444444",
      proposedExtensionValues: { str: 60, nickname: "Sneak" },
      status: "APPROVED",
      reviewerUserId: "55555555-5555-5555-5555-555555555555",
      reviewedAt: new Date("2026-08-01T10:00:00Z"),
      createdAt: new Date("2026-07-31T10:00:00Z"),
      updatedAt: new Date("2026-08-01T10:00:00Z"),
    };

    const request = SheetChangeRequestMapper.toDomain(record);

    expect(request.Id.toString()).toBe(record.id);
    expect(request.CampaignId).toBe(record.campaignId);
    expect(request.EntityId).toBe(record.entityId);
    expect(request.RequesterUserId).toBe(record.requesterUserId);
    expect(request.ProposedExtensionValues).toEqual(
      record.proposedExtensionValues,
    );
    expect(request.Status).toBe(SheetChangeRequestStatus.APPROVED);
    expect(request.ReviewerUserId).toBe(record.reviewerUserId);
    expect(request.ReviewedAt).toEqual(record.reviewedAt);
  });

  it("maps a domain request to a persistence shape", () => {
    const request = SheetChangeRequest.create({
      campaignId: "22222222-2222-2222-2222-222222222222",
      entityId: "33333333-3333-3333-3333-333333333333",
      requesterUserId: "44444444-4444-4444-4444-444444444444",
      proposedExtensionValues: { str: 60 },
    });

    const record = SheetChangeRequestMapper.toPersistence(request);

    expect(record).toEqual({
      id: request.Id.toString(),
      campaignId: request.CampaignId,
      entityId: request.EntityId,
      requesterUserId: request.RequesterUserId,
      proposedExtensionValues: { str: 60 },
      status: SheetChangeRequestStatus.PENDING,
      reviewerUserId: null,
      reviewedAt: null,
      createdAt: request.CreatedAt,
      updatedAt: request.UpdatedAt,
    });
  });
});
