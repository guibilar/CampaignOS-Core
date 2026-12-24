// Mirrors EntityVisibility's shape. Only PUBLIC is meaningful today — no
// resolver filters on STORYTELLER/PRIVATE yet — but the enum exists now so a
// future hidden/Storyteller-only roll is an application-layer change, not a
// schema one.
export enum DiceRollVisibility {
  PUBLIC = "PUBLIC",
  STORYTELLER = "STORYTELLER",
  PRIVATE = "PRIVATE",
}
