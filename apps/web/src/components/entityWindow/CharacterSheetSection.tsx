import { Suspense, useState } from "react";
import { useMutation, useQuery } from "urql";
import type { CombinedError } from "urql";

import {
  MySheetChangeRequestByIdDocument,
  MySheetChangeRequestDocument,
  SheetChangeRequestsDocument,
  SubmitSheetChangeRequestDocument,
  UpdateEntityDocument,
} from "../../gql/graphql";
import { useDiceRoller } from "../../hooks/useDiceRoller";
import { RollSessionPicker } from "../RollSessionPicker";
import { useCampaignContext } from "../../lib/CampaignContext";
import { formatGraphQLError } from "../../lib/graphqlError";
import { useLiveRefresh } from "../../lib/LiveUpdatesContext";
import { windowQueryGate } from "../WindowQueryGate";
import {
  CHARACTER_SHEET_COMPONENTS,
  findEntityExtension,
  qualifyRollKind,
} from "../../lib/pluginUI";
import type { RollDiceInput } from "@campaignos/plugin-sdk/ui";
import { EntityFieldSchemaForm } from "../EntityFieldSchemaForm";
import type { EntitySummary } from "./types";
import type { EntityDetails } from "./useEntityDetails";
import { Button, EmptyState } from "@campaignos/ui";
import styles from "../EntityWindow.module.css";

// Rendered inline within OverviewTab, not as its own tab — keeps a
// character's stats and the portrait/description/visibility that
// describe the same entity in one scroll instead of two tabs to flip
// between during play. Its extensionValues come from the window's single
// useEntityDetails read (EntitySummary, which most call sites construct,
// has no extensionValues) rather than a query of its own.
//
// Character-named but not character-only: it renders whatever a plugin
// registered for PluginUISlot.CHARACTER_SHEET against this entity.type, which
// includes ITEM-category sheets. The
// user-visible strings here say "sheet" for that reason; the identifiers keep
// the slot's name, which is the plugin-facing contract.
export function CharacterSheetSection({
  entity,
  campaignId,
  isWriter,
  isPcOwner,
  requireSheetApproval,
  details,
  detailsFetching,
  detailsError,
  onRefreshDetails,
  onDirtyChange,
  onRegisterSave,
}: {
  entity: EntitySummary;
  campaignId: string;
  isWriter: boolean;
  isPcOwner: boolean;
  requireSheetApproval: boolean;
  details: EntityDetails | null;
  detailsFetching: boolean;
  detailsError: CombinedError | undefined;
  onRefreshDetails: () => void;
  onDirtyChange: (dirty: boolean) => void;
  onRegisterSave: (save: (() => Promise<void>) | null) => void;
}) {
  const { systemId } = useCampaignContext();
  const [updateState, updateEntity] = useMutation(UpdateEntityDocument);
  const {
    roll,
    needsSessionChoice,
    liveSessions,
    chosenSessionId,
    chooseSession,
  } = useDiceRoller(campaignId, { isWriter });
  const [submitRequestState, submitSheetChangeRequest] = useMutation(
    SubmitSheetChangeRequestDocument,
  );
  // A player-owner's save goes through the approval queue when the campaign
  // demands it; a writer's save always applies directly.
  const savesViaApproval = requireSheetApproval && !isWriter && isPcOwner;
  // Read for any owning player, not only while approval is on: turning the
  // setting off leaves an already-pending request in place (and the sheet
  // locked by it server-side), and the player has to be told why their
  // saves now fail.
  const readsOwnRequest = !isWriter && isPcOwner;
  const [{ data: myRequestData }, refetchMyRequest] = useQuery({
    query: MySheetChangeRequestDocument,
    variables: { entityId: entity.id },
    pause: !readsOwnRequest,
  });
  const ownPending =
    readsOwnRequest && myRequestData?.mySheetChangeRequest?.status === "PENDING"
      ? myRequestData.mySheetChangeRequest
      : null;
  const pendingRequest = savesViaApproval ? ownPending : null;
  // Pending while approval is off: no reviewer is expected, and nothing the
  // player saves can land until a storyteller decides it.
  const orphanedRequest = !requireSheetApproval ? ownPending : null;

  // The last proposal this player had pending. When it stops being pending
  // the banner used to just vanish and the sheet quietly reverted, with no
  // word on whether it had been approved or turned down — so its outcome is
  // read back once, by id, and shown until dismissed.
  const [watchedRequestId, setWatchedRequestId] = useState<string | null>(null);
  if (ownPending && ownPending.id !== watchedRequestId) {
    setWatchedRequestId(ownPending.id);
  }
  const [{ data: outcomeData }, refetchOutcome] = useQuery({
    query: MySheetChangeRequestByIdDocument,
    variables: { id: watchedRequestId ?? "" },
    pause: !readsOwnRequest || !watchedRequestId || Boolean(ownPending),
    requestPolicy: "network-only",
  });
  const outcome =
    !ownPending &&
    watchedRequestId &&
    outcomeData?.mySheetChangeRequestById?.id === watchedRequestId &&
    outcomeData.mySheetChangeRequestById.status !== "PENDING"
      ? outcomeData.mySheetChangeRequestById
      : null;

  // A writer's view of the same thing: while the owning player has a
  // proposal pending, the API refuses direct sheet saves (approval applies
  // the proposal wholesale, so an edit in between would be reverted by it).
  // The same query and live channel the Sheet Approvals window reads, so the
  // lock lifts here the moment a request is approved or rejected there.
  const [{ data: pendingData }, refetchPending] = useQuery({
    query: SheetChangeRequestsDocument,
    variables: { campaignId, status: "PENDING" as const },
    pause: !isWriter,
  });
  useLiveRefresh(["SHEET_CHANGE_REQUEST"], () => {
    if (isWriter) {
      refetchPending({ requestPolicy: "network-only" });
    }
    // The owning player's side of the same decision: without this re-read
    // the "submitted for approval" banner stayed up after a Storyteller had
    // approved or rejected it, until the page was reloaded.
    if (readsOwnRequest) {
      refetchMyRequest({ requestPolicy: "network-only" });
      if (watchedRequestId) {
        refetchOutcome({ requestPolicy: "network-only" });
      }
    }
  });
  const lockedByRequest =
    isWriter &&
    (pendingData?.sheetChangeRequests ?? []).some(
      (request) => request.entityId === entity.id,
    );

  // Only the FIRST load has no data yet to show — a background refetch
  // (urql's `fetching` flips true again any time that query re-executes,
  // e.g. from the titlebar refresh button) must not unmount an already-
  // rendered sheet. Doing so would blow away every bit of local state in
  // the plugin's Component tree (a roll's just-shown result, an
  // unsaved draft edit, mid-scene rolling state) for a fetch the user
  // never asked for and can't see happening.
  const gate = windowQueryGate({
    fetching: detailsFetching && !details,
    error: detailsError,
    loaded: Boolean(details),
    noun: "sheet",
  });
  if (gate) {
    return gate;
  }

  // Not the same branch as the gate's: the query can succeed and still answer
  // with nothing (an entity that lost its extension values), which is neither
  // loading nor an error.
  if (!details) {
    return <EmptyState>Unable to load sheet.</EmptyState>;
  }

  // While the viewer's own proposal is pending, the sheet shows the
  // proposal, not the entity's un-approved values: a resubmission replaces
  // the pending proposal wholesale, so editing from the old values silently
  // dropped every change the first submission carried.
  const extensionValues: EntityDetails["extensionValues"] =
    pendingRequest?.proposedExtensionValues &&
    typeof pendingRequest.proposedExtensionValues === "object"
      ? (pendingRequest.proposedExtensionValues as EntityDetails["extensionValues"])
      : details.extensionValues;

  async function handleSave(
    values: Record<string, string | number | boolean | null>,
  ) {
    if (savesViaApproval) {
      // The proposal is the whole sheet as edited — the same shape a direct
      // save posts. The entity itself is untouched until a storyteller
      // approves, so there's nothing to refetch beyond the request state.
      const result = await submitSheetChangeRequest({
        input: { entityId: entity.id, extensionValues: values },
      });
      if (!result.data?.submitSheetChangeRequest) {
        throw new Error(
          formatGraphQLError(result.error) ??
            "Couldn't submit the sheet change for approval.",
        );
      }
      refetchMyRequest({ requestPolicy: "network-only" });
      return;
    }

    // Thrown, not just left in the mutation state: a plugin sheet learns a
    // save failed only by this promise rejecting (Lanternfall's shows "Couldn't
    // save." from its catch), so a refused save used to look like a success
    // while nothing was written.
    const result = await updateEntity({
      input: { id: entity.id, extensionValues: values },
    });
    if (result.error) {
      throw new Error(
        formatGraphQLError(result.error) ?? "Couldn't save the sheet.",
      );
    }
    onRefreshDetails();
  }

  // Only the keys the sheet's user changed. The patch is merged server-side
  // under the row lock, so a write that landed while the sheet was being
  // edited (combat damage) survives.
  //
  // Not offered while saves go through the approval queue (see the
  // `onSavePatch` prop below). A proposal replaces the pending one wholesale,
  // so a sheet that persists results as they happen, one roll step
  // at a time, would submit one single-field proposal per step,
  // each built on values that don't include the step before, and the queue
  // would end up holding only the last. Without the patch path the sheet
  // keeps those results in its draft and its own Save submits them together.
  async function handleSavePatch(
    patch: Record<string, string | number | boolean | null>,
  ) {
    if (Object.keys(patch).length === 0) return;
    const result = await updateEntity({
      input: { id: entity.id, extensionValuesPatch: patch },
    });
    if (result.error) {
      throw new Error(
        formatGraphQLError(result.error) ?? "Couldn't save the sheet.",
      );
    }
    onRefreshDetails();
  }

  // A plugin sheet's rolls, tagged with this entity and with the sheet's own
  // plugin id stamped onto whatever roll kind it declared. Everything else
  // about the roll — the active session, the audio unlock, the error
  // wording — is useDiceRoller's, shared with every other surface that rolls.
  //
  // Only a CHARACTER is linked to the roll: the API refuses any other
  // category (a roll belongs to whoever rolled it), and an item sheet rolls on behalf of whoever reads it, not itself.
  function handleRollDice(input: RollDiceInput) {
    return roll({
      ...input,
      entityId: entity.category === "CHARACTER" ? entity.id : null,
      kind: input.kind
        ? qualifyRollKind(entity.type, input.kind, systemId)
        : null,
    });
  }

  // What the plugin sheet receives as its `isWriter` prop: "may edit this
  // sheet" — campaign writers and, for a Player Character, its owning
  // player (see CharacterSheetSlotProps).
  const canEditSheet =
    (isWriter || isPcOwner) && !lockedByRequest && !orphanedRequest;

  // Shown while the viewer's own proposal awaits review. The sheet stays
  // editable — a resubmission replaces the pending proposal server-side.
  const outcomeNotice = outcome ? (
    <div className={styles.sheetNotice} role="status">
      <EmptyState>
        {outcome.status === "APPROVED"
          ? "Your sheet change was approved and applied."
          : outcome.reviewerUserId
            ? "A storyteller rejected your sheet change — the sheet shows its current values."
            : "Your pending sheet change was closed without being applied."}
      </EmptyState>
      <Button
        type="button"
        variant="text"
        onClick={() => setWatchedRequestId(null)}
      >
        Dismiss
      </Button>
    </div>
  ) : null;

  // A writer with several live sessions has every roll refused until they
  // say which scene it belongs to. The sheet's own roll error can only say
  // so; the choice is offered here, so a Storyteller whose campaign has the
  // Dice Rolls window turned off isn't left unable to roll from a sheet.
  // Shown for as long as several are live, not only until one is chosen: the
  // choice is also how a Storyteller moves the sheet's rolls to the other
  // scene, and hiding it once made could only be undone from Dice Rolls.
  const sessionChoice =
    isWriter && liveSessions.length > 1 ? (
      <RollSessionPicker
        id={`sheet-roll-session-${entity.id}`}
        liveSessions={liveSessions}
        chosenSessionId={chosenSessionId}
        onChoose={chooseSession}
        hint={
          needsSessionChoice
            ? "Several sessions are live — choose which one this sheet's rolls go to."
            : undefined
        }
      />
    ) : null;

  const pendingBanner = orphanedRequest ? (
    <EmptyState>
      Sheet approval was turned off while your change was waiting for review. It
      hasn&apos;t been applied, and the sheet stays locked until a storyteller
      approves or rejects it in Sheet Approvals.
    </EmptyState>
  ) : pendingRequest ? (
    <EmptyState>
      Sheet changes submitted for approval — a storyteller will review them.
      Saving again replaces the pending submission.
    </EmptyState>
  ) : lockedByRequest ? (
    <EmptyState>
      This sheet is locked while its player&apos;s change request is pending.
      Approve or reject it in Sheet Approvals to edit the sheet again.
    </EmptyState>
  ) : null;

  // Gated by systemId so a leftover or system-switched mismatched entity
  // (see the plugin-leak fix) falls through to the generic field-schema
  // rendering below rather than a foreign plugin's sheet component.
  const Component = findEntityExtension(entity.type, systemId)
    ? CHARACTER_SHEET_COMPONENTS[entity.type]
    : undefined;
  if (Component) {
    return (
      // Keyed on the type: changing an entity's type swaps this for a
      // different plugin sheet over a reconciled set of extensionValues, and
      // without a key React would reuse the old component's state — dirty
      // flags and draft field values belonging to fields that no longer
      // exist. The key forces a fresh mount instead.
      <Suspense key={entity.type} fallback={<EmptyState>Loading…</EmptyState>}>
        {outcomeNotice}
        {pendingBanner}
        {sessionChoice}
        <Component
          entityId={entity.id}
          entityType={entity.type}
          campaignId={campaignId}
          extensionValues={extensionValues}
          savedExtensionValues={details.extensionValues}
          isWriter={canEditSheet}
          onSave={handleSave}
          onSavePatch={savesViaApproval ? undefined : handleSavePatch}
          onRollDice={handleRollDice}
          onDirtyChange={onDirtyChange}
          onRegisterSave={onRegisterSave}
        />
      </Suspense>
    );
  }

  const extension = findEntityExtension(entity.type, systemId);
  if (!extension) {
    // EntityWindow only renders this tab when *some* plugin registers an
    // extension for entity.type — but that extension may belong to a
    // different system than this campaign declares (leftover data from
    // before the campaign-system gate, or a campaign whose system changed
    // after the entity was made). Scoped by systemId, so that case falls
    // through to no sheet rather than a foreign plugin's fields/labels.
    return null;
  }

  return (
    <>
      {outcomeNotice}
      {pendingBanner}
      <EntityFieldSchemaForm
        fields={extension.fields}
        values={extensionValues}
        isWriter={canEditSheet}
        saving={updateState.fetching || submitRequestState.fetching}
        error={formatGraphQLError(updateState.error)}
        onSave={handleSave}
        onDirtyChange={onDirtyChange}
        onRegisterSave={onRegisterSave}
      />
    </>
  );
}
