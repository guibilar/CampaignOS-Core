import { describe, expect, it } from "vitest";

import { ValidationError } from "../shared";
import { SheetChangeRequest } from "./SheetChangeRequest";
import { SheetChangeRequestId } from "./SheetChangeRequestId";
import { SheetChangeRequestStatus } from "./SheetChangeRequestStatus";

const validProps = {
  campaignId: "campaign-1",
  entityId: "entity-1",
  requesterUserId: "user-1",
  proposedExtensionValues: { str: 60, name: "Alice", dead: false },
};

describe("SheetChangeRequest.create", () => {
  it("starts PENDING with no reviewer", () => {
    const request = SheetChangeRequest.create(validProps);

    expect(request.Status).toBe(SheetChangeRequestStatus.PENDING);
    expect(request.isPending()).toBe(true);
    expect(request.ReviewerUserId).toBeNull();
    expect(request.ReviewedAt).toBeNull();
    expect(request.ProposedExtensionValues).toEqual(
      validProps.proposedExtensionValues,
    );
  });

  it("refuses an array or a string rather than copying it into an object", () => {
    for (const proposal of [[1, 2], "sheet"]) {
      expect(() =>
        SheetChangeRequest.create({
          ...validProps,
          proposedExtensionValues: proposal as never,
        }),
      ).toThrow(ValidationError);
    }
  });

  it("copies the proposal instead of aliasing the caller's object", () => {
    const proposal: Record<string, string | number | boolean | null> = {
      str: 60,
    };
    const request = SheetChangeRequest.create({
      ...validProps,
      proposedExtensionValues: proposal,
    });

    proposal.str = 99;

    expect(request.ProposedExtensionValues).toEqual({ str: 60 });
  });

  it("rejects a non-scalar proposed value", () => {
    expect(() =>
      SheetChangeRequest.create({
        ...validProps,
        proposedExtensionValues: {
          nested: { deep: true },
        } as never,
      }),
    ).toThrow(ValidationError);
  });
});

describe("review transitions", () => {
  it("approve stamps the reviewer and reviewedAt", () => {
    const request = SheetChangeRequest.create(validProps);

    request.approve("reviewer-1");

    expect(request.Status).toBe(SheetChangeRequestStatus.APPROVED);
    expect(request.ReviewerUserId).toBe("reviewer-1");
    expect(request.ReviewedAt).toBeInstanceOf(Date);
    expect(request.isPending()).toBe(false);
  });

  it("reject stamps the reviewer and reviewedAt", () => {
    const request = SheetChangeRequest.create(validProps);

    request.reject("reviewer-1");

    expect(request.Status).toBe(SheetChangeRequestStatus.REJECTED);
    expect(request.ReviewerUserId).toBe("reviewer-1");
    expect(request.ReviewedAt).toBeInstanceOf(Date);
  });

  it.each(["approve", "reject"] as const)(
    "refuses to %s a request twice",
    (action) => {
      const request = SheetChangeRequest.create(validProps);
      request[action]("reviewer-1");

      expect(() => request[action]("reviewer-2")).toThrow(ValidationError);
    },
  );

  it("refuses to approve a rejected request", () => {
    const request = SheetChangeRequest.create(validProps);
    request.reject("reviewer-1");

    expect(() => request.approve("reviewer-2")).toThrow(ValidationError);
  });
});

describe("supersedeProposal", () => {
  it("replaces the proposal on a pending request", () => {
    const request = SheetChangeRequest.create(validProps);

    request.supersedeProposal({ str: 70 });

    expect(request.ProposedExtensionValues).toEqual({ str: 70 });
    expect(request.Status).toBe(SheetChangeRequestStatus.PENDING);
  });

  it("refuses on a reviewed request", () => {
    const request = SheetChangeRequest.create(validProps);
    request.approve("reviewer-1");

    expect(() => request.supersedeProposal({ str: 70 })).toThrow(
      ValidationError,
    );
  });

  it("validates the replacement proposal's shape", () => {
    const request = SheetChangeRequest.create(validProps);

    expect(() => request.supersedeProposal({ bad: [] } as never)).toThrow(
      ValidationError,
    );
  });
});

describe("rehydrate", () => {
  it("round-trips a reviewed request", () => {
    const id = SheetChangeRequestId.create();
    const reviewedAt = new Date("2026-08-01T10:00:00Z");
    const request = SheetChangeRequest.rehydrate({
      id,
      campaignId: "campaign-1",
      entityId: "entity-1",
      requesterUserId: "user-1",
      proposedExtensionValues: { str: 60 },
      status: SheetChangeRequestStatus.APPROVED,
      reviewerUserId: "reviewer-1",
      reviewedAt,
      createdAt: new Date("2026-07-31T10:00:00Z"),
      updatedAt: reviewedAt,
    });

    expect(request.Id).toBe(id);
    expect(request.Status).toBe(SheetChangeRequestStatus.APPROVED);
    expect(request.isPending()).toBe(false);
    expect(request.ReviewerUserId).toBe("reviewer-1");
  });

  it("rejects a stored proposal with a non-scalar value", () => {
    expect(() =>
      SheetChangeRequest.rehydrate({
        id: SheetChangeRequestId.create(),
        campaignId: "campaign-1",
        entityId: "entity-1",
        requesterUserId: "user-1",
        proposedExtensionValues: { bad: {} } as never,
        status: SheetChangeRequestStatus.PENDING,
        reviewerUserId: null,
        reviewedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      }),
    ).toThrow(ValidationError);
  });
});
