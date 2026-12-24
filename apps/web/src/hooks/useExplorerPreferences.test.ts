import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import {
  parseExplorerPreferences,
  useExplorerPreferences,
} from "./useExplorerPreferences";
import { readLocalWorkspaceWrite } from "../lib/workspaceClock";

const CAMPAIGN_ID = "camp-1";
const KEY = `campaignos:explorer:${CAMPAIGN_ID}`;

function stored() {
  return JSON.parse(localStorage.getItem(KEY) ?? "null") as unknown;
}

beforeEach(() => {
  localStorage.clear();
});

describe("parseExplorerPreferences", () => {
  it("keeps what it recognises", () => {
    expect(
      parseExplorerPreferences({
        viewMode: { coarse: "list", fine: "large" },
        sort: "updated-desc",
        nodeId: "notes:n1",
      }),
    ).toEqual({
      viewMode: { coarse: "list", fine: "large" },
      sort: "updated-desc",
      nodeId: "notes:n1",
    });
  });

  it("drops values outside the unions rather than trusting storage", () => {
    expect(
      parseExplorerPreferences({
        viewMode: { coarse: "gigantic", fine: 7 },
        sort: "by-vibes",
        nodeId: 42,
      }),
    ).toEqual({ viewMode: {}, sort: "name-asc" });
  });

  it("survives anything that isn't an object", () => {
    expect(parseExplorerPreferences(null)).toEqual({
      viewMode: {},
      sort: "name-asc",
    });
    expect(parseExplorerPreferences("nope")).toEqual({
      viewMode: {},
      sort: "name-asc",
    });
  });
});

describe("parseExplorerPreferences collapsed branches", () => {
  it("keeps a list of node ids", () => {
    expect(
      parseExplorerPreferences({ collapsed: ["entities:CHARACTER", "notes"] }),
    ).toMatchObject({ collapsed: ["entities:CHARACTER", "notes"] });
  });

  it("drops anything in the list that is not a node id", () => {
    expect(
      parseExplorerPreferences({ collapsed: ["notes", 7, null, "", {}] }),
    ).toMatchObject({ collapsed: ["notes"] });
  });

  it("omits the key entirely rather than storing an empty list", () => {
    expect(parseExplorerPreferences({ collapsed: [] })).not.toHaveProperty(
      "collapsed",
    );
    expect(parseExplorerPreferences({ collapsed: "notes" })).not.toHaveProperty(
      "collapsed",
    );
  });

  it("caps the list, since it rides the workspace blob to the server", () => {
    // A branch folded once keeps its id even after the folder is gone, so an
    // uncapped list grows for the life of the campaign and never shrinks.
    const many = Array.from({ length: 250 }, (_, index) => `notes:${index}`);
    const parsed = parseExplorerPreferences({ collapsed: many });

    expect(parsed.collapsed).toHaveLength(100);
  });
});

describe("useExplorerPreferences", () => {
  it("starts empty, so each surface can pick its own default", () => {
    const { result } = renderHook(() => useExplorerPreferences(CAMPAIGN_ID));

    expect(result.current.explorer).toEqual({ viewMode: {}, sort: "name-asc" });
  });

  it("loads what a previous session left in storage", () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({ viewMode: { fine: "large" }, sort: "name-desc" }),
    );

    const { result } = renderHook(() => useExplorerPreferences(CAMPAIGN_ID));

    expect(result.current.explorer).toEqual({
      viewMode: { fine: "large" },
      sort: "name-desc",
    });
  });

  it("keeps one view mode per pointer class instead of one for both", () => {
    const { result } = renderHook(() => useExplorerPreferences(CAMPAIGN_ID));

    act(() => result.current.setViewMode("fine", "large"));
    act(() => result.current.setViewMode("coarse", "list"));

    expect(result.current.explorer.viewMode).toEqual({
      fine: "large",
      coarse: "list",
    });
    expect(stored()).toMatchObject({
      viewMode: { fine: "large", coarse: "list" },
    });
  });

  it("stamps the workspace clock so a stale server snapshot can't undo a pick", () => {
    const { result } = renderHook(() => useExplorerPreferences(CAMPAIGN_ID));
    expect(readLocalWorkspaceWrite(CAMPAIGN_ID)).toBeNull();

    act(() => result.current.setSort("updated-desc"));

    expect(readLocalWorkspaceWrite(CAMPAIGN_ID)).not.toBeNull();
  });

  it("exposes the blob the workspace save carries, namespaced by surface", () => {
    const { result } = renderHook(() => useExplorerPreferences(CAMPAIGN_ID));

    act(() => result.current.setNodeId("entities:LOCATION"));

    expect(result.current.preferences).toEqual({
      explorer: { viewMode: {}, sort: "name-asc", nodeId: "entities:LOCATION" },
    });
  });

  it("takes the server's copy on hydrate, and writes it through to storage", () => {
    const { result } = renderHook(() => useExplorerPreferences(CAMPAIGN_ID));

    act(() =>
      result.current.hydrateFromServer({
        explorer: { viewMode: { fine: "small" }, sort: "created-asc" },
      }),
    );

    expect(result.current.explorer).toEqual({
      viewMode: { fine: "small" },
      sort: "created-asc",
    });
    expect(stored()).toEqual({
      viewMode: { fine: "small" },
      sort: "created-asc",
    });
  });

  it("leaves local preferences alone when the server has none", () => {
    const { result } = renderHook(() => useExplorerPreferences(CAMPAIGN_ID));
    act(() => result.current.setSort("name-desc"));

    act(() => result.current.hydrateFromServer(null));

    expect(result.current.explorer.sort).toBe("name-desc");
  });

  it("does not mark preferences when a pick changes nothing", () => {
    const { result } = renderHook(() => useExplorerPreferences(CAMPAIGN_ID));
    act(() => result.current.setSort("updated-desc"));
    localStorage.removeItem(`campaignos:desktop:${CAMPAIGN_ID}:dirty`);

    act(() => result.current.setSort("updated-desc"));

    expect(readLocalWorkspaceWrite(CAMPAIGN_ID)?.preferences).toBeUndefined();
  });

  it("keeps namespaces it doesn't own in the blob it hands to the save", () => {
    const { result } = renderHook(() => useExplorerPreferences(CAMPAIGN_ID));
    act(() =>
      result.current.hydrateFromServer({
        explorer: { viewMode: {}, sort: "name-asc" },
        mapPanel: { open: true },
      }),
    );
    act(() => result.current.setSort("updated-desc"));

    expect(result.current.preferences.mapPanel).toEqual({ open: true });

    // And across a reload, before the server answers.
    const reloaded = renderHook(() => useExplorerPreferences(CAMPAIGN_ID));
    expect(reloaded.result.current.preferences.mapPanel).toEqual({
      open: true,
    });
  });
});
