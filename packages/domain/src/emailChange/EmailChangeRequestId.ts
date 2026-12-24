import { Id } from "../shared/Id";

export type EmailChangeRequestId = Id<"EmailChangeRequest">;

export const EmailChangeRequestId = {
  create: (): EmailChangeRequestId => Id.create<"EmailChangeRequest">(),
  fromString: (value: string): EmailChangeRequestId =>
    Id.fromString<"EmailChangeRequest">(value),
};
