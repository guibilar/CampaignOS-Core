import { Id } from "../shared/Id";

export type AdminInviteId = Id<"AdminInvite">;

export const AdminInviteId = {
  create: (): AdminInviteId => Id.create<"AdminInvite">(),
  fromString: (value: string): AdminInviteId =>
    Id.fromString<"AdminInvite">(value),
};
