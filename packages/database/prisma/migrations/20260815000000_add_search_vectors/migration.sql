-- Campaign-wide search (KAN-280). Five searchable content types, each getting
-- a STORED generated tsvector column and a GIN index over it.
--
-- Generated columns rather than expression indexes: an expression index is
-- only used when the query's expression matches it *character for character*,
-- so `to_tsvector('simple', name || description)` in one place and
-- `to_tsvector('simple', coalesce(name,'') || ' ' || description)` in another
-- silently stop sharing an index — the query still returns the right answer,
-- just by sequential scan, which is the kind of regression nothing fails on.
-- A named column cannot drift from itself.
--
-- 'simple' rather than 'english': the searchable text here is dense with
-- proper nouns (Marcus, Arkham, the Gilded Cask) that no stemmer improves,
-- campaigns are written in whatever language the table speaks — this project's
-- own is Portuguese — and picking one language's dictionary would quietly
-- degrade every campaign not written in it. 'simple' also keeps stop words,
-- which matters when half the names in a campaign are "The <something>".
-- As-you-type prefix matching (see SearchQuery.toTsQuery) recovers most of
-- what stemming would have given us.
--
-- Weights: 'A' for the name/title/summary a result is listed under, 'B' for
-- the body. ts_rank_cd's default weighting scores an A hit 2.5x a B hit, so a
-- character named "Cult" outranks a note that mentions one.

-- Entity. Deliberately NOT extensionValues: an entity a player can see may
-- carry a character sheet they cannot (see canViewEntitySheet), and a search
-- index is a read path like any other — indexing the sheet would let a player
-- find an NPC by a stat block they are not allowed to read, and would put
-- that text in the highlighted excerpt. Name and description are readable by
-- everyone who can see the entity at all, so both are safe to index and safe
-- to quote back.
ALTER TABLE "Entity" ADD COLUMN "searchVector" tsvector
  GENERATED ALWAYS AS (
    setweight(to_tsvector('simple'::regconfig, coalesce("name", '')), 'A') ||
    setweight(to_tsvector('simple'::regconfig, coalesce("description", '')), 'B')
  ) STORED;

ALTER TABLE "Note" ADD COLUMN "searchVector" tsvector
  GENERATED ALWAYS AS (
    setweight(to_tsvector('simple'::regconfig, coalesce("title", '')), 'A') ||
    setweight(to_tsvector('simple'::regconfig, coalesce("content", '')), 'B')
  ) STORED;

-- occurredAt is in-fiction free text ("Day 14, after the masquerade"), not a
-- date — it is the phrase somebody would actually search a timeline by, so it
-- is indexed at 'C': below the title and body, above nothing.
ALTER TABLE "Event" ADD COLUMN "searchVector" tsvector
  GENERATED ALWAYS AS (
    setweight(to_tsvector('simple'::regconfig, coalesce("title", '')), 'A') ||
    setweight(to_tsvector('simple'::regconfig, coalesce("description", '')), 'B') ||
    setweight(to_tsvector('simple'::regconfig, coalesce("occurredAt", '')), 'C')
  ) STORED;

-- A session's only prose. Weighted 'A' because there is nothing to rank it
-- against within the row, not because a summary is a title.
ALTER TABLE "Session" ADD COLUMN "searchVector" tsvector
  GENERATED ALWAYS AS (
    setweight(to_tsvector('simple'::regconfig, coalesce("summary", '')), 'A')
  ) STORED;

ALTER TABLE "ChatMessage" ADD COLUMN "searchVector" tsvector
  GENERATED ALWAYS AS (
    setweight(to_tsvector('simple'::regconfig, coalesce("body", '')), 'A')
  ) STORED;

-- GIN over the vector alone. A composite (campaignId, searchVector) index
-- would let Postgres scope to the campaign inside the index rather than
-- filtering after it, but that needs the btree_gin extension — a CREATE
-- EXTENSION in a migration is a superuser step some managed Postgres
-- deployments refuse, and it is not worth that for this: a full-text match is
-- already selective enough that the campaign filter runs against a handful of
-- rows. Revisit if a deployment ever holds enough campaigns for the recheck
-- to show up in a plan.
--
-- Entity and Note are soft-deleted, and every search query filters
-- `deletedAt IS NULL`, so those two indexes are partial — a campaign that has
-- deleted half its notes stops paying for them here.
CREATE INDEX "Entity_searchVector_idx" ON "Entity" USING GIN ("searchVector")
  WHERE "deletedAt" IS NULL;
CREATE INDEX "Note_searchVector_idx" ON "Note" USING GIN ("searchVector")
  WHERE "deletedAt" IS NULL;
CREATE INDEX "Event_searchVector_idx" ON "Event" USING GIN ("searchVector");
CREATE INDEX "Session_searchVector_idx" ON "Session" USING GIN ("searchVector");
CREATE INDEX "ChatMessage_searchVector_idx" ON "ChatMessage" USING GIN ("searchVector");
