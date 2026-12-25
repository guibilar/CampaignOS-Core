import { Button, EmptyState } from "@campaignos/ui";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useState } from "react";
import { useQuery, type CombinedError } from "urql";

import { MeDocument } from "../gql/graphql";
import type { MeQuery } from "../gql/graphql";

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

  // Once verified, only an answer takes the page away. This guard wraps every
  // signed-in route, so blanking it on a failed or in-flight re-read unmounted
  // the whole desktop and every unsaved draft on it.
  const [verified, setVerified] = useState<MeQuery["me"]>(null);
  if (!fetching && data?.me && data.me !== verified) {
    setVerified(data.me);
  }
  const unanswered =
    fetching || Boolean(error && !data?.me && !isUnauthenticated(error));
  const me = unanswered ? verified : data?.me;

  if (fetching && !me) {
    return null;
  }

  // A failed `me` is not an answer to "is this session valid?": an API
  // restart, a dropped connection or a rate limit used to read as signed out
  // and bounce a signed-in reader to a login form they didn't need. Only a
  // null `me` (or an explicit UNAUTHENTICATED) means signed out.
  if (unanswered && !me) {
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

  if (!me) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?next=${next}`} replace />;
  }

  if (role && me.role !== role) {
    return <Navigate to="/dashboard" replace />;
  }

  return <Outlet />;
}

function isUnauthenticated(error: CombinedError): boolean {
  return error.graphQLErrors.some(
    (graphQLError) => graphQLError.extensions?.code === "UNAUTHENTICATED",
  );
}
