/**
 * The write half of the tool surface.
 *
 * This file used to hold all fourteen definitions and ran to nine hundred
 * lines, while `eventTools.test.ts` and `counterTools.test.ts` already existed
 * and already imported from it — the tests had drawn the module boundary the
 * source had not adopted. They are split along that line now, and this is the
 * barrel: the composed array, plus re-exports so every existing importer keeps
 * working.
 */

import { createCounter, updateCounter, advanceCounter } from "./counterTools";
import { createEntity, updateEntity, linkEntities } from "./entityTools";
import { createEvent, updateEvent, moveEvent } from "./eventTools";
import {
  uploadEntityImage,
  uploadEventImage,
  uploadNoteAttachment,
} from "./imageTools";
import { createNote, updateNote } from "./noteTools";
import type { ToolDefinition } from "./types";

export {
  createEntity,
  updateEntity,
  linkEntities,
  createNote,
  updateNote,
  createEvent,
  updateEvent,
  moveEvent,
  uploadEntityImage,
  uploadEventImage,
  uploadNoteAttachment,
  createCounter,
  updateCounter,
  advanceCounter,
};

export const writeTools: ToolDefinition[] = [
  createEntity,
  updateEntity,
  createNote,
  updateNote,
  createEvent,
  updateEvent,
  moveEvent,
  linkEntities,
  uploadEntityImage,
  uploadEventImage,
  uploadNoteAttachment,
  createCounter,
  updateCounter,
  advanceCounter,
];
