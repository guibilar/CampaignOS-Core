import { Id } from "../shared/Id";

export type SoundscapeChannelId = Id<"SoundscapeChannel">;

export const SoundscapeChannelId = {
  create: (): SoundscapeChannelId => Id.create<"SoundscapeChannel">(),
  fromString: (value: string): SoundscapeChannelId =>
    Id.fromString<"SoundscapeChannel">(value),
};
