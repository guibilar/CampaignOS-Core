import type { FormEvent } from "react";
import { Link as RouterLink, useSearchParams } from "react-router-dom";
import { useMutation } from "urql";
import {
  Button,
  Form,
  FormError,
  FormField,
  Input,
  Link,
} from "@campaignos/ui";

import { LoginDocument } from "../gql/graphql";
import { formatGraphQLError } from "../lib/graphqlError";
import { resetAndNavigate } from "../lib/logout";
import { safeNextPath } from "../lib/nextParam";
import styles from "./AuthPage.module.css";

export function LoginPage() {
  const [searchParams] = useSearchParams();
  const next = searchParams.get("next");
  const safeNext = safeNextPath(next);
  const [{ error, fetching }, login] = useMutation(LoginDocument);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const form = new FormData(event.currentTarget);
    const result = await login({
      input: {
        email: String(form.get("email")),
        password: String(form.get("password")),
      },
    });

    if (result.data?.login) {
      // resetAndNavigate, not an in-SPA navigate: this tab may still be
      // holding the urql cache and localStorage of whoever was signed in
      // before, and a cache-first query on the far side would hand their
      // campaigns to the person who just signed in. See lib/logout.ts.
      resetAndNavigate(safeNext ?? "/dashboard");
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
        <h1 className={styles.title}>Welcome back</h1>
        <p className={styles.subtitle}>Sign in to open your campaigns.</p>
        <Form onSubmit={handleSubmit}>
          <FormError>{formatGraphQLError(error)}</FormError>
          <FormField label="Email" htmlFor="email">
            <Input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              required
            />
          </FormField>
          <FormField label="Password" htmlFor="password">
            <Input
              id="password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
            />
          </FormField>
          <Button type="submit" disabled={fetching} fullWidth>
            {fetching ? "Signing in…" : "Sign in"}
          </Button>
        </Form>
        <p className={styles.switch}>
          <Link as={RouterLink} to="/forgot-password">
            Forgot password?
          </Link>
        </p>
        <p className={styles.switch}>
          Need an account?{" "}
          <Link
            as={RouterLink}
            to={
              safeNext
                ? `/register?next=${encodeURIComponent(safeNext)}`
                : "/register"
            }
          >
            Create one
          </Link>
        </p>
      </div>
    </main>
  );
}
