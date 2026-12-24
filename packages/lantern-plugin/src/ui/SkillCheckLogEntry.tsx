import type { DiceLogEntrySlotProps } from "@campaignos/plugin-sdk/ui";
import type { SkillCheckMetadata } from "../dice/skillCheck";

export function SkillCheckLogEntry({
  description,
}: DiceLogEntrySlotProps<SkillCheckMetadata>) {
  return (
    <span data-tier={description.tier ?? undefined}>
      <strong>{description.summary}</strong> {description.detail}
    </span>
  );
}
