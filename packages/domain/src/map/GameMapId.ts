import { Id } from "../shared/Id";

export type GameMapId = Id<"GameMap">;

export const GameMapId = {
  create: (): GameMapId => Id.create<"GameMap">(),
  fromString: (value: string): GameMapId => Id.fromString<"GameMap">(value),
};
