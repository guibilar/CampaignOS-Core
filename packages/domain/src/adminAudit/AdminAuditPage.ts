import { AdminAuditEntry } from "./AdminAuditEntry";

export interface AdminAuditPage {
  entries: AdminAuditEntry[];
  hasMore: boolean;
}
