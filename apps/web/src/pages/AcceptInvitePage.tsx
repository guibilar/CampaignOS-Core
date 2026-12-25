import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery } from "urql";
import { Button, FormError, UserAvatar } from "@campaignos/ui";

import {
  AcceptCampaignInviteDocument,
  CampaignInviteByTokenDocument,
  LogoutDocument,
  MeDocument,
} from "../gql/graphql";
import { resolveAvatarUrl } from "../lib/apiOrigin";
import { formatGraphQLError } from "../lib/graphqlError";
import { clearLinkToken, useLinkToken } from "../lib/linkToken";
import { LOGOUT_FAILED_MESSAGE, logoutAndReset } from "../lib/logout";
import { ROLE_LABELS } from "../lib/campaignRoles";
import styles from "./AuthPage.module.css";

export function AcceptInvitePage() {
  const token = useLinkToken("invite");
  // Keyed so that a newer link opened in this tab starts over.
  return <AcceptInviteContent key={token} token={token} />;
}

function AcceptInviteContent({ token }: { token: string | null }) {
  const navigate = useNavigate();

  const [{ data: meData, fetching: meFetching, error: meError }, reexecuteMe] =
    useQuery({ query: MeDocument });
  const [
    { data: inviteData, fetching: inviteFetching, error: inviteError },
    reexecuteInvite,
  ] = useQuery({
    query: CampaignInviteByTokenDocument,
    variables: { token: token ?? "" },
    pause: !token,
  });
  const [{ error: acceptError, fetching: accepting }, acceptInvite] =
    useMutation(AcceptCampaignInviteDocument);
  const [, logout] = useMutation(LogoutDocument);
  const [logoutError, setLogoutError] = useState<string | null>(null);

  // The sign-in detour comes back to /invites with no token in the URL at
  // all — a `next` query parameter is logged like any other — and the page
  // finds it again in sessionStorage (see lib/linkToken.ts).
  const nextPath = token ? "/invites" : "/";
  const nextParam = `?next=${encodeURIComponent(nextPath)}`;

  async function handleAccept() {
    if (!token) {
      return;
    }
    const result = await acceptInvite({ token });
    if (result.data?.acceptCampaignInvite) {
      clearLinkToken("invite", token);
      navigate(`/campaigns/${result.data.acceptCampaignInvite.campaignId}`);
    }
  }

  async function handleLogout() {
    setLogoutError(null);
    if (!(await logoutAndReset(() => logout({}), `/login${nextParam}`))) {
      setLogoutError(LOGOUT_FAILED_MESSAGE);
    }
  }

  if (meFetching || inviteFetching) {
    return (
      <main className={styles.auth}>
        <div className={styles.card}>
          <p className={styles.subtitle}>Loading invite…</p>
        </div>
      </main>
    );
  }

  const invite = inviteData?.campaignInviteByToken;

  // A failed lookup (network down, rate-limited) says nothing about the
  // invite itself, so it must not read as "expired or already used" — that
  // tells the invitee to give up on a link that still works.
  if (!invite && inviteError) {
    return (
      <main className={styles.auth}>
        <div className={styles.card}>
          <h1 className={styles.title}>Couldn&rsquo;t load this invite</h1>
          <p className={styles.subtitle}>
            Something went wrong checking the invite. Your link may still be
            fine — try again in a moment.
          </p>
          <FormError>{formatGraphQLError(inviteError)}</FormError>
          <div className={styles.actions}>
            <Button
              type="button"
              onClick={() => reexecuteInvite({ requestPolicy: "network-only" })}
            >
              Try again
            </Button>
          </div>
        </div>
      </main>
    );
  }

  if (!invite) {
    return (
      <main className={styles.auth}>
        <div className={styles.card}>
          <h1 className={styles.title}>Invite no longer valid</h1>
          <p className={styles.subtitle}>
            This invite link is invalid, expired, or has already been used.
          </p>
        </div>
      </main>
    );
  }

  const currentUser = meData?.me;

  const isTarget = currentUser?.id === invite.invitedUserId;

  return (
    <main className={styles.auth}>
      <div className={styles.card}>
        <h1 className={styles.title}>
          You&rsquo;re invited to {invite.campaignName}
        </h1>
        <p className={styles.subtitle}>
          <UserAvatar
            displayName={invite.invitedUserDisplayName}
            avatarUrl={resolveAvatarUrl(invite.invitedUserAvatarUrl)}
          />{" "}
          Join as {ROLE_LABELS[invite.role]} — this invite was sent to{" "}
          {invite.invitedUserDisplayName}.
        </p>

        {!meData && meError ? (
          // Not knowing who is here is not the same as nobody being here:
          // "Sign in" would send a signed-in invitee through a needless login.
          <>
            <FormError>
              Couldn&rsquo;t check whether you&rsquo;re signed in.{" "}
              {formatGraphQLError(meError)}
            </FormError>
            <div className={styles.actions}>
              <Button
                type="button"
                onClick={() => reexecuteMe({ requestPolicy: "network-only" })}
              >
                Try again
              </Button>
            </div>
          </>
        ) : !currentUser ? (
          <div className={styles.actions}>
            <Button
              type="button"
              onClick={() => navigate(`/login${nextParam}`)}
            >
              Sign in
            </Button>
          </div>
        ) : !isTarget ? (
          <>
            <FormError>
              You&rsquo;re signed in as {currentUser.displayName}, but this
              invite was addressed to {invite.invitedUserDisplayName}.
            </FormError>
            <FormError>{logoutError}</FormError>
            <Button type="button" variant="secondary" onClick={handleLogout}>
              Log out
            </Button>
          </>
        ) : (
          <>
            <FormError>{formatGraphQLError(acceptError)}</FormError>
            <Button type="button" onClick={handleAccept} disabled={accepting}>
              {accepting ? "Joining…" : "Accept invite"}
            </Button>
          </>
        )}
      </div>
    </main>
  );
}
