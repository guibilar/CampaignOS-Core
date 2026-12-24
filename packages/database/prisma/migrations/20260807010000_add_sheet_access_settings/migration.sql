-- Campaign-level toggle: player-owner sheet changes require a writer's
-- approval (SheetChangeRequest) instead of applying directly.
ALTER TABLE "Campaign" ADD COLUMN "requireSheetApproval" BOOLEAN NOT NULL DEFAULT false;

-- Whether an entity's extensionValues are readable by PLAYER/OBSERVER.
-- Defaults false — existing non-CHARACTER sheets (Tome/Artifact stats etc.)
-- become hidden from players until a writer flips the toggle, the chosen
-- safe-by-default behaviour. CHARACTER sheets ignore the flag entirely
-- (always writer + owning player only).
ALTER TABLE "Entity" ADD COLUMN "sheetPublic" BOOLEAN NOT NULL DEFAULT false;
