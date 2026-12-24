import type { FormEvent } from "react";
import { useState } from "react";
import { Link as RouterLink } from "react-router-dom";
import { useMutation } from "urql";
import type { CombinedError } from "urql";
import {
  Button,
  Form,
  FormError,
  FormField,
  Input,
  Link,
} from "@campaignos/ui";

import { RequestPasswordResetDocument } from "../gql/graphql";
import styles from "./AuthPage.module.css";

// A rate-limited request is the one failure worth naming: the limiter keys on
// the submitted input and the client IP, never on whether an account exists,
// so saying "slow down" reveals nothing about the address. Everything else
// keeps the enumeration-safe success copy.
function rateLimitMessage(error: CombinedError | undefined): string | null {
  const rateLimited = error?.graphQLErrors?.find(
    (graphQLError) => graphQLError.extensions?.code === "TOO_MANY_REQUESTS",
  );
  if (!rateLimited) {
    return null;
  }
  const retryAfterMs = Number(rateLimited.extensions?.retryAfterMs);
  if (Number.isFinite(retryAfterMs) && retryAfterMs > 0) {
    const minutes = Math.ceil(retryAfterMs / 60_000);
    return `Too many requests — try again in ${
      minutes === 1 ? "a minute" : `${minutes} minutes`
    }.`;
  }
  return "Too many requests — try again in a few minutes.";
}

export function ForgotPasswordPage() {
  const [{ fetching }, requestReset] = useMutation(
    RequestPasswordResetDocument,
  );
  const [submitted, setSubmitted] = useState(false);
  const [rateLimitError, setRateLimitError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setRateLimitError(null);
    const form = new FormData(event.currentTarget);
    const result = await requestReset({ email: String(form.get("email")) });

    const limited = rateLimitMessage(result.error);
    if (limited) {
      setRateLimitError(limited);
      return;
    }

    // Otherwise always show the same notice, whether or not the email matched
    // an account — the mutation itself never reveals that, and the UI
    // shouldn't either. Any other failure (network down, server error) is
    // deliberately folded into the same copy too: a user who never gets the
    // email retries from the same page.
    setSubmitted(true);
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
        <h1 className={styles.title}>Reset your password</h1>
        {submitted ? (
          <p className={styles.subtitle}>
            If an account exists for that email, we&rsquo;ve sent a link to
            reset your password.
          </p>
        ) : (
          <>
            <p className={styles.subtitle}>
              Enter your email and we&rsquo;ll send you a reset link.
            </p>
            <Form onSubmit={handleSubmit}>
              <FormError>{rateLimitError}</FormError>
              <FormField label="Email" htmlFor="email">
                <Input
                  id="email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                />
              </FormField>
              <Button type="submit" disabled={fetching} fullWidth>
                {fetching ? "Sending…" : "Send reset link"}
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
