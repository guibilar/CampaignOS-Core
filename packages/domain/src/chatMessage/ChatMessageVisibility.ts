/**
 * Who a chat message reaches. Its own enum rather than a reuse of
 * `NoteVisibility`/`Visibility`, because the two levels below `PARTY` answer
 * *different kinds of question* and blurring them into a shared vocabulary is
 * how the wrong one gets applied:
 *
 * - `STORYTELLER` is a **role** check. Who may read it depends on the
 *   *reader's* role right now, which can change after the message was
 *   written — a Co-Storyteller demoted to Player stops seeing the channel's
 *   history, which is the correct behaviour and the reason this cannot be
 *   modelled as a fixed recipient set.
 * - `WHISPER` is the opposite: a **fixed set**, resolved at write time. A
 *   whisper to three players stays addressed to those three even if one is
 *   later promoted. This is `NoteVisibility.TARGETED`'s shape.
 *
 * There is deliberately no in-character/out-of-character axis here. IC/OOC is
 * a rendering flag, not an access rule, and folding it in would put a
 * presentational boolean through the same review as a filter that leaks plot
 * when it is wrong.
 */
export enum ChatMessageVisibility {
  PARTY = "PARTY",
  STORYTELLER = "STORYTELLER",
  WHISPER = "WHISPER",
}
