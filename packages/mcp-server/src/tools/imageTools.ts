import { z } from "zod";

import {
  UPLOAD_ENTITY_IMAGE,
  UPLOAD_EVENT_IMAGE,
  UPLOAD_NOTE_ATTACHMENT,
} from "../client/operations";
import {
  IDEMPOTENT_WRITE,
  IMAGE_NOTE,
  WRITES,
  imageUploadTool,
} from "./factories";
import type { ToolDefinition } from "./types";

export const uploadEntityImage: ToolDefinition = imageUploadTool({
  name: "upload_entity_image",
  title: "Set an entity's image",
  description: `Attach a portrait or illustration to an entity. Replaces whatever image it had; the previous file is deleted. ${IMAGE_NOTE}`,
  annotations: IDEMPOTENT_WRITE,
  document: UPLOAD_ENTITY_IMAGE,
  responseField: "uploadEntityImage",
  requirement: "entityImage",
  target: {
    key: "entityId",
    schema: z.string().describe("The entity's id, from search_entities."),
  },
});

export const uploadEventImage: ToolDefinition = imageUploadTool({
  name: "upload_event_image",
  title: "Set a timeline event's image",
  description: `Attach a scene illustration to a timeline event — it is shown when the event is opened from the timeline. Replaces whatever image it had; the previous file is deleted.\n\nThe file follows the event's visibility: a PUBLIC event's illustration is player-facing, and marking the event STORYTELLER hides the image from Players too — including any who loaded it while the event was public, since the file itself is refused to them from then on. ${IMAGE_NOTE}`,
  annotations: IDEMPOTENT_WRITE,
  document: UPLOAD_EVENT_IMAGE,
  responseField: "uploadEventImage",
  target: {
    key: "eventId",
    schema: z.string().describe("The event's id, from list_events."),
  },
});

export const uploadNoteAttachment: ToolDefinition = imageUploadTool({
  name: "upload_note_attachment",
  title: "Attach an image to a note",
  description: `Add an image attachment to a note — a map fragment, a handout, a photograph. Adds to the note's attachments rather than replacing them. ${IMAGE_NOTE}`,
  annotations: WRITES,
  document: UPLOAD_NOTE_ATTACHMENT,
  responseField: "uploadNoteAttachment",
  requirement: "noteEditor",
  target: {
    key: "noteId",
    schema: z.string().describe("The note's id, from search_notes."),
  },
});
