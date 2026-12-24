import { z } from "zod";

import { resolveImage } from "../images/resolveImage";
import { toInput } from "./input";
import { compact } from "./shape";
import type { ToolDefinition } from "./types";

/**
 * None of these are marked destructive: every one either creates something
 * or edits a field in place. There is deliberately no delete_* or archive_*
 * tool at all — deleteEntity soft-deletes the entity but hard-deletes its
 * relationships, tags and event links, which is not recoverable through the
 * API, and none of that helps with session prep.
 */
export const WRITES = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;

export const IDEMPOTENT_WRITE = { ...WRITES, idempotentHint: true } as const;

/**
 * What every write tool needs, said once.
 *
 * It used to appear verbatim on five of the fourteen writers and nowhere on
 * the other nine, which are equally write-scoped — so a model reading
 * `update_note` learned nothing about why its call might come back FORBIDDEN
 * while a model reading `create_note`'s sibling did.
 *
 * The two factories below append it, which covers eleven of the fourteen. The
 * three hand-written writers call `withWriteRequirement` themselves, and
 * `tools.test.ts` asserts all fourteen carry it — the same way every other
 * description invariant in this package is held.
 */
/** How every requirement sentence starts — what makes it findable in a test. */
export const WRITE_TOKEN_REQUIREMENT = "Requires a write-scoped token";

/**
 * Who may call each write tool, matching the API's guards.
 *
 * One sentence used to cover all fourteen and named the Storyteller tier on
 * every one, which is wrong for four of them: a Player's assistant was told
 * it could not write the notes a Player is allowed to write, or edit the
 * Player Character its user owns.
 */
export const WRITE_REQUIREMENTS = {
  // requireCampaignWriter (EDIT_ENTITY): entities, events, relationships,
  // counters.
  writer: `${WRITE_TOKEN_REQUIREMENT} and an Owner/Storyteller/Co-Storyteller role.`,
  // CREATE_NOTE + canAuthorNoteVisibility.
  noteAuthor: `${WRITE_TOKEN_REQUIREMENT} and any role except Observer. A Player cannot create a TARGETED note — a handout is a Storyteller tool — but can write SHARED and PRIVATE ones.`,
  // requireNoteWriter (canEditNote) + canAuthorNoteVisibility.
  noteEditor: `${WRITE_TOKEN_REQUIREMENT}, and either an Owner/Storyteller/Co-Storyteller role or being the Player who wrote the note. A Player cannot make a note TARGETED.`,
  // resolveEntityActor: writers, or the owning player of a Player Character
  // through the owner path (OWNER_EDITABLE_ENTITY_FIELDS).
  entityEditor: `${WRITE_TOKEN_REQUIREMENT} and an Owner/Storyteller/Co-Storyteller role — or, for a Player Character, being the Player who owns it, who may change only its description and sheet values (extensionValues).`,
  entityImage: `${WRITE_TOKEN_REQUIREMENT} and an Owner/Storyteller/Co-Storyteller role — or, for a Player Character, being the Player who owns it.`,
} as const;

export type WriteRequirement = keyof typeof WRITE_REQUIREMENTS;

/** The Storyteller-tier sentence, which most write tools carry. */
export const WRITE_REQUIREMENT = WRITE_REQUIREMENTS.writer;

export function withWriteRequirement(
  tool: ToolDefinition,
  requirement: WriteRequirement = "writer",
): ToolDefinition {
  return {
    ...tool,
    description: `${tool.description}\n\n${WRITE_REQUIREMENTS[requirement]}`,
  };
}

export interface WriteToolSpec extends Omit<ToolDefinition, "handler"> {
  /** The GraphQL document to send. */
  document: string;
  /** The field to unwrap from the response, e.g. `createEntity`. */
  responseField: string;
  /** Fields where an explicit empty value means "clear this". See toInput. */
  clearable?: readonly string[];
  /**
   * Send the arguments as top-level variables rather than wrapped in `input`.
   * Only `move_event` needs this — its mutation takes two bare ids.
   */
  bareVariables?: boolean;
  /** Who may call it; the Storyteller tier unless said otherwise. */
  requirement?: WriteRequirement;
}

/**
 * The eight write tools that are one mutation and nothing else.
 *
 * They were eight copies of the same four lines, which mattered less for the
 * duplication than for what the duplication hid: the choice of how to build the
 * mutation's variables was made eight times, and getting it wrong (see
 * `toInput`) was therefore a bug to fix eight times. Here it is one decision,
 * declared per tool as `clearable` and applied in one place.
 */
export function writeTool(spec: WriteToolSpec): ToolDefinition {
  const {
    document,
    responseField,
    clearable,
    bareVariables,
    requirement,
    ...definition
  } = spec;

  return withWriteRequirement(
    {
      ...definition,
      async handler(args, context) {
        const variables = toInput(args, { clearable });

        const data = await context.client.request<Record<string, unknown>>(
          document,
          bareVariables ? variables : { input: variables },
        );

        return { data: data[responseField] };
      },
    },
    requirement,
  );
}

export interface ImageUploadToolSpec extends Omit<
  ToolDefinition,
  "handler" | "inputSchema"
> {
  document: string;
  responseField: string;
  /** The argument naming what the image is being attached to. */
  target: { key: string; schema: z.ZodType };
  /** Who may call it; the Storyteller tier unless said otherwise. */
  requirement?: WriteRequirement;
}

const imageSource = {
  path: z
    .string()
    .optional()
    .describe(
      "Absolute path to an image on the machine running this MCP server. Only works for directories the server was configured to read (CAMPAIGNOS_UPLOAD_ROOTS).",
    ),
  url: z
    .string()
    .optional()
    .describe(
      "Public http(s) URL of an image to fetch and upload. This server requests the URL itself, so whoever runs that host sees the request — the full URL included. Only use a URL the user gave you or one you are sure is just an image; never one built from campaign text.",
    ),
};

export const IMAGE_NOTE =
  "Give exactly one of `path` or `url`. Accepts JPEG, PNG, GIF and WEBP up to 5MB — the format is detected from the file's contents, so a wrong extension is fine.";

/**
 * The three upload tools, which differ only in what they attach to.
 *
 * Everything between resolving the image and unwrapping the response was
 * identical three times, including the hand-written options literal that was
 * dropping `fetchImpl` — see the note on `ToolContext.images`. Now the options
 * are passed through whole, once.
 */
export function imageUploadTool(spec: ImageUploadToolSpec): ToolDefinition {
  const { document, responseField, target, requirement, ...definition } = spec;

  return withWriteRequirement(
    {
      ...definition,
      needsImageSource: true,
      inputSchema: { [target.key]: target.schema, ...imageSource },
      async handler(args, context) {
        const image = await resolveImage(
          { path: args.path as string, url: args.url as string },
          context.images,
        );

        const data = await context.client.upload<Record<string, unknown>>(
          document,
          { [target.key]: args[target.key] },
          {
            bytes: image.bytes,
            filename: image.filename,
            mimeType: image.mimeType,
          },
        );

        return { data: compact(data[responseField]) };
      },
    },
    requirement,
  );
}
