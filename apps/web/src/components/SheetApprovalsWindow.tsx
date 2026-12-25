import { useMutation, useQuery } from "urql";
import { Button, EmptyState, FormError } from "@campaignos/ui";

import {
  ApproveSheetChangeRequestDocument,
  RejectSheetChangeRequestDocument,
  SheetChangeRequestsDocument,
} from "../gql/graphql";
import type { SheetChangeRequestsQuery } from "../gql/graphql";
import { useCampaignContext } from "../lib/CampaignContext";
import { useLiveRefresh } from "../lib/LiveUpdatesContext";
import { formatGraphQLError } from "../lib/graphqlError";
import { findEntityExtension } from "../lib/pluginUI";
import { formatTimestamp } from "../lib/timestamps";
import { useWindowChromeSync } from "../lib/WindowChromeContext";
import { useLatestError } from "../hooks/useLatestError";
import { StaleNotice } from "./StaleNotice";
import { windowQueryGate } from "./WindowQueryGate";
import styles from "./SheetApprovalsWindow.module.css";

type RequestRow = SheetChangeRequestsQuery["sheetChangeRequests"][number];

type SheetValue = string | number | boolean | null;
type SheetValues = Record<string, SheetValue>;

interface ChangedField {
  key: string;
  label: string;
  current: string;
  proposed: string;
}

// A key missing from one side and an explicit null on the other are the
// same empty field; the diff used to list them as "— → —".
function normalized(value: SheetValue | undefined): SheetValue {
  return value === undefined || value === "" ? null : value;
}

function formatValue(value: SheetValue) {
  if (value === null) {
    return "—";
  }
  if (typeof value === "boolean") {
    return value ? "yes" : "no";
  }
  return String(value);
}

// Variable-length sheet parts (a skill list, an inventory…) are stored as
// one JSON-encoded string field each, which the diff used to print raw — a
// wall of brackets with the one changed entry somewhere inside. Parsed back
// here so the reviewer reads what was added, removed or changed by name.
function parseJson(value: SheetValue): unknown {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  if (!trimmed.startsWith("[") && !trimmed.startsWith("{")) {
    return undefined;
  }
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return undefined;
  }
}

function entryName(entry: unknown, index: number): string {
  if (entry && typeof entry === "object") {
    const record = entry as Record<string, unknown>;
    for (const key of ["name", "label", "title", "key", "id"]) {
      const candidate = record[key];
      if (typeof candidate === "string" && candidate.trim()) {
        const specialization = record.specialization;
        return typeof specialization === "string" && specialization.trim()
          ? `${candidate} (${specialization})`
          : candidate;
      }
    }
  }
  if (typeof entry === "string" || typeof entry === "number") {
    return String(entry);
  }
  return `#${index + 1}`;
}

function describeJsonChange(current: unknown, proposed: unknown): string {
  const before = Array.isArray(current) ? current : [];
  const after = Array.isArray(proposed) ? proposed : [];
  if (!Array.isArray(current) && !Array.isArray(proposed)) {
    return "changed";
  }
  const beforeByName = new Map(
    before.map((entry, index) => [entryName(entry, index), entry]),
  );
  const afterByName = new Map(
    after.map((entry, index) => [entryName(entry, index), entry]),
  );
  const added = [...afterByName.keys()].filter(
    (name) => !beforeByName.has(name),
  );
  const removed = [...beforeByName.keys()].filter(
    (name) => !afterByName.has(name),
  );
  const changed = [...afterByName.keys()].filter(
    (name) =>
      beforeByName.has(name) &&
      JSON.stringify(beforeByName.get(name)) !==
        JSON.stringify(afterByName.get(name)),
  );
  const parts = [
    added.length ? `added ${added.join(", ")}` : null,
    removed.length ? `removed ${removed.join(", ")}` : null,
    changed.length ? `changed ${changed.join(", ")}` : null,
  ].filter(Boolean);
  return parts.length ? parts.join("; ") : "reordered";
}

// The proposal is the whole sheet (sheets save their full field map), so the
// reviewable diff is computed here against the entity's current values —
// labeled via the plugin schema the same way SettingsTab's type-change
// preview labels dropped keys, and unscoped by systemId for the same reason
// given there: one plugin per entityType is a registration-time invariant, so
// the owning schema is unambiguous.
function changedFields(
  entityType: string,
  current: SheetValues,
  proposed: SheetValues,
): ChangedField[] {
  const extension = findEntityExtension(entityType);
  const keys = [
    ...new Set([...Object.keys(current), ...Object.keys(proposed)]),
  ];

  return keys
    .filter((key) => normalized(current[key]) !== normalized(proposed[key]))
    .map((key) => {
      const before = normalized(current[key]);
      const after = normalized(proposed[key]);
      const label =
        extension?.fields.find((field) => field.key === key)?.label ?? key;
      const beforeJson = parseJson(before);
      const afterJson = parseJson(after);
      if (beforeJson !== undefined || afterJson !== undefined) {
        if (JSON.stringify(beforeJson) === JSON.stringify(afterJson)) {
          // Re-encoded (whitespace, key order) but the same content.
          return null;
        }
        return {
          key,
          label,
          current: Array.isArray(beforeJson)
            ? `${beforeJson.length} ${beforeJson.length === 1 ? "entry" : "entries"}`
            : formatValue(before === null ? null : "…"),
          proposed: describeJsonChange(beforeJson, afterJson),
        };
      }
      return {
        key,
        label,
        current: formatValue(before),
        proposed: formatValue(after),
      };
    })
    .filter((change): change is ChangedField => change !== null);
}

function RequestCard({
  request,
  onReviewed,
}: {
  request: RequestRow;
  onReviewed: () => void;
}) {
  const [approveState, approve] = useMutation(
    ApproveSheetChangeRequestDocument,
  );
  const [rejectState, reject] = useMutation(RejectSheetChangeRequestDocument);
  const busy = approveState.fetching || rejectState.fetching;
  const reviewError = useLatestError(approveState.error, rejectState.error);

  const entity = request.entity;
  const changes = entity
    ? changedFields(
        entity.type,
        (entity.extensionValues ?? {}) as SheetValues,
        (request.proposedExtensionValues ?? {}) as SheetValues,
      )
    : [];
  // The entity was edited after the proposal was last (re)submitted. The
  // sheet itself is locked while a request is pending, so this is about the
  // rest of the record — measured from the proposal's latest version, not
  // its first submission, which a resubmission moves past.
  const stale = Boolean(
    entity && new Date(entity.updatedAt) > new Date(request.updatedAt),
  );
  const resubmitted = request.updatedAt !== request.createdAt;

  async function handle(action: "approve" | "reject") {
    const run = action === "approve" ? approve : reject;
    // The version this card shows. A player resubmitting replaces the
    // proposal under the same id; the server refuses a decision on a
    // version the reviewer never saw rather than applying it unread.
    const result = await run({
      id: request.id,
      expectedUpdatedAt: request.updatedAt,
    });
    if (result.data) {
      onReviewed();
    }
  }

  return (
    <li className={styles.card}>
      <div className={styles.cardHeader}>
        <span className={styles.entityName}>
          {entity?.name ?? "(deleted entity)"}
        </span>
        <span className={styles.meta}>
          {request.requesterMember?.user.displayName ?? "Unknown player"} ·{" "}
          {resubmitted ? "updated " : null}
          {formatTimestamp(request.updatedAt)}
        </span>
      </div>
      {stale ? (
        <p className={styles.staleHint}>
          This character was edited after the proposal was submitted — approving
          replaces its sheet with the proposal below.
        </p>
      ) : null}
      {changes.length > 0 ? (
        <ul className={styles.changes}>
          {changes.map((change) => (
            <li key={change.key} className={styles.changeRow}>
              <span className={styles.changeLabel}>{change.label}</span>
              <span className={styles.changeValues}>
                {change.current} <span aria-hidden="true">→</span>{" "}
                <strong>{change.proposed}</strong>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.meta}>No differences from the current sheet.</p>
      )}
      <FormError>{formatGraphQLError(reviewError)}</FormError>
      <div className={styles.actions}>
        <Button
          type="button"
          variant="secondary"
          disabled={busy}
          onClick={() => handle("reject")}
        >
          Reject
        </Button>
        <Button type="button" disabled={busy} onClick={() => handle("approve")}>
          Approve
        </Button>
      </div>
    </li>
  );
}

// Writer-only review queue for player-proposed sheet changes (see the
// campaign's "Require approval for player sheet changes" setting). Listed in
// the window catalog with visibleToRoles OWNER/STORYTELLER/CO_STORYTELLER —
// the API enforces the same gate on the query itself.
export function SheetApprovalsWindow() {
  const { campaignId } = useCampaignContext();

  const [{ data, fetching, error }, reexecute] = useQuery({
    query: SheetChangeRequestsDocument,
    variables: { campaignId, status: "PENDING" as const },
  });

  const refresh = () => reexecute({ requestPolicy: "network-only" });
  // A player submitting a sheet change should appear in the queue without the
  // reviewer having to go looking for it.
  useLiveRefresh(["SHEET_CHANGE_REQUEST"], refresh);
  useWindowChromeSync(fetching, refresh);

  const requests = data?.sheetChangeRequests ?? [];

  const gate = windowQueryGate({
    fetching: fetching && !data,
    error,
    loaded: Boolean(data),
    noun: "sheet approvals",
  });
  if (gate) {
    return gate;
  }

  return (
    <>
      <StaleNotice error={error} noun="sheet approvals" onRetry={refresh} />
      {requests.length === 0 ? (
        <EmptyState>
          No sheet changes waiting for approval. Player submissions land here
          when the campaign requires approval.
        </EmptyState>
      ) : (
        <ul className={styles.list}>
          {requests.map((request) => (
            <RequestCard
              key={request.id}
              request={request}
              onReviewed={refresh}
            />
          ))}
        </ul>
      )}
    </>
  );
}
