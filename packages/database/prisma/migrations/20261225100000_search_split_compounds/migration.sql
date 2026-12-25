-- Search missed a word joined to its neighbour by a slash, a hyphen or a plus:
-- "human" did not find "Elf/Human", nor "5" "Room-5". Postgres's parser reads
-- "Elf/Human" as one file path, and the 5 of "Room-5" as the number -5.
--
-- So each column is now indexed twice:
--   * with those three characters read as spaces, which is what ranks a result
--     (it carries the weights and the positions);
--   * as written, lexemes only, so a pasted file path, URL or hyphenated word
--     still matches whole through plainto_tsquery (see SearchQuery.PlainText).
--     strip() drops the positions: a second set would count every word twice
--     in ts_rank_cd.
--
-- Dropped and added again rather than altered: Postgres cannot change a
-- generated column's expression before version 17. Nothing is lost, the column
-- is derived. The indexes go with the column and are rebuilt as they were in
-- 20260815000000_add_search_vectors, which explains the weights, the 'simple'
-- configuration and why Entity.extensionValues is not indexed.

ALTER TABLE "Entity" DROP COLUMN "searchVector";
ALTER TABLE "Entity" ADD COLUMN "searchVector" tsvector
  GENERATED ALWAYS AS (
    setweight(to_tsvector('simple'::regconfig, translate(coalesce("name", ''), '/+-', '   ')), 'A') ||
    setweight(to_tsvector('simple'::regconfig, translate(coalesce("description", ''), '/+-', '   ')), 'B') ||
    strip(to_tsvector('simple'::regconfig, coalesce("name", ''))) ||
    strip(to_tsvector('simple'::regconfig, coalesce("description", '')))
  ) STORED;
CREATE INDEX "Entity_searchVector_idx" ON "Entity" USING GIN ("searchVector")
  WHERE "deletedAt" IS NULL;

ALTER TABLE "Note" DROP COLUMN "searchVector";
ALTER TABLE "Note" ADD COLUMN "searchVector" tsvector
  GENERATED ALWAYS AS (
    setweight(to_tsvector('simple'::regconfig, translate(coalesce("title", ''), '/+-', '   ')), 'A') ||
    setweight(to_tsvector('simple'::regconfig, translate(coalesce("content", ''), '/+-', '   ')), 'B') ||
    strip(to_tsvector('simple'::regconfig, coalesce("title", ''))) ||
    strip(to_tsvector('simple'::regconfig, coalesce("content", '')))
  ) STORED;
CREATE INDEX "Note_searchVector_idx" ON "Note" USING GIN ("searchVector")
  WHERE "deletedAt" IS NULL;

ALTER TABLE "Event" DROP COLUMN "searchVector";
ALTER TABLE "Event" ADD COLUMN "searchVector" tsvector
  GENERATED ALWAYS AS (
    setweight(to_tsvector('simple'::regconfig, translate(coalesce("title", ''), '/+-', '   ')), 'A') ||
    setweight(to_tsvector('simple'::regconfig, translate(coalesce("description", ''), '/+-', '   ')), 'B') ||
    setweight(to_tsvector('simple'::regconfig, translate(coalesce("occurredAt", ''), '/+-', '   ')), 'C') ||
    strip(to_tsvector('simple'::regconfig, coalesce("title", ''))) ||
    strip(to_tsvector('simple'::regconfig, coalesce("description", ''))) ||
    strip(to_tsvector('simple'::regconfig, coalesce("occurredAt", '')))
  ) STORED;
CREATE INDEX "Event_searchVector_idx" ON "Event" USING GIN ("searchVector");

ALTER TABLE "Session" DROP COLUMN "searchVector";
ALTER TABLE "Session" ADD COLUMN "searchVector" tsvector
  GENERATED ALWAYS AS (
    setweight(to_tsvector('simple'::regconfig, translate(coalesce("summary", ''), '/+-', '   ')), 'A') ||
    strip(to_tsvector('simple'::regconfig, coalesce("summary", '')))
  ) STORED;
CREATE INDEX "Session_searchVector_idx" ON "Session" USING GIN ("searchVector");

ALTER TABLE "ChatMessage" DROP COLUMN "searchVector";
ALTER TABLE "ChatMessage" ADD COLUMN "searchVector" tsvector
  GENERATED ALWAYS AS (
    setweight(to_tsvector('simple'::regconfig, translate(coalesce("body", ''), '/+-', '   ')), 'A') ||
    strip(to_tsvector('simple'::regconfig, coalesce("body", '')))
  ) STORED;
CREATE INDEX "ChatMessage_searchVector_idx" ON "ChatMessage" USING GIN ("searchVector");
