import { Link as RouterLink } from "react-router-dom";
import { Link } from "@campaignos/ui";

import styles from "./AuthPage.module.css";

// The catch-all route. Same card layout as the auth pages so a dead link
// still lands somewhere that looks like the app.
export function NotFoundPage() {
  return (
    <main className={styles.auth}>
      <div className={styles.card}>
        <h1 className={styles.title}>Page not found</h1>
        <p className={styles.subtitle}>
          There&rsquo;s nothing at this address.
        </p>
        <Link as={RouterLink} to="/dashboard">
          Go to your dashboard
        </Link>
      </div>
    </main>
  );
}
