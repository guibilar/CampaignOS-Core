import { RequireAuth } from "./RequireAuth";

// Kept as a named wrapper (rather than exporting RequireAuth under two
// names) so route configs and tests keep reading as "protected" vs "admin".
export function ProtectedRoute() {
  return <RequireAuth />;
}
