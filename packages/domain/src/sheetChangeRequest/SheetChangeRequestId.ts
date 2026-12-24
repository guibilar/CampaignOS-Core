import { Id } from "../shared/Id";

export type SheetChangeRequestId = Id<"SheetChangeRequest">;

export const SheetChangeRequestId = {
  create: (): SheetChangeRequestId => Id.create<"SheetChangeRequest">(),
  fromString: (value: string): SheetChangeRequestId =>
    Id.fromString<"SheetChangeRequest">(value),
};
