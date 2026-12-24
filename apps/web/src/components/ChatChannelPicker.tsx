import { Badge, Combobox } from "@campaignos/ui";
import type { ComboboxOption } from "@campaignos/ui";

import type { CampaignRole, ChatMessageVisibility } from "../gql/graphql";
import { isWritingRole } from "../hooks/useCampaignRole";
import styles from "./ChatChannelPicker.module.css";

export interface ChatChannelMember {
  userId: string;
  role: CampaignRole;
  user: { displayName: string };
}

export interface ChatChannel {
  visibility: ChatMessageVisibility;
  // Only meaningful for WHISPER; the server rejects recipients on any other
  // level, so the caller must clear these when the visibility changes.
  recipientUserIds: string[];
}

export interface ChatChannelPickerProps {
  members: ChatChannelMember[];
  // Excluded from the whisper list: whispering to yourself is a note.
  currentUserId: string | undefined;
  role: CampaignRole | undefined;
  value: ChatChannel;
  onChange: (channel: ChatChannel) => void;
  disabled?: boolean;
}

/**
 * Picks which channel a message goes to: the party, the Storyteller tier, or
 * a whisper to specific members.
 *
 * Two controls rather than one, because the two questions are different
 * shapes — "which level" is a single choice (a searchable `Combobox`, the
 * same control `BroadcastTargetPicker` uses), while "to whom" is a set. The
 * recipient row only appears for a whisper, so the ordinary case stays a
 * single dropdown next to the composer.
 *
 * Toggle chips rather than a multi-select: a table is a handful of people,
 * the chips show the whole roster and the current selection at a glance, and
 * a mis-addressed whisper is the failure this control exists to prevent.
 */
export function ChatChannelPicker({
  members,
  currentUserId,
  role,
  value,
  onChange,
  disabled = false,
}: ChatChannelPickerProps) {
  // The same tier the server enforces in canAuthorChatMessageVisibility —
  // mirrored here so the option isn't offered only to fail.
  const canUseStorytellerChannel = isWritingRole(role);

  const options: ComboboxOption[] = [
    { id: "PARTY", label: "Party" },
    ...(canUseStorytellerChannel
      ? [{ id: "STORYTELLER", label: "Storyteller only" }]
      : []),
    { id: "WHISPER", label: "Whisper…" },
  ];

  const whisperable = members.filter(
    (member) => member.userId !== currentUserId,
  );

  function handleVisibilityChange(next: string) {
    // Recipients are cleared on every level change rather than remembered:
    // carrying a stale recipient list into a party message and back out again
    // is how someone whispers to the wrong person.
    onChange({
      visibility: next as ChatMessageVisibility,
      recipientUserIds: [],
    });
  }

  function toggleRecipient(userId: string) {
    const next = value.recipientUserIds.includes(userId)
      ? value.recipientUserIds.filter((id) => id !== userId)
      : [...value.recipientUserIds, userId];

    onChange({ visibility: value.visibility, recipientUserIds: next });
  }

  return (
    <div className={styles.wrap}>
      <Combobox
        id="chat-channel"
        aria-label="Channel"
        className={styles.channel}
        value={value.visibility}
        onChange={handleVisibilityChange}
        options={options}
        disabled={disabled}
      />

      {value.visibility === "WHISPER" ? (
        <div
          className={styles.recipients}
          role="group"
          aria-label="Whisper recipients"
        >
          {whisperable.length === 0 ? (
            <span className={styles.empty}>
              Nobody else is in this campaign yet.
            </span>
          ) : (
            whisperable.map((member) => {
              const selected = value.recipientUserIds.includes(member.userId);
              return (
                <Badge
                  key={member.userId}
                  as="button"
                  size="sm"
                  aria-pressed={selected}
                  disabled={disabled}
                  onClick={() => toggleRecipient(member.userId)}
                >
                  {member.user.displayName}
                </Badge>
              );
            })
          )}
        </div>
      ) : null}
    </div>
  );
}
