import { Id } from "../shared/Id";

export type AdminAuditEntryId = Id<"AdminAuditEntry">;

export const AdminAuditEntryId = {
  create: (): AdminAuditEntryId => Id.create<"AdminAuditEntry">(),
  fromString: (value: string): AdminAuditEntryId =>
    Id.fromString<"AdminAuditEntry">(value),
};
