import { Id } from "../shared/Id";

export type CounterId = Id<"Counter">;

export const CounterId = {
  create: (): CounterId => Id.create<"Counter">(),
  fromString: (value: string): CounterId => Id.fromString<"Counter">(value),
};
