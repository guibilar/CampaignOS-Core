import { describe, expect, it } from "vitest";

import { SearchQuery } from "./SearchQuery";

describe("SearchQuery", () => {
  it("prefix-matches only the final token", () => {
    expect(SearchQuery.parse("innkeeper marc").toTsQuery()).toBe(
      "innkeeper & marc:*",
    );
  });

  it("prefix-matches a lone token", () => {
    expect(SearchQuery.parse("marc").toTsQuery()).toBe("marc:*");
  });

  it("is empty for a blank query", () => {
    expect(SearchQuery.parse("").isEmpty).toBe(true);
    expect(SearchQuery.parse("   ").isEmpty).toBe(true);
  });

  it("is empty for a query of pure punctuation", () => {
    // The case that matters: every character here is a tsquery operator, so
    // passing the raw string through would be a syntax error rather than a
    // search for nothing.
    expect(SearchQuery.parse("&|!()<->:*").isEmpty).toBe(true);
  });

  describe("tsquery operators in user text", () => {
    // Each of these is a phrase somebody would plausibly type into a search
    // box, and each contains at least one character to_tsquery reads as
    // syntax. None may survive into the expression.
    it.each([
      ["Marcus & Co.", "marcus & co:*"],
      ["(the fence)", "the & fence:*"],
      ["cult | coven", "cult & coven:*"],
      ["!important", "important:*"],
      ["a <-> b", "a & b:*"],
      ["prefix:*", "prefix:*"],
      ["50% chance", "50 & chance:*"],
      ["it's Marcus's", "it & s & marcus & s:*"],
    ])("reduces %j to %j", (raw, expected) => {
      expect(SearchQuery.parse(raw).toTsQuery()).toBe(expected);
    });

    it("leaves no operator character in the expression", () => {
      const hostile = "a&b|c!d(e)f:*g<->h'i\"j\\k";
      const tokens = SearchQuery.parse(hostile).Tokens;

      for (const token of tokens) {
        expect(token).toMatch(/^[\p{L}\p{M}\p{N}]+$/u);
      }
    });
  });

  describe("words Postgres indexes whole", () => {
    // The simple parser keeps emails, hosts, file names and decimals as one
    // lexeme; splitting them searched for parts the index never holds.
    it.each([
      ["harrow.com", "(harrow.com:* | harrow & com:*)"],
      ["marcus@x.org", "(marcus@x.org:* | marcus & x & org:*)"],
      ["tome.pdf ritual", "(tome.pdf | tome & pdf) & ritual:*"],
      ["3.5", "(3.5:* | 3 & 5:*)"],
    ])("keeps %j whole, with its parts as an alternative", (raw, expected) => {
      expect(SearchQuery.parse(raw).toTsQuery()).toBe(expected);
    });

    it("still drops a trailing separator", () => {
      expect(SearchQuery.parse("Marcus & Co.").Tokens).toEqual([
        "marcus",
        "co",
      ]);
      expect(SearchQuery.parse("x@").Tokens).toEqual(["x"]);
    });

    it("leaves no operator character in a compound", () => {
      const tokens = SearchQuery.parse("a.b&c@d|e.f:*").Tokens;
      for (const token of tokens) {
        expect(token).toMatch(/^[\p{L}\p{M}\p{N}.@]+$/u);
      }
    });
  });

  it("keeps accented and non-Latin words whole", () => {
    // Tokenising on \w would split these apart mid-word, which is how a
    // campaign written in Portuguese stops being searchable.
    expect(SearchQuery.parse("máscara").Tokens).toEqual(["máscara"]);
    expect(SearchQuery.parse("Владимир").Tokens).toEqual(["владимир"]);
  });

  it("caps the token count", () => {
    const query = SearchQuery.parse("a b c d e f g h i j k");

    expect(query.Tokens).toHaveLength(8);
    expect(query.Tokens[7]).toBe("h");
    // The prefix marker follows the tokens that survived, not the tokens
    // that were typed — otherwise the expression would end mid-`&`.
    expect(query.toTsQuery().endsWith("h:*")).toBe(true);
  });

  it("caps token length", () => {
    const long = "x".repeat(500);

    expect(SearchQuery.parse(long).Tokens[0]).toHaveLength(64);
  });

  it("prefix-matches a truncated token even when it is not the last", () => {
    const long = "y".repeat(80);

    expect(SearchQuery.parse(`${long} marcus`).toTsQuery()).toBe(
      `${"y".repeat(64)}:* & marcus:*`,
    );
  });

  it("does not prefix-match a full-length non-final token", () => {
    const exact = "z".repeat(64);

    expect(SearchQuery.parse(`${exact} marcus`).toTsQuery()).toBe(
      `${exact} & marcus:*`,
    );
  });

  it("hands the raw text to the plain-text half for URLs and paths", () => {
    const query = SearchQuery.parse("  https://example.com/some/path  ");

    expect(query.PlainText).toBe("https://example.com/some/path");
  });

  it("caps the plain-text half", () => {
    expect(SearchQuery.parse("w ".repeat(600)).PlainText).toHaveLength(512);
  });

  it("echoes the raw query back untouched", () => {
    expect(SearchQuery.parse("  Marcus & Co.  ").Raw).toBe("  Marcus & Co.  ");
  });

  it("does not share its token array with callers", () => {
    const query = SearchQuery.parse("marcus");
    const tokens = query.Tokens as string[];
    tokens.push("injected");

    expect(query.Tokens).toEqual(["marcus"]);
  });
});
