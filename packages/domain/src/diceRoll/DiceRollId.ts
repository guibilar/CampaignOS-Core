import { Id } from "../shared/Id";

export type DiceRollId = Id<"DiceRoll">;

export const DiceRollId = {
  create: (): DiceRollId => Id.create<"DiceRoll">(),
  fromString: (value: string): DiceRollId => Id.fromString<"DiceRoll">(value),
};
