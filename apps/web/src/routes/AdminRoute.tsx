import { RequireAuth } from "./RequireAuth";

// ProtectedRoute plus the SYSADMIN gate — see RequireAuth for the shared
// logic the two used to duplicate.
export function AdminRoute() {
  return <RequireAuth role="SYSADMIN" />;
}
