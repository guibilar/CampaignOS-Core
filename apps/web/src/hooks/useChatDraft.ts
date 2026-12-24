import { useCallback, useState } from "react";
import type { Dispatch, SetStateAction } from "react";

/**
 * The chat composer's unsent text, kept outside the window that shows it.
 *
 * Both shells unmount a window's content when it leaves the foreground — the
 * desktop when it is minimized, the mobile shell whenever another app comes
 * to the front — so a draft held in ChatWindow's own state died with it. On a
 * phone that was routine: a Storyteller's push brought the pushed app to the
 * front mid-sentence, and Back returned to an empty composer.
 *
 * sessionStorage rather than context state: it survives the unmount without
 * re-rendering the whole desktop on every keystroke, and survives a reload of
 * the tab too. Per campaign, per user, per tab — the user half because a
 * shared table laptop changes hands in one tab, and the next person must not
 * find the last one's unsent line (logout also clears these keys). Until the
 * user is known nothing is read or written. Storage being unavailable
 * (private mode, quota) degrades to the old in-memory behaviour, never to an
 * error.
 */
export function useChatDraft(
  campaignId: string,
  userId: string | null | undefined,
): [string, Dispatch<SetStateAction<string>>] {
  const key = storageKey("chat-draft", campaignId, userId);
  const [state, setState] = useState(() => ({ key, value: readDraft(key) }));
  // A key that changed (the viewer resolved, or a different user) re-reads
  // rather than carrying the previous identity's text over.
  const current = state.key === key ? state : { key, value: readDraft(key) };
  if (current !== state) {
    setState(current);
  }

  const setDraft = useCallback<Dispatch<SetStateAction<string>>>(
    (action) => {
      setState((prev) => {
        const base = prev.key === key ? prev.value : readDraft(key);
        const next = typeof action === "function" ? action(base) : action;
        writeDraft(key, next);
        return { key, value: next };
      });
    },
    [key],
  );

  return [current.value, setDraft];
}

function storageKey(
  kind: string,
  campaignId: string,
  userId: string | null | undefined,
): string | null {
  return userId ? `campaignos:${kind}:${campaignId}:${userId}` : null;
}

function readDraft(key: string | null): string {
  if (!key) {
    return "";
  }
  try {
    return window.sessionStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

function writeDraft(key: string | null, value: string): void {
  if (!key) {
    return;
  }
  try {
    if (value) {
      window.sessionStorage.setItem(key, value);
    } else {
      window.sessionStorage.removeItem(key);
    }
  } catch {
    // Storage unavailable: the draft lives as long as the window, as before.
  }
}

/** The composer's channel, as useChatChannel persists it. */
export interface PersistedChatChannel {
  visibility: "PARTY" | "STORYTELLER" | "WHISPER";
  recipientUserIds: string[];
}

/**
 * The composer's chosen channel, kept beside the draft for the same reason.
 *
 * The draft outliving the window while the channel did not was a leak: a
 * player whispering to one person had the window unmounted by a push (or a
 * Recents switch, or a minimize), came back to their secret in the composer
 * with the channel reset to Party, and Send posted it to the whole table.
 * The two are one unit — the text was written for an audience — so they are
 * restored together.
 */
export function useChatChannel(
  campaignId: string,
  userId: string | null | undefined,
  fallback: PersistedChatChannel,
): [PersistedChatChannel, (next: PersistedChatChannel) => void] {
  const key = storageKey("chat-channel", campaignId, userId);
  const [state, setState] = useState(() => ({
    key,
    value: readChannel(key) ?? fallback,
  }));
  const current =
    state.key === key ? state : { key, value: readChannel(key) ?? fallback };
  if (current !== state) {
    setState(current);
  }

  const setChannel = useCallback(
    (next: PersistedChatChannel) => {
      setState({ key, value: next });
      if (!key) {
        return;
      }
      try {
        window.sessionStorage.setItem(key, JSON.stringify(next));
      } catch {
        // Storage unavailable: the choice lives as long as the window.
      }
    },
    [key],
  );

  return [current.value, setChannel];
}

const CHANNEL_VISIBILITIES = new Set(["PARTY", "STORYTELLER", "WHISPER"]);

function readChannel(key: string | null): PersistedChatChannel | null {
  if (!key) {
    return null;
  }
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return null;
    }
    const { visibility, recipientUserIds } = parsed as Record<string, unknown>;
    if (
      typeof visibility !== "string" ||
      !CHANNEL_VISIBILITIES.has(visibility) ||
      !Array.isArray(recipientUserIds) ||
      !recipientUserIds.every((id) => typeof id === "string")
    ) {
      return null;
    }
    return {
      visibility: visibility as PersistedChatChannel["visibility"],
      recipientUserIds: recipientUserIds as string[],
    };
  } catch {
    return null;
  }
}
