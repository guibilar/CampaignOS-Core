import { useCallback, useState } from "react";

// The two-click delete pattern the list windows share: a delete button arms a
// per-row confirmation, and only the row whose id is held stays armed. One id
// at a time, because two simultaneously-armed delete confirmations is a
// misclick waiting to happen.
export function useConfirmDelete<T = string>() {
  const [confirmingId, setConfirmingId] = useState<T | null>(null);

  const arm = useCallback((id: T) => setConfirmingId(id), []);
  const cancel = useCallback(() => setConfirmingId(null), []);
  const isConfirming = useCallback(
    (id: T) => confirmingId === id,
    [confirmingId],
  );

  return { confirmingId, arm, cancel, isConfirming };
}
