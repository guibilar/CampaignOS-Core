/**
 * Whether a drag between two graph nodes describes a relationship that can
 * actually be authored.
 *
 * The graph holds three kinds of node and only one of them is a real entity:
 *
 *  - entity nodes, which carry an `Entity.id` — the only legal endpoints;
 *  - cluster anchors, invisible points at the centre of a hull, whose id is a
 *    group id with no entity behind it;
 *  - concealed placeholders (KAN-134), which stand in for an endpoint whose
 *    identity is withheld — their whole point is that the viewer has no id.
 *
 * Membership of `entityIds` is what separates the first from the other two,
 * since neither of those ids appears in the campaign's entity roster.
 */
export function canConnectEntities(
  entityIds: ReadonlySet<string>,
  source: string | null | undefined,
  target: string | null | undefined,
): boolean {
  if (!source || !target || source === target) {
    return false;
  }

  return entityIds.has(source) && entityIds.has(target);
}

/**
 * Distinguishes one drag's create-form window from another's.
 *
 * `useAddEditWindow` builds a create window's id as
 * `relationship-form:new:{key}`; without a key every drag would reuse the
 * single `relationship-form:new` window, so a second drag would land on the
 * first one's half-filled form.
 */
export function connectionWindowKey(source: string, target: string): string {
  return `connect-${source}-${target}`;
}
