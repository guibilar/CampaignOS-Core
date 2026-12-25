import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "urql";
import { Check, Crown, DoorOpen, Mail, UserMinus, X } from "lucide-react";
import {
  Badge,
  Button,
  EmptyState,
  FormError,
  Icon,
  IconButton,
  Select,
  UserAvatar,
} from "@campaignos/ui";

import {
  CampaignDocument,
  CampaignInvitesDocument,
  LeaveCampaignDocument,
  MeDocument,
  RemoveCampaignMemberDocument,
  RevokeCampaignInviteDocument,
  TransferCampaignOwnershipDocument,
  UpdateCampaignMemberRoleDocument,
} from "../gql/graphql";
import type { CampaignRole } from "../gql/graphql";
import { useConfirmDelete } from "../hooks/useConfirmDelete";
import { resolveAvatarUrl } from "../lib/apiOrigin";
import { accessEndedNotice } from "../lib/campaignAccess";
import { useCampaignContext } from "../lib/CampaignContext";
import { useLiveRefresh } from "../lib/LiveUpdatesContext";
import { formatGraphQLError } from "../lib/graphqlError";
import { formatDate } from "../lib/timestamps";
import { useWindowChromeSync } from "../lib/WindowChromeContext";
import { windowQueryGate } from "./WindowQueryGate";
import { StaleNotice } from "./StaleNotice";
import { ROLES, ROLE_LABELS } from "../lib/campaignRoles";
import { leaveBackGuard } from "../lib/mobileBackGuard";
import type { DashboardNoticeState } from "./CampaignAccessEndedListener";
import { InviteMemberDialog } from "./InviteMemberDialog";
import { useLatestError } from "../hooks/useLatestError";
import styles from "./MembersWindow.module.css";

const ASSIGNABLE_ROLES = ROLES.filter((role) => role !== "OWNER");

export function MembersWindow() {
  const { campaignId, role: myRole } = useCampaignContext();
  const navigate = useNavigate();

  // Both queries stay: the roster below lists members, and currentUserId
  // still guards self-removal — only the role derivation moved to context.
  const [{ data: meData }] = useQuery({ query: MeDocument });
  const [{ data: campaignData, fetching, error }, reexecuteCampaign] = useQuery(
    {
      query: CampaignDocument,
      variables: { id: campaignId },
    },
  );

  const [removeState, removeMember] = useMutation(RemoveCampaignMemberDocument);
  const [leaveState, leaveCampaign] = useMutation(LeaveCampaignDocument);
  const [updateRoleState, updateRole] = useMutation(
    UpdateCampaignMemberRoleDocument,
  );
  const [transferState, transferOwnership] = useMutation(
    TransferCampaignOwnershipDocument,
  );

  const currentUserId = meData?.me?.id;
  const members = campaignData?.campaign?.members ?? [];
  const isOwner = myRole === "OWNER";

  const [{ data: invitesData }, reexecuteInvites] = useQuery({
    query: CampaignInvitesDocument,
    variables: { campaignId },
    pause: !isOwner,
  });
  const [revokeState, revokeInvite] = useMutation(RevokeCampaignInviteDocument);
  const pendingInvites = (invitesData?.campaignInvites ?? []).filter(
    (invite) => invite.status === "PENDING",
  );

  const [inviteDialogOpen, setInviteDialogOpen] = useState(false);
  const [confirmingLeave, setConfirmingLeave] = useState(false);
  // Removing a member is the one destructive row action that used to fire
  // on a single click — right beside the role picker, where a slip is easy.
  const confirmRemove = useConfirmDelete();
  // Handing the campaign over is irreversible from this side (the old owner
  // becomes a Storyteller and loses MANAGE_MEMBERS), so it confirms too.
  const confirmTransfer = useConfirmDelete();

  function refetch() {
    reexecuteCampaign({ requestPolicy: "network-only" });
  }

  function refetchInvites() {
    // Reexecuting ignores `pause`, and only the Owner may read invites.
    if (!isOwner) return;
    reexecuteInvites({ requestPolicy: "network-only" });
  }

  async function handleRoleChange(userId: string, role: CampaignRole) {
    await updateRole({ input: { campaignId, userId, role } });
    refetch();
  }

  async function handleRemove(userId: string) {
    if (userId === currentUserId) {
      return;
    }
    await removeMember({ campaignId, userId });
    confirmRemove.cancel();
    refetch();
  }

  async function handleTransfer(userId: string) {
    await transferOwnership({ campaignId, userId });
    confirmTransfer.cancel();
    refetch();
  }

  async function handleLeave() {
    const result = await leaveCampaign({ campaignId });
    setConfirmingLeave(false);

    // No longer a member, so there is nothing left to render here — send
    // them back to the campaign list rather than to an empty window.
    // Same navigation CampaignAccessEndedListener makes for the LEFT signal
    // the server also sends: off the mobile Back guard first (a push over it
    // stranded the guard under the dashboard), then a replace carrying the
    // same notice — so whichever of the two lands second replaces the
    // dashboard with itself instead of stacking a second entry.
    if (!result.error) {
      const state: DashboardNoticeState = {
        notice: accessEndedNotice("LEFT"),
      };
      leaveBackGuard(() => navigate("/dashboard", { replace: true, state }));
    }
  }

  async function handleRevoke(inviteId: string) {
    await revokeInvite({ campaignId, inviteId });
    refetchInvites();
  }

  // Two lists, two streams of change. A role edited or a member removed is a
  // MEMBER change; an invite sent, accepted or revoked is an INVITE one — and
  // accepting does both, which is why the server sends both.
  useLiveRefresh(["MEMBER"], refetch);
  useLiveRefresh(["INVITE"], refetchInvites);
  useWindowChromeSync(fetching, refetch);
  const manageError = useLatestError(
    updateRoleState.error,
    removeState.error,
    leaveState.error,
    transferState.error,
    revokeState.error,
  );

  const gate = windowQueryGate({
    fetching: fetching && !campaignData,
    error,
    loaded: Boolean(campaignData),
    noun: "members",
  });
  if (gate) {
    return gate;
  }

  if (!campaignData?.campaign) {
    return <EmptyState>Unable to load members.</EmptyState>;
  }

  return (
    <div className={styles.wrap}>
      <StaleNotice error={error} noun="members" onRetry={refetch} />
      <FormError>{formatGraphQLError(manageError)}</FormError>
      <ul className={styles.list}>
        {members.map((member) => (
          <li key={member.userId} className={styles.row}>
            <span className={styles.email}>
              <UserAvatar
                displayName={member.user.displayName}
                avatarUrl={resolveAvatarUrl(member.user.avatarUrl)}
              />
              {member.user.displayName}
            </span>
            {/* The owner's own row, and Owner as an option on anyone else's,
                are both changes CampaignMemberService always refuses (one
                owner, never orphaned) — offering them only produced an error
                banner that then stayed up. */}
            {isOwner && member.role !== "OWNER" ? (
              <Select
                aria-label={`Role for ${member.user.displayName}`}
                value={member.role}
                disabled={updateRoleState.fetching}
                onChange={(event) =>
                  handleRoleChange(
                    member.userId,
                    event.target.value as CampaignRole,
                  )
                }
              >
                {ASSIGNABLE_ROLES.map((role) => (
                  <option key={role} value={role}>
                    {ROLE_LABELS[role]}
                  </option>
                ))}
              </Select>
            ) : (
              <span className={styles.role}>{ROLE_LABELS[member.role]}</span>
            )}
            {isOwner && member.userId !== currentUserId ? (
              <div className={styles.actions}>
                {confirmTransfer.isConfirming(member.userId) ? (
                  <span className={styles.confirmTransfer}>
                    <span>
                      Make {member.user.displayName} the owner? You'll become a
                      Storyteller.
                    </span>
                    <IconButton
                      icon={Check}
                      label={`Confirm making ${member.user.displayName} the owner`}
                      variant="danger"
                      disabled={transferState.fetching}
                      onClick={() => handleTransfer(member.userId)}
                    />
                    <IconButton
                      icon={X}
                      label="Cancel ownership transfer"
                      variant="ghost"
                      onClick={() => confirmTransfer.cancel()}
                    />
                  </span>
                ) : (
                  <IconButton
                    icon={Crown}
                    label={`Make ${member.user.displayName} the owner`}
                    disabled={transferState.fetching}
                    onClick={() => {
                      confirmRemove.cancel();
                      confirmTransfer.arm(member.userId);
                    }}
                  />
                )}
                {confirmRemove.isConfirming(member.userId) ? (
                  <>
                    <IconButton
                      icon={Check}
                      label={`Confirm removal of ${member.user.displayName}`}
                      variant="danger"
                      disabled={removeState.fetching}
                      onClick={() => handleRemove(member.userId)}
                    />
                    <IconButton
                      icon={X}
                      label="Cancel removal"
                      variant="ghost"
                      onClick={() => confirmRemove.cancel()}
                    />
                  </>
                ) : (
                  <IconButton
                    icon={UserMinus}
                    label={`Remove ${member.user.displayName}`}
                    disabled={removeState.fetching}
                    onClick={() => {
                      confirmTransfer.cancel();
                      confirmRemove.arm(member.userId);
                    }}
                  />
                )}
              </div>
            ) : null}
          </li>
        ))}
      </ul>

      {isOwner ? (
        <Button
          type="button"
          variant="secondary"
          onClick={() => setInviteDialogOpen(true)}
        >
          <Icon icon={Mail} size={15} aria-hidden="true" />
          Invite player
        </Button>
      ) : null}

      {/* Hidden for the OWNER: the server refuses to let them leave, since
          a campaign must always have an owner. Transfer first (the crown
          on another member's row). */}
      {myRole && !isOwner ? (
        confirmingLeave ? (
          <div className={styles.confirmLeave}>
            <span>Leave this campaign? You'll lose access to it.</span>
            <Button
              type="button"
              variant="destructive"
              disabled={leaveState.fetching}
              onClick={handleLeave}
            >
              Leave campaign
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setConfirmingLeave(false)}
            >
              Cancel
            </Button>
          </div>
        ) : (
          <Button
            type="button"
            variant="secondary"
            onClick={() => setConfirmingLeave(true)}
          >
            <Icon icon={DoorOpen} size={15} aria-hidden="true" />
            Leave campaign
          </Button>
        )
      ) : null}

      {isOwner && pendingInvites.length > 0 ? (
        <div className={styles.invites}>
          <h3 className={styles.invitesHeading}>Pending invites</h3>
          <ul className={styles.list}>
            {pendingInvites.map((invite) => (
              <li key={invite.id} className={styles.row}>
                <span className={styles.email}>
                  <UserAvatar
                    displayName={invite.invitedUser.displayName}
                    avatarUrl={resolveAvatarUrl(invite.invitedUser.avatarUrl)}
                  />
                  {invite.invitedUser.displayName}
                </span>
                <span className={styles.role}>
                  {ROLE_LABELS[invite.role]}
                  {/* Expiry is derived, so a week-old invite still reads
                      PENDING — say so rather than pass it off as live. */}
                  {invite.isExpired ? (
                    <>
                      {" "}
                      <Badge variant="warning" size="sm" caps>
                        Expired
                      </Badge>
                    </>
                  ) : null}
                </span>
                <span className={styles.sentDate}>
                  {formatDate(invite.createdAt)}
                </span>
                <div className={styles.actions}>
                  <IconButton
                    icon={UserMinus}
                    label={`Revoke invite for ${invite.invitedUser.displayName}`}
                    disabled={revokeState.fetching}
                    onClick={() => handleRevoke(invite.id)}
                  />
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <InviteMemberDialog
        open={inviteDialogOpen}
        onClose={() => setInviteDialogOpen(false)}
        campaignId={campaignId}
        onInvited={() => {
          setInviteDialogOpen(false);
          refetchInvites();
        }}
      />
    </div>
  );
}
