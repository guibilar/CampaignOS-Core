-- Handouts addressed only to a member who has since left were left TARGETED
-- with no recipients, a state the Note and Relationship aggregates refuse to
-- load. Narrow them to the Storyteller-only level, as membership removal now
-- does in the same transaction.
UPDATE "Note" AS n
SET "visibility" = 'PRIVATE'
WHERE n."visibility" = 'TARGETED'
  AND NOT EXISTS (SELECT 1 FROM "NoteRecipient" r WHERE r."noteId" = n."id");

UPDATE "Relationship" AS rel
SET "visibility" = 'STORYTELLER'
WHERE rel."visibility" = 'TARGETED'
  AND NOT EXISTS (
    SELECT 1 FROM "RelationshipRecipient" r WHERE r."relationshipId" = rel."id"
  );

-- Departed members kept their attendance on the campaign's sessions, which
-- re-granted PRIVATE-session access on a re-invite.
DELETE FROM "SessionAttendee" AS a
USING "Session" AS s
WHERE a."sessionId" = s."id"
  AND NOT EXISTS (
    SELECT 1 FROM "CampaignMember" m
    WHERE m."campaignId" = s."campaignId" AND m."userId" = a."userId"
  );

-- The dashboard's campaign lists and the owned-campaign count filter
-- memberships by user alone.
CREATE INDEX "CampaignMember_userId_idx" ON "CampaignMember"("userId");
