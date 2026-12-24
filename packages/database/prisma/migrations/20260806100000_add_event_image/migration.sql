-- AlterTable
-- Nullable with no backfill: no event has an illustration until someone
-- uploads one. Mirrors Entity.image, including the shape of the value —
-- a root-relative `/uploads/<eventId>/<uuid>.<ext>` path, never a URL.
ALTER TABLE "Event" ADD COLUMN     "image" TEXT;
