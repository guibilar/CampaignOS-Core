import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  ReactFlow,
  useEdgesState,
  useNodesState,
  type Connection,
  type Edge,
  type IsValidConnection,
  type NodeChangeset,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Link2, Plus, Shuffle } from "lucide-react";
import { Checkbox, IconButton, Select } from "@campaignos/ui";

import { useAllEntities } from "../hooks/useAllEntities";
import { useAllRelationships } from "../hooks/useAllRelationships";
import { useCoarsePointer } from "../hooks/useCoarsePointer";
import { useColorScheme } from "../hooks/useColorScheme";
import { useCampaignContext } from "../lib/CampaignContext";
import { useLiveRefresh } from "../lib/LiveUpdatesContext";
import { useAddEditWindow } from "../hooks/useAddEditWindow";
import { useOpenEntityWindow } from "../hooks/useOpenEntityWindow";
import { buildCategoryColorMap } from "../lib/categoryColor";
import { canConnectEntities, connectionWindowKey } from "../lib/graphConnect";
import { safeHexColor } from "../lib/hexColor";
import {
  layoutGraph,
  layoutInputKey,
  parseLayoutInputKey,
  parallelEdgeOffsets,
  placeNewNode,
  type GraphLayoutKind,
} from "../lib/graphLayout";
import {
  affiliationTypeOptions,
  defaultAffiliationTypes,
  deriveGroups,
  type GroupMode,
} from "../lib/graphGroups";
import { pluginRelationshipLabels } from "../lib/pluginUI";
import {
  buildRelationshipTypeLabels,
  relationshipTypeLabel,
} from "../lib/relationshipTypeLabel";
import { suggestRelationshipTypes } from "../lib/relationshipTypeSuggestions";
import { useWindowChromeSync } from "../lib/WindowChromeContext";
import { windowQueryGate } from "./WindowQueryGate";
import { StaleNotice } from "./StaleNotice";
import { RelationshipFormWindow } from "./RelationshipFormWindow";
import type { RelationshipRow } from "./RelationshipFormWindow";
import {
  ClusterAnchorNode,
  EntityGraphNode,
  type ClusterAnchorNodeType,
  type EntityGraphNodeType,
} from "./EntityGraphNode";
import { GraphClusterLayer, type GraphCluster } from "./GraphClusterLayer";
import { RelationshipEdge } from "./RelationshipEdge";
import styles from "./RelationshipGraphWindow.module.css";

// Must be referentially stable: ReactFlow warns (and re-creates every node)
// when the nodeTypes object identity changes between renders.
const NODE_TYPES = {
  entity: EntityGraphNode,
  clusterAnchor: ClusterAnchorNode,
};

const EDGE_TYPES = { relationship: RelationshipEdge };

type GraphNode = EntityGraphNodeType | ClusterAnchorNodeType;

// How far apart two relationships between the same pair of entities bow.
const PARALLEL_EDGE_GAP = 42;

const NODE_WIDTH = 156;
const MIN_AVATAR = 56;
const MAX_AVATAR = 84;

const LAYOUT_OPTIONS: Array<{ value: GraphLayoutKind; label: string }> = [
  { value: "force", label: "Force Directed" },
  { value: "circle", label: "Circle" },
  { value: "grid", label: "Grid" },
];

// Every option is derived from data the campaign already has — see
// lib/graphGroups.ts for why there's no Group model behind this.
const GROUP_OPTIONS: Array<{ value: GroupMode; label: string }> = [
  { value: "none", label: "No grouping" },
  { value: "faction", label: "Faction / Affiliation" },
  { value: "type", label: "Type" },
  { value: "category", label: "Category" },
  { value: "tag", label: "Tag" },
];

// Fixed enum order, so the filter list doesn't reshuffle as entities are
// added, renamed, or deleted.
const CATEGORY_ORDER = [
  "CHARACTER",
  "LOCATION",
  "ORGANIZATION",
  "ITEM",
  "OTHER",
];

// The layout works in centre-of-portrait coordinates; ReactFlow positions a
// node by its top-left corner. Converting here keeps the spacing the layout
// computed from being skewed by portraits of different sizes.
function toTopLeft(center: { x: number; y: number }, avatar: number) {
  return { x: center.x - NODE_WIDTH / 2, y: center.y - avatar / 2 };
}

// Node id for the hidden side of a concealed-endpoint relationship. Namespaced
// so it can never collide with a real entity id.
const CONCEALED_PREFIX = "concealed:";

// Layout bucket for anything no cluster claimed.
const UNGROUPED = "";

interface GraphLink {
  /** The relationship's own id — also the ReactFlow edge id. */
  id: string;
  source: string;
  target: string;
  type: string;
  /** True when one endpoint is a placeholder rather than a real entity. */
  concealed: boolean;
}

const OPPOSITE = {
  top: "bottom",
  bottom: "top",
  left: "right",
  right: "left",
} as const;

// Poor-man's floating edges: pick the rim each edge leaves from based on where
// the other node actually sits, so links don't loop around the portrait to
// reach a fixed handle.
function facingSide(dx: number, dy: number): keyof typeof OPPOSITE {
  if (Math.abs(dx) > Math.abs(dy)) {
    return dx > 0 ? "right" : "left";
  }
  return dy > 0 ? "bottom" : "top";
}

// Create/edit UI (KAN-123) on top of the KAN-42 view-only graph: Owner/
// Storyteller/Co-Storyteller get a "+ Add Relationship" button and can click
// an edge to edit or delete it, gated the same way MapsWindow gates map
// authoring — Players/Observers still get the read-only view KAN-42 shipped.
export function RelationshipGraphWindow() {
  const { campaignId, isWriter, systemId } = useCampaignContext();
  // Narrowed to this campaign's own system — a second plugin declaring the
  // same type with different wording would otherwise relabel these edges.
  // See pluginRelationshipLabels.
  const labelLookup = pluginRelationshipLabels(systemId);

  // Display wording for a stored type. Only the reading changes: edge
  // colours, grouping and the affiliation set all still key off the authored
  // string.
  const typeLabel = useCallback(
    (type: string) => relationshipTypeLabel(type, labelLookup),
    [labelLookup],
  );
  const openEntityWindow = useOpenEntityWindow(campaignId);
  const { openAddEditWindow: openRelationshipWindow } = useAddEditWindow({
    idPrefix: "relationship-form",
    width: 380,
    height: 480,
  });

  const [layout, setLayout] = useState<GraphLayoutKind>("force");
  // Off by default: reading and panning the graph is what it's mostly used
  // for, and live connection handles on every portrait would compete with
  // that. Toggling it on is the writer saying "I'm authoring now".
  const [connectMode, setConnectMode] = useState(false);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  // Bumped by "Re-arrange": the one way to put every node back where the
  // current layout says, short of switching layouts and back. Filters and
  // affiliation tweaks deliberately never move a node (KAN-224), so a cluster
  // whose membership just changed can be pulled together on request.
  const [arrangement, setArrangement] = useState(0);
  // A tap fires mouseenter and never a matching mouseleave, so on touch the
  // hover highlight stuck until the empty canvas was tapped.
  const coarsePointer = useCoarsePointer();
  const [groupMode, setGroupMode] = useState<GroupMode>("none");
  // Purely local decluttering — it hides a cluster from *this* browser and
  // means nothing about what anyone else may see. What a player is allowed to
  // see is settled server-side by Entity/Relationship visibility.
  const [hiddenGroupIds, setHiddenGroupIds] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const [showInterGroup, setShowInterGroup] = useState(true);
  const [showIntraGroup, setShowIntraGroup] = useState(true);
  // Unticking a category drops its entities from the graph the same way an
  // unticked cluster does — folded into hiddenEntityIds below rather than
  // filtered separately, so links to a hidden entity disappear too.
  const [hiddenCategories, setHiddenCategories] = useState<ReadonlySet<string>>(
    new Set(),
  );

  const [
    { data: entitiesData, fetching: entitiesFetching, error: entitiesError },
    reexecuteEntities,
  ] = useAllEntities({ campaignId });
  const [
    {
      data: relationshipsData,
      fetching: relationshipsFetching,
      error: relationshipsError,
    },
    reexecuteRelationships,
  ] = useAllRelationships({ campaignId });

  function refetch() {
    reexecuteEntities({ requestPolicy: "network-only" });
    reexecuteRelationships({ requestPolicy: "network-only" });
  }

  const entities = useMemo(() => entitiesData?.entities ?? [], [entitiesData]);
  const relationships = useMemo(
    () => relationshipsData?.relationships ?? [],
    [relationshipsData],
  );

  // The palettes are picked per light/dark scheme, so they're rebuilt when
  // the scheme flips — read once, a dark board kept its light-theme colours.
  const colorScheme = useColorScheme();
  const entityColors = useMemo(
    () => buildCategoryColorMap(entities.map((entity) => entity.type)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [entities, colorScheme],
  );
  const relationshipColors = useMemo(
    () =>
      buildCategoryColorMap(
        relationships.map((relationship) => relationship.type),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [relationships, colorScheme],
  );

  // A concealed endpoint (KAN-134) comes back null for a non-Storyteller
  // viewer. The relationship itself is still real and still meant to be seen —
  // EntityWindow's list renders it with an "Unknown" counterpart — so the
  // graph gives the hidden side a placeholder node instead of dropping the
  // edge, which used to leave the two views disagreeing about what exists.
  const links = useMemo(() => {
    const resolved: GraphLink[] = [];

    for (const relationship of relationships) {
      const { sourceEntityId, targetEntityId, concealedEndpoint } =
        relationship;

      if (sourceEntityId && targetEntityId) {
        resolved.push({
          id: relationship.id,
          source: sourceEntityId,
          target: targetEntityId,
          type: relationship.type,
          concealed: false,
        });
        continue;
      }

      // One placeholder per relationship, never a single shared "Unknown"
      // node: merging two concealed endpoints into one would assert they're
      // the same person, which is the very thing being kept secret.
      const placeholder = `${CONCEALED_PREFIX}${relationship.id}`;

      if (concealedEndpoint === "SOURCE" && !sourceEntityId && targetEntityId) {
        resolved.push({
          id: relationship.id,
          source: placeholder,
          target: targetEntityId,
          type: relationship.type,
          concealed: true,
        });
      } else if (
        concealedEndpoint === "TARGET" &&
        sourceEntityId &&
        !targetEntityId
      ) {
        resolved.push({
          id: relationship.id,
          source: sourceEntityId,
          target: placeholder,
          type: relationship.type,
          concealed: true,
        });
      }
      // Anything else — both sides null, or a null id with no concealment to
      // account for it — is a row pointing at an entity the viewer was never
      // shown at all, and stays dropped.
    }

    return resolved;
  }, [relationships]);

  // Which relationship types mean "belongs to this faction" is the
  // Storyteller's call, not a guess from the type string — LOCATED_AT joins a
  // character to an organization without making them part of it. Options come
  // from the campaign's own CHARACTER<->ORGANIZATION links, so a custom
  // vocabulary appears here on its own.
  const affiliationOptions = useMemo(
    () => affiliationTypeOptions(entities, links),
    [entities, links],
  );

  // These are ticked by their stored value but named by how that value reads,
  // and a campaign can hold two spellings of one idea — so the naming is done
  // over the list as a whole, which is what keeps two identically-worded
  // checkboxes apart.
  const affiliationLabels = useMemo(
    () => buildRelationshipTypeLabels(affiliationOptions, labelLookup),
    [affiliationOptions, labelLookup],
  );

  const [affiliationOverride, setAffiliationOverride] =
    useState<ReadonlySet<string> | null>(null);

  const affiliationTypes = useMemo(
    () =>
      affiliationOverride ??
      new Set(
        defaultAffiliationTypes(
          affiliationOptions,
          // Only the category-pair table here — the campaign's own vocabulary
          // is deliberately left out, or every type anyone had ever typed
          // would arrive pre-ticked as an affiliation.
          suggestRelationshipTypes({
            sourceCategory: "CHARACTER",
            targetCategory: "ORGANIZATION",
          }),
        ),
      ),
    [affiliationOverride, affiliationOptions],
  );

  // What the graph can draw: hiddenFromGraph is the Storyteller's persisted
  // call on the entity (the default for every non-CHARACTER category), so
  // those never become nodes and never sit in the layout. Building nodes for
  // them anyway parked them at the origin, where they stayed — stacked on top
  // of each other — once they were un-hidden.
  const drawableEntities = useMemo(
    () => entities.filter((entity) => !entity.hiddenFromGraph),
    [entities],
  );

  // Clusters come from what can be drawn, or a "LOCATION 12" cluster with no
  // members on screen is listed with a checkbox that does nothing. Faction
  // mode is the exception: an organization is the cluster rather than a node
  // in it, and organizations are hidden from the graph by default — leaving
  // them out would leave faction mode with nothing to group by.
  const groupableEntities = useMemo(
    () =>
      groupMode === "faction"
        ? entities.filter(
            (entity) =>
              !entity.hiddenFromGraph || entity.category === "ORGANIZATION",
          )
        : drawableEntities,
    [groupMode, entities, drawableEntities],
  );

  const { groups, groupOf, absorbedEntityIds } = useMemo(
    () => deriveGroups(groupMode, groupableEntities, links, affiliationTypes),
    [groupMode, groupableEntities, links, affiliationTypes],
  );

  const groupColors = useMemo(
    () => buildCategoryColorMap(groups.map((group) => group.id)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [groups, colorScheme],
  );

  // Unticking a cluster takes its members off the graph with it — the whole
  // point is to get a crowded faction out of the way, not to leave its nodes
  // floating loose outside the outline that explained them.
  const hiddenEntityIds = useMemo(() => {
    const ids = new Set<string>();
    for (const group of groups) {
      if (!hiddenGroupIds.has(group.id)) {
        continue;
      }
      for (const memberId of group.memberIds) {
        ids.add(memberId);
      }
      if (group.entityId) {
        ids.add(group.entityId);
      }
    }
    for (const entity of entities) {
      // Unlike hiddenCategories (a personal, per-browser filter), this is the
      // Owner/Storyteller's persisted call on the entity itself — not a
      // toggle this window offers, so there's no corresponding checkbox.
      //
      // An organization a faction cluster stands for is the exception: it is
      // drawn as that cluster, so its own links re-route to the cluster's
      // anchor rather than vanishing with it. Without this, two default
      // (hidden-from-graph) factions drew their hulls but never the
      // relationship between them.
      if (
        hiddenCategories.has(entity.category) ||
        (entity.hiddenFromGraph && !absorbedEntityIds.has(entity.id))
      ) {
        ids.add(entity.id);
      }
    }
    return ids;
  }, [groups, hiddenGroupIds, entities, hiddenCategories, absorbedEntityIds]);

  // Which categories the campaign actually has, in fixed enum order, each
  // with a count — so the panel only lists filters that do something and
  // doesn't reshuffle as entities change.
  //
  // `count` is only entities the graph can actually draw — hiddenFromGraph
  // is excluded, the same way hiddenEntityIds excludes it above. Counting
  // everyone regardless used to tick "LOCATION 12" with all twelve
  // hiddenFromGraph (its default for every non-CHARACTER category) and
  // nothing on screen — a ticked, populated-looking checkbox with zero
  // rendered nodes and no hint why (KAN-226). `hiddenFromGraphCount` is kept
  // alongside it so the row can say so explicitly rather than just showing a
  // smaller number a reader has no way to explain.
  const categoryOptions = useMemo(() => {
    const counts = new Map<
      string,
      { visible: number; hiddenFromGraph: number }
    >();
    for (const entity of entities) {
      const entry = counts.get(entity.category) ?? {
        visible: 0,
        hiddenFromGraph: 0,
      };
      if (entity.hiddenFromGraph) {
        entry.hiddenFromGraph += 1;
      } else {
        entry.visible += 1;
      }
      counts.set(entity.category, entry);
    }
    return CATEGORY_ORDER.filter((category) => counts.has(category)).map(
      (category) => {
        const entry = counts.get(category)!;
        return {
          category,
          count: entry.visible,
          hiddenFromGraphCount: entry.hiddenFromGraph,
        };
      },
    );
  }, [entities]);

  // Absorbed organization -> the cluster that replaced it, so its own
  // relationships can re-route to that hull's anchor point.
  const anchorOf = useMemo(() => {
    const map = new Map<string, string>();
    for (const group of groups) {
      if (group.entityId) {
        map.set(group.entityId, group.id);
      }
    }
    return map;
  }, [groups]);

  const visibleEntities = useMemo(
    () =>
      entities.filter(
        (entity) =>
          !absorbedEntityIds.has(entity.id) && !hiddenEntityIds.has(entity.id),
      ),
    [entities, absorbedEntityIds, hiddenEntityIds],
  );

  const visibleLinks = useMemo(() => {
    const groupFor = (id: string) => anchorOf.get(id) ?? groupOf.get(id);

    return links.flatMap((link) => {
      if (
        hiddenEntityIds.has(link.source) ||
        hiddenEntityIds.has(link.target)
      ) {
        return [];
      }

      const sourceGroup = groupFor(link.source);
      const targetGroup = groupFor(link.target);
      const source = anchorOf.get(link.source) ?? link.source;
      const target = anchorOf.get(link.target) ?? link.target;

      // A member's *affiliation* link to its own organization is precisely
      // what the hull already draws — keeping it would spray a spoke from
      // every portrait to the middle of its own cluster. Only the ticked
      // affiliation types are that link, though: a member who also betrayed
      // or owes a debt to their organization has a relationship the hull
      // says nothing about, so that edge stays (routed to the anchor).
      if (
        (source === targetGroup || target === sourceGroup) &&
        affiliationTypes.has(link.type)
      ) {
        return [];
      }

      if (sourceGroup && targetGroup) {
        const withinOneCluster = sourceGroup === targetGroup;
        if (withinOneCluster ? !showIntraGroup : !showInterGroup) {
          return [];
        }
      } else if ((sourceGroup || targetGroup) && !showInterGroup) {
        // One end grouped, the other loose: still a link that crosses a
        // cluster boundary, so it follows the inter-group toggle.
        return [];
      }

      return [{ ...link, source, target }];
    });
  }, [
    links,
    anchorOf,
    groupOf,
    hiddenEntityIds,
    showInterGroup,
    showIntraGroup,
    affiliationTypes,
  ]);

  // Every concealed placeholder in the *whole* graph, not just the visible
  // subset — this is what gets laid out (see `positions` below), so a
  // placeholder's position never depends on which filters happen to be on.
  const concealedNodeIds = useMemo(
    () =>
      links
        .filter((link) => link.concealed)
        .map((link) =>
          link.source.startsWith(CONCEALED_PREFIX) ? link.source : link.target,
        ),
    [links],
  );

  // The subset that should actually render right now — used only to decide
  // what's on screen (see `renderedNodes` below), never to compute a
  // position.
  const visibleConcealedNodeIds = useMemo(
    () =>
      visibleLinks
        .filter((link) => link.concealed)
        .map((link) =>
          link.source.startsWith(CONCEALED_PREFIX) ? link.source : link.target,
        ),
    [visibleLinks],
  );

  // How many relationships an entity has drives its portrait size, so the
  // people the campaign actually revolves around read as the hubs they are.
  const degrees = useMemo(() => {
    const counts = new Map<string, number>();
    for (const link of visibleLinks) {
      for (const id of [link.source, link.target]) {
        counts.set(id, (counts.get(id) ?? 0) + 1);
      }
    }
    return counts;
  }, [visibleLinks]);

  const avatarSizes = useMemo(() => {
    const maxDegree = Math.max(...[...degrees.values(), 1]);
    return new Map(
      visibleEntities.map((entity) => {
        const ratio = (degrees.get(entity.id) ?? 0) / maxDegree;
        return [entity.id, MIN_AVATAR + (MAX_AVATAR - MIN_AVATAR) * ratio];
      }),
    );
  }, [visibleEntities, degrees]);

  // Laid out from the *whole* graph — every entity and concealed
  // placeholder, not just the currently-visible ones — so that hiding a
  // category, a cluster, or an edge kind never moves a node that stays on
  // screen (see KAN-224). The node-building effects below read this but
  // only apply it to a node the *first* time that node appears; an entity
  // that's already on the canvas — including anywhere the user dragged it —
  // keeps its current position regardless of how often this recomputes.
  //
  // Memoised on the layout's *structure* (layoutInputKey), not on the arrays:
  // every ENTITY ping re-reads the entities as fresh objects, and recomputing
  // the force layout for an edit that added no node, group or edge cost a
  // few hundred milliseconds of main thread per ping on a large campaign.
  const layoutKey = useMemo(
    () =>
      layoutInputKey(
        // Grouping decides the arrangement once it's on: members have to land
        // together or there's nothing coherent for a hull to enclose.
        groupMode === "none" ? layout : "type",
        [
          // Not hiddenFromGraph entities: that flag is persisted on the
          // entity (the default for every non-CHARACTER category), not a
          // filter toggled here, so leaving them out can't move a node that
          // stays on screen — and the O(n²) force layout was otherwise paying
          // seconds of main thread for hundreds of locations and items that
          // are never drawn.
          ...drawableEntities.map((entity) => ({
            id: entity.id,
            group: groupOf.get(entity.id) ?? UNGROUPED,
          })),
          // Laid out alongside the real nodes, so a placeholder is pulled to
          // rest beside the entity it's linked to rather than parked in a
          // corner away from the only thing that gives it meaning.
          ...concealedNodeIds.map((id) => ({ id, group: UNGROUPED })),
        ],
        links,
      ),
    [layout, groupMode, groupOf, drawableEntities, concealedNodeIds, links],
  );
  const positions = useMemo(() => {
    const input = parseLayoutInputKey(layoutKey);
    return layoutGraph(input.kind, input.nodes, input.links);
  }, [layoutKey]);

  const [nodes, setNodes, onNodesChange] = useNodesState<GraphNode>([]);
  const [edges, setEdges] = useEdgesState<Edge>([]);

  // Whether a node is mid-drag. The edges' exit sides are re-routed when the
  // drag ends rather than on every pointer move: each frame moves a centre,
  // and rebuilding every edge per frame made dragging stutter on a large
  // graph. The edges still follow the node while it moves — React Flow draws
  // them to its handles — only which side they leave from waits.
  const [dragging, setDragging] = useState(false);
  const handleNodesChange = useCallback(
    (changes: NodeChangeset<GraphNode>) => {
      for (const change of changes) {
        if (change.type === "position" && change.dragging !== undefined) {
          setDragging(change.dragging);
        }
      }
      onNodesChange(changes);
    },
    [onNodesChange],
  );

  const relationshipsById = useMemo(
    () => new Map(relationships.map((row) => [row.id, row])),
    [relationships],
  );

  // Where each entity node actually IS — not where the current layout would
  // put it. The node builder below deliberately keeps a node where it was
  // (and wherever the user dragged it) across refetches and affiliation
  // tweaks, so `positions` stops describing the board the moment anything is
  // kept. Hulls, anchors and edge exit sides read this instead, or the
  // outlines drift away from their members and edges leave from the wrong
  // side of a portrait.
  //
  // Keyed on a string of the entity nodes' centres so an anchor-only
  // setNodes (or a hover/size fold that moves nothing) yields the same map
  // and can't feed back into the anchor effect.
  const liveCentresKey = nodes
    .filter((node) => node.type !== "clusterAnchor")
    .map((node) => {
      const size = node.data.size ?? MIN_AVATAR;
      return `${node.id}\u0000${node.position.x + NODE_WIDTH / 2}\u0000${
        node.position.y + size / 2
      }`;
    })
    .join("\u0001");
  const liveCentres = useMemo(() => {
    const centres = new Map<string, { x: number; y: number }>();
    if (!liveCentresKey) {
      return centres;
    }
    for (const entry of liveCentresKey.split("\u0001")) {
      const [id, x, y] = entry.split("\u0000");
      centres.set(id!, { x: Number(x), y: Number(y) });
    }
    return centres;
  }, [liveCentresKey]);
  // Falls back to the layout for a node that isn't on the board yet (the
  // first render, before the builder has placed anything).
  const centreOf = useCallback(
    (id: string) => liveCentres.get(id) ?? positions.get(id),
    [liveCentres, positions],
  );

  // Anchors sit at the centre of whatever their members settled on, so a
  // cluster-to-cluster edge leaves from the middle of the hull it belongs to.
  const anchorPositions = useMemo(() => {
    const centres = new Map<string, { x: number; y: number }>();
    for (const group of groups) {
      // Only a cluster that stands for an organization has links of its own
      // to route to it. In the other modes an anchor was an invisible node
      // that did nothing but stretch "fit view".
      if (!group.entityId) {
        continue;
      }
      const points = group.memberIds
        .map((memberId) => centreOf(memberId))
        .filter((point) => point !== undefined);
      if (points.length === 0) {
        continue;
      }
      centres.set(group.id, {
        x: points.reduce((sum, point) => sum + point.x, 0) / points.length,
        y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
      });
    }
    return centres;
  }, [groups, centreOf]);

  // Unlike anchorPositions above (which averages every member so the
  // anchor's own position never depends on visibility), the hull outline
  // only encloses members currently on screen — hiding an entity by
  // category (or its whole cluster) should shrink or hide the outline drawn
  // around it, not just stop drawing its dot. This is purely a display
  // layer (GraphClusterLayer, an SVG overlay), so it reacting to filters
  // doesn't touch node state or reset any drag.
  const clusters = useMemo<GraphCluster[]>(
    () =>
      groups
        .filter((group) => !hiddenGroupIds.has(group.id))
        .map((group) => ({
          id: group.id,
          label: group.label,
          color: groupColors.get(group.id) ?? "#3b6bff",
          memberCount: group.memberIds.length,
          points: group.memberIds
            .filter((memberId) => !hiddenEntityIds.has(memberId))
            .map((memberId) => centreOf(memberId))
            .filter((point) => point !== undefined),
        }))
        .filter((cluster) => cluster.points.length > 0),
    [groups, hiddenGroupIds, groupColors, centreOf, hiddenEntityIds],
  );

  // Hovering a node highlights it and its immediate neighbours and fades the
  // rest — without it a campaign-sized graph is an unreadable hairball no
  // matter how good the layout is.
  const neighbourIds = useMemo(() => {
    if (!hoveredId) {
      return null;
    }
    const ids = new Set<string>([hoveredId]);
    for (const link of visibleLinks) {
      if (link.source === hoveredId) {
        ids.add(link.target);
      }
      if (link.target === hoveredId) {
        ids.add(link.source);
      }
    }
    return ids;
  }, [hoveredId, visibleLinks]);

  // Read by the node builder below without being one of its dependencies, so
  // that toggling Connect doesn't rebuild the nodes — but a rebuild triggered
  // by something else still picks the current mode up rather than resetting it
  // to off. Declared before the builder so it is already current when the
  // builder's effect runs.
  const connectModeRef = useRef(connectMode);
  // Same for the hover highlight: a rebuild (every ENTITY ping) used to write
  // every node back undimmed while the hover effect below had no reason to
  // re-run, so the portraits lit up again under a still-faded set of edges.
  const hoverRef = useRef({ neighbourIds, hoveredId });
  useEffect(() => {
    connectModeRef.current = connectMode;
    hoverRef.current = { neighbourIds, hoveredId };
  });
  // The arrangement the node builder last placed nodes by — see the builder.
  const lastArrangementRef = useRef<{
    layout: typeof layout;
    groupMode: typeof groupMode;
    arrangement: number;
  } | null>(null);

  // Rebuilt only when the graph's actual shape changes (a refetch) or the
  // user makes an explicit layout/grouping choice — never by a filter
  // (category, hidden cluster, the edge-visibility switches, or which
  // relationship types count as affiliation). Those are display concerns
  // handled by `renderedNodes` below instead, which decides what's on
  // screen without ever touching a node's position (KAN-224) — so a node
  // that stays visible across a filter change, including anywhere the user
  // dragged it, is never moved. Hover, connect, and portrait-size state are
  // folded in by the effects below for the same reason.
  useEffect(() => {
    const canConnect = connectModeRef.current;
    const hover = hoverRef.current;
    const dimmedFor = (id: string) =>
      hover.neighbourIds ? !hover.neighbourIds.has(id) : false;
    const entityNodes: EntityGraphNodeType[] = drawableEntities.map(
      (entity) => {
        const size = avatarSizes.get(entity.id) ?? MIN_AVATAR;
        return {
          id: entity.id,
          type: "entity" as const,
          position: toTopLeft(positions.get(entity.id) ?? { x: 0, y: 0 }, size),
          data: {
            name: entity.name,
            type: entity.type,
            image: entity.image,
            // A user-set Entity.color always wins, same as on the map; the
            // per-type palette entry is the fallback for uncoloured entities.
            //
            // Validated here for the same reason MapCanvas validates its pin
            // colour: this value ends up in the `--node-color` custom property
            // (EntityGraphNode.tsx), which EntityGraphNode.module.css feeds to
            // the `background` shorthand. `background` accepts `url(...)`, so an
            // entity colour that wasn't a strict `#rrggbb` would be a CSS
            // exfiltration sink — a per-node outbound request carrying whatever
            // the attacker encoded in the URL. The server already enforces the
            // hex shape on Entity.color; safeHexColor is the client-side half,
            // so the sink doesn't depend solely on that remote check. Only
            // `entity.color` is user-supplied — the two fallbacks are our own
            // palette — but the whole expression is wrapped so a future colour
            // source is covered without anyone having to notice.
            color: safeHexColor(
              entity.color ?? entityColors.get(entity.type) ?? "#3b6bff",
            ),
            size,
            dimmed: dimmedFor(entity.id),
            focused: entity.id === hover.hoveredId,
            connectMode: canConnect,
          },
          connectable: canConnect,
        };
      },
    );

    // Wording matches EntityWindow's relationship list, which calls the same
    // hidden counterpart "Unknown" — the two views describe one secret.
    const concealedNodes: EntityGraphNodeType[] = concealedNodeIds.map(
      (id) => ({
        id,
        type: "entity" as const,
        position: toTopLeft(positions.get(id) ?? { x: 0, y: 0 }, MIN_AVATAR),
        data: {
          name: "Unknown",
          type: "Concealed",
          color: "var(--border-strong)",
          size: MIN_AVATAR,
          dimmed: dimmedFor(id),
          focused: id === hover.hoveredId,
          concealed: true,
        },
      }),
    );

    // Only an explicit layout/grouping choice re-places nodes that are
    // already on the board. A rebuild driven by a refetch — and the window
    // re-reads on every ENTITY ping in the campaign, an HP change included —
    // keeps each existing node where it is (wherever the user dragged it) and
    // only places the ones that are new. It used to re-lay out the lot.
    const previous = lastArrangementRef.current;
    const rearranged =
      previous === null ||
      previous.layout !== layout ||
      previous.groupMode !== groupMode ||
      previous.arrangement !== arrangement;
    lastArrangementRef.current = { layout, groupMode, arrangement };

    // Anchors are rebuilt by their own effect below, so this leaves
    // whatever anchor nodes are already there untouched rather than
    // clobbering them with a stale (pre-effect-order) empty set.
    setNodes((current) => {
      const kept = rearranged
        ? new Map<string, GraphNode["position"]>()
        : new Map(
            current
              .filter((node) => node.type !== "clusterAnchor")
              .map((node) => [node.id, node.position]),
          );
      // Where the layout itself would put each node, so a node that's new to
      // a board whose others were kept can be placed relative to a neighbour
      // instead of at an absolute spot nothing else is near any more.
      const layoutTopLeft = new Map(
        [...entityNodes, ...concealedNodes].map((node) => [
          node.id,
          node.position,
        ]),
      );
      const occupied = [...kept.values()];
      return [
        ...[...entityNodes, ...concealedNodes].map((node) => {
          const position = kept.get(node.id);
          if (position) {
            return { ...node, position };
          }
          if (kept.size === 0) {
            return node;
          }
          const neighbour = links
            .filter(
              (link) => link.source === node.id || link.target === node.id,
            )
            .map((link) =>
              link.source === node.id ? link.target : link.source,
            )
            .find((id) => kept.has(id) && layoutTopLeft.has(id));
          const placed = placeNewNode(
            node.position,
            neighbour
              ? {
                  layoutPosition: layoutTopLeft.get(neighbour)!,
                  currentPosition: kept.get(neighbour)!,
                }
              : null,
            occupied,
            NODE_WIDTH * 0.75,
          );
          occupied.push(placed);
          return { ...node, position: placed };
        }),
        ...current.filter((node) => node.type === "clusterAnchor"),
      ];
    });
    // positions, concealedNodeIds, avatarSizes, and entityColors are read
    // for their current value but deliberately left out of this list: all
    // four recompute on a plain filter toggle (concealedNodeIds off
    // visibleLinks would; positions/avatarSizes off the grouping or visible
    // subgraph), and including them would turn every one of those toggles
    // back into a full reshuffle — exactly what this effect exists to avoid.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout, groupMode, arrangement, drawableEntities, links, setNodes]);

  // A palette change (the theme flipped, or a new type arrived) recolours the
  // nodes in place — through the same fold as hover and connect state, so it
  // never moves one.
  useEffect(() => {
    const byId = new Map(entities.map((entity) => [entity.id, entity]));
    setNodes((current) =>
      current.map((node): GraphNode => {
        if (node.type === "clusterAnchor" || node.data.concealed) {
          return node;
        }
        const entity = byId.get(node.id);
        if (!entity) {
          return node;
        }
        const color = safeHexColor(
          entity.color ?? entityColors.get(entity.type) ?? "#3b6bff",
        );
        return node.data.color === color
          ? node
          : { ...node, data: { ...node.data, color } };
      }),
    );
  }, [entityColors, entities, setNodes]);

  // Anchor positions do react live to grouping (the faction affiliation-type
  // checkboxes change cluster membership), but an anchor is never draggable
  // and represents a hull's centre rather than a user-manipulated node, so
  // rebuilding only the anchor slice here — instead of folding it into the
  // effect above — means adjusting those checkboxes can't disturb an entity
  // node's position.
  useEffect(() => {
    const anchorNodes: ClusterAnchorNodeType[] = [...anchorPositions].map(
      ([groupId, centre]) => ({
        id: groupId,
        type: "clusterAnchor" as const,
        position: centre,
        // Never draggable: the anchor isn't a thing, it's the middle of the
        // hull, and dragging it away from there would strand the edges.
        draggable: false,
        selectable: false,
        // Nor connectable: there's no entity behind an anchor to point a
        // relationship at.
        connectable: false,
        data: {},
      }),
    );

    setNodes((current) => [
      ...current.filter((node) => node.type !== "clusterAnchor"),
      ...anchorNodes,
    ]);
  }, [anchorPositions, setNodes]);

  // Portrait size reflects how connected a node is within the *currently
  // visible* subgraph (see avatarSizes above), so — unlike position — it
  // does need to track every filter toggle. Folded in the same way as
  // hover/connect state below rather than going through the rebuild above,
  // so a size change never resets where the node is.
  useEffect(() => {
    setNodes((current) =>
      current.map((node): GraphNode => {
        if (node.type === "clusterAnchor" || node.data.concealed) {
          return node;
        }
        const size = avatarSizes.get(node.id) ?? MIN_AVATAR;
        if (node.data.size === size) {
          return node;
        }
        return { ...node, data: { ...node.data, size } };
      }),
    );
  }, [avatarSizes, setNodes]);

  useEffect(() => {
    setNodes((current) =>
      current.map((node): GraphNode => {
        // Cluster anchors are invisible points at the centre of a hull, with
        // no data of their own — there is nothing on them to dim or focus.
        if (node.type === "clusterAnchor") {
          return node;
        }
        const dimmed = neighbourIds ? !neighbourIds.has(node.id) : false;
        const focused = node.id === hoveredId;
        if (node.data.dimmed === dimmed && node.data.focused === focused) {
          return node;
        }
        return { ...node, data: { ...node.data, dimmed, focused } };
      }),
    );
  }, [neighbourIds, hoveredId, setNodes]);

  // Folded in the same way, and for the same reason: toggling Connect must not
  // rebuild the nodes, or every portrait would spring back from wherever the
  // user had dragged it. Concealed placeholders stay out — KAN-134 withholds
  // the very id a relationship would need.
  useEffect(() => {
    setNodes((current) =>
      current.map((node): GraphNode => {
        if (node.type === "clusterAnchor") {
          return node;
        }
        const canConnect = connectMode && !node.data.concealed;
        if (node.data.connectMode === canConnect) {
          return node;
        }
        return {
          ...node,
          connectable: canConnect,
          data: { ...node.data, connectMode: canConnect },
        };
      }),
    );
  }, [connectMode, setNodes]);

  // What should actually be on screen right now — a pure display filter over
  // the `nodes` state built above, never a reason to rebuild it. Hiding a
  // category, a cluster, or toggling an edge-visibility switch only ever
  // changes this set, so the nodes that stay visible are always the exact
  // same node objects (same position, same anything else) from before the
  // toggle (KAN-224).
  const visibleNodeIds = useMemo(() => {
    const ids = new Set<string>();
    for (const entity of visibleEntities) {
      ids.add(entity.id);
    }
    for (const id of visibleConcealedNodeIds) {
      ids.add(id);
    }
    for (const group of groups) {
      if (!hiddenGroupIds.has(group.id)) {
        ids.add(group.id);
      }
    }
    return ids;
  }, [visibleEntities, visibleConcealedNodeIds, groups, hiddenGroupIds]);

  const renderedNodes = useMemo(
    () => nodes.filter((node) => visibleNodeIds.has(node.id)),
    [nodes, visibleNodeIds],
  );

  // Two entities can hold several relationships at once (Enemy *and* Resents).
  // Left alone every one of them routes along the identical curve, stacking the
  // edges and overprinting the labels into an unreadable smear. Each gets an
  // index within its pair here, which the edge turns into its own bow.
  const parallelOffsets = useMemo(
    () => parallelEdgeOffsets(visibleLinks, PARALLEL_EDGE_GAP),
    [visibleLinks],
  );

  useEffect(() => {
    if (dragging) {
      return;
    }
    setEdges(
      visibleLinks.map(({ id, source, target, type, concealed }) => {
        const from = centreOf(source) ??
          anchorPositions.get(source) ?? { x: 0, y: 0 };
        const to = centreOf(target) ??
          anchorPositions.get(target) ?? { x: 0, y: 0 };
        const side = facingSide(to.x - from.x, to.y - from.y);
        const color = relationshipColors.get(type) ?? "#3b6bff";
        const connected =
          !neighbourIds ||
          (neighbourIds.has(source) && neighbourIds.has(target));
        const active = Boolean(
          hoveredId && (source === hoveredId || target === hoveredId),
        );
        const relationship = relationshipsById.get(id);

        return {
          id,
          source,
          target,
          type: "relationship" as const,
          sourceHandle: `s-${side}`,
          targetHandle: `t-${OPPOSITE[side]}`,
          data: {
            label: typeLabel(type),
            color,
            offset: parallelOffsets.get(id) ?? 0,
            concealed,
            connected,
            active,
            onSelect:
              isWriter && relationship
                ? () => openEditRelationshipWindow(relationship)
                : undefined,
          },
          style: {
            stroke: color,
            strokeWidth: active ? 2.4 : 1.4,
            opacity: connected ? (active ? 1 : 0.65) : 0.12,
            // Dashed so the link to a placeholder reads as unresolved at a
            // glance, without having to hover it to see the "Unknown" node.
            strokeDasharray: concealed ? "6 5" : undefined,
          },
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color,
            width: 16,
            height: 16,
          },
        } satisfies Edge;
      }),
    );
    // openEditRelationshipWindow is redefined every render; the edges only
    // need rebuilding when the graph or its highlighting actually changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    visibleLinks,
    centreOf,
    anchorPositions,
    parallelOffsets,
    relationshipsById,
    relationshipColors,
    neighbourIds,
    hoveredId,
    isWriter,
    setEdges,
    dragging,
  ]);

  function openCreateRelationshipWindow() {
    openRelationshipWindow<RelationshipRow>(
      { mode: "create" },
      "New Relationship",
      (close) => (
        <RelationshipFormWindow
          campaignId={campaignId}
          mode={{ mode: "create" }}
          onSaved={refetch}
          onClose={close}
        />
      ),
    );
  }

  const entityIds = useMemo(
    () => new Set(entities.map((entity) => entity.id)),
    [entities],
  );

  const isValidConnection: IsValidConnection = (connection) =>
    canConnectEntities(entityIds, connection.source, connection.target);

  // Dragging one portrait onto another is the shortest path to a
  // relationship: both entities are already on screen and under the cursor,
  // so the form opens with only Type left to fill in. "+ Add Relationship"
  // still exists for authoring from nothing.
  function handleConnect(connection: Connection) {
    if (!canConnectEntities(entityIds, connection.source, connection.target)) {
      return;
    }

    const mode = {
      mode: "create" as const,
      key: connectionWindowKey(connection.source, connection.target),
      initial: {
        sourceEntityId: connection.source,
        targetEntityId: connection.target,
      },
    };

    openRelationshipWindow<RelationshipRow>(
      mode,
      "New Relationship",
      (close) => (
        <RelationshipFormWindow
          campaignId={campaignId}
          mode={mode}
          onSaved={refetch}
          onClose={close}
        />
      ),
    );
  }

  function openEditRelationshipWindow(relationship: RelationshipRow) {
    openRelationshipWindow<RelationshipRow>(
      { mode: "edit", item: relationship },
      `Edit: ${typeLabel(relationship.type)}`,
      (close) => (
        <RelationshipFormWindow
          campaignId={campaignId}
          mode={{ mode: "edit", item: relationship }}
          onSaved={refetch}
          onClose={close}
        />
      ),
    );
  }

  // Both halves of the graph: a node renamed or hidden changes the picture as
  // much as an edge drawn — but each ping re-reads only its own half, so an
  // entity edit (every sheet save, every HP tick) no longer re-reads every
  // relationship too.
  const refetchEntities = useCallback(
    () => reexecuteEntities({ requestPolicy: "network-only" }),
    [reexecuteEntities],
  );
  const refetchRelationships = useCallback(
    () => reexecuteRelationships({ requestPolicy: "network-only" }),
    [reexecuteRelationships],
  );
  useLiveRefresh(["ENTITY"], refetchEntities);
  useLiveRefresh(["RELATIONSHIP"], refetchRelationships);
  useWindowChromeSync(entitiesFetching || relationshipsFetching, refetch);

  // Only the first load blocks (see CountersWindow): a re-read — one per
  // ENTITY or RELATIONSHIP ping anywhere in the campaign — used to swap the
  // canvas for "Loading…", unmounting React Flow and losing pan and zoom.
  const readError = entitiesError ?? relationshipsError;
  const gate = windowQueryGate({
    fetching:
      (entitiesFetching && !entitiesData) ||
      (relationshipsFetching && !relationshipsData),
    error: readError,
    loaded: Boolean(entitiesData && relationshipsData),
    noun: "relationship graph",
    errorNoun: "the relationship graph",
  });
  if (gate) {
    return gate;
  }

  const staleNotice = (
    <StaleNotice
      error={readError}
      noun="relationship graph"
      onRetry={refetch}
    />
  );

  if (entities.length === 0) {
    return (
      <>
        {staleNotice}
        <p>No entities yet — add some NPCs to see the graph.</p>
      </>
    );
  }

  return (
    <div className={styles.wrap}>
      {staleNotice}
      {/* The class is what makes EntityGraphNode's routing handles visible and
          grabbable — they're 1px and pointer-events:none the rest of the time,
          since they exist to anchor edges, not to be clicked. */}
      <div
        className={
          connectMode ? `${styles.canvas} ${styles.connectMode}` : styles.canvas
        }
      >
        <ReactFlow
          nodes={renderedNodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          onNodesChange={handleNodesChange}
          forceColorMode={colorScheme}
          fitView
          fitViewOptions={{ padding: 0.18 }}
          minZoom={0.15}
          maxZoom={2.5}
          nodesConnectable={isWriter && connectMode}
          onConnect={handleConnect}
          isValidConnection={isValidConnection}
          elementsSelectable={false}
          onNodeMouseEnter={(_event, node) => {
            if (!coarsePointer) {
              setHoveredId(node.id);
            }
          }}
          onNodeMouseLeave={() => setHoveredId(null)}
          onPaneClick={() => setHoveredId(null)}
          onNodeClick={(_event, node) => {
            const entity = entities.find(
              (candidate) => candidate.id === node.id,
            );
            if (entity) {
              openEntityWindow(entity);
            }
          }}
          onEdgeClick={(_event, edge) => {
            if (!isWriter) {
              return;
            }
            const relationship = relationshipsById.get(edge.id);
            if (relationship) {
              openEditRelationshipWindow(relationship);
            }
          }}
        >
          <Background variant={BackgroundVariant.Dots} gap={22} size={1} />
          <Controls showInteractive={false} position="bottom-right" />
          <GraphClusterLayer clusters={clusters} />
        </ReactFlow>

        {categoryOptions.length > 1 ? (
          <div className={styles.filterPanel}>
            <p className={styles.panelHeading}>Entity Types</p>
            <ul className={styles.clusterList}>
              {categoryOptions.map(
                ({ category, count, hiddenFromGraphCount }) => (
                  <li key={category}>
                    <Checkbox
                      variant="row"
                      className={styles.clusterRow}
                      checked={!hiddenCategories.has(category)}
                      onChange={() =>
                        setHiddenCategories((current) => {
                          const next = new Set(current);
                          if (!next.delete(category)) {
                            next.add(category);
                          }
                          return next;
                        })
                      }
                      label={
                        <>
                          <span className={styles.clusterName}>{category}</span>
                          <span
                            className={styles.clusterCount}
                            title={
                              hiddenFromGraphCount > 0
                                ? `${hiddenFromGraphCount} ${category} ${hiddenFromGraphCount === 1 ? "entity is" : "entities are"} hidden from the graph — change this from each entity's own Settings tab.`
                                : undefined
                            }
                          >
                            {hiddenFromGraphCount > 0
                              ? `${count} of ${count + hiddenFromGraphCount}`
                              : count}
                          </span>
                        </>
                      }
                    />
                  </li>
                ),
              )}
            </ul>
          </div>
        ) : null}

        <div className={styles.toolbar}>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>Layout</span>
            <Select
              className={styles.select}
              // Grouping owns the arrangement while it's on, so offering a
              // layout that would scatter the clusters would just lie.
              disabled={groupMode !== "none"}
              value={layout}
              onChange={(event) =>
                setLayout(event.target.value as GraphLayoutKind)
              }
            >
              {LAYOUT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </label>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>Group by</span>
            <Select
              className={styles.select}
              value={groupMode}
              onChange={(event) => {
                setGroupMode(event.target.value as GroupMode);
                // Cluster ids don't survive a mode change, so a stale hidden
                // id would silently hide something in the new grouping.
                setHiddenGroupIds(new Set());
              }}
            >
              {GROUP_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </label>
          <IconButton
            icon={Shuffle}
            label="Re-arrange"
            variant="ghost"
            onClick={() => setArrangement((current) => current + 1)}
          />
          {isWriter ? (
            <>
              <IconButton
                icon={Link2}
                label={
                  connectMode
                    ? "Stop connecting entities"
                    : "Connect entities by dragging"
                }
                variant={connectMode ? "accent" : "ghost"}
                aria-pressed={connectMode}
                onClick={() => setConnectMode((current) => !current)}
              />
              <IconButton
                icon={Plus}
                label="Add Relationship"
                variant="accent"
                onClick={openCreateRelationshipWindow}
              />
            </>
          ) : null}
        </div>

        {/* Shown while faction grouping is on even with nothing clustered yet,
            so the affiliation picker below stays reachable — otherwise a
            campaign whose vocabulary produced no clusters would have no way
            back. */}
        {groups.length > 0 ||
        (groupMode === "faction" && affiliationOptions.length > 0) ? (
          <div className={styles.clusterPanel}>
            <p className={styles.panelHeading}>Clusters</p>
            {groups.length === 0 ? (
              <p className={styles.panelNote}>
                No clusters — pick the relationship types that mean affiliation.
              </p>
            ) : null}
            <ul className={styles.clusterList}>
              {groups.map((group) => (
                <li key={group.id}>
                  <Checkbox
                    variant="row"
                    className={styles.clusterRow}
                    checked={!hiddenGroupIds.has(group.id)}
                    onChange={() =>
                      setHiddenGroupIds((current) => {
                        const next = new Set(current);
                        if (!next.delete(group.id)) {
                          next.add(group.id);
                        }
                        return next;
                      })
                    }
                    label={
                      <>
                        <span
                          className={styles.swatch}
                          style={{ background: groupColors.get(group.id) }}
                          aria-hidden="true"
                        />
                        <span className={styles.clusterName}>
                          {group.label}
                        </span>
                        <span className={styles.clusterCount}>
                          {group.memberIds.length}
                        </span>
                      </>
                    }
                  />
                </li>
              ))}
            </ul>

            {groupMode === "faction" && affiliationOptions.length > 0 ? (
              <>
                <p className={styles.panelHeading}>Affiliation via</p>
                {affiliationOptions.map((option) => (
                  <Checkbox
                    key={option}
                    variant="row"
                    checked={affiliationTypes.has(option)}
                    onChange={() =>
                      setAffiliationOverride((current) => {
                        const next = new Set(current ?? affiliationTypes);
                        if (!next.delete(option)) {
                          next.add(option);
                        }
                        return next;
                      })
                    }
                    label={affiliationLabels.get(option) ?? typeLabel(option)}
                  />
                ))}
              </>
            ) : null}

            <p className={styles.panelHeading}>Show</p>
            <Checkbox
              variant="row"
              checked={showInterGroup}
              onChange={() => setShowInterGroup((current) => !current)}
              label="Inter-group relationships"
            />
            <Checkbox
              variant="row"
              checked={showIntraGroup}
              onChange={() => setShowIntraGroup((current) => !current)}
              label="Intra-group relationships"
            />
            <p className={styles.panelNote}>
              Hides clusters in your view only — it doesn&apos;t change what
              anyone else can see.
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
}
