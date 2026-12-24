import type { SheetChangeRequest } from "./SheetChangeRequest";
import type { SheetChangeRequestStatus } from "./SheetChangeRequestStatus";

export interface SheetChangeRequestRepository {
  findById(id: string): Promise<SheetChangeRequest | null>;
  /** The entity's single live PENDING request, if any (partial unique index). */
  findPendingByEntity(entityId: string): Promise<SheetChangeRequest | null>;
  findByCampaign(
    campaignId: string,
    status?: SheetChangeRequestStatus,
  ): Promise<SheetChangeRequest[]>;
  create(request: SheetChangeRequest): Promise<void>;
  update(request: SheetChangeRequest): Promise<void>;
  /**
   * Writes `request` only if the stored row still has the `expected` status
   * and updatedAt — the compare-and-set every review and resubmission goes
   * through. Returns false when the row changed in between (or is gone).
   * Without it, an approve that loaded proposal P1 saved its whole row back
   * over a resubmitted P2, and a resubmission could flip a just-approved
   * request back to PENDING.
   */
  updateIfUnchanged(
    request: SheetChangeRequest,
    expected: { status: SheetChangeRequestStatus; updatedAt: Date },
  ): Promise<boolean>;
}
