import { GraphQLError, Kind, visit, type DocumentNode } from "graphql";
import type { Plugin } from "graphql-yoga";

/**
 * Refuses any operation carrying U+0000, in a literal or a variable.
 *
 * Postgres rejects NUL in a `text` parameter (22021) and `\u0000` in `jsonb`
 * (22P05), and neither surfaces as a domain error — so a NUL in an id, a
 * name or a sheet value reached the database and came back as a masked
 * "Unexpected error.". There is no legitimate use for the character in this
 * app's text, so it is refused once, here, as bad input, rather than by a
 * check on every field that might carry it.
 *
 * Runs on onExecute and onSubscribe, the hooks both transports share (the
 * WebSocket path executes through getEnveloped, which skips onParams).
 */
const NUL = "\u0000";

const MESSAGE = "Input cannot contain the NUL character (U+0000).";

function isPlainContainer(value: unknown): value is object {
  if (value === null || typeof value !== "object") return false;
  if (Array.isArray(value)) return true;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Iterative, so a deeply nested variable cannot overflow the stack here.
 * Non-plain objects (an Upload's File) are skipped: their bytes are content,
 * not text, and their name is checked where it is stored.
 */
export function containsNul(value: unknown): boolean {
  const stack: unknown[] = [value];

  while (stack.length > 0) {
    const node = stack.pop();

    if (typeof node === "string") {
      if (node.includes(NUL)) return true;
      continue;
    }

    if (!isPlainContainer(node)) continue;

    for (const [key, child] of Object.entries(node)) {
      if (key.includes(NUL)) return true;
      stack.push(child);
    }
  }

  return false;
}

export function documentContainsNul(document: DocumentNode): boolean {
  let found = false;

  visit(document, {
    [Kind.STRING](node) {
      if (node.value.includes(NUL)) found = true;
    },
  });

  return found;
}

function assertNoNul(args: {
  document: DocumentNode;
  variableValues?: unknown;
}): void {
  if (containsNul(args.variableValues) || documentContainsNul(args.document)) {
    throw new GraphQLError(MESSAGE, {
      extensions: { code: "BAD_USER_INPUT" },
    });
  }
}

export function useRejectNulCharacters(): Plugin {
  return {
    onExecute({ args }) {
      assertNoNul(args);
    },
    onSubscribe({ args }) {
      assertNoNul(args);
    },
  };
}
