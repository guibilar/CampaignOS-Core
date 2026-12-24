import { Id } from "../shared/Id";

export type AudioTrackId = Id<"AudioTrack">;

export const AudioTrackId = {
  create: (): AudioTrackId => Id.create<"AudioTrack">(),
  fromString: (value: string): AudioTrackId =>
    Id.fromString<"AudioTrack">(value),
};
