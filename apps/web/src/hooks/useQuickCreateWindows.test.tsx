import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { useQuickCreateWindows } from "./useQuickCreateWindows";
import type { QuickCreateOptions } from "./useQuickCreateWindows";
import { DesktopWindowsContext } from "../lib/DesktopWindowsContext";
import type { OpenWindowRequest } from "../lib/DesktopWindowsContext";
import { createDesktopWindowsStub } from "../lib/desktopWindowsStub";
import type { EntitySummary } from "../components/EntityWindow";

const CREATED: EntitySummary = {
  id: "ent-1",
  name: "Tobin Reed",
  type: "Ranger",
  category: "CHARACTER",
  description: null,
  image: null,
  color: null,
  visibility: "PUBLIC",
  hiddenFromGraph: false,
};

// Renders the hook and immediately opens the create-entity window, so each
// test can reach into the window's content for the props it was built with.
function openForm(options: QuickCreateOptions = {}) {
  const openWindow = vi.fn<(request: OpenWindowRequest) => void>();
  const closeWindow = vi.fn<(id: string) => void>();

  function Probe() {
    const { openCreateEntityWindow } = useQuickCreateWindows("camp-1", options);
    openCreateEntityWindow();
    return null;
  }

  render(
    <DesktopWindowsContext.Provider
      value={createDesktopWindowsStub({ openWindow, closeWindow })}
    >
      <Probe />
    </DesktopWindowsContext.Provider>,
  );

  const request = openWindow.mock.calls[0][0];
  // openWindow stores the built element rather than the factory, so this is
  // the same node the desktop would render.
  const content = request.render() as {
    props: { onCreated: (entity: EntitySummary) => void; onClose: () => void };
  };
  return { openWindow, closeWindow, request, content };
}

describe("useQuickCreateWindows", () => {
  it("opens the create form in its own window", () => {
    const { request } = openForm();

    expect(request.id).toBe("entity-form:new");
    expect(request.title).toBe("New Entity");
  });

  it("opens the new entity's window once it has been created", () => {
    const { openWindow, content } = openForm();

    content.props.onCreated(CREATED);

    const opened = openWindow.mock.calls.map(([request]) => request.id);
    expect(opened).toContain("entity:ent-1");
    expect(
      openWindow.mock.calls.find(
        ([request]) => request.id === "entity:ent-1",
      )?.[0].title,
    ).toBe("Tobin Reed");
  });

  it("closes the form before opening the entity", () => {
    const { openWindow, closeWindow, content } = openForm();

    content.props.onCreated(CREATED);

    expect(closeWindow).toHaveBeenCalledWith("entity-form:new");
    // The cascade offset useOpenEntityWindow applies counts the open windows,
    // and on mobile only the topmost window is shown at all — so the form has
    // to be gone by the time the entity's window is placed.
    const closedAt = closeWindow.mock.invocationCallOrder[0];
    const openedAt = openWindow.mock.calls.findIndex(
      ([request]) => request.id === "entity:ent-1",
    );
    expect(closedAt).toBeLessThan(
      openWindow.mock.invocationCallOrder[openedAt],
    );
  });

  it("still refetches for a caller that lists entities itself", () => {
    const onEntityCreated = vi.fn();
    const { content } = openForm({ onEntityCreated });

    content.props.onCreated(CREATED);

    expect(onEntityCreated).toHaveBeenCalledTimes(1);
  });

  // The desktop's right-click menu passes no refetch callback — it lists
  // nothing of its own. Creating from there must still open the entity.
  it("opens the entity for a caller that passes no refetch callback", () => {
    const { openWindow, content } = openForm();

    expect(() => content.props.onCreated(CREATED)).not.toThrow();
    expect(openWindow.mock.calls.map(([request]) => request.id)).toContain(
      "entity:ent-1",
    );
  });

  // A Player's quick-created note used to open with the form's SHARED
  // default, publishing a first draft to the whole table.
  it("seeds the note form's visibility when the caller asks", () => {
    const openWindow = vi.fn<(request: OpenWindowRequest) => void>();

    function Probe() {
      const { openCreateNoteWindow } = useQuickCreateWindows("camp-1");
      openCreateNoteWindow({ visibility: "PRIVATE" });
      return null;
    }

    render(
      <DesktopWindowsContext.Provider
        value={createDesktopWindowsStub({ openWindow })}
      >
        <Probe />
      </DesktopWindowsContext.Provider>,
    );

    const content = openWindow.mock.calls[0][0].render() as {
      props: { mode: { mode: string; initial?: { visibility?: string } } };
    };
    expect(content.props.mode.initial?.visibility).toBe("PRIVATE");
  });
});
