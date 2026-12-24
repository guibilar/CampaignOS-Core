import type { DesktopWindowsApi } from "./DesktopWindowsContext";

const noop = () => {};
// startDrag/startResize hand back the teardown for the gesture they started.
const noopGesture = () => noop;

// Every component test that mounts something reading useDesktopWindows needs
// a full DesktopWindowsApi, and hand-writing all of it per test file meant
// each new window action broke a dozen unrelated suites at once. Tests pass
// in only the members they actually assert on.
export function createDesktopWindowsStub(
  overrides: Partial<DesktopWindowsApi> = {},
): DesktopWindowsApi {
  return {
    layout: {},
    bringToFront: noop,
    toggle: noop,
    minimize: noop,
    restoreWindow: noop,
    toggleMaximize: noop,
    snapWindow: noop,
    arrange: noop,
    showDesktop: noop,
    clampAll: noop,
    registerBoard: noop,
    getBoardSize: () => ({ width: 0, height: 0 }),
    startDrag: noopGesture,
    startResize: noopGesture,
    reset: noop,
    dynamicWindows: {},
    openWindow: noop,
    retitleWindow: noop,
    closeWindow: noop,
    requestClose: noop,
    registerCloseRequest: () => noop,
    focusWindow: noop,
    hydrationCount: 0,
    recentIds: [],
    presets: {},
    savePreset: noop,
    applyPreset: noop,
    renamePreset: noop,
    deletePreset: noop,
    hydrateFromServer: noop,
    ...overrides,
  };
}
