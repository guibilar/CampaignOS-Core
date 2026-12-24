export type PermissionAction =
  | "VIEW_ENTITY"
  | "EDIT_ENTITY"
  | "CREATE_NOTE"
  | "CREATE_DICE_ROLL"
  | "MANAGE_MEMBERS"
  | "MANAGE_CAMPAIGN_SETTINGS"
  | "BROADCAST_TO_PLAYERS"
  // Run the campaign's timers: create/edit/delete them, and start, pause,
  // reset or advance one at the table. Deliberately its own action rather
  // than folded into EDIT_ENTITY (a timer is not world data) or
  // BROADCAST_TO_PLAYERS (a timer is persisted state, not a one-shot push),
  // even though all three currently resolve to the same three roles — this
  // is the seam for a table that wants to hand players a turn clock without
  // also handing them the world.
  | "MANAGE_TIMERS"
  // Post to the campaign's chat. Reading it needs only campaign membership —
  // this gates writing. Split from CREATE_DICE_ROLL even though the two
  // currently resolve to the same four roles, because they answer different
  // questions: a roll is a table action, a message is speech. A table that
  // wants to mute a disruptive member, or one that wants OBSERVER to be able
  // to talk without being able to roll, changes this line rather than
  // reworking a shared action.
  | "SEND_CHAT_MESSAGE"
  // Run the campaign's soundscape: upload and manage the track library, and
  // drive the mix every member hears. Its own action for the same reason
  // MANAGE_TIMERS is — a sound library is not world data (EDIT_ENTITY) and
  // the mix is persisted state rather than a one-shot push
  // (BROADCAST_TO_PLAYERS), even though all three resolve to the same three
  // roles today. This is the seam for a table that wants to hand the music
  // to one player without handing them the world.
  //
  // Note that *hearing* the mix needs only campaign membership; this gates
  // changing it.
  | "MANAGE_SOUNDSCAPE";
