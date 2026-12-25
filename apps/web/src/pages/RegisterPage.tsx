import type { FormEvent } from "react";
import { Link as RouterLink, useSearchParams } from "react-router-dom";
import { useMutation, useQuery } from "urql";
import {
  Button,
  Form,
  FormError,
  FormField,
  Input,
  Link,
} from "@campaignos/ui";

import { AdminInviteByTokenDocument, RegisterDocument } from "../gql/graphql";
import { formatGraphQLError } from "../lib/graphqlError";
import { MIN_PASSWORD_LENGTH, PASSWORD_HINT } from "../lib/passwordRules";
import { clearLinkToken, useLinkToken } from "../lib/linkToken";
import { resetAndNavigate } from "../lib/logout";
import { safeNextPath } from "../lib/nextParam";
import styles from "./AuthPage.module.css";

export function RegisterPage() {
  const token = useLinkToken("register");
  // Keyed so that a newer link opened in this tab starts over.
  return <RegisterContent key={token} token={token} />;
}

function RegisterContent({ token }: { token: string | null }) {
  const [searchParams] = useSearchParams();
  const next = searchParams.get("next");
  const safeNext = safeNextPath(next);
  const [{ error, fetching }, register] = useMutation(RegisterDocument);

  const [
    { data: inviteData, fetching: inviteFetching, error: inviteError },
    reexecuteInvite,
  ] = useQuery({
    query: AdminInviteByTokenDocument,
    variables: { token: token ?? "" },
    pause: !token,
  });

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !invite) {
      return;
    }

    const form = new FormData(event.currentTarget);
    const result = await register({
      input: {
        email: invite.email,
        password: String(form.get("password")),
        inviteToken: token,
        // Omitted rather than sent blank when left empty, so the server
        // applies its own default (the email's local part).
        displayName: String(form.get("displayName")).trim() || undefined,
      },
    });

    if (result.data?.registerUser) {
      clearLinkToken("register", token);
      // A full-page reset for the same reason LoginPage does one: a browser
      // that has had another account signed in still holds their urql cache
      // and localStorage until something clears it. See lib/logout.ts.
      resetAndNavigate(safeNext ?? "/dashboard");
    }
  }

  if (!token) {
    return (
      <main className={styles.auth}>
        <div className={styles.card}>
          <div className={styles.brand}>
            <img className={styles.mark} src="/favicon.svg" alt="" />
            <span className={styles.wordmark}>
              Campaign<b>OS</b>
            </span>
          </div>
          <h1 className={styles.title}>Registration is invite-only</h1>
          <p className={styles.subtitle}>
            You&rsquo;ll need an invite link from a CampaignOS admin to create
            an account.
          </p>
          <p className={styles.switch}>
            Already have an account?{" "}
            <Link as={RouterLink} to="/login">
              Sign in
            </Link>
          </p>
        </div>
      </main>
    );
  }

  if (inviteFetching) {
    return (
      <main className={styles.auth}>
        <div className={styles.card}>
          <p className={styles.subtitle}>Loading invite…</p>
        </div>
      </main>
    );
  }

  const invite = inviteData?.adminInviteByToken;

  // A failed lookup (rate limited, offline) is not a rejected invite: the
  // server answers an invalid token with null, never with an error. Same
  // split AcceptInvitePage makes.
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
          <Button
            type="button"
            onClick={() => reexecuteInvite({ requestPolicy: "network-only" })}
          >
            Try again
          </Button>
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

  return (
    <main className={styles.auth}>
      <div className={styles.card}>
        <div className={styles.brand}>
          <img className={styles.mark} src="/favicon.svg" alt="" />
          <span className={styles.wordmark}>
            Campaign<b>OS</b>
          </span>
        </div>
        <h1 className={styles.title}>Create your account</h1>
        <p className={styles.subtitle}>
          Start building worlds, sessions, and story.
        </p>
        <Form onSubmit={handleSubmit}>
          <FormError>{formatGraphQLError(error)}</FormError>
          <FormField label="Email" htmlFor="email">
            <Input
              id="email"
              name="email"
              type="email"
              value={invite.email}
              readOnly
            />
          </FormField>
          <FormField label="Display name (optional)" htmlFor="displayName">
            <Input
              id="displayName"
              name="displayName"
              autoComplete="nickname"
              maxLength={60}
              placeholder={invite.email.split("@")[0]}
            />
          </FormField>
          <FormField label="Password" htmlFor="password">
            <Input
              id="password"
              name="password"
              type="password"
              autoComplete="new-password"
              minLength={MIN_PASSWORD_LENGTH}
              aria-describedby="password-hint"
              required
            />
            <p id="password-hint" className={styles.fieldHint}>
              {PASSWORD_HINT}
            </p>
          </FormField>
          <Button type="submit" disabled={fetching} fullWidth>
            {fetching ? "Creating account…" : "Create account"}
          </Button>
        </Form>
        <p className={styles.switch}>
          Already have an account?{" "}
          <Link
            as={RouterLink}
            to={
              safeNext
                ? `/login?next=${encodeURIComponent(safeNext)}`
                : "/login"
            }
          >
            Sign in
          </Link>
        </p>
      </div>
    </main>
  );
}
