import { Navigate } from "react-router-dom";
import { useQuery } from "urql";

import { MeDocument } from "../gql/graphql";
import { LoginPage } from "../pages/LoginPage";

// "/" used to render LoginPage unconditionally, showing a sign-in form to a
// user who already has a session. Same network-only policy as RequireAuth:
// the answer decides where the root of the app goes, so it must reflect the
// server's view of the session, not a stale cache.
export function IndexRoute() {
  const [{ data, fetching }] = useQuery({
    query: MeDocument,
    requestPolicy: "network-only",
  });

  if (fetching) {
    return null;
  }

  if (data?.me) {
    return <Navigate to="/dashboard" replace />;
  }

  return <LoginPage />;
}
