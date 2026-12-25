import { useCallback, useState } from "react";
import { useMutation } from "urql";
import { Pencil, Plus, Trash2 } from "lucide-react";
import {
  Button,
  EmptyState,
  FormActions,
  FormError,
  Icon,
  IconButton,
  Link,
  Modal,
  SearchInput,
} from "@campaignos/ui";

import { DeleteRelationshipDocument } from "../../gql/graphql";
import type { EntityRelationshipsQuery } from "../../gql/graphql";
import { useAddEditWindow } from "../../hooks/useAddEditWindow";
import { useAllEntityRelationships } from "../../hooks/useAllRelationships";
import { useCampaignRole } from "../../hooks/useCampaignRole";
import { useCampaignContext } from "../../lib/CampaignContext";
import { useOpenEntityWindow } from "../../hooks/useOpenEntityWindow";
import { scoreMatch } from "../../lib/commandScore";
import { formatGraphQLError } from "../../lib/graphqlError";
import { windowQueryGate } from "../WindowQueryGate";
import { StaleNotice } from "../StaleNotice";
import {
  pluginRelationshipInverses,
  pluginRelationshipLabels,
} from "../../lib/pluginUI";
import { describeRelationship } from "../../lib/relationshipDirection";
import type { RelationshipDirection } from "../../lib/relationshipDirection";
import { relationshipTypeLabel } from "../../lib/relationshipTypeLabel";
import { RelationshipFormWindow } from "../RelationshipFormWindow";
import type { RelationshipRow } from "../RelationshipFormWindow";
import { useReportTabChrome } from "./tabChromeSync";
import type { ReportTabChrome } from "./tabChromeSync";
import type { EntitySummary } from "./types";
import styles from "../EntityWindow.module.css";

// Row count past which the list gets its own filter field.
const FILTER_THRESHOLD = 8;

export function RelationshipsTab({
  campaignId,
  entity,
  onReportChrome,
}: {
  campaignId: string;
  entity: EntitySummary;
  onReportChrome: ReportTabChrome;
}) {
  const openEntityWindow = useOpenEntityWindow(campaignId);
  // Same window geometry the graph uses for this form, so editing from either
  // place lands on the same `relationship-form:{id}` window.
  const {
    openAddEditWindow: openRelationshipWindow,
    closeAddEditWindow: closeRelationshipWindow,
  } = useAddEditWindow({
    idPrefix: "relationship-form",
    width: 380,
    height: 480,
  });

  const { isWriter } = useCampaignRole(campaignId);
  const { systemId } = useCampaignContext();
  // Scoped to the campaign's own declared system. Relationship vocabulary is
  // shared between game systems in a way entity types are not (MEMBER_OF,
  // ALLY_OF), so reading the global table let whichever plugin registered
  // last answer for this campaign's edges — and for `inverseOf` that is not
  // just wrong wording, it is a row claiming the link runs the other way.
  const inverseLookup = pluginRelationshipInverses(systemId);
  const labelLookup = pluginRelationshipLabels(systemId);

  // Every user-facing mention of a type goes through this: a stored value is
  // a database constant ("COMMANDED_BY"), and nothing reading like one
  // belongs in a row, a button's name or a confirmation sentence.
  function typeLabel(type: string): string {
    return relationshipTypeLabel(type, labelLookup);
  }

  const [query, setQuery] = useState("");
  const [deleting, setDeleting] = useState<RelationshipRow | null>(null);
  const [deleteState, deleteRelationship] = useMutation(
    DeleteRelationshipDocument,
  );
  const [
    { data: relationshipsData, fetching: relationshipsFetching, error },
    reexecuteRelationships,
  ] = useAllEntityRelationships({ campaignId, entityId: entity.id });

  const refetchRelationships = useCallback(() => {
    reexecuteRelationships({ requestPolicy: "network-only" });
  }, [reexecuteRelationships]);

  useReportTabChrome(
    onReportChrome,
    relationshipsFetching && !relationshipsData,
    refetchRelationships,
  );

  // Deleting used to mean opening the edit form and finding its Delete
  // button there — two windows deep for an action the row itself can offer.
  async function handleDelete() {
    if (!deleting) {
      return;
    }
    const result = await deleteRelationship({ id: deleting.id });
    if (result.data?.deleteRelationship) {
      closeRelationshipWindow(deleting.id);
      setDeleting(null);
      refetchRelationships();
    }
  }

  // Until now the only way to edit or delete a relationship was clicking its
  // edge in the graph — a 1.4px line that faction grouping can legitimately
  // hide (a MemberOf edge is absorbed into its hull), leaving the relationship
  // with no reachable delete at all. The entity's own list is the stable path.
  function openEditRelationshipWindow(relationship: RelationshipRow) {
    openRelationshipWindow<RelationshipRow>(
      { mode: "edit", item: relationship },
      `Edit: ${typeLabel(relationship.type)}`,
      (close) => (
        <RelationshipFormWindow
          campaignId={campaignId}
          mode={{ mode: "edit", item: relationship }}
          onSaved={refetchRelationships}
          onClose={close}
        />
      ),
    );
  }

  // Mirrors NotesTab's openCreateWindow — the only other create entry point
  // for a relationship is the graph's "+ Add Relationship" toolbar button,
  // which leaves both Source and Target blank even when the user clearly
  // started from this entity's own page.
  function openCreateRelationshipWindow() {
    const mode = {
      mode: "create" as const,
      key: `entity-${entity.id}`,
      initial: { sourceEntityId: entity.id },
    };
    openRelationshipWindow<RelationshipRow>(
      mode,
      `New Relationship · ${entity.name}`,
      (close) => (
        <RelationshipFormWindow
          campaignId={campaignId}
          mode={mode}
          onSaved={refetchRelationships}
          onClose={close}
        />
      ),
    );
  }

  const gate = windowQueryGate({
    // Only the first load blanks the tab. A background re-read (every
    // campaign-wide NOTE/RELATIONSHIP ping) keeps the rows on screen, so a
    // filter being typed into, an open confirm dialog and the scroll
    // position all survive it — same gate as the Rolls and Timeline tabs.
    fetching: relationshipsFetching && !relationshipsData,
    error,
    loaded: Boolean(relationshipsData),
    noun: "relationships",
  });
  if (gate) {
    return gate;
  }

  type RelationshipListRow = EntityRelationshipsQuery["relationships"][number];
  type CounterpartEntity = NonNullable<RelationshipListRow["sourceEntity"]>;

  // True when it's *this* entity's own participation that the Storyteller
  // concealed, rather than the counterpart's. The API redacts by blanking the
  // concealed side's id, so the tell is that neither raw field matches
  // entity.id any more — had the counterpart been the concealed one, this
  // entity's id would still be sitting in the field that matches.
  //
  // Storytellers never reach this: canSeeRelationshipEndpoint returns their
  // real ids un-redacted, so the row resolves normally for them.
  function concealsThisEntity(relationship: RelationshipListRow): boolean {
    return (
      Boolean(relationship.concealedEndpoint) &&
      relationship.sourceEntityId !== entity.id &&
      relationship.targetEntityId !== entity.id
    );
  }

  // Which side of `relationship` is the counterpart to this entity's own
  // page, and which way the edge points relative to us. A concealed
  // counterpart (KAN-134) comes back with a null id/entity and renders as
  // "Unknown" below. Rows where our own side is the concealed one never get
  // here — they're filtered out.
  //
  // Direction is what the list used to throw away: the edge is stored
  // source -> target, both directions are listed here, and rendering the bare
  // type for both made every asymmetric relationship ambiguous ("Parent" on
  // the parent's page and on the child's alike).
  function endpointFor(relationship: RelationshipListRow): {
    // The raw id: null exactly when this side is concealed (KAN-134).
    counterpartId: string | null;
    // The resolved entity: null when concealed, *or* when the id survived
    // redaction but points at nothing resolvable (soft-deleted or otherwise
    // dangling) — sourceEntity/targetEntity resolves to null for those, the
    // same way Marker.entity/Territory.entity do.
    counterpart: CounterpartEntity | null;
    direction: RelationshipDirection;
  } {
    if (relationship.sourceEntityId === entity.id) {
      return {
        counterpartId: relationship.targetEntityId,
        counterpart: relationship.targetEntity,
        direction: "outgoing",
      };
    }
    if (relationship.targetEntityId === entity.id) {
      return {
        counterpartId: relationship.sourceEntityId,
        counterpart: relationship.sourceEntity,
        direction: "incoming",
      };
    }
    // Neither side is us: only reachable for a concealed row, which the
    // filter below drops. The remaining side is whichever one survived
    // redaction, so the edge still points away from the hidden end.
    return {
      counterpartId: null,
      counterpart: null,
      direction: relationship.sourceEntityId === null ? "incoming" : "outgoing",
    };
  }

  // The API filters relationships down to those whose endpoints the viewer
  // can see (relationships/graphql/guards.ts). A `null` counterpartId means
  // it's concealed, not invisible — that row still renders as "Unknown"
  // below. Two things do get dropped here:
  //
  //  - a relationship concealing *this* entity's own side. The redaction hides
  //    who the other party is dealing with, so listing it on that party's own
  //    page ("Beatriz Moreau — Blackmails" on the blackmailer's window) hands
  //    back the exact fact being kept. It stays visible from the other
  //    endpoint, and on the graph, as an Unknown counterpart.
  //  - an id that slipped through with no matching entity, which used to
  //    disclose the type and description of a link into an entity the viewer
  //    was never shown.
  const relationships = (relationshipsData?.relationships ?? []).filter(
    (relationship) => {
      if (concealsThisEntity(relationship)) {
        return false;
      }
      const { counterpartId, counterpart } = endpointFor(relationship);
      return counterpartId === null || counterpart !== null;
    },
  );

  // A campaign's central NPC accumulates dozens of these; below that the
  // field is just a row of chrome above four items.
  const showFilter = relationships.length > FILTER_THRESHOLD;
  const trimmedQuery = query.trim();
  const visibleRelationships =
    showFilter && trimmedQuery
      ? relationships
          .map((relationship) => {
            const { counterpart, direction } = endpointFor(relationship);
            const counterpartName = counterpart?.name ?? "Unknown";
            // Best match across the things a reader scans for: who it's with,
            // what kind of link it is, and — since that's what the row
            // actually shows for an incoming edge — how it reads from this
            // end. Without the third, filtering a child's page for "Child"
            // would miss the very rows displaying that word.
            //
            // Both the stored type and its displayed wording count: someone
            // who knows the campaign's vocabulary may well type "MEMBER_OF"
            // at a list that everywhere says "Member of".
            const { label } = describeRelationship(
              relationship.type,
              direction,
              inverseLookup,
            );
            return {
              relationship,
              score: Math.max(
                scoreMatch(trimmedQuery, counterpartName),
                scoreMatch(trimmedQuery, relationship.type),
                scoreMatch(trimmedQuery, label),
                scoreMatch(trimmedQuery, typeLabel(label)),
              ),
            };
          })
          .filter((row) => row.score >= 0)
          .sort((a, b) => b.score - a.score)
          .map((row) => row.relationship)
      : relationships;

  function openCounterpart(counterpart: CounterpartEntity) {
    openEntityWindow({
      id: counterpart.id,
      name: counterpart.name,
      type: counterpart.type,
      category: counterpart.category,
      description: counterpart.description,
      image: counterpart.image,
      color: counterpart.color,
      visibility: counterpart.visibility,
      hiddenFromGraph: counterpart.hiddenFromGraph,
    });
  }

  return (
    <div className={styles.relationshipsTab}>
      <StaleNotice
        error={error}
        noun="relationships"
        onRetry={refetchRelationships}
      />
      {showFilter ? (
        <SearchInput
          size="sm"
          className={styles.listFilter}
          placeholder="Filter relationships…"
          aria-label="Filter relationships"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      ) : null}
      {relationships.length === 0 ? (
        <EmptyState>No recorded relationships yet.</EmptyState>
      ) : visibleRelationships.length === 0 ? (
        <EmptyState>No relationship matches that filter.</EmptyState>
      ) : (
        <ul className={styles.relationshipList}>
          {visibleRelationships.map((relationship) => {
            const { counterpart, direction } = endpointFor(relationship);
            const { label, inverted } = describeRelationship(
              relationship.type,
              direction,
              inverseLookup,
            );
            // An incoming edge whose type has no known inverse can't be
            // reworded without inventing wording, so it keeps the authored
            // type and says plainly that it points the other way.
            const showsIncomingMarker = direction === "incoming" && !inverted;
            const readsAs = typeLabel(label);
            // Spells the edge out in full, for the reworded rows too — the
            // inverse tells you which end you're on but not which way the
            // stored edge runs, and a Storyteller correcting one wants that.
            // The authored type, not its label: this is the tooltip that says
            // what is actually stored.
            const counterpartName = counterpart?.name ?? "Unknown";
            const directionText =
              direction === "outgoing"
                ? `${entity.name} → ${relationship.type} → ${counterpartName}`
                : `${counterpartName} → ${relationship.type} → ${entity.name}`;

            // Built here rather than inline because the headline below puts
            // the two in either order.
            const typeText = (
              <span className={styles.relationshipType}>
                {readsAs}
                {showsIncomingMarker ? (
                  <span className={styles.relationshipIncoming}> inbound</span>
                ) : null}
              </span>
            );
            const counterpartLink = (
              <Link
                as="button"
                type="button"
                className={styles.relationshipName}
                disabled={!counterpart}
                onClick={
                  counterpart ? () => openCounterpart(counterpart) : undefined
                }
              >
                {counterpartName}
              </Link>
            );

            return (
              <li key={relationship.id} className={styles.relationshipRow}>
                {isWriter ? (
                  <div className={styles.relationshipActions}>
                    <IconButton
                      icon={Pencil}
                      label={`Edit relationship: ${typeLabel(relationship.type)}`}
                      variant="ghost"
                      size={13}
                      onClick={() => openEditRelationshipWindow(relationship)}
                    />
                    <IconButton
                      icon={Trash2}
                      label={`Delete relationship: ${typeLabel(relationship.type)}`}
                      variant="ghost"
                      size={13}
                      disabled={deleteState.fetching}
                      onClick={() => setDeleting(relationship)}
                    />
                  </div>
                ) : null}
                {/* Type first, then who it points at, so the row reads as the
                    sentence it is — "Commanded by Silas Wren" — from the page
                    of the entity you're already looking at. The name led the
                    row before, which meant reading it backwards and finding
                    out only afterwards what the link between them was.

                    The exception is the row that can't be worded from this
                    end at all (an incoming edge with no known inverse): there
                    the counterpart is the one doing it, so it takes the front
                    and the row reads "Beatriz Moreau blackmails". Putting the
                    type first there would state the opposite of what's
                    stored. The inbound marker stays either way — the ordering
                    carries the direction, but only once you've noticed it. */}
                <p
                  className={styles.relationshipHeadline}
                  title={directionText}
                >
                  {showsIncomingMarker ? (
                    <>
                      {counterpartLink}
                      {typeText}
                    </>
                  ) : (
                    <>
                      {typeText}
                      {counterpartLink}
                    </>
                  )}
                </p>
                {relationship.description ? (
                  <p className={styles.relationshipDescription}>
                    {relationship.description}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {isWriter ? (
        <Button
          type="button"
          variant="secondary"
          onClick={openCreateRelationshipWindow}
        >
          <Icon icon={Plus} size={15} aria-hidden="true" />
          New relationship
        </Button>
      ) : null}
      {deleting ? (
        <Modal open onClose={() => setDeleting(null)}>
          <h2>Delete relationship</h2>
          <p>
            Delete the <strong>{typeLabel(deleting.type)}</strong> relationship?
            This cannot be undone.
          </p>
          {deleteState.error ? (
            <FormError>{formatGraphQLError(deleteState.error)}</FormError>
          ) : null}
          <FormActions>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setDeleting(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleteState.fetching}
              onClick={handleDelete}
            >
              Delete
            </Button>
          </FormActions>
        </Modal>
      ) : null}
    </div>
  );
}
