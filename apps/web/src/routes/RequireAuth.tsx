import { Button, EmptyState } from "@campaignos/ui";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useQuery, type CombinedError } from "urql";

import { MeDocument } from "../gql/graphql";

export interface RequireAuthProps {
  // Present only on routes that need more than a session — today just the
  // sysadmin area. An authenticated user without the role is bounced to the
  // dashboard rather than login: they're signed in, just not allowed here.
  role?: "SYSADMIN";
}

// The one route guard. network-only on purpose: a guard answering "is this
// session still valid?" from the cache would wave through a session the
// server has since revoked.
export function RequireAuth({ role }: RequireAuthProps) {
  const location = useLocation();
  const [{ data, fetching, error }, reexecute] = useQuery({
    query: MeDocument,
    requestPolicy: "network-only",
  });

  if (fetching) {
    return null;
  }

  // A failed `me` is not an answer to "is this session valid?": an API
  // restart, a dropped connection or a rate limit used to read as signed out
  // and bounce a signed-in reader to a login form they didn't need. Only a
  // null `me` (or an explicit UNAUTHENTICATED) means signed out.
  if (error && !data?.me && !isUnauthenticated(error)) {
    return (
      <EmptyState
        variant="panel"
        role="alert"
        title="Couldn't reach CampaignOS."
        action={
          <Button
            variant="primary"
            onClick={() => reexecute({ requestPolicy: "network-only" })}
          >
            Try again
          </Button>
        }
      >
        Check your connection and try again.
      </EmptyState>
    );
  }

  if (!data?.me) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }

  if (role && data.me.role !== role) {
    return <Navigate to="/dashboard" replace />;
  }

  return <Outlet />;
}

function isUnauthenticated(error: CombinedError): boolean {
  return error.graphQLErrors.some(
    (graphQLError) => graphQLError.extensions?.code === "UNAUTHENTICATED",
  );
}
