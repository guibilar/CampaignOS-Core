import { describe, expect, it } from "vitest";
import { schema } from "./schema";
import { MUTATION_BROADCASTS, NOT_BROADCAST } from "./changeBroadcast";

/**
 * The sibling of guardCoverage.test.ts, for the other rule that thirty modules
 * would otherwise each have to remember.
 *
 * Forgetting to publish costs nothing at build time and everything at the
 * table: the window simply stops updating, and nobody notices until a player
 * is looking at last hour's timeline. This turns "somebody forgot" from
 * undetectable into a red build.
 *
 * It cannot prove a spec names the *right* resource — that is a judgement, and
 * the comments in the table are where it is argued. What it can prove is that
 * every mutation in the schema was considered, and that a deliberate silence
 * came with a reason attached.
 */
describe("campaignDataChanged coverage", () => {
  const mutationType = schema.getMutationType();

  it("has a Mutation type to check", () => {
    expect(mutationType?.name).toBe("Mutation");
  });

  const fields = Object.keys(mutationType?.getFields() ?? {});

  it.each(fields)("%s is either broadcast or documented as silent", (field) => {
    const broadcasts = field in MUTATION_BROADCASTS;
    const silent = field in NOT_BROADCAST;

    expect(
      broadcasts || silent,
      `Mutation.${field} neither publishes a campaignDataChanged ping nor ` +
        `appears in NOT_BROADCAST. Add it to MUTATION_BROADCASTS in ` +
        `changeBroadcast.ts, or to NOT_BROADCAST with the reason it is silent.`,
    ).toBe(true);

    expect(
      broadcasts && silent,
      `Mutation.${field} is in both MUTATION_BROADCASTS and NOT_BROADCAST.`,
    ).toBe(false);
  });

  it("lists no mutation that the schema does not have", () => {
    const known = new Set(fields);
    const stale = [
      ...Object.keys(MUTATION_BROADCASTS),
      ...Object.keys(NOT_BROADCAST),
    ].filter((name) => !known.has(name));

    expect(stale).toEqual([]);
  });

  /**
   * A mutation that returns `Boolean` hands the wrapper nothing to read a
   * campaign, an id or a visibility off — and by the time a delete has
   * succeeded the row is gone. Its spec has to say where to look instead, or
   * the ping is silently dropped at publish time.
   */
  it("gives every Boolean-returning mutation a way to find its row", () => {
    const fields = mutationType?.getFields() ?? {};
    const underspecified = Object.entries(MUTATION_BROADCASTS)
      .filter(([name, spec]) => {
        const returns = String(fields[name]?.type ?? "");

        return returns.startsWith("Boolean") && !spec.locate && !spec.subjectId;
      })
      .map(([name]) => name);

    expect(underspecified).toEqual([]);
  });

  it("gives every silent mutation a reason", () => {
    const blank = Object.entries(NOT_BROADCAST)
      .filter(([, reason]) => reason.trim().length === 0)
      .map(([name]) => name);

    expect(blank).toEqual([]);
  });
});
