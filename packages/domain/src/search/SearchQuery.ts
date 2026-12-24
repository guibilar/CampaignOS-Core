/**
 * A user's raw search text, reduced to something a Postgres `tsquery` can be
 * built from safely.
 *
 * Why this is a value object rather than a string handed to the repository:
 * the repository builds its query with `to_tsquery(...)`, and `to_tsquery`
 * parses its argument as an *expression* — `&`, `|`, `!`, `<->`, parentheses
 * and `:*` are all operators in it. A raw phrase typed into a search box is
 * therefore not a valid input to it; "Marcus & Co. (the fence)" raises a
 * syntax error rather than finding anything. Parameterisation does not help:
 * a bound parameter is still parsed as an expression once it reaches the
 * function, so `$1` protects the surrounding SQL and nothing else.
 *
 * `plainto_tsquery` exists for exactly this and would handle the escaping,
 * but it cannot express the one thing an as-you-type palette needs: a prefix
 * match on the word still being typed. So the tokens are extracted here,
 * reduced to characters that carry no meaning to the parser, and reassembled
 * into an expression this file wrote in full.
 */
export class SearchQuery {
  private constructor(
    private readonly raw: string,
    private readonly tokens: string[],
    /** Indexes of tokens cut at MAX_TOKEN_LENGTH — see `toTsQuery`. */
    private readonly truncated: ReadonlySet<number> = new Set(),
  ) {}

  /**
   * Tokens are runs of Unicode letters, marks and digits. Everything else —
   * punctuation, whitespace, every `tsquery` operator — is a separator.
   * Apostrophes go with it, so "Marcus's" searches for `marcus & s`, which
   * still finds the sentence it came from.
   *
   * The one exception: runs joined by `.` or `@` stay one token
   * ("harrow.com", "marcus@x.org", "tome.pdf", "3.5"). Postgres's `simple`
   * parser indexes emails, host names, file names and decimals as a single
   * word, so splitting them here searched for `harrow & com`, which the index
   * never holds, and found nothing. Neither character is a `tsquery`
   * operator. See `toTsQuery` for why the split form is kept as well.
   */
  private static readonly TOKEN_PATTERN =
    /[\p{L}\p{M}\p{N}]+(?:[.@][\p{L}\p{M}\p{N}]+)*/gu;

  private static readonly COMPOUND_SEPARATOR = /[.@]/;

  /**
   * A tsquery is `AND`-ed across tokens, so each extra word narrows the
   * result set while adding a term the index must intersect. Past a handful
   * the answer is almost always empty and the cost is real, so the tail is
   * dropped rather than searched — a query specific enough to need nine words
   * was already answered by its first eight.
   */
  private static readonly MAX_TOKENS = 8;

  /**
   * Longer than any word the lexer will have indexed (Postgres itself caps a
   * lexeme at 2047 bytes), and short enough that a pasted wall of text cannot
   * turn into a pathological term. A token cut here is prefix-matched
   * wherever it sits (see `toTsQuery`): a truncated word can only ever match
   * the longer lexeme it was cut from by prefix.
   */
  private static readonly MAX_TOKEN_LENGTH = 64;

  /**
   * How much of the raw text `PlainText` hands to `plainto_tsquery`. Enough
   * for any URL or path someone would paste into a search box; a cap because
   * that function ANDs every word it finds, and a pasted paragraph is a
   * thousand-term intersection that can only ever be empty.
   */
  private static readonly MAX_PLAIN_TEXT_LENGTH = 512;

  static parse(raw: string): SearchQuery {
    const truncated = new Set<number>();
    const tokens = Array.from(
      raw.matchAll(SearchQuery.TOKEN_PATTERN),
      // Lowercased here as well as by the `simple` dictionary on the other
      // side, so `toTsQuery()` is a deterministic function of the input and
      // a test can assert on the expression rather than on the search.
      (match, index) => {
        if (match[0].length > SearchQuery.MAX_TOKEN_LENGTH) {
          truncated.add(index);
        }
        return (
          match[0]
            .slice(0, SearchQuery.MAX_TOKEN_LENGTH)
            // A cut can land on a separator; the parser would drop it anyway.
            .replace(/[.@]+$/, "")
            .toLowerCase()
        );
      },
    ).slice(0, SearchQuery.MAX_TOKENS);

    return new SearchQuery(raw, tokens, truncated);
  }

  /**
   * True when nothing survived tokenisation — an empty box, or a query of
   * pure punctuation. Callers must check this before searching: an empty
   * tsquery matches nothing, but building one is still a round trip per
   * content type, and "" arriving from a palette on every backspace is the
   * common case, not the rare one.
   */
  get isEmpty(): boolean {
    return this.tokens.length === 0;
  }

  /** What the user actually typed, for echoing back in the response. */
  get Raw(): string {
    return this.raw;
  }

  get Tokens(): readonly string[] {
    return [...this.tokens];
  }

  /**
   * The raw text for `plainto_tsquery`, which the repository ORs with
   * `toTsQuery()`.
   *
   * Why both: this file's tokenizer splits on `/` and `:`, but Postgres's
   * parser reads a URL or a file path as whole lexemes of its own
   * (`https://example.com/some/path` indexes as `example.com/some/path`,
   * `example.com` and `/some/path` — no `https`, no `some`, no `path`), so a
   * tokenized URL could never match the note it was pasted from.
   * `plainto_tsquery` runs the *same* parser the column was built with, so
   * whatever a link or path became in the index, it becomes in the query.
   * It cannot prefix-match, which is why it is the second half of an OR
   * rather than a replacement — and it is safe to hand raw text, because it
   * parses no operators at all.
   */
  get PlainText(): string {
    return this.raw.trim().slice(0, SearchQuery.MAX_PLAIN_TEXT_LENGTH);
  }

  /**
   * The `tsquery` expression, e.g. `innkeeper & marc:*` for "innkeeper marc".
   *
   * Only the final token is prefix-matched, and that is the as-you-type rule:
   * while someone is typing "marc" they may mean Marcus, but the words they
   * have already finished and moved past are words they meant in full.
   * Prefix-matching all of them would make "the cult" match "there" too.
   */
  toTsQuery(): string {
    return this.tokens
      .map((token, index) => {
        const prefix =
          index === this.tokens.length - 1 || this.truncated.has(index)
            ? ":*"
            : "";
        if (!SearchQuery.COMPOUND_SEPARATOR.test(token)) {
          return `${token}${prefix}`;
        }
        // A compound is searched both whole and as its parts: whole is how
        // the parser indexed "harrow.com" in prose, parts is how it indexed
        // the same characters when it didn't read them as one word
        // ("Harrow. Then" across a sentence break, or "e.g" mid-typing).
        const parts = token.split(SearchQuery.COMPOUND_SEPARATOR);
        const split = parts
          .map((part, partIndex) =>
            partIndex === parts.length - 1 ? `${part}${prefix}` : part,
          )
          .join(" & ");
        return `(${token}${prefix} | ${split})`;
      })
      .join(" & ");
  }
}
