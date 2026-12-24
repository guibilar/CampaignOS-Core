// Who is invoking a method on a plugin's shared state.
//
// Until players could answer a reaction themselves, the host only ever let a
// writer (Owner/Storyteller/Co-Storyteller) through to `invoke`, so a handler
// never needed to know who called — every caller was trusted with the whole
// slot. A registration may now name `memberMethods` that a non-writer member
// may call too (see PluginStateHandlerRegistration), and a handler serving one
// of those has to decide what *this* member may do: answer for their own
// character, not someone else's.
//
// Deliberately two facts and no role name. The host's five-role matrix is
// core's vocabulary, and the only question a plugin has any business asking
// is the one the host already answered at the door: "is this a writer". The
// host never passes an actor that could not have reached `invoke` at all —
// an Observer is refused before the handler runs.
export interface PluginStateActor {
  // The calling user's id, as stored on everything else that records a user
  // (an entity's owner, a dice roll's roller).
  userId: string;
  // Whether the caller holds the campaign's write tier. A handler may treat
  // a writer as trusted for every method, as the host does; a non-writer
  // only ever arrives for a method its registration listed in memberMethods.
  isWriter: boolean;
}
