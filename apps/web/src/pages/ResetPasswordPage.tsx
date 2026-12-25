import type { FormEvent } from "react";
import { useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import { useMutation } from "urql";
import {
  Button,
  Form,
  FormError,
  FormField,
  Input,
  Link,
} from "@campaignos/ui";

import { ResetPasswordDocument } from "../gql/graphql";
import { formatGraphQLError } from "../lib/graphqlError";
import { clearLinkToken, useLinkToken } from "../lib/linkToken";
import { MIN_PASSWORD_LENGTH, PASSWORD_HINT } from "../lib/passwordRules";
import styles from "./AuthPage.module.css";

export function ResetPasswordPage() {
  const token = useLinkToken("reset");
  // Keyed so that a newer link opened in this tab starts over.
  return <ResetPasswordContent key={token} token={token} />;
}

function ResetPasswordContent({ token }: { token: string | null }) {
  const [{ error, fetching }, resetPassword] = useMutation(
    ResetPasswordDocument,
  );
  const [mismatchError, setMismatchError] = useState<string | null>(null);
  const [succeeded, setSucceeded] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) {
      return;
    }

    const form = new FormData(event.currentTarget);
    const newPassword = String(form.get("newPassword"));
    const confirmPassword = String(form.get("confirmPassword"));

    if (newPassword !== confirmPassword) {
      setMismatchError("The two passwords don't match.");
      return;
    }
    setMismatchError(null);

    const result = await resetPassword({ token, newPassword });

    if (result.data?.resetPassword) {
      clearLinkToken("reset", token);
      setSucceeded(true);
    }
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
        <h1 className={styles.title}>
          {!token && !succeeded ? "Link no longer valid" : "Set a new password"}
        </h1>
        {!token && !succeeded ? (
          // The token is cleared once used, so this is a reload after success
          // or a visit without a link — a form here could never submit.
          <p className={styles.subtitle}>
            This reset link is invalid, expired, or has already been used.{" "}
            <Link as={RouterLink} to="/forgot-password">
              Request a new one
            </Link>
            .
          </p>
        ) : succeeded ? (
          <p className={styles.subtitle}>
            Your password has been updated. You can now sign in.
          </p>
        ) : (
          <>
            <p className={styles.subtitle}>Choose a new password below.</p>
            <Form onSubmit={handleSubmit}>
              <FormError>
                {mismatchError ?? formatGraphQLError(error)}
              </FormError>
              <FormField label="New password" htmlFor="newPassword">
                <Input
                  id="newPassword"
                  name="newPassword"
                  type="password"
                  autoComplete="new-password"
                  minLength={MIN_PASSWORD_LENGTH}
                  aria-describedby="newPassword-hint"
                  required
                />
                <p id="newPassword-hint" className={styles.fieldHint}>
                  {PASSWORD_HINT}
                </p>
              </FormField>
              <FormField label="Confirm password" htmlFor="confirmPassword">
                <Input
                  id="confirmPassword"
                  name="confirmPassword"
                  type="password"
                  autoComplete="new-password"
                  minLength={MIN_PASSWORD_LENGTH}
                  required
                />
              </FormField>
              <Button type="submit" disabled={fetching} fullWidth>
                {fetching ? "Updating…" : "Update password"}
              </Button>
            </Form>
          </>
        )}
        <p className={styles.switch}>
          <Link as={RouterLink} to="/login">
            Back to sign in
          </Link>
        </p>
      </div>
    </main>
  );
}
