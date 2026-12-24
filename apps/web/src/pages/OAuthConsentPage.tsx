import type { ReactNode } from "react";
import { useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useMutation, useQuery } from "urql";
import {
  Button,
  Checkbox,
  Form,
  FormError,
  FormField,
  Input,
  Select,
} from "@campaignos/ui";

import type { ApiTokenScope } from "../gql/graphql";
import {
  ApproveOAuthAuthorizationDocument,
  CampaignsDocument,
  OAuthConsentRequestDocument,
} from "../gql/graphql";
import { formatGraphQLError } from "../lib/graphqlError";
import styles from "./AuthPage.module.css";

/**
 * Where a user decides whether an AI client may act as them.
 *
 * This page is the whole of the OAuth flow that a person sees, and it is
 * deliberately in the web app rather than the API. Authenticating someone is
 * already solved here — this route sits inside ProtectedRoute, so a
 * logged-out visitor is bounced to /login?next=… and back, picking up lockout,
 * ban and soft-delete on the way. An authorization server that grew its own
 * login form would be a second place for all of that to be got wrong.
 *
 * The request parameters arrive in the query string rather than from a
 * server-side pending record. That is safe because the approval mutation
 * re-checks every one of them against the database: a hand-forged link can
 * only ever produce a code for a client that really is registered, pointing at
 * a URI that client really did register — which is precisely what arriving
 * here honestly produces.
 */
export function OAuthConsentPage() {
  const [params] = useSearchParams();

  const clientId = params.get("client_id") ?? "";
  const redirectUri = params.get("redirect_uri") ?? "";
  const codeChallenge = params.get("code_challenge") ?? "";
  const codeChallengeMethod = params.get("code_challenge_method") ?? "";
  const state = params.get("state") ?? "";

  const [scope, setScope] = useState<ApiTokenScope>("READ_ONLY");
  const [restrict, setRestrict] = useState(false);
  const [campaignIds, setCampaignIds] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  // Approving mints a token that outlives a password change, so the server
  // asks for the password again rather than trusting the session alone.
  const [currentPassword, setCurrentPassword] = useState("");
  // Set once a redirect back to the client has started (a Deny, or an Allow
  // the server approved) and never cleared: the page is on its way out, and a
  // second click — Deny after Allow already minted a code, or Allow after Deny
  // — would send the client a contradictory second answer. The ref closes the
  // gap before the state update re-renders the buttons disabled.
  const [leaving, setLeaving] = useState(false);
  const leavingRef = useRef(false);

  const [{ data, fetching, error: loadError }] = useQuery({
    query: OAuthConsentRequestDocument,
    variables: { clientId, redirectUri },
    pause: !clientId || !redirectUri,
  });

  const [{ data: campaignsData }] = useQuery({ query: CampaignsDocument });
  const [{ fetching: approving }, approve] = useMutation(
    ApproveOAuthAuthorizationDocument,
  );

  const request = data?.oauthConsentRequest;

  const startLeaving = () => {
    leavingRef.current = true;
    setLeaving(true);
  };

  const deny = () => {
    if (!redirectUri || leavingRef.current || approving) {
      return;
    }

    const target = new URL(redirectUri);

    target.searchParams.set("error", "access_denied");

    if (state) {
      target.searchParams.set("state", state);
    }

    startLeaving();
    window.location.assign(target.toString());
  };

  const allow = async () => {
    if (leavingRef.current) {
      return;
    }
    setError(null);

    // An empty list means *unrestricted* to the server, so ticking the limit
    // and choosing nothing would grant access to every campaign — the
    // opposite of what was asked.
    if (restrict && campaignIds.length === 0) {
      setError("Choose at least one campaign, or turn the limit off.");
      return;
    }

    const result = await approve({
      input: {
        clientId,
        redirectUri,
        codeChallenge,
        codeChallengeMethod,
        scope,
        campaignIds: restrict ? campaignIds : [],
        state: state || null,
        currentPassword,
      },
    });

    if (result.error) {
      setError(formatGraphQLError(result.error) ?? "Couldn't approve this.");
      return;
    }

    const target = result.data?.approveOAuthAuthorization;

    if (target) {
      // A full navigation rather than a router push: the destination belongs
      // to the client, not to this app.
      startLeaving();
      window.location.assign(target);
    }
  };

  if (!clientId || !redirectUri || !codeChallenge) {
    return (
      <ConsentCard>
        <h1 className={styles.title}>Connection request</h1>
        <p className={styles.subtitle}>
          This link is missing information, so there is nothing to approve.
        </p>
      </ConsentCard>
    );
  }

  if (fetching) {
    return null;
  }

  if (loadError || !request) {
    return (
      <ConsentCard>
        <h1 className={styles.title}>Connection request</h1>
        <p className={styles.subtitle}>
          {formatGraphQLError(loadError) ??
            "This connection request is not one we can honour."}
        </p>
      </ConsentCard>
    );
  }

  return (
    <ConsentCard>
      <h1 className={styles.title}>Connect {request.clientName}?</h1>

      <p className={styles.subtitle}>
        <strong>{request.clientName}</strong> is asking to use CampaignOS as
        you. It will be able to do what you can do, limited by what you choose
        below, until you disconnect it from your account page.
      </p>

      {/* The name above is the client's own claim and nothing verifies it.
          The host is not: it was checked against what this client registered,
          so it is the part of this screen worth reading carefully. */}
      <p className={styles.subtitle}>
        You will be sent back to <strong>{request.redirectHost}</strong>. If
        that is not where you expected to end up, deny this request.
      </p>

      <Form
        onSubmit={(event) => {
          event.preventDefault();
          void allow();
        }}
      >
        <FormField label="Access" htmlFor="consentScope">
          <Select
            id="consentScope"
            value={scope}
            onChange={(event) => setScope(event.target.value as ApiTokenScope)}
          >
            <option value="READ_ONLY">Read only</option>
            <option value="READ_WRITE">Read and write</option>
          </Select>
        </FormField>

        <Checkbox
          label="Limit to specific campaigns"
          checked={restrict}
          onChange={(event) => setRestrict(event.target.checked)}
        />

        {restrict && (
          <div>
            {(campaignsData?.campaigns ?? []).map((campaign) => (
              <Checkbox
                key={campaign.id}
                label={campaign.name}
                checked={campaignIds.includes(campaign.id)}
                onChange={(event) =>
                  setCampaignIds((current) =>
                    event.target.checked
                      ? [...current, campaign.id]
                      : current.filter((id) => id !== campaign.id),
                  )
                }
              />
            ))}
          </div>
        )}

        <FormField label="Current password" htmlFor="consentCurrentPassword">
          <Input
            id="consentCurrentPassword"
            type="password"
            autoComplete="current-password"
            required
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
          />
        </FormField>

        <FormError>{error}</FormError>

        <div className={styles.actions}>
          <Button type="submit" disabled={approving || leaving} fullWidth>
            {approving ? "Allowing…" : "Allow"}
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={deny}
            disabled={approving || leaving}
            fullWidth
          >
            Deny
          </Button>
        </div>
      </Form>
    </ConsentCard>
  );
}

// The same card every other sign-in-shaped page uses. This is the screen
// where someone decides what a third party may do as them, so it should look
// like part of the app rather than a bare page someone could imitate.
function ConsentCard({ children }: { children: ReactNode }) {
  return (
    <main className={styles.auth}>
      <div className={styles.card}>
        <div className={styles.brand}>
          <img className={styles.mark} src="/favicon.svg" alt="" />
          <span className={styles.wordmark}>
            Campaign<b>OS</b>
          </span>
        </div>
        {children}
      </div>
    </main>
  );
}
