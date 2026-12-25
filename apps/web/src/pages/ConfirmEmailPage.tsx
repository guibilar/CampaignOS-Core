import { useEffect, useRef, useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import { useMutation } from "urql";
import { Button, Link } from "@campaignos/ui";

import { ConfirmEmailChangeDocument } from "../gql/graphql";
import { formatGraphQLError } from "../lib/graphqlError";
import { clearLinkToken, useLinkToken } from "../lib/linkToken";
import styles from "./AuthPage.module.css";

const RETRY_ALREADY_USED_MESSAGE =
  "This link was already used — if you just confirmed, sign in with your new email.";

// Outside ProtectedRoute, like /reset-password/:token: confirming ends every
// session issued before the change, so the person following this link is
// very often not (or no longer) signed in.
export function ConfirmEmailPage() {
  const token = useLinkToken("confirmEmail");
  // Keyed so that a newer link opened in this tab starts over.
  return <ConfirmEmailContent key={token} token={token} />;
}

function ConfirmEmailContent({ token }: { token: string | null }) {
  const [, confirmEmailChange] = useMutation(ConfirmEmailChangeDocument);
  // No token at all — a reload after the link was used (it is cleared on
  // success) or a bare visit — is a spent link, not a confirmation still on
  // its way: "pending" would read "Confirming your email…" forever.
  const [status, setStatus] = useState<"pending" | "done" | "failed" | "retry">(
    token ? "pending" : "failed",
  );
  // Bumped by "Try again" after a transient failure, re-running the effect.
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(
    token ? null : "This confirmation link is no longer valid.",
  );

  // The link is single-use, so React 18's double-invoked effect in dev would
  // otherwise burn the token on the first call and report the second as
  // invalid.
  const attempted = useRef<number | null>(null);

  useEffect(() => {
    if (!token || attempted.current === attempt) {
      return;
    }
    attempted.current = attempt;

    confirmEmailChange({ token }).then((result) => {
      // Only the server saying the link is spent or expired (a
      // ValidationError) ends it. A rate limit or a dropped connection says
      // nothing about the link, and clearing the token then would throw away
      // one that still works.
      const rejected = result.error?.graphQLErrors.some(
        (graphQLError) => graphQLError.extensions?.code === "BAD_USER_INPUT",
      );
      if (result.error && !rejected) {
        setError(
          formatGraphQLError(result.error) ??
            "Couldn't reach the server. Try again in a moment.",
        );
        setStatus("retry");
        return;
      }
      clearLinkToken("confirmEmail", token);
      if (result.error) {
        // On a retry, "spent" most likely means the earlier attempt DID
        // confirm and only its response was lost on the way back — the
        // failure that offered the retry was the connection, not the link.
        // Saying "no longer valid" then sends someone whose email has already
        // changed off to request another confirmation.
        setError(
          attempt > 0
            ? RETRY_ALREADY_USED_MESSAGE
            : (formatGraphQLError(result.error) ??
                "This confirmation link is no longer valid."),
        );
        setStatus("failed");
        return;
      }
      setStatus("done");
    });
  }, [token, confirmEmailChange, attempt]);

  return (
    <main className={styles.auth}>
      <div className={styles.card}>
        <div className={styles.brand}>
          <img className={styles.mark} src="/favicon.svg" alt="" />
          <span className={styles.wordmark}>
            Campaign<b>OS</b>
          </span>
        </div>

        {status === "pending" ? (
          <>
            <h1 className={styles.title}>Confirming your email…</h1>
            <p className={styles.subtitle}>This will only take a moment.</p>
          </>
        ) : null}

        {status === "done" ? (
          <>
            <h1 className={styles.title}>Email confirmed</h1>
            <p className={styles.subtitle}>
              Your account now uses this address. You&rsquo;ve been signed out
              everywhere — sign in again with your new email.
            </p>
          </>
        ) : null}

        {status === "retry" ? (
          <>
            <h1 className={styles.title}>Couldn&rsquo;t confirm yet</h1>
            <p className={styles.subtitle}>{error}</p>
            <Button
              type="button"
              onClick={() => {
                setStatus("pending");
                setAttempt((n) => n + 1);
              }}
            >
              Try again
            </Button>
          </>
        ) : null}

        {status === "failed" ? (
          <>
            <h1 className={styles.title}>Link no longer valid</h1>
            <p className={styles.subtitle}>{error}</p>
          </>
        ) : null}

        <p className={styles.switch}>
          <Link as={RouterLink} to="/login">
            Back to sign in
          </Link>
        </p>
      </div>
    </main>
  );
}
