import { ValidationError } from "@campaignos/domain";

/**
 * Walks `value` iteratively — a recursive walk would hit the very stack limit
 * this exists to keep away from — and throws once anything sits more than
 * `maxDepth` containers deep.
 *
 * Run before anything serializes caller-supplied JSON: V8 parses a value
 * hundreds of thousands of levels deep, but JSON.stringify recurses, so a
 * size check that measures with it threw a RangeError no domain error mapping
 * covers, and the client saw a masked 500.
 */
export function assertShallowJson(
  value: unknown,
  maxDepth: number,
  message: string,
): void {
  const stack: Array<{ node: unknown; depth: number }> = [
    { node: value, depth: 0 },
  ];

  while (stack.length > 0) {
    const { node, depth } = stack.pop()!;

    if (node === null || typeof node !== "object") {
      continue;
    }

    if (depth > maxDepth) {
      throw new ValidationError(message);
    }

    for (const child of Object.values(node as Record<string, unknown>)) {
      stack.push({ node: child, depth: depth + 1 });
    }
  }
}
