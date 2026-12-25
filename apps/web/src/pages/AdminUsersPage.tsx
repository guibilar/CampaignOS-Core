import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useClient, useMutation, useQuery } from "urql";
import type { CombinedError } from "urql";
import {
  Ban,
  Crown,
  Mail,
  ShieldCheck,
  ShieldOff,
  UserMinus,
} from "lucide-react";
import {
  Badge,
  Button,
  FormError,
  Icon,
  IconButton,
  SettingsSection,
  VisuallyHidden,
  cx,
} from "@campaignos/ui";

import {
  AdminAuditLogDocument,
  AdminInvitesDocument,
  AdminOwnedCampaignsDocument,
  AdminUsersDocument,
  BanUserDocument,
  DemoteFromSysAdminDocument,
  MeDocument,
  PromoteToSysAdminDocument,
  RevokeAdminInviteDocument,
  UnbanUserDocument,
} from "../gql/graphql";
import type { AdminUsersQuery } from "../gql/graphql";
import { formatGraphQLError } from "../lib/graphqlError";
import { formatDate } from "../lib/timestamps";
import { AdminInviteDialog } from "../components/AdminInviteDialog";
import { AdminOwnedCampaignsPanel } from "../components/AdminOwnedCampaignsPanel";
import styles from "./AdminUsersPage.module.css";

const PAGE_SIZE = 30;

type AdminUser = AdminUsersQuery["adminUsers"]["users"][number];

// (createdAt, id): users sharing the boundary instant are neither skipped
// nor repeated, which a createdAt-only cursor could not promise.
type UserCursor = { before: string; beforeId: string };

function cursorKey(cursor: UserCursor | null): string | null {
  return cursor ? `${cursor.before}|${cursor.beforeId}` : null;
}

export function AdminUsersPage() {
  const navigate = useNavigate();
  const [{ data: meData }] = useQuery({ query: MeDocument });

  const client = useClient();
  const [cursor, setCursor] = useState<UserCursor | null>(null);
  const currentKey = cursorKey(cursor);
  const [loadedUsers, setLoadedUsers] = useState<AdminUser[]>([]);
  // Tracks which page cursors have already been merged into loadedUsers, so
  // the effect below only appends a given page once — without this, a
  // fetched `data` object that isn't referentially stable across renders
  // (as happens under test doubles, and isn't guaranteed by urql either)
  // would re-append the same page on every render and loop forever.
  const loadedCursors = useRef<Set<string | null>>(new Set());

  // Set by refetchUsers once it has had to jump back from a later page: the
  // page-1 read that follows is a NEW operation (different `before`), which a
  // reexecute issued in the same tick cannot reach — that one goes out with
  // the old cursor — so the fresh read has to be asked for here instead.
  const [forceFreshUsers, setForceFreshUsers] = useState(false);
  const [
    { data: usersData, fetching, error, operation: usersOperation },
    reexecuteUsers,
  ] = useQuery({
    query: AdminUsersDocument,
    variables: {
      before: cursor?.before ?? null,
      beforeId: cursor?.beforeId ?? null,
      limit: PAGE_SIZE,
    },
    requestPolicy: forceFreshUsers ? "network-only" : undefined,
  });
  const [{ data: invitesData, error: invitesError }, reexecuteInvites] =
    useQuery({
      query: AdminInvitesDocument,
    });

  // urql keeps the PREVIOUS page's data on the result while the next page is
  // in flight. Merging on the cursor alone therefore appended page one a
  // second time the moment `before` moved, marked the new cursor done, and
  // then skipped the real page two when it landed. So a result is merged only
  // once it has settled, and only if it answers the cursor we are on now.
  const operationVariables = usersOperation?.variables as
    { before?: string | null; beforeId?: string | null } | undefined;
  const operationKey =
    operationVariables === undefined
      ? undefined
      : operationVariables.before
        ? `${operationVariables.before}|${operationVariables.beforeId ?? ""}`
        : null;
  useEffect(() => {
    if (
      !usersData?.adminUsers ||
      fetching ||
      (operationKey !== undefined && operationKey !== currentKey) ||
      loadedCursors.current.has(currentKey)
    ) {
      return;
    }
    loadedCursors.current.add(currentKey);
    setLoadedUsers((prev) => [...prev, ...usersData.adminUsers.users]);
  }, [usersData, currentKey, fetching, operationKey]);

  const [banState, banUser] = useMutation(BanUserDocument);
  const [unbanState, unbanUser] = useMutation(UnbanUserDocument);
  const [promoteState, promote] = useMutation(PromoteToSysAdminDocument);
  const [demoteState, demote] = useMutation(DemoteFromSysAdminDocument);
  const [revokeState, revokeInvite] = useMutation(RevokeAdminInviteDocument);

  const [inviteDialogOpen, setInviteDialogOpen] = useState(false);
  // The last row action's error, cleared when the next one succeeds. Each
  // urql mutation keeps its own last error forever, so reading them straight
  // off the mutation states left a failed demote's message on screen after a
  // later ban had worked.
  const [manageError, setManageError] = useState<string | null>(null);
  // Set before the owned-campaigns lookup a ban awaits, so a second click
  // during it can't open a second confirm.
  const [banningUserId, setBanningUserId] = useState<string | null>(null);
  const [showAuditLog, setShowAuditLog] = useState(false);
  const [reassigningUserId, setReassigningUserId] = useState<string | null>(
    null,
  );

  const [{ data: auditData, error: auditError }, reexecuteAudit] = useQuery({
    query: AdminAuditLogDocument,
    variables: { limit: PAGE_SIZE },
    // Only fetched once the tab is opened — the list is unbounded history
    // and most visits to this page never look at it.
    pause: !showAuditLog,
  });

  const currentUserId = meData?.me?.id;
  const hasMore = usersData?.adminUsers?.hasMore ?? false;
  // Expiry is derived, not stored: a week-old invite still reads PENDING, so
  // it's listed with an Expired badge rather than passing for a live one.
  const pendingInvites = (invitesData?.adminInvites ?? []).filter(
    (invite) => invite.status === "PENDING",
  );

  function refetchUsers() {
    // Every action that lands here (ban, unban, promote, demote) also writes
    // an audit row.
    if (showAuditLog) {
      reexecuteAudit({ requestPolicy: "network-only" });
    }
    loadedCursors.current.clear();
    setLoadedUsers([]);
    if (cursor === null) {
      reexecuteUsers({ requestPolicy: "network-only" });
      return;
    }
    setForceFreshUsers(true);
    setCursor(null);
  }

  function refetchInvites() {
    reexecuteInvites({ requestPolicy: "network-only" });
    // Creating or revoking an invite writes an audit row, but neither
    // mutation returns anything the audit query's cache keys on.
    if (showAuditLog) {
      reexecuteAudit({ requestPolicy: "network-only" });
    }
  }

  function handleLoadMore() {
    const oldest = loadedUsers[loadedUsers.length - 1];
    if (oldest?.createdAt) {
      // The forced re-read was for page one only; leaving it on turned every
      // later page into a network-only read.
      setForceFreshUsers(false);
      setCursor({ before: oldest.createdAt, beforeId: oldest.id });
    }
  }

  // Records the outcome of one row action: its error if it failed, or a clean
  // slate if it worked.
  function settle(
    result: { error?: CombinedError },
    fallback: string,
  ): boolean {
    if (result.error) {
      setManageError(formatGraphQLError(result.error) ?? fallback);
      return false;
    }
    setManageError(null);
    return true;
  }

  async function handleBan(user: AdminUser) {
    if (user.id === currentUserId || banningUserId) {
      return;
    }
    setBanningUserId(user.id);
    try {
      // A banned owner can't sign in to hand their campaigns on, so say so
      // before it happens. A failed lookup doesn't block the ban.
      const owned = await client
        .query(
          AdminOwnedCampaignsDocument,
          { userId: user.id },
          { requestPolicy: "network-only" },
        )
        .toPromise();
      const campaigns = owned.data?.adminOwnedCampaigns;
      // Not "owns nothing": the warning below is the whole point of asking.
      if (owned.error || !campaigns) {
        setManageError(
          "Couldn't check which campaigns this user owns, so they were not banned. Try again.",
        );
        return;
      }
      if (
        campaigns.length > 0 &&
        !window.confirm(
          `${user.email ?? user.displayName} owns ${campaigns.length} campaign${
            campaigns.length === 1 ? "" : "s"
          } (${campaigns.map((c) => c.name).join(", ")}). ` +
            "Nobody can manage them until you reassign them from this page. Ban anyway?",
        )
      ) {
        return;
      }
      if (
        settle(await banUser({ userId: user.id }), "Couldn't ban this user.")
      ) {
        refetchUsers();
      }
    } finally {
      setBanningUserId(null);
    }
  }

  async function handleUnban(userId: string) {
    if (settle(await unbanUser({ userId }), "Couldn't unban this user.")) {
      refetchUsers();
    }
  }

  // Both role changes are one click from a dense row of look-alike icons,
  // and both are platform-wide: a SysAdmin can ban anyone and read every
  // account's email. So each asks first.
  async function handlePromote(user: AdminUser) {
    const who = user.email ?? user.displayName;
    if (
      !window.confirm(
        `Make ${who} a SysAdmin? They will be able to see every account, ` +
          "ban users, issue invites and change other admins' roles.",
      )
    ) {
      return;
    }
    if (
      settle(await promote({ userId: user.id }), "Couldn't promote this user.")
    ) {
      refetchUsers();
    }
  }

  async function handleDemote(user: AdminUser) {
    const self = user.id === currentUserId;
    const who = user.email ?? user.displayName;
    if (
      !window.confirm(
        self
          ? "Remove your own SysAdmin role? You will lose access to this " +
              "page immediately, and only another SysAdmin can give it back."
          : `Remove ${who}'s SysAdmin role? They will lose access to the ` +
              "admin pages.",
      )
    ) {
      return;
    }
    if (
      !settle(await demote({ userId: user.id }), "Couldn't demote this user.")
    ) {
      return;
    }
    if (self) {
      // This page is SysAdmin-only; staying on it would only show errors.
      navigate("/dashboard");
      return;
    }
    refetchUsers();
  }

  async function handleRevoke(inviteId: string) {
    if (
      settle(await revokeInvite({ inviteId }), "Couldn't revoke this invite.")
    ) {
      refetchInvites();
    }
  }

  return (
    <main>
      <header className={styles.header}>
        <div>
          <h1>Users</h1>
          <p className={styles.lede}>Manage accounts, bans, and invites.</p>
        </div>
        <div className={styles.headerActions}>
          <Button onClick={() => setInviteDialogOpen(true)}>
            <Icon icon={Mail} size={15} aria-hidden="true" />
            Invite user
          </Button>
          <Button
            variant="secondary"
            onClick={() => setShowAuditLog((open) => !open)}
          >
            {showAuditLog ? "Hide audit log" : "Audit log"}
          </Button>
          <Button variant="secondary" onClick={() => navigate("/dashboard")}>
            Back to dashboard
          </Button>
        </div>
      </header>

      <FormError>{manageError}</FormError>

      {fetching && loadedUsers.length === 0 ? (
        <p className={styles.status}>Loading users…</p>
      ) : null}
      {error ? (
        <p className={styles.status}>{formatGraphQLError(error)}</p>
      ) : null}

      {showAuditLog ? (
        <SettingsSection
          title="Audit log"
          className={cx(styles.panel, styles.auditSection)}
        >
          {!auditData ? (
            <p className={styles.status}>
              {auditError
                ? (formatGraphQLError(auditError) ??
                  "Couldn't load the audit log.")
                : "Loading audit log…"}
            </p>
          ) : auditData.adminAuditLog.entries.length === 0 ? (
            <p className={styles.status}>No recorded actions yet.</p>
          ) : (
            <ul className={styles.list}>
              {auditData?.adminAuditLog.entries.map((entry) => (
                <li key={entry.id} className={styles.row}>
                  <span className={styles.primary}>{entry.action}</span>
                  <span className={styles.role}>
                    {entry.actor?.displayName ?? "system"}
                    {entry.target ? ` → ${entry.target.displayName}` : ""}
                    {!entry.target && entry.targetType
                      ? ` → ${entry.targetType}`
                      : ""}
                  </span>
                  <span className={styles.sentDate}>
                    {formatDate(entry.createdAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </SettingsSection>
      ) : null}

      <SettingsSection className={styles.panel}>
        {/* Column labels for the grid the rows lay out on from 900px up.
            Below that the rows collapse back to a flow of stacked cells and
            a fixed header would label nothing, so it's hidden in CSS. */}
        <div className={styles.tableHead} aria-hidden="true">
          <span>User</span>
          <span>Role</span>
          <span>Joined</span>
          <span>Last seen</span>
          <span />
        </div>

        <ul className={styles.list}>
          {loadedUsers.map((user) => (
            <li key={user.id} className={cx(styles.row, styles.userRow)}>
              {/* SysAdmin-only view, so the email resolves here and is worth
                  showing alongside the display name for identification. */}
              <span className={styles.identity}>
                <span className={styles.name}>{user.displayName}</span>
                {/* Only a separator for the one-line phone layout; the
                    desktop grid stacks the email under the name and hides
                    it. Decorative either way. */}
                <span className={styles.separator} aria-hidden="true">
                  {" · "}
                </span>
                <span className={styles.email}>{user.email}</span>
              </span>
              <span className={styles.roleCell}>
                <span className={styles.role}>{user.role}</span>
                {user.isBanned ? (
                  <Badge variant="danger" size="sm" caps>
                    Banned
                  </Badge>
                ) : null}
              </span>
              {/* Two bare dates side by side. The column headings label
                  them on a desktop grid but are decorative to a screen
                  reader (and absent entirely below 900px), so each cell
                  carries its own label. */}
              <span className={styles.sentDate}>
                <VisuallyHidden>Joined </VisuallyHidden>
                {formatDate(user.createdAt)}
              </span>
              <span className={styles.sentDate}>
                <VisuallyHidden>Last seen </VisuallyHidden>
                {formatDate(user.lastLoginAt)}
              </span>
              <div className={styles.actions}>
                {user.role !== "SYSADMIN" ? (
                  <IconButton
                    icon={ShieldCheck}
                    label={`Promote ${user.email} to SysAdmin`}
                    disabled={promoteState.fetching}
                    onClick={() => handlePromote(user)}
                  />
                ) : (
                  // Offered on your own row too: stepping down is how a
                  // handoff ends, and the server refuses to demote the last
                  // SysAdmin regardless of who asked.
                  <IconButton
                    icon={ShieldOff}
                    label={`Demote ${user.email} from SysAdmin`}
                    disabled={demoteState.fetching}
                    onClick={() => handleDemote(user)}
                  />
                )}
                {user.isBanned ? (
                  <IconButton
                    icon={Crown}
                    label={`Reassign campaigns owned by ${user.email}`}
                    aria-expanded={reassigningUserId === user.id}
                    onClick={() =>
                      setReassigningUserId((open) =>
                        open === user.id ? null : user.id,
                      )
                    }
                  />
                ) : null}
                {user.isBanned ? (
                  <IconButton
                    icon={UserMinus}
                    label={`Unban ${user.email}`}
                    disabled={unbanState.fetching}
                    onClick={() => handleUnban(user.id)}
                  />
                ) : (
                  <IconButton
                    icon={Ban}
                    label={`Ban ${user.email}`}
                    variant="danger"
                    disabled={
                      banState.fetching ||
                      banningUserId !== null ||
                      user.id === currentUserId
                    }
                    onClick={() => handleBan(user)}
                  />
                )}
              </div>
              {reassigningUserId === user.id ? (
                <AdminOwnedCampaignsPanel
                  userId={user.id}
                  email={user.email ?? user.displayName}
                  onTransferred={() => {
                    if (showAuditLog) {
                      reexecuteAudit({ requestPolicy: "network-only" });
                    }
                  }}
                />
              ) : null}
            </li>
          ))}
        </ul>

        {hasMore ? (
          <div className={styles.loadMore}>
            <Button
              variant="secondary"
              onClick={handleLoadMore}
              disabled={fetching}
            >
              Load more
            </Button>
          </div>
        ) : null}
      </SettingsSection>

      {invitesError && !invitesData ? (
        <p className={styles.status}>Couldn't load the pending invites.</p>
      ) : null}
      {pendingInvites.length > 0 ? (
        <SettingsSection title="Pending invites" className={styles.panel}>
          <ul className={styles.list}>
            {pendingInvites.map((invite) => (
              <li key={invite.id} className={styles.row}>
                <span className={styles.primary}>
                  {invite.email}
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
                  <VisuallyHidden>Invited </VisuallyHidden>
                  {formatDate(invite.createdAt)}
                </span>
                <div className={styles.actions}>
                  <IconButton
                    icon={UserMinus}
                    label={`Revoke invite for ${invite.email}`}
                    disabled={revokeState.fetching}
                    onClick={() => handleRevoke(invite.id)}
                  />
                </div>
              </li>
            ))}
          </ul>
        </SettingsSection>
      ) : null}

      <AdminInviteDialog
        open={inviteDialogOpen}
        onClose={() => setInviteDialogOpen(false)}
        onInvited={() => {
          setInviteDialogOpen(false);
          refetchInvites();
        }}
      />
    </main>
  );
}
